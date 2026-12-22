import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { realpath, rename } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { NightproofConfig } from "../config.ts";
import { testEnvironment } from "../environment.ts";
import { testTool } from "./tool.ts";

type Kind = "related" | "full" | "file" | "types";
type Commands = Pick<NightproofConfig["tests"], Kind | "tool" | "excludedFiles" | "environment">;
type Result = { state: "passed" | "failed"; ms: number; output: string; reason?: string; compileError?: boolean; fileDiagnostic?: string };
export const INITIAL_TEST_TIMEOUT_MS = 600_000;
const graceMs = 5_000;
export class TestCommandError extends Error { override name = "TestCommandError"; }
const cancelled = () => new DOMException("Test run cancelled", "AbortError");
const running = new Set<{ stop(): Promise<void>; done: Promise<Result> }>();

/** Cancel every active target run and wait until its process group and pipes are cleaned up. */
export async function stopRunningTests(): Promise<void> {
  const active = [...running];
  await Promise.all(active.map(run => run.stop()));
  await Promise.allSettled(active.map(run => run.done));
}
const maxCharacters = 32_768;
const maxLines = 100;

// This is word splitting, not a shell: no expansion, pipelines or redirection.
function words(command: string): string[] {
  if (typeof command !== "string" || /[\0\r\n]/.test(command)) throw new Error("Invalid test command.");
  const result: string[] = [];
  let word = "", quote = "", started = false;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === "\\" && quote !== "'") {
      if (++index === command.length) throw new Error("Incomplete escape in test command.");
      word += command[index];
      started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) result.push(word);
      word = "";
      started = false;
    } else {
      if ("|&;<>()`$".includes(char)) throw new Error("Shell syntax is not supported in test commands.");
      word += char;
      started = true;
    }
  }
  if (quote) throw new Error("Unclosed quote in test command.");
  if (started) result.push(word);
  if (!result[0]) throw new Error("Missing test executable.");
  return result;
}

function invocation(command: string, kind: Kind, file: string): string[] {
  const args = words(command);
  let placeholders = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "{file}" && index > 0) {
      if (typeof file !== "string" || !file || file.includes("\0")) throw new Error("Invalid test file.");
      placeholders++;
      args[index] = file;
    } else if (/[{}]/.test(arg)) {
      throw new Error("Use {file} only as a standalone test argument.");
    }
  }
  if (placeholders > 1 || ((kind === "file" || kind === "related") && placeholders !== 1)) {
    throw new Error("File test commands need exactly one standalone {file} argument.");
  }
  return args;
}

function tail(text: string): string {
  const lines = text.slice(-maxCharacters).split("\n");
  // A trailing newline terminates the last line; it is not an extra line.
  const count = lines.at(-1) === "" ? maxLines + 1 : maxLines;
  return lines.slice(-count).join("\n");
}

/** Run the target's configured command in its own process group; only a zero exit passes. */
export async function runTests(copy: string, commands: Commands, kind: Kind, file: string,
  options: { timeoutMs?: number; signal?: AbortSignal; captureOutput?: boolean } = {}): Promise<Result> {
  const clock = testClock.getStore(), hidden: { path: string; backup: string }[] = [];
  try {
    // Some Vitest versions let project-local exclude override --exclude. Hide only
    // the recorded clean-code failures in this disposable copy, and always restore them.
    for (const excluded of kind === "types" ? [] : commands.excludedFiles ?? []) {
      if (isAbsolute(excluded) || excluded.split(/[\\/]/).includes("..")) throw new TestCommandError("Invalid excluded test path.");
      const path = resolve(copy, excluded), actual = await realpath(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!actual) continue;
      if (relative(await realpath(copy), actual).startsWith("..") || actual !== path) throw new TestCommandError("Excluded test path escapes the copy.");
      const backup = join(copy, `.nightproof-excluded-${randomUUID()}`);
      await rename(path, backup); hidden.push({ path, backup });
    }
    for (;;) {
      const start = Date.now(), generation = clock?.holes;
      const result = await runOnce(copy, commands, kind, file, options);
      const limit = options.timeoutMs ?? INITIAL_TEST_TIMEOUT_MS;
      if (!clock || (clock.holes === generation && Date.now() - Math.max(start, clock.beat) <= 90_000 && Date.now() - start <= limit + Math.max(10_000, limit / 2))) return result;
      await clock.discard(file || kind);
    }
  } finally {
    for (const { path, backup } of hidden.reverse()) await rename(backup, path);
  }
}

