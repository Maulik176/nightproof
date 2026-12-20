import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { checkProject } from "../src/check.ts";
import { initProject } from "../src/init.ts";
import { checkBugs, inspectTest, prove } from "../src/agents/referee.ts";
import { testName } from "../src/agents/writer.ts";
import { parseBugs } from "../src/agents/breaker.ts";
import { projectFixture } from "./project-fixture.ts";
import { detectTestTool, testTool } from "../src/tests/tool.ts";

let directory: string;
afterEach(async () => { vi.unstubAllEnvs(); if (directory) await rm(directory, { recursive: true, force: true }); });
async function jestFixture(options: { commonjs?: boolean; typescript?: boolean; workspace?: boolean } = {}) {
  const f = await projectFixture(options); directory = f.directory;
  const pkg = JSON.parse(await readFile(join(f.target, "package.json"), "utf8"));
  pkg.type = options.commonjs ? "commonjs" : "module";
  pkg.scripts.test = "jest --config jest.config.cjs"; pkg.devDependencies = { jest: "30.4.2" };
  await writeFile(join(f.target, "package.json"), JSON.stringify(pkg));
  await rm(join(f.target, "vitest.config.js"));
  const folder = options.workspace ? "packages/b/src" : "src", ext = options.typescript ? "ts" : "js";
  await rm(join(f.target, folder, `answer.test.${ext}`));
  const originalTest = `import { it, expect } from '@jest/globals'; import { answer } from '${options.workspace ? "@sample/a" : `./answer.${ext}`}'; it('adds one', () => expect(answer(2)).toBe(3));\n`;
  await writeFile(join(f.target, folder, `answer.test.${options.typescript ? "ts" : "mjs"}`), originalTest);
  if (options.commonjs) await writeFile(join(f.target, f.source), "exports.answer = function(value) { return value + 1; };\n");
  const config = { testMatch: ["**/*.test.{js,mjs,ts}"], transform: options.typescript ? { "^.+\\.ts$": "<rootDir>/transform.cjs" } : {},
    coverageProvider: "v8", ...(options.typescript && { extensionsToTreatAsEsm: [".ts"] }) };
  await writeFile(join(f.target, "jest.config.cjs"), `module.exports = ${JSON.stringify(config)};\n`);
  if (options.typescript) await writeFile(join(f.target, "transform.cjs"), "const ts = require('typescript');\nmodule.exports = {process(source, file) { return {code: ts.transpileModule(source, {fileName:file,compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext,sourceMap:true}}).outputText}; }};\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Jest fixture");
  f.config.tests = { tool: "jest", ...testTool("jest").commands({ config: "jest.config.cjs" }) };
  const log = { append: vi.fn(async () => {}) };
  return { ...f, log };
}

it.each([{}, { commonjs: true }, { typescript: true }, { workspace: true }])("runs Jest related tests, LCOV and Writer/Referee proof through the adapter alone: %j", async options => {
  const f = await jestFixture(options);
  vi.stubEnv("SONAR_TOKEN", "offline-test");
  const result = await checkProject(f.config, { probe: async () => ({}), client: { components: async () => [] } });
  expect(result).toMatchObject({ ok: true, proof: { tests: true, coverage: true, mutation: true } });
  const source = await readFile(join(f.target, f.source), "utf8");
  const [bug] = parseBugs(JSON.stringify({ bugs: [{ original: "value + 1", replacement: "value - 1", userSees: "The answer goes down" }] }), f.source, source, 1, 1);
  const night = join(directory, "night");
  expect((await checkBugs(f.config, night, f.source, [bug], f.log)).results[0]).toMatchObject({ state: "caught", caughtBy: "related" });
  const gap = { ...bug, key: `gap-${bug.id}`, state: "not-reached" as const, sonarIssue: null };
  const file = testName(f.source, "jest"), ext = options.typescript ? "ts" : "js";
  const test = `import { it, expect } from '@jest/globals';\nimport { answer } from './answer.${ext}';\nit('new boundary', () => expect(answer(0)).toBe(1));\n`;
  expect(inspectTest(file, "", test, "jest")).toEqual({ title: "new boundary", count: 1 });
  expect(inspectTest(file, "", test.replace("'@jest/globals'", "'vitest'"), "jest").problem).toContain("@jest/globals");
  const evidence = await prove(f.config, night, gap, 1, { model: "fixture", test, answer: { kind: "test", reason: "Checks the boundary", quote: "" } }, [], f.log);
  expect(evidence).toMatchObject({ verdict: "CLOSED", realRuns: [true, true, true], failsOnBug: true });
  const settings = join(directory, "jest-settings.json");
  await initProject(f.target, settings, { ask: async () => "sample", check: async () => result });
  expect(JSON.parse(await readFile(settings, "utf8")).tests).toMatchObject({ tool: "jest", config: "jest.config.cjs" });
}, 30_000);

