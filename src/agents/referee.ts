import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import type { AgentSpec, ModelProvider } from "@future-agi/omega-core";
import type { NightproofConfig } from "../config.ts";
import { createCopy, removeCopy } from "../copies.ts";
import { errorDetails } from "../errors.ts";
import { safeWriteFile } from "../files.ts";
import { runTests, TestCommandError } from "../tests/vitest.ts";
import { sourcePath, type Bug, type HuntLog } from "./breaker.ts";

export interface BugResult {
  bugId: string;
  state: "caught" | "gap" | "unusable";
  caughtBy?: "related" | "full";
  ms: number;
  reason?: string;
  output: string;
}
type TestRun = Awaited<ReturnType<typeof runTests>>;
type Observation = TestRun | { state: "error"; ms: number; output: string };
type CleanRuns = Partial<Record<"related" | "full", Observation>>;
export interface HuntResult {
  file: string;
  bugs: Bug[];
  results: BugResult[];
  skipped: boolean;
  reason?: string;
  baseline: Observation;
  cleanRuns?: CleanRuns;
}
export interface CheckOptions {
  progressPath?: string;
  onResult?: (bug: Bug, result: BugResult, index: number) => Promise<void>;
  signal?: AbortSignal;
}
interface Progress { signature: string; cleanRuns: CleanRuns; results: (BugResult | null)[] }
export const refereeAgent: AgentSpec = {
  id: "referee", name: "Referee", model: "plain-code", tools: [],
  instructions: "Plain code alone checks the baseline and each planted bug under section 5.",
};

function usable(source: string, bug: Bug): boolean {
  if (!bug.original || bug.original === bug.replacement) return false;
  const first = source.indexOf(bug.original);
  return first >= 0 && source.indexOf(bug.original, first + 1) < 0;
}

export function testTimeLimit(cleanMs: number): number { return Math.max(30_000, cleanMs * 5); }

function compilationError(file: string, source: string): string | undefined {
  if (!/\.[cm]?[jt]sx?$/.test(extname(file))) return undefined;
  const result = ts.transpileModule(source, { fileName: file, reportDiagnostics: true, compilerOptions: {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve,
  } });
  const errors = result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error) ?? [];
  return errors.length ? errors.map(item => ts.flattenDiagnosticMessageText(item.messageText, "\n")).join("\n") : undefined;
}

