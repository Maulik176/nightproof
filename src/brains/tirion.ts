import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { safeWriteFile } from "../files.ts";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import type { JsonObject, ModelProvider, ModelRequest, ModelResponse, ModelUsage, Sandbox, SandboxCommandResult, SandboxRunCommand } from "@future-agi/omega-core";
import { CommandSubagentRunner, type SubagentRunResult } from "@future-agi/omega-core/subagents";
import type { RunLog } from "../log.ts";
import { errorDetails } from "../errors.ts";
import { cleanEnvironment } from "../environment.ts";
import { stopRunningScanners } from "../sonar/scanner.ts";
import { cleanTirionWorkspaces } from "./workspaces.ts";

type Log = Pick<RunLog, "append">;
export interface PreparedTirionRun {
  copy: string;
  prompt: string;
  providerProfile: string;
  model: string;
  timeoutSeconds: number;
  outputSchema?: JsonObject;
  log: Log;
}

type Prepare = (instructions: string, workItem: string) => PreparedTirionRun | Promise<PreparedTirionRun>;
export interface TirionBrain extends ModelProvider {
  /** Shut down this provider, including all its concurrent calls. */
  stop(): Promise<void>;
}

export class PlanLimitError extends Error {
  override name = "PlanLimitError";
  readonly resetAt?: Date;
  constructor(resetAt?: Date, detail = "") {
    super(`Tirion plan limit reached${detail}`);
    this.resetAt = resetAt;
  }
}
export class ConnectionLostError extends Error { override name = "ConnectionLostError"; }
export class TirionRunError extends Error { override name = "TirionRunError"; }

const sessionIdPattern = /^sess_[a-zA-Z0-9_-]+$/;
const sessionsDir = (night: string) => resolve(night, "tirion-sessions");
const cancelled = () => new DOMException("Tirion run cancelled", "AbortError");

export async function deleteTirionSessions(night: string, ids: readonly string[], command = "tirion"): Promise<void> {
  if (!ids.length) return;
  if (!ids.every(id => sessionIdPattern.test(id))) throw new Error("Invalid Tirion session id");
  await promisify(execFile)(command, ["sessions", "delete", "--yes", ...ids], {
    env: cleanEnvironment({ TIRION_SESSION_STORAGE_DIR: sessionsDir(night) }),
  });
}

