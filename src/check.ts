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
import { testTool } from "./tests/tool.ts";
import { testName } from "./agents/writer.ts";

export interface SmokeBug { file: string; line: number; start: number; end: number; replacement: string }
/** Deterministic syntax walk over covered executable expressions, not text or a model. */
export function chooseBug(file: string, source: string, covered?: Set<number>): SmokeBug | undefined {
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
      if (!covered || covered.has(line)) found = { file, line, start, end: candidate.end,
        replacement: operators.get(candidate.kind) ?? (candidate.kind === ts.SyntaxKind.TrueKeyword ? "false" : "true") };
    }
    if (!found) ts.forEachChild(node, visit);
  }
  visit(tree);
  return found;
}

async function proveTestLocations(copy: string, files: string[], config: NightproofConfig): Promise<void> {
  const adapter = testTool(config.tests.tool);
  for (const folder of config.target.sources ?? ["."]) {
    const source = sourceFiles(files, [folder])[0];
    if (!source) throw new ProjectError(`No real source file was found in ${folder}; set target.sources to product code before running check.`);
    const file = testName(source, config.tests.tool), path = join(copy, file), report = ".nightproof-location.json";
    const previous = files.includes(file) ? await readFile(path, "utf8") : undefined;
    try {
      await writeFile(path, `import { it, expect } from '${adapter.imports}';\nit('Nightproof colocated test', () => expect(1).toBe(1));\n`, { flag: previous === undefined ? "wx" : "w" });
      const command = adapter.reportCommand(config.tests.file, report) + (adapter.name === "vitest" ? " --reporter=default" : "");
      const run = await runTests(copy, { ...config.tests, file: command }, "file", file).catch(() => undefined);
      const suite = adapter.readReport(await readFile(join(copy, report), "utf8").catch(() => undefined), copy, file);
      if (run?.state !== "passed" || suite?.message !== "" || !suite.assertionResults.length || suite.assertionResults.some(row => row.status !== "passed")) {
        const include = run?.output.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map(line => line.trim())
          .find(line => line.toLowerCase().startsWith("include:"))?.slice("include:".length).trim();
        throw new ProjectError(`This project only runs tests from other folders${include ? ` (include: ${include})` : ""}; Writer's colocated test ${file} did not run and pass, so it is not supported yet.`);
      }
    } finally {
      if (previous === undefined) await rm(path, { force: true }); else await writeFile(path, previous);
      await rm(join(copy, report), { force: true });
    }
  }
}

type Probe = (command: string, args: string[], options: ExecFileOptions) => Promise<unknown>;
export interface CheckResult { ok: boolean; problems: string[]; notes?: string[]; coverageUnavailable?: boolean; cleanFailures?: string[]; testFileCount?: number; proof: { tests: boolean; coverage: boolean; mutation: boolean }; ready: { tirion: boolean; github: boolean; sonarqube: boolean } }

