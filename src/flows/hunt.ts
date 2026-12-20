import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentWorkflowRunner, createHandoffReceipt, OmegaRuntime, ProviderRegistry,
  type AgentWorkflow, type AgentWorkflowCheckpoint, type ModelProvider } from "@future-agi/omega-core";
import { readOptional, safeWriteFile } from "../files.ts";
import { breakerAgent, createBreakerBrain, type BreakerOptions } from "../agents/breaker.ts";
import { createRefereeBrain, refereeAgent, type HuntResult } from "../agents/referee.ts";
import { ConnectionLostError, PlanLimitError, installTirionShutdown } from "../brains/tirion.ts";
import { errorDetails } from "../errors.ts";
import { stopRunningTests } from "../tests/vitest.ts";
import { sonarClient } from "../sonar/client.ts";

export const huntWorkflow: AgentWorkflow = {
  id: "hunt", name: "Hunt", entryNodeIds: ["breaker"], outputNodeId: "referee",
  nodes: [
    { id: "breaker", kind: "agent", config: { agentId: "breaker" } },
    { id: "referee", kind: "agent", config: { agentId: "referee" } },
  ],
  edges: [{ id: "breaker-referee", source: "breaker", target: "referee" }],
};

export interface HuntOptions extends BreakerOptions { checkpoint?: AgentWorkflowCheckpoint; resume?: boolean }

/** Each agent step is checkpointed by Omega; the final report is never model-authored. */
export async function hunt(options: HuntOptions): Promise<HuntResult> {
  const { config, nightDir, file, round, count, memory, log } = options;
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(round) || round < 1) throw new Error("Invalid hunt count or round");
  const key = createHash("sha256").update(file).digest("hex").slice(0, 12);
  const directory = join(nightDir, "hunts", `${key}-r${round}`);
  await mkdir(directory, { recursive: true });
  const workItem = `hunt:${file}:r${round}`;
  const saved = options.resume && await readOptional(join(directory, "referee.json"));
  if (saved) return JSON.parse(saved);
  const checkpoint = options.checkpoint ?? (options.resume && JSON.parse(await readOptional(join(directory, "checkpoint.json")) ?? "null"));
  let uncoveredLines = options.uncoveredLines, unavailable = "SONAR_TOKEN is not set";
  if (config.tests.coverageAvailable === false) { uncoveredLines = undefined; unavailable = "coverage is unavailable"; }
  if (config.tests.coverageAvailable !== false && !uncoveredLines && process.env.SONAR_TOKEN) {
    try { uncoveredLines = await sonarClient(config.sonarqube, { branch: config.target.defaultBranch }).uncoveredLines(file); }
    catch (error) { unavailable = errorDetails(error).message; }
  }
  await log.append({ event: "sonar.uncovered", workItem: file,
    message: uncoveredLines === undefined ? `${file}: uncovered lines unknown (${unavailable})`
      : `${file}: ${uncoveredLines.length} uncovered lines from SonarQube`,
    data: { uncoveredLines: uncoveredLines ?? null } });
  const breaker = createBreakerBrain({ ...options, uncoveredLines });
  let failure: unknown;
  const track = (brain: ModelProvider): ModelProvider => ({ ...brain, async generate(request) {
    try { return await brain.generate(request); }
    catch (error) { failure = error; throw error; }
  } });
  const referee = createRefereeBrain(config, nightDir, file, log, {
    progressPath: join(directory, "referee-progress.json"),
    onResult: (bug, result, index) => memory.rememberBreaker(file, bug, result, `${directory}:${index}:${bug.id}`),
  });
  const providers = new ProviderRegistry().register(track(breaker)).register(track(referee));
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
    const answer = JSON.parse(output.content) as HuntResult;
    const summary = from === "breaker" ? `Breaker gave Referee ${answer.bugs.length} bug${answer.bugs.length === 1 ? "" : "s"} in ${file}`
      : `Referee gave Reporter ${answer.results.length} checked results for ${file}`;
    const receipt = createHandoffReceipt({ from: { id: from }, to: { id: to }, workItem, stateSummary: summary });
    await safeWriteFile(join(directory, `${from}-handoff.json`), JSON.stringify(receipt, null, 2));
    await log.append({ event: "handoff", agent: from, workItem, message: summary, data: receipt });
    await safeWriteFile(join(directory, `${from}.json`), output.content);
  } });
  const dispose = installTirionShutdown([breaker], log, stopRunningTests);
  try {
    const input = { input: workItem };
    const run = checkpoint ? await runner.resume(huntWorkflow, input, { checkpoint })
      : await runner.run(huntWorkflow, input);
    if (run.status !== "succeeded") throw new Error(`Hunt ${run.status}: ${JSON.stringify(run.output)}`);
    const output = run.output as { content: string };
    return JSON.parse(output.content) as HuntResult;
  } catch (error) {
    const details = errorDetails(failure ?? error);
    await log.append({ event: "hunt.failed", workItem, message: `${details.name}: ${details.message}`, data: details });
    if (failure instanceof PlanLimitError || failure instanceof ConnectionLostError || options.resume && failure) throw failure;
    throw error;
  } finally {
    dispose();
    await breaker.stop();
  }
}

export async function readHuntCheckpoint(path: string): Promise<AgentWorkflowCheckpoint> {
  return JSON.parse(await readFile(path, "utf8")) as AgentWorkflowCheckpoint;
}