it("asks which installed runner to use only when its root script is ambiguous", async () => {
  const f = await jestFixture();
  const pkg = JSON.parse(await readFile(join(f.target, "package.json"), "utf8"));
  pkg.devDependencies.vitest = "5.1.2"; pkg.scripts.test = "npm run tests";
  await writeFile(join(f.target, "package.json"), JSON.stringify(pkg));
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Two runners");
  const ask = vi.fn(async (field: string) => field === "tests.tool" ? "jest" : "sample");
  await initProject(f.target, join(directory, "settings.json"), { ask, check: async () => ({ ok: true, problems: [], proof: { tests: true, coverage: true, mutation: true }, ready: { tirion: true, github: true, sonarqube: true } }) });
  expect(ask.mock.calls[0][0]).toBe("tests.tool");
});
it("does not accept a Jest hook failure as the new test detecting the bug", async () => {
  const f = await jestFixture();
  const [bug] = parseBugs(JSON.stringify({ bugs: [{ original: "value + 1", replacement: "value - 1", userSees: "The answer goes down" }] }), f.source, await readFile(join(f.target, f.source), "utf8"), 1, 1);
  const gap = { ...bug, key: `gap-${bug.id}`, state: "not-reached" as const, sonarIssue: null };
  const test = "import { it, expect, beforeEach } from '@jest/globals';\nimport { answer } from './answer.js';\nbeforeEach(() => expect(answer(0)).toBe(1));\nit('new boundary', () => expect(true).toBe(true));\n";
  expect(await prove(f.config, join(directory, "night"), gap, 1, { model: "fixture", test, answer: { kind: "test", reason: "A hook is not proof", quote: "" } }, [], f.log)).toMatchObject({ verdict: "REJECTED", reason: "The new test did not fail with the bug" });
}, 30_000);

it("detects tools, explicit or default configuration and discovery projects without agent knowledge", () => {
  expect(detectTestTool([{ devDependencies: { vitest: "5" } }], [])).toBe("vitest");
  expect(detectTestTool([{}], ["vitest.config.ts"])).toBe("vitest");
  expect(detectTestTool([{ scripts: { test: "mocha" } }], [])).toBeUndefined();
  const tool = testTool();
  expect(tool.configuration(["vitest.config.ts", "custom.ts"], { test: "vitest run --config 'custom.ts'" })).toBe("custom.ts");
  expect(tool.configuration(["vitest.config.ts"], {})).toBe("vitest.config.ts");
  expect(tool.configuration([], {})).toBeUndefined();
  expect(tool.discoveryCommand({ config: "vitest.config.ts" }, "projects.json")).toContain('list --filesOnly --json=projects.json --config "vitest.config.ts"');
  expect(tool.readProjects('[{"file":"a.test.ts","projectName":"unit"},{"file":"b.test.ts","projectName":"web"},{"file":"c.test.ts","projectName":"unit"}]')).toEqual(["unit", "web"]);
  expect(() => tool.readProjects("{}")).toThrow("discovery");
});

