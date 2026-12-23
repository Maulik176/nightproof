import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AgentWorkflowRunner, createHandoffReceipt, makeVerifiedHandoff, OmegaRuntime, ProviderRegistry, workflowEdge,
  type AgentWorkflow, type AgentWorkflowCheckpoint, type ModelProvider } from "@future-agi/omega-core";
import { readDraft, writeDraft, writerAgent } from "../agents/writer.ts";
import { prove, refereeAgent, stateAfter, type CloseEvidence } from "../agents/referee.ts";
import type { HuntLog, HuntMemory } from "../agents/breaker.ts";
import { installTirionShutdown } from "../brains/tirion.ts";
import type { NightproofConfig } from "../config.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { readGaps, saveGaps, type Gap } from "../sonar/gap-report.ts";
import { writerFeedback } from "../errors.ts";
import { stopRunningTests } from "../tests/vitest.ts";
import { handLessons } from "./learn.ts";

const closeWorkflow: AgentWorkflow = {
  id: "close", name: "Close a gap", entryNodeIds: ["writer"], outputNodeId: "done",
  nodes: [...[writerAgent, refereeAgent].map(a => ({ id: a.id, kind: "agent" as const, config: { agentId: a.id } })), { id: "done", kind: "output" }],
  edges: [workflowEdge("writer", "referee"), { ...workflowEdge("referee", "writer"), loop: { until: { path: "output.content", equals: "done" }, maxPasses: 3 } },
    workflowEdge("referee", "done", { kind: "fallback" })],
};
interface Options { config: NightproofConfig; nightDir: string; key: string; log: HuntLog; memory: HuntMemory; print?: (line: string) => void; command?: string }
function lines(e: CloseEvidence) {
  return [e.realRuns.length === 3 && e.realRuns.every(Boolean) && "✓ passes on the real code 3 times", e.failsOnBug && "✓ fails with the bug",
    e.earlierCaught && "✓ earlier gaps still caught", e.verdict === "CLOSED" ? "CLOSED" : `${e.verdict}: ${e.reason}`].filter((line): line is string => typeof line === "string");
}

/** The pass number comes from Omega's loop, including on resume. Both agents replay durable results. */
export async function close(o: Options): Promise<Gap> {
  const { config, nightDir, key, log, memory } = o;
  const gaps = await readGaps(nightDir);
  const gap = gaps.find(g => g.key === key);
  if (!gap || !/^gap-[\w-]+$/.test(key)) throw new Error("Unknown gap key");
  o.print?.(`${key} — ${gap.userSees}`);
  const dir = join(nightDir, "close", key), workItem = `close:${key}`;
  await mkdir(dir, { recursive: true });
  let writerFailure: unknown;
  let pass = 1;
  const path = () => join(dir, `writer-${pass}.json`);
  const checkpointPath = join(dir, "checkpoint.json");
  const saved = await readOptional(checkpointPath);
  const checkpoint: AgentWorkflowCheckpoint | undefined = saved && JSON.parse(saved);
  if (gap.state !== "not-reached" && (!checkpoint || checkpoint.phase === "finished" || !checkpoint.nextNodeIds.length)) {
    o.print?.(gap.state === "proven" ? "CLOSED" : gap.state); return gap;
  }
  const tracePath = join(nightDir, "traces", `${key}.json`);
  const trail = JSON.parse(await readOptional(tracePath) ?? "{}") as Record<string, unknown>;
  const shutdown = new AbortController();
  const writer: ModelProvider = { id: writerAgent.model, supports: ["text"], async generate(request) {
    if (await readOptional(path()) === undefined) {
      const last = gap.evidence?.find(e => e.pass === pass - 1);
      const rejection = last && makeVerifiedHandoff({ verified: false, refutation: { role: "Referee", reason: writerFeedback(last.reason), evidence: writerFeedback(last.output) } });
      const lessons = await handLessons(memory, config.sonarqube.projectKey, gap.file, workItem, log);
      try { await writeDraft({ ...o, gap, pass, path: path(), records: await memory.recallWriter(gap.file), lessons, rejection },
        { ...request, signal: request.signal ? AbortSignal.any([request.signal, shutdown.signal]) : shutdown.signal }); } catch (error) { writerFailure = error; throw error; }
    }
    return { content: `Writer pass ${pass}` };
  } };
  const referee: ModelProvider = { id: refereeAgent.model, supports: ["text"], async generate(request) {
    const draft = await readDraft(path());
    let e = gap.evidence?.find(item => item.pass === pass);
    if (!e) {
      e = await prove(config, nightDir, gap, pass, draft, gaps.filter(g => g.file === gap.file && g.state === "proven" && !g.carriedProof), log, request.signal);
      if (e.verdict === "CLOSED") {
        const test = join(nightDir, "tests", e.testFile);
        await mkdir(dirname(test), { recursive: true });
        await safeWriteFile(test, draft.test!);
      }
      if (e.verdict === "REJECTED") await memory.rememberWriter(gap.file, `${dir}:${pass}`, e.reason, e.output);
      (gap.evidence ??= []).push(e);
      gap.state = stateAfter(e);
      await saveGaps(nightDir, gaps);
    }
    for (const line of lines(e)) o.print?.(line);
    if (gap.state === "gave-up") o.print?.("gave-up");
    return { content: gap.state === "not-reached" ? "retry" : "done" };
  } };
  const runtime = new OmegaRuntime({ providers: new ProviderRegistry().register(writer).register(referee) });
  const runner = new AgentWorkflowRunner({ runtime, agents: [writerAgent, refereeAgent], async onEvent(ev) {
    if (ev.kind === "workflow.step.started" && ev.loopPasses) {
      pass = ev.loopPasses[0].pass;
      if (ev.nodeId === "writer") o.print?.(`Pass ${pass} of 3`);
    }
    if (ev.kind === "workflow.step.finished" && ev.nodeId !== "done") {
      const from = ev.nodeId!, isWriter = from === "writer";
      const draft = await readDraft(path());
      const e = gap.evidence?.find(item => item.pass === pass);
      const to = isWriter ? "referee" : gap.state === "not-reached" ? "writer" : "reporter";
      const summary = isWriter ? draft.problem ?? `${draft.answer!.kind}: ${draft.answer!.reason}` : `${e!.verdict}: ${e!.reason}`;
      const receipt = createHandoffReceipt({ from: { id: from }, to: { id: to }, workItem, stateSummary: summary });
      trail[`${pass}:${from}`] = { receipt, pass, model: draft.model, ...(isWriter ? { answer: draft.answer } : { evidence: e }) };
      await mkdir(dirname(tracePath), { recursive: true });
      await safeWriteFile(tracePath, JSON.stringify(trail, null, 2));
      await log.append({ event: "handoff", agent: from, workItem, message: `${from} to ${to} for ${gap.file}: ${summary}`, data: receipt });
    }
    if (ev.kind === "workflow.checkpointed" && ev.checkpoint) {
      await safeWriteFile(checkpointPath, JSON.stringify(ev.checkpoint));
      await log.append({ event: "close.checkpoint", workItem, message: `Saved close checkpoint after step ${ev.superstep}` });
    }
  } });
  const dispose = installTirionShutdown([], log, async () => { shutdown.abort(); await stopRunningTests(); });
  try {
    const input = { input: workItem };
    const run = checkpoint ? await runner.resume(closeWorkflow, input, { checkpoint }) : await runner.run(closeWorkflow, input);
    if (writerFailure) throw writerFailure;
    if (run.status !== "succeeded") throw new Error(`Close ${run.status}: ${JSON.stringify(run.output)}`);
    return gap;
  } finally { dispose(); }
}
