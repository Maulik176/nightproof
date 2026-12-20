import { resolve } from "node:path";

export const supportedTestTools = ["vitest"] as const;
export type TestTool = typeof supportedTestTools[number];
export interface Assertion { title: string; status: string; failureMessages: string[] }
export interface Suite { name: string; assertionResults: Assertion[]; message: string }
export interface ToolOptions { config?: string; projects?: string[] }
interface Manifest { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

export function detectTestTool(manifests: Manifest[], files: string[]): TestTool | undefined {
  for (const name of supportedTestTools) {
    if (manifests.some(pkg => Object.values(pkg.scripts ?? {}).some(command => new RegExp(`\\b${name}\\b`).test(command))
      || pkg.dependencies?.[name] || pkg.devDependencies?.[name]) || files.some(file => file.startsWith(`${name}.config.`))) return name;
  }
}
const flagsFor = (options: ToolOptions) => (options.config ? ` --config ${JSON.stringify(options.config)}` : "")
  + (options.projects ?? []).map(name => ` --project ${JSON.stringify(name)}`).join("");

/** The process runner and agents know this contract, not any runner's flags or JSON. */
export function testTool(_name: TestTool = "vitest") {
  return {
    name: "vitest",
    title: "Vitest",
    imports: "vitest",
    helpers: ["it", "test", "describe", "expect", "vi", "beforeEach", "afterEach", "beforeAll", "afterAll"],
    extension: (file: string) => file.endsWith("x") ? "tsx" : "ts",
    commands(options: ToolOptions = {}) {
      const flags = flagsFor(options);
      const full = `node_modules/.bin/vitest run${flags}`;
      return { full, related: `node_modules/.bin/vitest related {file} --run${flags}`,
        file: `${full} {file}`, coverage: `${full} --coverage --coverage.reporter=lcov` };
    },
    configuration(files: string[], scripts: Record<string, string>): string | undefined {
      const explicit = /(?:--config(?:=|\s+)|-c\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(scripts.test ?? "");
      if (explicit) return explicit[1] ?? explicit[2] ?? explicit[3];
      return files.find(file => /^vitest\.config\.[cm]?[jt]s$/.test(file))
        ?? files.find(file => /^vite\.config\.[cm]?[jt]s$/.test(file));
    },
    discoveryCommand: (options: ToolOptions, report: string) => `node_modules/.bin/vitest list --filesOnly --json=${report}${flagsFor(options)}`,
    readProjects(json: string): string[] {
      const rows = JSON.parse(json);
      if (!Array.isArray(rows)) throw new Error("Invalid test discovery report");
      return [...new Set<string>(rows.map(row => row.projectName).filter(name => typeof name === "string" && name))];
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
