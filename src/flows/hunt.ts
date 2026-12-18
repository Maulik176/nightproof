import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentWorkflowRunner, createHandoffReceipt, OmegaRuntime, ProviderRegistry,
  type AgentWorkflow, type AgentWorkflowCheckpoint } from "@future-agi/omega-core";
import { safeWriteFile } from "../files.ts";
import { breakerAgent, createBreakerBrain, type BreakerOptions } from "../agents/breaker.ts";
import { createRefereeBrain, refereeAgent, type HuntResult } from "../agents/referee.ts";
import { installTirionShutdown } from "../brains/tirion.ts";

export const huntWorkflow: AgentWorkflow = {
  id: "hunt", name: "Hunt", entryNodeIds: ["breaker"], outputNodeId: "referee",
  nodes: [
    { id: "breaker", kind: "agent", config: { agentId: "breaker" } },
    { id: "referee", kind: "agent", config: { agentId: "referee" } },
  ],
  edges: [{ id: "breaker-referee", source: "breaker", target: "referee" }],
};

export interface HuntOptions extends BreakerOptions { checkpoint?: AgentWorkflowCheckpoint }

/** Each agent step is checkpointed by Omega; the final report is never model-authored. */
export async function hunt(options: HuntOptions): Promise<HuntResult> {
  const { config, nightDir, file, round, count, memory, log } = options;
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(round) || round < 1) throw new Error("Invalid hunt count or round");
  const key = createHash("sha256").update(file).digest("hex").slice(0, 12);
  const directory = join(nightDir, "hunts", `${key}-r${round}`);
  await mkdir(directory, { recursive: true });
  const workItem = `hunt:${file}:r${round}`;
  const breaker = createBreakerBrain(options);
  const providers = new ProviderRegistry().register(breaker).register(createRefereeBrain(config, nightDir, file, log));
  const runtime = new OmegaRuntime({ providers });
  const runner = new AgentWorkflowRunner({ runtime, agents: [breakerAgent, refereeAgent], async onEvent(event) {
    if (event.kind === "workflow.checkpointed" && event.checkpoint) {
      await safeWriteFile(join(directory, "checkpoint.json"), JSON.stringify(event.checkpoint, null, 2));
      await log.append({ event: "hunt.checkpoint", workItem, message: `Saved hunt checkpoint after superstep ${event.superstep}` });
    }
    if (event.kind !== "workflow.step.finished") return;
    const output = event.step?.output as { content: string };
    const from = event.nodeId!;
    const to = from === "breaker" ? "referee" : "reporter";
    const summary = from === "breaker" ? "Suggested bugs with exact source replacements for the Referee to check"
      : "Checked each bug against the baseline, related tests and whole suite";
    const receipt = createHandoffReceipt({ from: { id: from }, to: { id: to }, workItem, stateSummary: summary });
    await safeWriteFile(join(directory, `${from}-handoff.json`), JSON.stringify(receipt, null, 2));
    await log.append({ event: "handoff", agent: from, workItem, message: `${from} to ${to}: ${summary}`, data: receipt });
    await safeWriteFile(join(directory, `${from}.json`), output.content);
    if (from === "referee") {
      const result = JSON.parse(output.content) as HuntResult;
      for (let index = 0; index < result.results.length; index++) {
        await memory.rememberBreaker(file, result.bugs[index], result.results[index]);
      }
    }
  } });
  const dispose = installTirionShutdown([breaker], log);
  try {
    const input = { input: workItem };
    const run = options.checkpoint ? await runner.resume(huntWorkflow, input, { checkpoint: options.checkpoint })
      : await runner.run(huntWorkflow, input);
    if (run.status !== "succeeded") throw new Error(`Hunt ${run.status}: ${JSON.stringify(run.output)}`);
    const output = run.output as { content: string };
    return JSON.parse(output.content) as HuntResult;
  } finally {
    dispose();
    await breaker.stop();
  }
}

export async function readHuntCheckpoint(path: string): Promise<AgentWorkflowCheckpoint> {
  return JSON.parse(await readFile(path, "utf8")) as AgentWorkflowCheckpoint;
}
