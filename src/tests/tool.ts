import { resolve } from "node:path";

export const supportedTestTools = ["vitest"] as const;
export type TestTool = typeof supportedTestTools[number];
export interface Assertion { title: string; status: string; failureMessages: string[] }
export interface Suite { name: string; assertionResults: Assertion[]; message: string }
export interface ToolOptions { config?: string; projects?: string[] }

/** The process runner and agents know this contract, not any runner's flags or JSON. */
export function testTool(_name: TestTool = "vitest") {
  return {
    name: "vitest",
    title: "Vitest",
    imports: "vitest",
    helpers: ["it", "test", "describe", "expect", "vi", "beforeEach", "afterEach", "beforeAll", "afterAll"],
    extension: (file: string) => file.endsWith("x") ? "tsx" : "ts",
    commands(options: ToolOptions = {}) {
      const flags = (options.config ? ` --config ${JSON.stringify(options.config)}` : "")
        + (options.projects ?? []).map(name => ` --project ${JSON.stringify(name)}`).join("");
      const full = `node_modules/.bin/vitest run${flags}`;
      return { full, related: `node_modules/.bin/vitest related {file} --run${flags}`,
        file: `${full} {file}`, coverage: `${full} --coverage --coverage.reporter=lcov` };
    },
    reportCommand: (command: string, report: string) => `${command} --reporter=json --outputFile=${report}`,
    readReport(json: string | undefined, copy: string, file: string): Suite | undefined {
      let suites: unknown;
      try { suites = JSON.parse(json ?? "null")?.testResults; } catch { return; }
      if (!Array.isArray(suites) || suites.length !== 1) return;
      const suite = suites[0];
      if (suite?.name !== resolve(copy, file) || typeof suite.message !== "string" || !Array.isArray(suite.assertionResults)) return;
      if (!suite.assertionResults.every((row: Assertion) => row && typeof row.title === "string"
        && typeof row.status === "string" && Array.isArray(row.failureMessages) && row.failureMessages.every(m => typeof m === "string"))) return;
      return suite;
    },
    compilationFailure(output: string) {
      // Failed-suite framing plus compiler diagnostics, never assertion text.
      return /(?:^|\n)[^\n]*Failed Suites\s+\d+/.test(output)
        && /(?:^|\n)(?:Error: Transform failed with \d+ errors?:|(?:SyntaxError|RollupError): (?:Unexpected|Parse failure|Expected|Invalid))/.test(output);
    },
  };
}
