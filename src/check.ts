import { execFile, type ExecFileOptions } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import type { NightproofConfig } from "./config.ts";
import { cleanEnvironment } from "./environment.ts";
import { inspectProject, ProjectError, sourceFiles, withProjectCopy } from "./project.ts";
import { sonarClient, type SonarClient } from "./sonar/client.ts";
import { runTests } from "./tests/vitest.ts";

export interface SmokeBug { file: string; line: number; start: number; end: number; replacement: string }
/** Deterministic syntax walk over covered executable expressions, not text or a model. */
export function chooseBug(file: string, source: string, covered: Set<number>): SmokeBug | undefined {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  let found: SmokeBug | undefined;
  const operators = new Map<ts.SyntaxKind, string>([
    [ts.SyntaxKind.PlusToken, "-"], [ts.SyntaxKind.MinusToken, "+"], [ts.SyntaxKind.AsteriskToken, "+"],
    [ts.SyntaxKind.GreaterThanToken, "<="], [ts.SyntaxKind.GreaterThanEqualsToken, "<"],
    [ts.SyntaxKind.LessThanToken, ">="], [ts.SyntaxKind.LessThanEqualsToken, ">"],
    [ts.SyntaxKind.EqualsEqualsEqualsToken, "!=="], [ts.SyntaxKind.ExclamationEqualsEqualsToken, "==="],
  ]);
  function visit(node: ts.Node) {
    if (found || ts.isTypeNode(node)) return;
    const candidate = ts.isBinaryExpression(node) && operators.has(node.operatorToken.kind) ? node.operatorToken
      : node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword ? node : undefined;
    if (candidate) {
      const start = candidate.getStart(tree), line = tree.getLineAndCharacterOfPosition(start).line + 1;
      if (covered.has(line)) found = { file, line, start, end: candidate.end,
        replacement: operators.get(candidate.kind) ?? (candidate.kind === ts.SyntaxKind.TrueKeyword ? "false" : "true") };
    }
    if (!found) ts.forEachChild(node, visit);
  }
  visit(tree);
  return found;
}

type Probe = (command: string, args: string[], options: ExecFileOptions) => Promise<unknown>;
export interface CheckResult { ok: boolean; problems: string[]; proof: { tests: boolean; coverage: boolean; mutation: boolean }; ready: { tirion: boolean; github: boolean; sonarqube: boolean } }

/** Never calls a model or installs anything; all test work happens in a disposable clone. */
export async function checkProject(config: NightproofConfig, options: { probe?: Probe; client?: Pick<SonarClient, "components"> } = {}): Promise<CheckResult> {
  const result: CheckResult = { ok: false, problems: [], proof: { tests: false, coverage: false, mutation: false }, ready: { tirion: false, github: false, sonarqube: false } };
  const problem = (sentence: string) => { result.problems.push(sentence); };
  try {
    const info = await inspectProject(config.target.folder);
    await withProjectCopy(info.folder, async copy => {
      let run = await runTests(copy, config.tests, "full", "");
      if (run.state !== "passed") { problem("Clean tests failed or timed out; fix the target's tests or tests.full before starting a night."); return; }
      result.proof.tests = true;
      const coveragePath = join(copy, "coverage/lcov.info");
      await rm(coveragePath, { force: true });
      run = await runTests(copy, { ...config.tests, full: config.tests.coverage }, "full", "");
      const coverage = await readFile(coveragePath, "utf8").catch(() => "");
      if (run.state !== "passed" || !/^SF:.+/m.test(coverage) || !/^DA:\d+,\d+/m.test(coverage) || !/^end_of_record$/m.test(coverage)) {
        problem("Fresh LCOV coverage was not produced; install the runner's coverage provider and make tests.coverage write coverage/lcov.info."); return;
      }
      result.proof.coverage = true;
      const hits = new Map<string, Set<number>>();
      for (const record of coverage.split("end_of_record")) {
        const path = /^SF:(.+)$/m.exec(record)?.[1]?.trim();
        if (!path) continue;
        const file = path.startsWith("/") ? relative(copy, path) : path.replace(/^\.\//, "");
        hits.set(file, new Set([...record.matchAll(/^DA:(\d+),(\d+)/gm)].filter(m => Number(m[2]) > 0).map(m => Number(m[1]))));
      }
      for (const file of sourceFiles(info.files, config.target.sources).sort((a, b) => a.localeCompare(b, "en"))) {
        const path = join(copy, file), source = await readFile(path, "utf8"), bug = chooseBug(file, source, hits.get(file) ?? new Set());
        if (!bug) continue;
        await writeFile(path, source.slice(0, bug.start) + bug.replacement + source.slice(bug.end));
        run = await runTests(copy, config.tests, "full", "", { timeoutMs: Math.max(30_000, run.ms * 5) });
        result.proof.mutation = run.state === "failed" && !run.compileError && !run.reason;
        if (!result.proof.mutation) problem("The tests missed the simple planted bug; add a behaviour assertion in the selected source folders and run check again.");
        return;
      }
      problem("No covered simple expression can be planted with a bug; set target.sources to tested code with arithmetic, comparisons or boolean values.");
    });
  } catch (error) {
    problem(error instanceof ProjectError ? error.message : "The local project check could not run; use a committed Git package root with installed dependencies and working test commands.");
  }
  const probe = options.probe ?? promisify(execFile);
  const commandOptions = { timeout: 30_000, killSignal: "SIGKILL" as const };
  try { await probe("tirion", ["--version"], { ...commandOptions, env: cleanEnvironment() }); result.ready.tirion = true; }
  catch { problem("Tirion is not ready; install Tirion and verify tirion --version and the configured provider profile."); }
  try {
    await probe("gh", ["auth", "status"], commandOptions);
    await probe("gh", ["repo", "view", config.target.repository, "--json", "nameWithOwner"], commandOptions);
    result.ready.github = true;
  } catch { problem("GitHub is not ready; run gh auth login and grant access to target.repository."); }
  try {
    if (!process.env.SONAR_TOKEN) throw new Error("Missing token");
    await (options.client ?? sonarClient(config.sonarqube, { branch: config.target.defaultBranch })).components();
    result.ready.sonarqube = true;
  } catch { problem("SonarQube is not ready; set SONAR_TOKEN in the environment and verify the configured project, organisation and access."); }
  result.ok = result.problems.length === 0;
  return result;
}