function resetTime(message: string): Date | undefined {
  const epoch = /\bresets?_at\W+(\d{10})(?:\D|$)/i.exec(message);
  if (epoch) return new Date(Number(epoch[1]) * 1000);
  const stamp = /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?\b/i.exec(message);
  if (stamp && Number.isFinite(Date.parse(stamp[0]))) return new Date(stamp[0]);
  const wait = /\bresets? in\s+((?:\d+\s*(?:days?|hours?|minutes?|seconds?|[dhms])\b\s*)+)/i.exec(message);
  if (!wait) return undefined;
  const seconds: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
  // The wait expression already checked the grammar. Tokenize numbers and
  // units separately so a failed suffix never retries at every digit.
  const parts = wait[1].match(/\d+|[a-z]+/gi)!;
  let delay = 0;
  for (let index = 0; index < parts.length; index += 2) {
    delay += Number(parts[index]) * seconds[parts[index + 1][0].toLowerCase()];
  }
  return new Date(Date.now() + delay * 1000);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function usage(turn: Record<string, unknown>): ModelUsage {
  const count = (key: string) => typeof turn[key] === "number" ? turn[key] : undefined;
  const input = count("input_tokens");
  const output = count("output_tokens");
  const reasoning = count("reasoning_output_tokens");
  // Tirion includes reasoning in output; Omega counts visible output separately.
  return { inputTokens: input, outputTokens: output === undefined ? undefined : output - (reasoning ?? 0),
    reasoningTokens: reasoning, cacheReadInputTokens: count("cached_input_tokens"),
    totalTokens: input === undefined || output === undefined ? undefined : input + output };
}

function resultPayload(run: SubagentRunResult) {
  try { return record(JSON.parse(run.stdout)); } catch { return {}; }
}

async function saveDiagnostics(run: SubagentRunResult, plan: PreparedTirionRun, night: string) {
  const folder = resolve(night, "tirion-failures");
  const path = resolve(folder, `${randomUUID()}.log`);
  const answer = resultPayload(run).final_text;
  let text = run.stderr;
  for (const secret of [plan.prompt, answer]) {
    if (typeof secret === "string" && secret) text = text.replaceAll(secret, "[REDACTED]");
  }
  const lines = errorDetails(text).message.trimEnd().split(/\r?\n/)
    .map(line => /^\s*(?:export )?\w+=/.test(line) || /\b(?:prompt|final_text|env|environment)\b["']?\s*[:=]/i.test(line) ? "[REDACTED]" : line);
  await mkdir(folder, { recursive: true });
  await safeWriteFile(path, lines.join("\n").slice(-4000));
  return path;
}

function answer(run: SubagentRunResult): ModelResponse {
  const payload = resultPayload(run);
  const outcome = record(payload.outcome);
  const detail = payload.error ? `: ${errorDetails(payload.error).message}` : "";
  if (run.cancelled || run.timedOut || (run.exitCode === 143 && outcome.status === "cancelled")) throw new DOMException(`Tirion run cancelled${detail}`, "AbortError");
  if (run.exitCode === 0 && outcome.status === "completed" && typeof payload.final_text === "string") {
    return { content: payload.final_text, usage: usage(record(record(payload.usage).turn)) };
  }
  // Inspect diagnostics, never the model's answer. Don't echo raw diagnostics (they may contain credentials).
  const diagnostic = `${JSON.stringify([payload.error, outcome.reason])}\n${run.stderr}`;
  if (/\busage_limit_reached\b/i.test(diagnostic)) throw new PlanLimitError(resetTime(diagnostic), detail);
  if (run.exitCode === 75) throw new ConnectionLostError(`Tirion connection lost${detail}`);
  const signal = /(?:terminated by signal|SIG(?:ABRT|SEGV)|signal)\s*(\d+)?/i.exec(diagnostic);
  const reason = diagnostic.includes("serialize.c") ? "sandbox compiler failed (serialize.c)"
    : signal ? (signal[1] ? `terminated by signal ${signal[1]}` : signal[0])
    : errorDetails(payload.error || outcome.reason || run.stderr.trim().split(/\r?\n/).at(-1) || `exit ${run.exitCode}`).message
      .replace(/sess_[\w-]+/g, "session").replace(/\s+/g, " ").slice(0, 180);
  throw new TirionRunError(`Tirion did not complete (exit ${run.exitCode}): ${reason}`);
}

const graceMs = 5_000;
// Writer creates its brain inside a workflow step. The signal handler must wait for it too.
const activeBrains = new Set<{ stop(): Promise<void> }>();
// Omega's stock command transport escalates after 1.5s and rewrites cancellation exits.
// Here Tirion gets its full grace period, and its result-json and real exit code survive.
async function runDetached(cmd: SandboxRunCommand, onFirstLine: (line: string) => Promise<void>): Promise<SandboxCommandResult> {
  if (cmd.signal?.aborted) return { exitCode: 143, stdout: "", stderr: "", timedOut: false, cancelled: true };
  const child = spawn(cmd.command, cmd.args, { cwd: cmd.cwd, detached: true, stdio: "pipe", env: cleanEnvironment(cmd.env) });
  let timedOut = false;
  let escalation: NodeJS.Timeout | undefined;
  function terminate() {
    if (escalation) return;
    child.kill("SIGTERM"); // The detached Tirion, not the terminal or another agent's workers.
    escalation = setTimeout(() => {
      child.kill("SIGKILL");
      // An orphan can still hold a duplicate pipe after Tirion itself dies.
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    }, graceMs);
  }
  const timeout = setTimeout(() => { timedOut = true; terminate(); }, cmd.timeoutMs);
  cmd.signal?.addEventListener("abort", terminate, { once: true });
  let stdout = "", stderr = "";
  let firstLine: string | undefined = "";
  let logged: Promise<void> = Promise.resolve();
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-65536);
    if (firstLine === undefined) return;
    firstLine += chunk;
    const newline = firstLine.indexOf("\n");
    if (newline >= 0) {
      logged = onFirstLine(firstLine.slice(0, newline));
      // Observe immediately, propagate the log failure after the command closes.
      void logged.catch(terminate);
      firstLine = undefined;
    } else if (firstLine.length > 4096) firstLine = undefined;
  });
  let overflow = false;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    if (overflow) return;
    stdout += chunk;
    if (stdout.length > 16 * 1024 * 1024) { overflow = true; terminate(); }
  });
  child.stdin.on("error", () => { /* A failed or cancelled child can close stdin first. */ });
  try {
    const closed = new Promise<number>((done, fail) => {
      child.once("error", fail);
      child.once("close", (code) => done(code ?? 1));
    });
    child.stdin.end(cmd.stdin);
    const exitCode = await closed;
    await logged;
    if (overflow) throw new TirionRunError("Tirion result too large");
    return { exitCode, stdout, stderr, timedOut, cancelled: cmd.signal?.aborted };
  } finally {
    clearTimeout(timeout);
    clearTimeout(escalation);
    cmd.signal?.removeEventListener("abort", terminate);
  }
}

async function waitForGrace(pending: Iterable<Promise<unknown>>): Promise<void> {
  let deadline: NodeJS.Timeout | undefined;
  try {
    await Promise.race([Promise.allSettled(pending), new Promise<void>(done => { deadline = setTimeout(done, graceMs); })]);
  } finally { clearTimeout(deadline); }
}

function workItem(request: ModelRequest): string {
  const message = request.messages.findLast(entry => entry.role === "user");
  if (!message) throw new TirionRunError("Missing work item");
  if (typeof message.content === "string") return message.content;
  return message.content.map(part => {
    if (part.type !== "text") throw new TirionRunError("Expected a text work item");
    return part.text;
  }).join("");
}

const noFileAccess = async (): Promise<never> => { throw new Error("Command-only transport"); };

