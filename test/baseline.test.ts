import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { selectBaseline } from "../src/tests/baseline.ts";
import { runTests } from "../src/tests/vitest.ts";

vi.mock("../src/tests/vitest.ts", () => ({ runTests: vi.fn() }));
let copy: string;
beforeEach(async () => { copy = await mkdtemp(join(tmpdir(), "nightproof-baseline-test-")); vi.mocked(runTests).mockReset(); });
afterEach(async () => { await rm(copy, { recursive: true, force: true }); });
function run(passed: string[], failed: string[], state: "passed" | "failed" = failed.length ? "failed" : "passed", output = "", message = "") {
  vi.mocked(runTests).mockImplementationOnce(async () => {
    await writeFile(join(copy, ".nightproof-baseline.json"), JSON.stringify({ testResults: [
      ...passed.map(name => ({ name: join(copy, name), status: "passed" })),
      ...failed.map(name => ({ name: join(copy, name), status: "failed", message })),
    ] }));
    return { state, ms: 1, output };
  });
}
it("remembers a clean-code failure even when the retry passes, with the five-percent boundary allowed", async () => {
  const passing = Array.from({ length: 38 }, (_, n) => `src/${n}.test.ts`);
  run(passing, ["src/Z.test.ts", "src/a.test.ts"]); run([...passing, "src/Z.test.ts", "src/a.test.ts"], []);
  expect(await selectBaseline(copy, "vitest", {}, ["unit"])).toEqual({ projects: ["unit"], excludedFiles: ["src/a.test.ts", "src/Z.test.ts"], skippedProjects: [] });
  expect(runTests).toHaveBeenCalledTimes(2);
});
it("retries unavailable projects once, keeps a passing project and refuses an entirely unavailable selection", async () => {
  run([], [], "failed"); run([], [], "failed"); run(["src/ok.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", {}, ["browser", "unit"]);
  expect(result.projects).toEqual(["unit"]); expect(result.skippedProjects[0].reason).toContain("clean code after one retry");
  run([], [], "failed"); run([], [], "failed");
  await expect(selectBaseline(copy, "vitest", {}, ["browser"])).rejects.toThrow("No test project");
  run([], [], "failed"); run([], [], "failed");
  await expect(selectBaseline(copy, "vitest", {}, [])).rejects.toThrow("Clean test files could not run");
});
it("quarantines a file that fails only with coverage, even if its retry passes", async () => {
  const passing = Array.from({ length: 20 }, (_, n) => `src/${n}.test.ts`);
  run([...passing, "src/timing.test.ts"], []);
  run(passing, ["src/timing.test.ts"]); run([...passing, "src/timing.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", { coverageAvailable: true } as Parameters<typeof selectBaseline>[2], ["unit"]);
  expect(result.excludedFiles).toEqual(["src/timing.test.ts"]);
  expect(runTests).toHaveBeenCalledTimes(3);
});
it("gives a concrete plain reason for a project whose browser is missing", async () => {
  run([], [], "failed", "browserType.launch: Executable doesn't exist");
  run([], [], "failed", "browserType.launch: Executable doesn't exist");
  run(["src/ok.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", {}, ["browser", "unit"]);
  expect(result.skippedProjects[0].reason).toContain("browser executable is not installed");
});
it("retries a failed clean coverage command even when it wrote no failing test rows", async () => {
  run(["src/ok.test.ts"], []);
  run([], [], "failed"); run(["src/ok.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", { coverageAvailable: true }, ["unit"]);
  expect(result.excludedFiles).toEqual([]);
  expect(runTests).toHaveBeenCalledTimes(3);
});
it("rejects a browser startup error even when Vitest reports passed suites and exits zero", async () => {
  run(["browser.test.ts"], [], "passed", "error during close browserType.launch: Executable doesn't exist");
  run(["browser.test.ts"], [], "passed", "error during close browserType.launch: Executable doesn't exist");
  run(["unit.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", {}, ["browser", "unit"]);
  expect(result.projects).toEqual(["unit"]);
  expect(result.skippedProjects[0].reason).toContain("browser executable is not installed");
  expect(runTests).toHaveBeenCalledTimes(3);
});
it("explains a missing build from JSON diagnostics rather than the reporter's silent stdout", async () => {
  run([], ["e2e.test.ts"], "failed", "JSON report written", "Cannot find module ./dist/product.js");
  run([], ["e2e.test.ts"], "failed", "JSON report written", "Cannot find module ./dist/product.js");
  run(["unit.test.ts"], []);
  const result = await selectBaseline(copy, "vitest", {}, ["e2e", "unit"]);
  expect(result.skippedProjects[0].reason).toContain("required package or built file is missing");
});
it("does not discard unrelated passing files and refuses more than five percent failures", async () => {
  run(["ok.test.ts"], ["bad.test.ts"]); run(["ok.test.ts"], ["bad.test.ts"]);
  await expect(selectBaseline(copy, "vitest", {}, [])).rejects.toThrow("more than 5%");
});
