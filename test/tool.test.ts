import { expect, it } from "vitest";
import { detectTestTool, testTool } from "../src/tests/tool.ts";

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