export const testClock = new AsyncLocalStorage<{ beat: number; holes: number; discard(file: string): Promise<void> }>();
async function runOnce(copy: string, commands: Commands, kind: Kind, file: string,
  options: { timeoutMs?: number; signal?: AbortSignal; captureOutput?: boolean }): Promise<Result> {
  if (options.signal?.aborted) throw cancelled();
  const timeoutMs = options.timeoutMs ?? INITIAL_TEST_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2**31 - 1) throw new TestCommandError("Invalid test time limit.");
  let args: string[];
  try {
    if (!["related", "full", "file", "types"].includes(kind)) throw new Error("Invalid test command kind.");
    args = invocation(commands[kind] ?? "", kind, file);
  } catch {
    // Never echo configured commands, paths or underlying errors: they can contain credentials.
    throw new TestCommandError("Invalid test command configuration.");
  }
  let env: NodeJS.ProcessEnv;
  try { env = testEnvironment(commands.environment); }
  catch { throw new TestCommandError("Invalid tests.environment setting."); }
  const started = performance.now();
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(args[0], args.slice(1), { cwd: copy, detached: true, shell: false,
      env, stdio: ["ignore", "pipe", "pipe"] });
  } catch { throw new TestCommandError("Unable to execute test command."); }
  let output = "", compilerOutput = "";
  let compileError = false, timedOut = false, aborted = false;
  let commandError: TestCommandError | undefined;
  let cleanup: Promise<void> | undefined;
  let pipesClosed = false;
  let fileDiagnostic: string | undefined;
  const escape = (path: string) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`(?:^|[\\s'\"(])(?:${escape(copy)}/|\\./)?${escape(file)}(?=$|[\\s:'\"(),])`);
  const append = (text: string) => {
    const combined = output + text;
    if (kind === "types" && !fileDiagnostic) {
      // Inspect complete lines before trimming: there may be hundreds of unrelated errors after ours.
      fileDiagnostic = combined.split("\n").slice(0, -1).find(line => named.test(line))?.slice(0, maxCharacters);
    }
    output = options.captureOutput ? combined.slice(-2 * 1024 * 1024) : tail(combined);
    // Retain diagnostic recognition across chunks, without growing the output buffer.
    compilerOutput = tail(compilerOutput + text).replace(/\x1b\[[0-9;]*m/g, "");
    compileError ||= testTool(commands.tool).compilationFailure(compilerOutput);
  };
  const groupExists = () => {
    if (!child.pid) return false;
    try { process.kill(-child.pid, 0); return true; }
    catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
  };
  const liveGroup = async () => {
    if (!groupExists()) return false;
    const { stdout } = await promisify(execFile)("ps", ["-A", "-o", "pid=,pgid=,stat="], { timeout: graceMs });
    return stdout.trim().split("\n").some(line => {
      const [pid, group, state] = line.trim().split(/\s+/);
      return Number(pid) > 0 && Number(group) === child.pid && state && !state.startsWith("Z");
    });
  };
  const signalGroup = async (signal: NodeJS.Signals) => {
    if (!child.pid) return;
    try { process.kill(-child.pid, signal); }
    catch (error) {
      // On macOS killpg can report EPERM for a group whose last live member
      // exited after our probe (zombies can keep the group visible). Recheck,
      // but never swallow a permission failure while a live member remains.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH" && await liveGroup()) {
        commandError = new TestCommandError("Unable to stop test process group.", { cause: error });
        child.kill(signal);
      }
    }
  };
  const closePipes = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
  function terminate(): Promise<void> {
    // Keep escalation alive even when the group leader exits before its descendants.
    cleanup ??= Promise.resolve().then(async () => {
      if (!await liveGroup()) return;
      await signalGroup("SIGTERM");
      const deadline = performance.now() + graceMs;
      while (await liveGroup() && performance.now() < deadline) {
        await new Promise<void>(done => setTimeout(done, Math.min(25, Math.max(1, deadline - performance.now()))));
      }
      if (await liveGroup()) {
        await signalGroup("SIGKILL");
        // Escaped descendants can retain inherited descriptors. Never wait forever on EOF.
        closePipes();
      }
    });
    return cleanup;
  }
  const stop = () => { aborted = true; return terminate(); };
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(done => {
    child.once("error", () => {
      commandError = new TestCommandError("Unable to execute test command.");
      void terminate();
      done({ code: null, signal: null });
    });
    child.once("exit", (code, signal) => done({ code, signal }));
  });
  const closed = new Promise<void>(done => { child.once("close", () => { pipesClosed = true; done(); }); });
  for (const stream of [child.stdout, child.stderr]) {
    stream!.setEncoding("utf8").on("data", append).on("error", () => {
      commandError = new TestCommandError("Unable to read test command output.");
      void terminate();
    });
  }
  const timeout = setTimeout(() => { timedOut = true; void terminate(); }, timeoutMs);
  const abort = () => { void stop(); };
  options.signal?.addEventListener("abort", abort, { once: true });
  // Also cover an abort that happened during synchronous setup.
  if (options.signal?.aborted) abort();
  let pipeDeadline: NodeJS.Timeout | undefined;
  const done = (async (): Promise<Result> => {
    try {
      const { code, signal } = await ended;
      await terminate();
      if (!pipesClosed) {
        pipeDeadline = setTimeout(closePipes, graceMs);
        await closed;
      }
      if (kind === "types" && !fileDiagnostic && named.test(output.split("\n").at(-1)!)) fileDiagnostic = output.split("\n").at(-1);
      if (aborted) throw cancelled();
      if (commandError) throw commandError;
      if (timedOut) return { state: "failed", ms: performance.now() - started, output, fileDiagnostic, reason: "the tests never finished" };
      if (!output && code !== 0) append(signal ? `Test command stopped by ${signal}.` : `Test command exited with code ${code}.`);
      return { state: code === 0 && signal === null ? "passed" : "failed", ms: performance.now() - started, output,
        ...(fileDiagnostic && { fileDiagnostic }), ...(code !== 0 && compileError ? { compileError: true } : {}) };
    } finally {
      clearTimeout(timeout);
      clearTimeout(pipeDeadline);
      options.signal?.removeEventListener("abort", abort);
    }
  })();
  const active = { stop, done };
  running.add(active);
  try { return await done; } finally { running.delete(active); }
}
