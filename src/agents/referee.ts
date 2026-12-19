import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import type { AgentSpec, ModelProvider } from "@future-agi/omega-core";
import type { NightproofConfig } from "../config.ts";
import { createCopy, removeCopy } from "../copies.ts";
import { errorDetails } from "../errors.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { runTests, TestCommandError } from "../tests/vitest.ts";
import { sourcePath, type Bug, type HuntLog } from "./breaker.ts";

import { testName, type Draft } from "./writer.ts";
import type { Gap, GapState } from "../sonar/gap-report.ts";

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
    await log.append({ event: "hunt.skipped", agent: "referee", workItem: file, message: `Skipping ${file}: ${reason}`, data: { file, cleanRuns } });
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
      message: `${result.state === "gap" ? "The tests missed a bug" : result.state === "caught" ? "The tests caught a bug" : "Could not plant a bug"}: ${bug.userSees} (${file})${result.reason ? ` — ${result.reason}` : ""}`, data: { file, bug, result } });
  }
  return { file, bugs, results, skipped: false, baseline, cleanRuns };
}

export interface CloseEvidence {
  gapKey: string; pass: number; verdict: "CLOSED" | "REJECTED" | "could-not-tell" | "might-be-a-bug";
  reason: string; output: string; realRuns: boolean[]; failsOnBug: boolean; earlierCaught: boolean; testFile: string; title?: string;
}

function readsSource(node: ts.Node, imported: Set<string>): boolean {
  const root = (expression: ts.Expression): string | undefined => {
    while (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) expression = expression.expression;
    return ts.isIdentifier(expression) ? expression.text : undefined;
  };
  let specifier: ts.Expression | undefined;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
  else if (ts.isExternalModuleReference(node)) specifier = node.expression;
  else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
    specifier = node.arguments[0];
    if (!specifier || !ts.isStringLiteralLike(specifier)) return true; // Cannot verify a computed module path.
  } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const prop = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
    if (ts.isIdentifier(prop) || ts.isStringLiteralLike(prop)) {
      if (prop.text === "getBuiltinModule") return true;
      if (prop.text === "toString" && (imported.has(root(node.expression) ?? "") || root(node.expression) === "Function")) return true;
      return ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword && prop.text === "glob";
    }
  }
  return !!specifier && ts.isStringLiteralLike(specifier) && (specifier.text.includes("?") || /^(?:node:)?(?:fs(?:\/promises)?|child_process)$/.test(specifier.text));
}