it("adds Jest commands, related tests, coverage, explicit globals and normalized proof results", () => {
  const tool = testTool("jest");
  expect(tool.imports).toBe("@jest/globals");
  expect(tool.helpers).toContain("jest");
  expect(tool.extension("src/a.js")).toBe("mjs");
  expect(tool.extension("src/a.ts")).toBe("ts");
  const commands = tool.commands({ config: "jest.config.cjs" });
  expect(commands.related).toContain("--findRelatedTests {file}");
  expect(commands.file).toContain("--runTestsByPath {file}");
  expect(commands.coverage).toContain("--coverage --coverageReporters=lcov");
  expect(tool.reportCommand(commands.file, "proof.json")).toContain("--json --outputFile=proof.json");
  expect(detectTestTool([{ devDependencies: { vitest: "5", jest: "30" }, scripts: { test: "jest" } }], [])).toBe("jest");
  expect(tool.configuration(["jest.config.cjs"], {})).toBe("jest.config.cjs");
  expect(tool.discoveryCommand({}, "projects.json")).toContain("--showConfig");
  expect(tool.commands({ projects: ["unit"] }).full).toContain('--selectProjects "unit"');
  expect(tool.readProjects('{"configs":[{"rootDir":"/copy/a"},{"rootDir":"/copy/b"}],"globalConfig":{"rootDir":"/copy"}}')).toEqual(["a", "b"]);
  expect(tool.readProjects('{"configs":[{}]}')).toEqual([]);
  expect(tool.readProjects('{"configs":[{"displayName":{"name":"unit"}},{"displayName":{"name":"integration"}}]}')).toEqual(["unit", "integration"]);
  const suite = { name: "/copy/a.test.mjs", message: "formatted assertion failure", assertionResults: [{ title: "catches bug", status: "failed", failureMessages: ["at /copy/a.test.mjs:3:2"] }] };
  expect(tool.readReport(JSON.stringify({ testResults: [suite] }), "/copy", "a.test.mjs")).toMatchObject({ message: "", assertionResults: suite.assertionResults });
  expect(tool.compilationFailure("  ● Test suite failed to run\n\n    SyntaxError: Unexpected token")).toBe(true);
});

it("keeps Vitest commands, imports, helpers and result decoding in one adapter", () => {
  const tool = testTool();
  expect(tool.imports).toBe("vitest");
  expect(tool.helpers).toContain("vi");
  expect(tool.extension("src/a.js")).toBe("ts");
  expect(tool.extension("src/a.tsx")).toBe("tsx");
  const commands = tool.commands({ config: "test config.ts", projects: ["unit", "web"] });
  expect(commands.related).toBe('node_modules/.bin/vitest related {file} --run --config "test config.ts" --project "unit" --project "web"');
  expect(commands.coverage).toContain("--coverage.reporter=lcov");
  expect(tool.reportCommand(commands.file, "result.json")).toContain("--reporter=json --outputFile=result.json");
  const suite = { name: "/copy/a.test.ts", message: "", assertionResults: [{ title: "works", status: "passed", failureMessages: [] }] };
  expect(tool.readReport(JSON.stringify({ testResults: [suite] }), "/copy", "a.test.ts")).toEqual(suite);
  for (const json of [undefined, "{", "{}", "null", '{"testResults":{}}', JSON.stringify({ testResults: [suite, suite] }),
    JSON.stringify({ testResults: [{ ...suite, name: "/other/a.test.ts" }] }), JSON.stringify({ testResults: [{ ...suite, assertionResults: [{}] }] })]) {
    expect(tool.readReport(json, "/copy", "a.test.ts")).toBeUndefined();
  }
  expect(tool.compilationFailure("Failed Suites 1\nSyntaxError: Unexpected token")).toBe(true);
  expect(tool.compilationFailure("Failed Tests 1\nAssertionError: SyntaxError: Unexpected token")).toBe(false);
});
