import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as targetTests from "../src/tests/vitest.ts";
import { parseBugs } from "../src/agents/breaker.ts";
import { checkBugs, createRefereeBrain, inspectTest, refereeAgent, testTimeLimit } from "../src/agents/referee.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

it("checks declarations, not strings that look like imports or tests", () => {
  const file = "price.nightproof.test.ts";
  const imports = "import { it as check, expect } from 'vitest';\n";
  const old = "check('first', () => expect(1).toBe(1));\n";
  const more = "check('second', () => expect(2).toBe(2));\n";
  const inspect = (next: string) => inspectTest(file, imports + old, next);
  expect(inspect(imports + old + more)).toEqual({ title: "second", count: 2 });
  expect(inspect(imports + more).problem).toMatch(/earlier/);
  expect(inspect(imports + old.replace("toBe(1)", "toBe(2)") + more).problem).toMatch(/earlier/);
  expect(inspect(imports + old + more + more).problem).toMatch(/exactly one/);
  expect(inspect(imports + old + "check.each([1])('second', () => {});").problem).toMatch(/directly named/);
  expect(inspect("// import { it, expect } from 'vitest'\nit('new', () => expect(1).toBe(1))").problem).toMatch(/explicitly/);
});

it.each([
  "import fs from 'fs'", "import 'node:fs/promises'", "export * from 'child_process'", "import fs = require('node:fs')",
  "require('fs/promises')", "import(`node:child_process`)", "import './index.ts?raw'", "import('./index.ts?url')",
  "import.meta.glob('./*.ts')", "import.meta['glob']('./*.ts')",
  "process.getBuiltinModule('fs').readFileSync('price.js')", "process['getBuiltinModule']('fs')",
  "import { discount as fn } from './price.js'; fn.toString()",
  "import * as price from './price.js'; price.discount['toString']()",
  "import fn from './price.js'; Function.prototype.toString.call(fn)",
])("rejects source inspection before executing the test: %s", statement => {
  const test = "import { it } from 'vitest';\nit('one', () => {});";
  expect(inspectTest("a.ts", "", `${statement};\n${test}`).problem).toMatch(/exported behaviour/);
  expect(inspectTest("a.ts", "", `// ${statement}\n${test}`).problem).toBeUndefined();
});

