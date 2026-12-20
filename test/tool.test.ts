import { expect, it } from "vitest";
import { testTool } from "../src/tests/tool.ts";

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