/** Never calls a model or installs anything; all test work happens in a disposable clone. */
export async function checkProject(config: NightproofConfig, options: { probe?: Probe; client?: Pick<SonarClient, "components"> } = {}): Promise<CheckResult> {
  const result: CheckResult = { ok: false, problems: [], proof: { tests: false, coverage: false, mutation: false }, ready: { tirion: false, github: false, sonarqube: false } };
  result.notes = [];
  const problem = (sentence: string) => { result.problems.push(sentence); };
  for (const row of config.tests.skippedProjects ?? []) result.notes.push(row.reason);
  for (const file of config.tests.excludedFiles ?? []) result.notes.push(`Left out ${file} because it failed on clean code.`);
  try {
    const info = await inspectProject(config.target.folder);
    await withProjectCopy(info.folder, async copy => {
      const cleanRun = async (command: string) => {
        const report = ".nightproof-clean.json", adapter = testTool(config.tests.tool);
        const commands = { ...config.tests, full: config.tests.excludedFiles ? adapter.reportCommand(command, report) : command };
        const once = async () => {
          await rm(join(copy, report), { force: true });
          const run = await runTests(copy, commands, "full", "");
          const rows = adapter.readRunReport(await readFile(join(copy, report), "utf8").catch(() => undefined), copy);
          await rm(join(copy, report), { force: true });
          if (rows) {
            result.testFileCount = Math.max(result.testFileCount ?? 0, new Set([...rows.passed, ...rows.failed, ...config.tests.excludedFiles ?? []]).size);
            if (rows.failed.length) result.cleanFailures = [...new Set([...result.cleanFailures ?? [], ...rows.failed])].sort((a, b) => a.localeCompare(b, "en"));
          }
          return run;
        };
        const run = await once();
        if (run.state !== "passed") await once();
        return run;
      };
      let run = await cleanRun(config.tests.full);
      if (run.state !== "passed") {
        problem("Clean tests failed or timed out; run init with new settings to identify failed or unstable files before starting a night. Tests see only the basic runtime variables, so a missing environment variable can be the cause: list its name in tests.environment."); return;
      }
      result.proof.tests = true;
      const mutationTimeoutMs = run.ms * 2 + 30_000;
      await proveTestLocations(copy, info.files, config);
      const coveragePath = join(copy, "coverage/lcov.info");
      let coverage = "";
      if (config.tests.coverageAvailable === false) {
        result.coverageUnavailable = true;
        result.notes!.push("Coverage is unavailable because no coverage package is installed; uncovered lines are unknown.");
      } else {
        await rm(coveragePath, { force: true });
        run = await cleanRun(config.tests.coverage);
        if (run.state !== "passed") {
          problem("Clean coverage tests failed; run init with a new settings file to identify unstable test files before planting bugs. A missing environment variable can also be the cause: list its name in tests.environment."); return;
        }
        coverage = await readFile(coveragePath, "utf8").catch(() => "");
        if (!/^SF:.+/m.test(coverage) || !/^DA:\d+,\d+/m.test(coverage) || !/^end_of_record$/m.test(coverage)) {
          problem("Fresh LCOV coverage was not produced; install the runner's coverage provider and make tests.coverage write coverage/lcov.info."); return;
        }
        result.proof.coverage = true;
      }
      const git = promisify(execFile);
      const generated = (await git("git", ["-C", copy, "status", "--porcelain", "--untracked-files=all"], { env: cleanEnvironment() })).stdout.trim();
      const scannerIgnored = await git("git", ["-C", copy, "check-ignore", ".scannerwork/report-task.txt"], { env: cleanEnvironment() }).then(() => true, () => false);
      if (generated || !scannerIgnored) result.notes!.push(`Generated files (${generated ? "coverage or test output" : ".scannerwork/"}) would make the target dirty; scans keep coverage and scanner output outside it.`);
      const hits = new Map<string, Set<number>>();
      for (const record of coverage.split("end_of_record")) {
        const path = /^SF:(.+)$/m.exec(record)?.[1]?.trim();
        if (!path) continue;
        const file = path.startsWith("/") ? relative(copy, path) : path.replace(/^\.\//, "");
        hits.set(file, new Set([...record.matchAll(/^DA:(\d+),(\d+)/gm)].filter(m => Number(m[2]) > 0).map(m => Number(m[1]))));
      }
      let attempts = 0;
      for (const file of sourceFiles(info.files, config.target.sources).sort((a, b) => a.localeCompare(b, "en"))) {
        if (attempts === 5) break;
        const path = join(copy, file), source = await readFile(path, "utf8"), bug = chooseBug(file, source, config.tests.coverageAvailable === false ? undefined : hits.get(file) ?? new Set());
        if (!bug) continue;
        attempts++;
        await writeFile(path, source.slice(0, bug.start) + bug.replacement + source.slice(bug.end));
        run = await runTests(copy, config.tests, "full", "", { timeoutMs: mutationTimeoutMs });
        await writeFile(path, source);
        if (run.state !== "failed" || run.compileError || run.reason) continue;
        const clean = await cleanRun(config.tests.full);
        if (clean.state !== "passed") {
          problem("A test file failed again on clean code; the planted bug is not counted as caught, so run init again to identify unstable files."); return;
        }
        result.proof.mutation = true;
        result.notes!.push(`The planted bug in ${file}:${bug.line} was caught by the tests.`);
        return;
      }
      problem(attempts ? `Tried ${attempts} planted bugs (limit: 5), but none was caught without a compiler error or timeout; check the tests and product source coverage before starting a night.`
        : "No covered simple expression can be planted with a bug; set target.sources to tested code with arithmetic, comparisons or boolean values.");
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
