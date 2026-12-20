import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { checkProject, chooseBug } from "../src/check.ts";
import { projectFixture } from "./project-fixture.ts";
import * as targetTests from "../src/tests/vitest.ts";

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
});
it("does not call a flaky clean failure caught even if the clean retry passes", async () => {
  const f = await projectFixture(); directory = f.directory;
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const runner = vi.spyOn(targetTests, "runTests").mockResolvedValueOnce({ state: "failed", ms: 1, output: "unstable clean test" });
  const result = await checkProject(f.config, services());
  expect(result.proof.mutation).toBe(false);
  expect(result.problems.join("\n")).toContain("Clean tests failed");
  expect(runner).toHaveBeenCalledTimes(2);
});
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
