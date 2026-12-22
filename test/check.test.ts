import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { checkProject, chooseBug } from "../src/check.ts";
import { projectFixture } from "./project-fixture.ts";
import * as targetTests from "../src/tests/vitest.ts";
import { testName } from "../src/agents/writer.ts";

let directory: string;
afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); if (directory) await rm(directory, { recursive: true, force: true }); });
const services = () => ({ probe: vi.fn(async () => ({ stdout: "ready" })), client: { components: vi.fn(async () => []) } });
it.each([
  { typescript: true }, {}, { workspace: true, manager: "pnpm" as const }, { branch: "develop" },
])("proves tests, fresh coverage and a deterministic mutation without touching the target: %j", async options => {
  const f = await projectFixture(options); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const before = await f.git("status", "--porcelain", "--untracked-files=all"), worktrees = await f.git("worktree", "list", "--porcelain");
  const source = await readFile(join(f.target, f.source), "utf8");
  const result = await checkProject(f.config, services());
  expect(result).toMatchObject({ ok: true, problems: [], proof: { tests: true, coverage: true, mutation: true }, ready: { tirion: true, github: true, sonarqube: true } });
  expect(await readFile(join(f.target, f.source), "utf8")).toBe(source);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe(before);
  expect(await f.git("worktree", "list", "--porcelain")).toBe(worktrees);
  expect(await readdir(f.target)).not.toContain("coverage");
}, 30_000);
it("runs and removes a passing Writer-location test in every configured source folder", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  await mkdir(join(f.target, "other/src"), { recursive: true });
  await writeFile(join(f.target, "other/src/another.js"), "export const another = true;\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Second source root");
  f.config.target.sources!.push("other/src");
  const files: string[] = [], actualRun = targetTests.runTests;
  vi.spyOn(targetTests, "runTests").mockImplementation(async (copy, commands, kind, file, options) => {
    if (kind === "file") {
      files.push(file);
      expect(await readFile(join(copy, file), "utf8")).toContain("import { it, expect } from 'vitest'");
      expect(commands.file).toContain("--reporter=json");
    } else {
      for (const path of files) await expect(readFile(join(copy, path))).rejects.toMatchObject({ code: "ENOENT" });
    }
    return actualRun(copy, commands, kind, file, options);
  });
  expect((await checkProject(f.config, services())).ok).toBe(true);
  expect(files).toEqual([testName(f.source), testName("other/src/another.js")]);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
}, 30_000);
it.each([false, true])("rejects a runner that ignores Writer's test even with passWithNoTests=%s, naming its include pattern", async passWithNoTests => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  await writeFile(join(f.target, "vitest.config.js"), `export default {test:{include:['src/*.test.js'],passWithNoTests:${passWithNoTests}}};\n`);
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Only existing test extensions");
  const result = await checkProject(f.config, services());
  expect(result.ok).toBe(false);
  expect(result.proof.mutation).toBe(false);
  expect(result.problems.join("\n")).toMatch(/only runs tests from other folders.*src\/\*\.test\.js.*not supported yet/i);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
});
it.each([
  { name: "empty include", output: "No test files found\ninclude:   \nexclude: **/node_modules/**\n", pattern: undefined },
  { name: "coloured include", output: "No test files found\n\u001b[33m  INCLUDE: tests/unit/**/*.test.js\u001b[0m\r\n", pattern: "tests/unit/**/*.test.js" },
  { name: "long whitespace", output: "No test files found\ninclude:" + " ".repeat(30_000) + "\nexclude: ignored\n", pattern: undefined },
])("keeps an include diagnostic on its own line: $name", async ({ output, pattern }) => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const actualRun = targetTests.runTests;
  vi.spyOn(targetTests, "runTests").mockImplementation(async (copy, commands, kind, file, options) =>
    kind === "file" ? { state: "failed", ms: 1, output } : actualRun(copy, commands, kind, file, options));
  const result = await checkProject(f.config, services());
  const diagnostic = result.problems.find(sentence => sentence.includes("only runs tests from other folders"));
  expect(result.ok).toBe(false);
  expect(diagnostic).not.toContain("exclude:");
  if (pattern) expect(diagnostic).toContain(`(include: ${pattern})`);
  else expect(diagnostic).not.toContain("(include:");
});
it.each(["missing", "wrong-file", "empty", "skipped", "failed", "suite-error"])("requires exact passing JSON test evidence, not a zero exit: %s", async mode => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const actualRun = targetTests.runTests;
  vi.spyOn(targetTests, "runTests").mockImplementation(async (copy, commands, kind, file, options) => {
    if (kind !== "file") return actualRun(copy, commands, kind, file, options);
    if (mode !== "missing") {
      const report = /--outputFile=(\S+)/.exec(commands.file)![1];
      await writeFile(join(copy, report), JSON.stringify({ testResults: [{ name: join(copy, mode === "wrong-file" ? "src/unrelated.test.ts" : file),
        status: "passed", message: mode === "suite-error" ? "setup failed" : "",
        assertionResults: mode === "empty" ? [] : [{ title: "smoke", status: ["skipped", "failed"].includes(mode) ? mode : "passed", failureMessages: [] }] }] }));
    }
    return { state: "passed", ms: 1, output: "No tests selected" };
  });
  const result = await checkProject(f.config, services());
  expect(result.ok).toBe(false);
  expect(result.proof.mutation).toBe(false);
  expect(result.problems.join("\n")).toMatch(/only runs tests from other folders.*not supported yet/i);
});
it("restores an existing colocated test after its location probe", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const file = testName(f.source), previous = "import { it } from 'vitest'; it('existing test', () => {});\n";
  await writeFile(join(f.target, file), previous);
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Existing Nightproof test");
  const actualRun = targetTests.runTests;
  let probed = false, restored = false;
  vi.spyOn(targetTests, "runTests").mockImplementation(async (copy, commands, kind, path, options) => {
    if (kind === "file") probed = true;
    if (kind === "full" && probed) { expect(await readFile(join(copy, file), "utf8")).toBe(previous); restored = true; }
    return actualRun(copy, commands, kind, path, options);
  });
  expect((await checkProject(f.config, services())).ok).toBe(true);
  expect(restored).toBe(true);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
}, 30_000);
it.each(["no-source", "file-command"])("explains an unprovable source location: %s", async mode => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  if (mode === "no-source") f.config.target.sources = ["absent"];
  else f.config.tests.file = "missing-test-runner {file}";
  const result = await checkProject(f.config, services());
  expect(result.ok).toBe(false);
  expect(result.proof.mutation).toBe(false);
  expect(result.problems.join("\n")).toContain(mode === "no-source" ? "No real source file" : "only runs tests from other folders");
});
it("still proves a planted bug when no coverage provider is installed", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  Object.assign(f.config.tests, { coverageAvailable: false });
  f.config.tests.coverage = "must-not-run-missing-coverage";
  const result = await checkProject(f.config, services());
  expect(result).toMatchObject({ ok: true, problems: [], proof: { tests: true, coverage: false, mutation: true } });
  expect((result as typeof result & { notes: string[] }).notes.join("\n")).toMatch(/coverage.*unavailable.*unknown/i);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
});
it("says plainly when generated test files would dirty the target", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  await writeFile(join(f.target, ".gitignore"), "node_modules\n");
  await f.git("add", ".gitignore"); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "No coverage ignore");
  const result = await checkProject(f.config, services());
  expect(result.ok).toBe(true);
  expect(result.notes?.join("\n")).toMatch(/generated.*coverage.*dirty.*outside/i);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
}, 30_000);
it("does not call a flaky clean failure caught even if the clean retry passes", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const runner = vi.spyOn(targetTests, "runTests").mockResolvedValueOnce({ state: "failed", ms: 1, output: "unstable clean test" });
  const result = await checkProject(f.config, services());
  expect(result.proof.mutation).toBe(false);
  expect(result.problems.join("\n")).toContain("Clean tests failed");
  expect(runner).toHaveBeenCalledTimes(2);
});
it("runs clean tests with only the allowlist and tests.environment, and names the setting when they fail", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  vi.stubEnv("NIGHTPROOF_FIXTURE_SETTING", "on");
  await writeFile(join(f.target, "src/setting.test.js"), "import { it, expect } from 'vitest'; it('needs a setting', () => expect(process.env.NIGHTPROOF_FIXTURE_SETTING).toBe('on'));\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Needs a setting");
  const missing = await checkProject(f.config, services());
  expect(missing.proof.tests).toBe(false);
  expect(missing.problems.join("\n")).toMatch(/Clean tests failed.*missing environment variable.*tests\.environment/);
  expect(missing.problems.join("\n")).not.toContain("on\n");
  f.config.tests.environment = ["NIGHTPROOF_FIXTURE_SETTING"];
  expect(await checkProject(f.config, services())).toMatchObject({ ok: true, proof: { tests: true, coverage: true, mutation: true } });
}, 30_000);
it("returns only failed clean file names and a unique file count for init recalibration", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  f.config.tests.excludedFiles = [];
  vi.spyOn(targetTests, "runTests").mockImplementationOnce(async copy => {
    await writeFile(join(copy, ".nightproof-clean.json"), JSON.stringify({ testResults: ["src/Z.test.js", "src/a.test.js"].map(name => ({ name: join(copy, name), status: "failed" })) }));
    return { state: "failed", ms: 1, output: "clean timing failure" };
  });
  const result = await checkProject(f.config, services());
  expect(result).toMatchObject({ cleanFailures: ["src/a.test.js", "src/Z.test.js"], testFileCount: 2, proof: { mutation: false } });
});
it.each([
  { coverage: false, outcome: "timeout" }, { coverage: true, outcome: "timeout" },
  { coverage: false, outcome: "miss" }, { coverage: false, outcome: "compile" },
])("bounds five $outcome mutation attempts using the original clean full time, coverage=$coverage", async ({ coverage, outcome }) => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const originals = new Map([[f.source, await readFile(join(f.target, f.source), "utf8")]]);
  for (let index = 0; index < 6; index++) {
    const file = `src/candidate-${index}.js`, source = "export const candidate = true;\n";
    originals.set(file, source); await writeFile(join(f.target, file), source);
  }
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "More than five candidates");
  f.config.tests.coverageAvailable = coverage;
  let attempts = 0;
  const limits: (number | undefined)[] = [];
  const actualRun = targetTests.runTests;
  vi.spyOn(targetTests, "runTests").mockImplementation(async (copy, commands, kind, file, options) => {
    if (kind === "file") return actualRun(copy, commands, kind, file, options);
    const changed = [];
    for (const [path, original] of originals) if (await readFile(join(copy, path), "utf8") !== original) changed.push(path);
    if (changed.length) {
      expect(changed).toHaveLength(1);
      limits.push(options?.timeoutMs);
      attempts++;
      if (outcome === "timeout") return { state: "failed", ms: 34_000, output: "hung", reason: "the tests never finished" };
      if (outcome === "compile") return { state: "failed", ms: 20_000, output: "compile error", compileError: true };
      return { state: "passed", ms: 20_000, output: "missed" };
    }
    if (commands.full === f.config.tests.coverage) {
      await mkdir(join(copy, "coverage"));
      await writeFile(join(copy, "coverage/lcov.info"), [...originals.keys()].map(path => `SF:${path}\nDA:1,1\nend_of_record\n`).join(""));
      return { state: "passed", ms: 100_000, output: "clean coverage" };
    }
    return { state: "passed", ms: 2_000, output: "clean full" };
  });
  const result = await checkProject(f.config, services());
  expect(result.ok).toBe(false);
  expect(result.proof.mutation).toBe(false);
  expect(limits).toEqual(Array(5).fill(34_000));
  expect(attempts).toBe(5);
  expect(result.problems.join("\n")).toMatch(/5 planted bugs.*(?:none|no).*caught/i);
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
});
it("chooses only a covered expression, never a string, comment or type", () => {
  expect(chooseBug("src/a.ts", "// true + 1\nexport function f() { return 2 + 1; }", new Set([2]))).toMatchObject({ line: 2 });
  expect(chooseBug("a.ts", "export type T = true;", new Set([1]))).toBeUndefined();
  expect(chooseBug("a.ts", "export const a = 'true + 1';", new Set([1]))).toBeUndefined();
  expect(chooseBug("a.ts", "export const a = true;", new Set())).toBeUndefined();
});
it.each(["baseline", "coverage", "missed", "launch", "no-mutation"])("explains a %s problem with a fix rather than a stack trace", async mode => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "");
  if (mode === "baseline") await writeFile(join(f.target, "src/answer.test.js"), "throw new Error('broken');");
  if (mode === "coverage") f.config.tests.coverage = f.config.tests.full;
  if (mode === "launch") f.config.tests.full = "missing-runner";
  if (mode === "missed") await writeFile(join(f.target, "src/answer.test.js"), "import { it, expect } from 'vitest'; import {answer} from './answer.js'; it('weak', () => expect(typeof answer(2)).toBe('number'));\n");
  if (mode === "no-mutation") await writeFile(join(f.target, "src/answer.js"), "export function answer(value) { return value; }\n");
  if (mode === "no-mutation") await writeFile(join(f.target, "src/answer.test.js"), "import { it, expect } from 'vitest'; import {answer} from './answer.js'; it('identity', () => expect(answer(2)).toBe(2));\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Case");
  const dependencies = services(); dependencies.probe.mockRejectedValue(new Error("private diagnostic"));
  const result = await checkProject(f.config, dependencies);
  expect(result.ok).toBe(false);
  expect(result.problems.length).toBeGreaterThanOrEqual(4);
  expect(result.problems.join("\n")).not.toMatch(/private diagnostic|\bat /);
  expect(result.ready).toEqual({ tirion: false, github: false, sonarqube: false });
}, 30_000);