async function readProgress(config: NightproofConfig, file: string, bugs: Bug[], path?: string): Promise<Progress> {
  const { stdout: head } = await promisify(execFile)("git", ["-C", config.target.folder, "rev-parse", "HEAD"]);
  const signature = createHash("sha256").update(JSON.stringify([config.target.folder, head.trim(), config.tests, file, bugs])).digest("hex");
  if (path) {
    try {
      const saved = JSON.parse(await readFile(path, "utf8")) as Progress;
      if (saved.signature !== signature || !Array.isArray(saved.results) || saved.results.length !== bugs.length) {
        throw new Error("Referee progress does not match this hunt and target commit");
      }
      return saved;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return { signature, cleanRuns: {}, results: bugs.map(() => null) };
}

async function saveProgress(progress: Progress, path?: string): Promise<void> {
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  await safeWriteFile(path, JSON.stringify(progress, null, 2));
}

async function cleanRun(copy: string, config: NightproofConfig, kind: "related" | "full", file: string, signal?: AbortSignal): Promise<Observation> {
  const began = performance.now();
  try { return await runTests(copy, config.tests, kind, file, { signal }); }
  catch (error) {
    if (!(error instanceof TestCommandError)) throw error;
    const details = errorDetails(error);
    return { state: "error", ms: performance.now() - began, output: `${details.name}: ${details.message}` };
  }
}

async function checkOne(copy: string, config: NightproofConfig, file: string, bug: Bug, seen: Set<string>, clean: CleanRuns, signal?: AbortSignal): Promise<BugResult> {
  const began = performance.now();
  const path = await sourcePath(copy, file);
  const source = await readFile(path, "utf8");
  const result = (state: BugResult["state"], output: string, reason?: string, caughtBy?: BugResult["caughtBy"]): BugResult =>
    ({ bugId: bug.id, state, ms: performance.now() - began, output, ...(reason ? { reason } : {}), ...(caughtBy ? { caughtBy } : {}) });
  if (bug.file !== file || seen.has(bug.id) || !usable(source, bug)) {
    return result("unusable", "", "original must appear exactly once, differ from replacement, and not repeat a bug");
  }
  seen.add(bug.id);
  const changed = source.replace(bug.original, () => bug.replacement);
  const syntaxError = compilationError(file, changed);
  if (syntaxError) return result("unusable", syntaxError, "the changed file no longer compiles");
  await writeFile(path, changed);
  let output = "";
  for (const kind of ["related", "full"] as const) {
    const run = await runTests(copy, config.tests, kind, file, { timeoutMs: testTimeLimit(clean[kind]!.ms), signal });
    output = run.output;
    if (run.compileError) return result("unusable", run.output, "the changed file no longer compiles");
    if (run.state === "failed") return result("caught", run.output, run.reason, kind);
  }
  return result("gap", output);
}

export async function checkBugs(config: NightproofConfig, nightDir: string, file: string, bugs: Bug[], log: HuntLog, options: CheckOptions = {}): Promise<HuntResult> {
  const progress = await readProgress(config, file, bugs, options.progressPath);
  if (!progress.cleanRuns.related || !progress.cleanRuns.full) {
    const copy = await createCopy(config.target.folder, nightDir, "referee");
    try {
      for (const kind of ["related", "full"] as const) {
        progress.cleanRuns[kind] = await cleanRun(copy, config, kind, file, options.signal);
        await saveProgress(progress, options.progressPath);
      }
    } finally { await removeCopy(config.target.folder, nightDir, copy); }
  }
  const cleanRuns = progress.cleanRuns;
  const failed = [cleanRuns.related!, cleanRuns.full!].find(run => run.state !== "passed");
  const baseline = failed ?? cleanRuns.full!;
  if (failed) {
    const reason = failed.state === "error" ? "The project's test command cannot start" : "The project's tests already fail or never finish";
    await log.append({ event: "hunt.skipped", agent: "referee", workItem: file, message: `Skipping file: ${reason}`, data: { file, cleanRuns } });
    return { file, bugs, results: [], skipped: true, reason, baseline, cleanRuns };
  }
  const results: BugResult[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < bugs.length; index++) {
    options.signal?.throwIfAborted();
    const bug = bugs[index];
    let result = progress.results[index];
    const resumed = result !== null;
    if (result) {
      // Rebuild duplicate detection even when an earlier attempt was unusable after validation.
      if (!result.reason?.startsWith("original must")) seen.add(bug.id);
    } else {
      const copy = await createCopy(config.target.folder, nightDir, "referee");
      try {
        result = await checkOne(copy, config, file, bug, seen, cleanRuns, options.signal);
        progress.results[index] = result;
        // The result is durable before cleanup, memory writes, or further test work.
        await saveProgress(progress, options.progressPath);
      } finally { await removeCopy(config.target.folder, nightDir, copy); }
    }
    results.push(result);
    await options.onResult?.(bug, result, index);
    await log.append({ event: resumed ? "bug.resumed" : "bug.checked", agent: "referee", workItem: bug.id,
      message: `Bug ${bug.id}: ${result.state}${result.reason ? ` (${result.reason})` : ""}`, data: { file, bug, result } });
  }
  return { file, bugs, results, skipped: false, baseline, cleanRuns };
}

/** This provider never asks a model to interpret an answer or decide a result. */
export function createRefereeBrain(config: NightproofConfig, nightDir: string, file: string, log: HuntLog, options: CheckOptions = {}): ModelProvider {
  return { id: refereeAgent.model, supports: ["text"], async generate(request) {
    const message = request.messages.findLast(item => item.role === "user");
    if (typeof message?.content !== "string") throw new Error("Missing Breaker handoff");
    const input = JSON.parse(message.content) as { content: string };
    const { bugs } = JSON.parse(input.content) as { bugs: Bug[] };
    const signal = request.signal && options.signal ? AbortSignal.any([request.signal, options.signal]) : request.signal ?? options.signal;
    return { content: JSON.stringify(await checkBugs(config, nightDir, file, bugs, log, { ...options, signal })) };
  } };
}