export function createTirionBrain(id: string, prepare: Prepare, command = "tirion"): TirionBrain {
  const runner = new CommandSubagentRunner();
  const shutdown = new AbortController();
  const running = new Set<Promise<SubagentRunResult>>();
  return {
    id, supports: ["text"],
    async generate(request) {
      const signal = request.signal ? AbortSignal.any([request.signal, shutdown.signal]) : shutdown.signal;
      if (signal.aborted) throw cancelled();
      const item = workItem(request);
      const plan = await prepare(request.agent.instructions, item);
      const copy = resolve(plan.copy);
      const storage = sessionsDir(dirname(dirname(copy)));
      await mkdir(storage, { recursive: true });
      if (signal.aborted) throw cancelled();
      if (!Number.isSafeInteger(plan.timeoutSeconds) || plan.timeoutSeconds <= 0 || plan.timeoutSeconds * 1000 > 2**31 - 1) {
        throw new TirionRunError("Invalid Tirion time limit");
      }
      const args = ["--cd", copy, "--prompt", "-", "--access", "workspace", "--prompt-permission-mode", "fail-on-ask",
        "--shell-sandbox", "required", "--no-subagents", "--no-memory-auto-save", "--session-storage-dir", storage,
        "--timeout", String(plan.timeoutSeconds), "--format", "result-json", "--build-provider-profile", plan.providerProfile,
        "--build-base-model", plan.model, "--reasoning-effort", "low"];
      if (plan.outputSchema) args.push("--output-schema", JSON.stringify(plan.outputSchema));
      const sandbox: Sandbox = {
        mode: "none", readFile: noFileAccess, writeFile: noFileAccess, listFiles: noFileAccess,
        run: cmd => runDetached(cmd, async line => {
          const sessionId = /^tirion: session (sess_[\w-]+)(?:\s|$)/.exec(line)?.[1];
          if (sessionId) await plan.log.append({ event: "tirion.session", agent: request.agent.id, workItem: item,
            message: `Tirion session ${sessionId}`, data: { sessionId } });
        }),
      };
      const run = runner.run({ profile: { id, name: id, runtime: "custom", command, args }, sandbox, signal,
        task: item, stdin: plan.prompt, cwd: copy, timeoutMs: plan.timeoutSeconds * 1000 });
      running.add(run);
      const handle = { stop: async () => { shutdown.abort(); await waitForGrace([run]); } };
      activeBrains.add(handle);
      let result: SubagentRunResult | undefined;
      try {
        result = await run;
        return answer(result);
      } catch (error) {
        const path = result && await saveDiagnostics(result, plan, dirname(storage)).catch(() => undefined);
        await plan.log.append({ event: "tirion.failed", agent: request.agent.id, workItem: item,
          message: errorDetails(error).message + (path ? `; diagnostics saved to ${path}` : ""), data: { path } });
        if (result?.stderr.includes("serialize.c")) {
          await plan.log.append({ event: "tirion.sandbox.full", message: "Tirion's sandbox has too many old workspaces" });
          try { await cleanTirionWorkspaces(dirname(dirname(dirname(copy))), undefined, command); }
          catch (cleanup) { await plan.log.append({ event: "tirion.cleanup.failed", message: `Could not clean Tirion's workspaces: ${errorDetails(cleanup).message}` }); }
        }
        throw error;
      } finally {
        try { await cleanTirionWorkspaces(dirname(dirname(dirname(copy))), copy, command); }
        catch (error) { await plan.log.append({ event: "tirion.cleanup.failed", message: `Could not clean Tirion's workspace: ${errorDetails(error).message}` }); }
        running.delete(run); activeBrains.delete(handle);
      }
    },
    async stop() {
      shutdown.abort();
      await waitForGrace(running);
    },
  };
}

const handlers = new Set<(signal: "SIGHUP" | "SIGINT" | "SIGTERM") => void>();
let shuttingDown = false;
export const isShuttingDown = () => shuttingDown;
/** Install once at the program boundary; dispose on normal exit. Not a side effect of importing a provider. */
export function installTirionShutdown(brains: readonly TirionBrain[], log: Log, stopTests?: () => Promise<void>): () => void {
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  handlers.add(handle);
  function dispose() { handlers.delete(handle); for (const signal of signals) process.off(signal, handle); }
  function handle(signal: typeof signals[number]) {
    if (shuttingDown || [...handlers].at(-1) !== handle) return;
    shuttingDown = true;
    const stopped = [...brains, ...activeBrains].map(brain => brain.stop());
    const testsStopped = stopTests?.() ?? Promise.resolve();
    const exitCode = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }[signal];
    // Target cleanup owns a TERM grace period and must finish its KILL/pipe cleanup,
    // rather than racing the equally long deadline used for model shutdown/logging.
    void Promise.all([Promise.allSettled([testsStopped, stopRunningScanners()]),
      waitForGrace([...stopped, log.append({ event: "shutdown", message: `stopped by ${signal}` })])]).then(() => {
      dispose();
      process.exit(exitCode);
    });
  }
  for (const signal of signals) process.on(signal, handle);
  return dispose;
}