// Recognize declarations from syntax, never from comments, strings or the model's answer.
export function declarations(file: string, content: string) {
  const tree = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string>(), imported = new Set<string>();
  for (const stmt of tree.statements) {
    if (ts.isImportDeclaration(stmt) && stmt.importClause) {
      if (stmt.importClause.name) imported.add(stmt.importClause.name.text);
      const bindings = stmt.importClause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) imported.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) for (const b of bindings.elements) imported.add(b.name.text);
    }
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || stmt.moduleSpecifier.text !== "vitest" || stmt.importClause?.isTypeOnly) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const b of bindings.elements) if (!b.isTypeOnly) imports.set(b.name.text, (b.propertyName ?? b.name).text);
  }
  const tests: { title: string; body: string; start: number; end: number }[] = [];
  const line = (pos: number) => tree.getLineAndCharacterOfPosition(pos).line + 1;
  let problem: string | undefined;
  function visit(node: ts.Node) {
    if (readsSource(node, imported)) problem = "Test exported behaviour, not source text or process output";
    if (ts.isCallExpression(node)) {
      let base = node.expression;
      while (ts.isPropertyAccessExpression(base)) base = base.expression;
      if (ts.isIdentifier(base)) {
        const name = imports.get(base.text) ?? base.text;
        if (["it", "test", "describe", "expect", "vi", "beforeEach", "afterEach", "beforeAll", "afterAll"].includes(name) && !imports.has(base.text)) problem = `Import ${name} explicitly from 'vitest'`;
        if (name === "it" || name === "test") {
          const title = node.arguments[0];
          if (base !== node.expression || !title || !ts.isStringLiteralLike(title)) problem = "Use a single directly named test";
          else tests.push({ title: title.text, body: node.getText(tree), start: line(node.getStart(tree)), end: line(node.end) });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { problem, tests };
}

export function inspectTest(file: string, before: string, after: string) {
  const old = declarations(file, before).tests;
  const { problem, tests } = declarations(file, after);
  if (problem) return { problem };
  const remaining = [...tests];
  for (const previous of old) {
    const i = remaining.findIndex(t => t.body === previous.body);
    if (i < 0) return { problem: "Changed or removed an earlier test" };
    remaining.splice(i, 1);
  }
  if (remaining.length !== 1 || tests.filter(t => t.title === remaining[0].title).length !== 1) return { problem: "Add exactly one uniquely named test" };
  return { title: remaining[0].title, count: tests.length };
}

interface Assertion { title: string; status: string; failureMessages: string[] }
interface Suite { name: string; assertionResults: Assertion[]; message: string }
// A beforeEach failure can mark a case failed without ever executing its body.
function failedInCase(rows: Assertion[], file: string, content: string, title?: string): boolean {
  const test = declarations(file, content).tests.find(t => t.title === title);
  if (!test) return false;
  return rows.some(row => row.title === title && row.status === "failed" && row.failureMessages.some(message => message.split("\n").some(frame => {
    const tail = frame.split(`${file}:`);
    const line = tail.length > 1 ? Number.parseInt(tail.at(-1)!, 10) : Number.NaN;
    return frame.trimStart().startsWith("at ") && line >= test.start && line <= test.end;
  })));
}

async function proofRun(config: NightproofConfig, nightDir: string, gap: Gap, file: string, content: string, cleanMs: number, bug?: Gap, signal?: AbortSignal) {
  const copy = await createCopy(config.target.folder, nightDir, "referee");
  try {
    const path = await sourcePath(copy, gap.file);
    if (bug) {
      const src = await readFile(path, "utf8");
      const changed = src.replace(bug.original, () => bug.replacement);
      if (!usable(src, bug) || compilationError(gap.file, changed)) return { output: "Cannot apply a compiling mutation", assertions: [] };
      await safeWriteFile(path, changed);
    }
    await safeWriteFile(join(copy, file), content);
    const report = `.nightproof-${crypto.randomUUID()}.json`;
    const run = await runTests(copy, { ...config.tests, file: `${config.tests.file} --reporter=json --outputFile=${report}` }, "file", file, { timeoutMs: testTimeLimit(cleanMs), signal });
    const json = await readOptional(join(copy, report));
    const suites: Suite[] = json ? JSON.parse(json).testResults : [];
    const suite = suites.length === 1 && suites[0].name === resolve(copy, file) ? suites[0] : undefined;
    const assertions = !run.reason && !run.compileError && suite && !suite.message ? suite.assertionResults : [];
    const output = [suite?.message, ...assertions.flatMap(t => t.failureMessages), run.reason, run.output].filter(Boolean).join("\n");
    return { run, assertions, output };
  } finally { await removeCopy(config.target.folder, nightDir, copy); }
}

async function quoteExists(config: NightproofConfig, nightDir: string, gap: Gap, quote: string) {
  const copy = await createCopy(config.target.folder, nightDir, "referee");
  try {
    const { stdout } = await promisify(execFile)("git", ["-C", copy, "ls-files", "-z", "--", "*.md", "*.mdx", "*.rst", "*.txt", "*.adoc"]);
    for (const file of [gap.file, ...stdout.split("\0").filter(Boolean)]) {
      if ((await readFile(await sourcePath(copy, file), "utf8")).includes(quote)) return true;
    }
    return false;
  } finally { await removeCopy(config.target.folder, nightDir, copy); }
}

export async function prove(config: NightproofConfig, nightDir: string, gap: Gap, pass: number, draft: Draft, earlier: Gap[], log: HuntLog, signal?: AbortSignal, revision = false): Promise<CloseEvidence> {
  const file = testName(gap.file);
  const evidence: CloseEvidence = { gapKey: gap.key, pass, testFile: file, verdict: "REJECTED", reason: "", output: "", realRuns: [], failsOnBug: false, earlierCaught: false };
  const reject = (reason: string, output = reason): CloseEvidence => ({ ...evidence, reason, output });
  const a = draft.answer;
  if (draft.problem || !a) return reject(draft.problem ?? "Invalid Writer answer");
  if (a.kind === "no-visible-difference") return { ...evidence, verdict: "could-not-tell", reason: a.reason };
  if (a.kind === "looks-like-a-bug" && a.quote.trim().replace(/\s+/g, " ").length < 20) return reject("Quote needs at least 20 characters after collapsing whitespace", a.quote);
  if (a.kind === "looks-like-a-bug") return await quoteExists(config, nightDir, gap, a.quote)
    ? { ...evidence, verdict: "might-be-a-bug", reason: a.reason, output: a.quote } : reject("Quote not found in the source or project documents", a.quote);
  if (typeof draft.test !== "string") return reject("Missing test file");
  const revised = declarations(file, draft.test);
  const previous = declarations(file, draft.before ?? "").tests;
  const sameTitles = previous.length === revised.tests.length && previous.every(t => revised.tests.filter(r => r.title === t.title).length === 1);
  const { problem, title, count } = revision
    ? { problem: revised.problem ?? (!sameTitles ? "Preserve every proven test title" : undefined),
      title: gap.evidence?.findLast(e => e.verdict === "CLOSED")?.title, count: revised.tests.length }
    : inspectTest(file, draft.before ?? "", draft.test);
  if (problem || !title) return reject(problem ?? "Missing test title");
  evidence.title = title;
  let cleanMs = 0;
  for (let i = 0; i < 3; i++) {
    const result = await proofRun(config, nightDir, gap, file, draft.test, cleanMs, undefined, signal);
    const passed = result.run?.state === "passed" && result.assertions.length === count && result.assertions.every(t => t.status === "passed") && result.assertions.some(t => t.title === title);
    evidence.realRuns.push(passed);
    if (!passed) return reject("Test did not pass on the real code", result.output);
    cleanMs = Math.max(cleanMs, result.run!.ms);
  }
  for (const bug of [gap, ...earlier]) {
    const result = await proofRun(config, nightDir, gap, file, draft.test, cleanMs, bug, signal);
    const expected = bug === gap ? title : bug.evidence?.find(e => e.verdict === "CLOSED")?.title;
    const caught = result.run?.state === "failed" && failedInCase(result.assertions, file, draft.test, expected);
    if (!caught) return reject(bug === gap ? "The new test did not fail with the bug" : `Earlier gap ${bug.key} is no longer caught`, result.output);
    if (bug === gap) { evidence.failsOnBug = true; evidence.output = result.output; }
  }
  evidence.earlierCaught = true;
  if (config.tests.types) {
    const copy = await createCopy(config.target.folder, nightDir, "referee");
    try {
      await safeWriteFile(join(copy, file), draft.test);
      const run = await runTests(copy, config.tests, "types", file, { signal });
      if (run.state === "failed") {
        const output = errorDetails(run.output).message;
        if (run.fileDiagnostic) return reject("Type check failed in the new test file", errorDetails(run.fileDiagnostic).message + "\n" + output);
        await log.append({ event: "referee.types-unrelated", workItem: gap.key, message: `Type check failed without naming ${file}; keeping the proof`, data: { output } });
      }
    } finally { await removeCopy(config.target.folder, nightDir, copy); }
  }
  return { ...evidence, verdict: "CLOSED", reason: a.reason };
}

export function stateAfter(e: CloseEvidence): GapState {
  if (e.verdict === "CLOSED") return "proven";
  if (e.verdict !== "REJECTED") return e.verdict;
  return e.pass === 3 ? "gave-up" : "not-reached";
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