let directory: string;
afterEach(async () => { vi.restoreAllMocks(); if (directory) await rm(directory, { recursive: true, force: true }); });
it("rejects empty, unchanged, absent, overlapping, duplicate and wrong-file originals", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const candidates = [
    { ...suggestions[0], replacement: suggestions[0].original },
    suggestions[3],
    { ...suggestions[0], original: "amount" },
    suggestions[2], suggestions[2], suggestions[0],
  ];
  const bugs = parseBugs(JSON.stringify({ bugs: candidates }), "price.js", source, candidates.length, 1);
  bugs.unshift({ ...bugs[0], original: "", id: "empty-original" });
  bugs.at(-1)!.file = "another.js";
  const result = await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log);
  expect(result.results.map(item => item.state)).toEqual(["unusable", "unusable", "unusable", "unusable", "gap", "unusable", "unusable"]);
  expect(f.events.find(e => e.event === "bug.checked" && e.message.includes("The tests missed a bug: The discount is too big"))?.message).toContain("price.js");
  expect(f.events.filter(e => e.agent === "referee").every(e => e.message.includes("price.js"))).toBe(true);
  expect(result.results.every(item => item.ms >= 0)).toBe(true);
  expect(await readFile(join(f.target, "price.js"), "utf8")).toBe(source);
}, 20_000);
it("applies replacement dollars literally rather than as String.replace expansion", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [{ original: "amount - 1", replacement: "'$&'", userSees: "A string instead of a number" }] }), "price.js", source, 1, 1);
  // Existing tests do not cover discount; the literal replacement remains valid JS.
  expect((await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log)).results[0].state).toBe("gap");
}, 20_000);
it.each(["related", "full"] as const)("skips without verdicts if the clean %s command cannot start", async kind => {
  const f = await fixture(); directory = f.directory;
  f.config.tests[kind] = kind === "related" ? "./missing-tests {file}" : "./missing-tests";
  const result = await checkBugs(f.config, f.nightDir, "price.js", [], f.log);
  expect(result).toMatchObject({ skipped: true, results: [], cleanRuns: { [kind]: { state: "error" } } });
  expect(result.reason).toContain("cannot start");
});
it("runs both clean commands and skips when only related tests already fail", async () => {
  const f = await fixture(); directory = f.directory;
  f.config.tests.related = `${JSON.stringify(process.execPath)} -e 'process.exit(1)' {file}`;
  const result = await checkBugs(f.config, f.nightDir, "price.js", [], f.log);
  expect(result).toMatchObject({ skipped: true, results: [], cleanRuns: { related: { state: "failed" }, full: { state: "passed" } } });
});
it("uses each command's own clean timing and records an endless run as caught", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [suggestions[0]] }), "price.js", source, 1, 1);
  const run = vi.spyOn(targetTests, "runTests")
    .mockResolvedValueOnce({ state: "passed", ms: 20_000, output: "clean related" })
    .mockResolvedValueOnce({ state: "passed", ms: 10_000, output: "clean full" })
    .mockResolvedValueOnce({ state: "passed", ms: 1, output: "mutated related" })
    .mockResolvedValueOnce({ state: "failed", ms: 50_000, output: "hung", reason: "the tests never finished" });
  const result = await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log);
  expect(run.mock.calls[2][4]).toMatchObject({ timeoutMs: 100_000 });
  expect(run.mock.calls[3][4]).toMatchObject({ timeoutMs: 50_000 });
  expect(testTimeLimit(1)).toBe(30_000);
  expect(result.results[0]).toMatchObject({ state: "caught", caughtBy: "full", reason: "the tests never finished" });
  expect(f.events.at(-1)?.message).toContain("the tests never finished");
  expect(f.events.at(-1)?.message).toContain("The tests caught a bug: A customer is overcharged");
});
it("catches a real planted endless loop with the timeout reason", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [{ ...suggestions[0], replacement:
    '(() => { process.stdout.write("entered endless loop\\n"); while (true) {} })()' }] }), "price.js", source, 1, 1);
  const realRun = targetTests.runTests;
  vi.spyOn(targetTests, "runTests").mockImplementation((copy, commands, kind, file, options) => {
    // Keep the real process/group regression fast while separately asserting the production limit.
    if (options?.timeoutMs !== undefined) {
      expect(options.timeoutMs).toBeGreaterThanOrEqual(30_000);
      return realRun(copy, commands, kind, file, { ...options, timeoutMs: 1_500 });
    }
    return realRun(copy, commands, kind, file, options);
  });
  const result = await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log);
  expect(result.results[0]).toMatchObject({ state: "caught", caughtBy: "related", reason: "the tests never finished" });
  expect(result.results[0].output).toContain("entered endless loop");
}, 20_000);
it("never turns a planted-run launch error into a caught verdict", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [suggestions[0]] }), "price.js", source, 1, 1);
  vi.spyOn(targetTests, "runTests")
    .mockResolvedValueOnce({ state: "passed", ms: 1, output: "" })
    .mockResolvedValueOnce({ state: "passed", ms: 1, output: "" })
    .mockRejectedValueOnce(new targetTests.TestCommandError("Cannot start tests"));
  await expect(checkBugs(f.config, f.nightDir, "price.js", bugs, f.log)).rejects.toThrow("Cannot start tests");
  expect(f.events.some(event => event.event === "bug.checked")).toBe(false);
});
it.each([false, true])("marks a non-compiling mutation unusable (runner diagnostics: %s)", async fromRunner => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [{ ...suggestions[0], replacement: fromRunner ? "amount + 2" : ") invalid syntax (" }] }), "price.js", source, 1, 1);
  const run = vi.spyOn(targetTests, "runTests")
    .mockResolvedValueOnce({ state: "passed", ms: 1, output: "" })
    .mockResolvedValueOnce({ state: "passed", ms: 1, output: "" })
    .mockResolvedValueOnce({ state: "failed", ms: 1, output: "Transform failed", compileError: true });
  const result = await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log);
  expect(result.results[0]).toMatchObject({ state: "unusable", reason: "the changed file no longer compiles" });
  expect(run).toHaveBeenCalledTimes(fromRunner ? 3 : 2);
});
it("refuses mismatched or corrupt per-bug progress rather than reusing another hunt's verdicts", async () => {
  const f = await fixture(); directory = f.directory;
  const progressPath = join(f.nightDir, "progress.json");
  vi.spyOn(targetTests, "runTests").mockResolvedValue({ state: "passed", ms: 1, output: "" });
  await checkBugs(f.config, f.nightDir, "price.js", [], f.log, { progressPath });
  f.config.tests.full = "different-command";
  await expect(checkBugs(f.config, f.nightDir, "price.js", [], f.log, { progressPath })).rejects.toThrow("does not match");
  await writeFile(progressPath, "not JSON");
  await expect(checkBugs(f.config, f.nightDir, "price.js", [], f.log, { progressPath })).rejects.toBeInstanceOf(SyntaxError);
});
it("requires a textual predecessor handoff on its plain-code brain", async () => {
  const f = await fixture(); directory = f.directory;
  const brain = createRefereeBrain(f.config, f.nightDir, "price.js", f.log);
  expect(brain.id).toBe("plain-code");
  await expect(brain.generate({ agent: refereeAgent, messages: [], modalities: ["text"], tools: [] })).rejects.toThrow("Missing Breaker handoff");
});
