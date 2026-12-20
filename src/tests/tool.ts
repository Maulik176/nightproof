import { relative, resolve } from "node:path";

export const supportedTestTools = ["vitest", "jest"] as const;
export type TestTool = typeof supportedTestTools[number];
export interface Assertion { title: string; status: string; failureMessages: string[] }
export interface Suite { name: string; assertionResults: Assertion[]; message: string }
export interface ToolOptions { config?: string; projects?: string[]; excludedFiles?: string[]; clean?: boolean; coverageAvailable?: boolean }
interface Manifest { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

export function detectTestTool(manifests: Manifest[], files: string[]): TestTool | undefined {
  const scripted = supportedTestTools.filter(name => new RegExp(`\\b${name}\\b`).test(manifests[0]?.scripts?.test ?? ""));
  if (scripted.length === 1) return scripted[0];
  const candidates = testToolCandidates(manifests, files);
  return candidates.length === 1 ? candidates[0] : undefined;
}
export function testToolCandidates(manifests: Manifest[], files: string[]): TestTool[] {
  return supportedTestTools.filter(name => manifests.some(pkg => pkg.dependencies?.[name] || pkg.devDependencies?.[name])
    || files.some(file => file.startsWith(`${name}.config.`)));
}
const flagsFor = (options: ToolOptions, jest = false) => (options.config ? ` --config ${JSON.stringify(options.config)}` : "")
  + (options.projects ?? []).map(name => ` ${jest ? "--selectProjects" : "--project"} ${JSON.stringify(name)}`).join("")
  + (options.excludedFiles ?? []).map(file => jest
    ? ` --testPathIgnorePatterns ${JSON.stringify(file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))}`
    : ` --exclude ${JSON.stringify(file)}`).join("");

function projects(json: string, jest: boolean): string[] {
  const value = JSON.parse(json), rows = jest ? value.configs : value;
  if (!Array.isArray(rows)) throw new Error("Invalid test discovery report");
  const names = rows.map(row => {
    if (!jest) return row.projectName;
    const name = row.displayName?.name ?? row.displayName;
    if (typeof name === "string") return name;
    return rows.length > 1 && typeof row.rootDir === "string" && typeof value.globalConfig?.rootDir === "string"
      ? relative(value.globalConfig.rootDir, row.rootDir) || "." : undefined;
  });
  return [...new Set<string>(names.filter(name => typeof name === "string" && name))];
}

/** The process runner and agents know this contract, not any runner's flags or JSON. */
export function testTool(name: TestTool = "vitest") {
  const jest = name === "jest";
  const executable = "node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand";
  return {
    name,
    title: jest ? "Jest" : "Vitest",
    imports: jest ? "@jest/globals" : "vitest",
    helpers: ["it", "test", "describe", "expect", jest ? "jest" : "vi", "beforeEach", "afterEach", "beforeAll", "afterAll"],
    // ESM .mjs gives plain JS (including CommonJS targets) explicit imports without a Babel dependency.
    extension: (file: string) => jest && !/\.[cm]?tsx?$/.test(file) ? "mjs" : file.endsWith("x") ? "tsx" : "ts",
    commands(options: ToolOptions = {}) {
      const flags = flagsFor(options, jest), base = `${jest ? executable : "node_modules/.bin/vitest run"}${flags}`;
      const noCoverage = options.clean && !jest ? " --coverage.enabled=false" : "";
      const full = base + noCoverage;
      return { full, related: jest ? `${full} --findRelatedTests {file}` : `node_modules/.bin/vitest related {file} --run${flags}${noCoverage}`,
        file: jest ? `${full} --runTestsByPath {file}` : `${full} {file}`,
        coverage: `${base} --coverage ${jest ? "--coverageReporters=lcov" : "--coverage.reporter=lcov --coverage.reportsDirectory=coverage"}` };
    },
    configuration(files: string[], scripts: Record<string, string>): string | undefined {
      const explicit = /(?:--config(?:=|\s+)|-c\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(scripts.test ?? "");
      if (explicit) return explicit[1] ?? explicit[2] ?? explicit[3];
      return files.find(file => new RegExp(`^${name}\\.config\\.[cm]?[jt]s$`).test(file))
        ?? (!jest ? files.find(file => /^vite\.config\.[cm]?[jt]s$/.test(file)) : undefined);
    },
    discoveryCommand: (options: ToolOptions, report: string) => jest
      ? `${executable} --showConfig${flagsFor(options, true)}`
      : `node_modules/.bin/vitest list --filesOnly --json=${report}${flagsFor(options)}`,
    discoveryFromOutput: jest,
    readProjects: (json: string) => projects(json, jest),
    readFiles(json: string, copy: string): string[] {
      const rows = JSON.parse(json);
      if (!Array.isArray(rows)) throw new Error("Invalid file discovery report");
      return [...new Set<string>(rows.map(row => relative(copy, resolve(copy, row.file))))];
    },
    readRunReport(json: string | undefined, copy: string): { passed: string[]; failed: string[]; diagnostic: string } | undefined {
      let rows: unknown;
      try { rows = JSON.parse(json ?? "null")?.testResults; } catch { return; }
      if (!Array.isArray(rows)) return;
      const result: { passed: string[]; failed: string[]; diagnostic: string } = { passed: [], failed: [], diagnostic: "" };
      for (const row of rows) {
        if (typeof row?.name !== "string" || !["passed", "failed"].includes(row.status)) continue;
        const file = relative(copy, resolve(copy, row.name));
        if (!file || file.startsWith("../") || file.includes("\\")) return;
        result[row.status as "passed" | "failed"].push(file);
        if (row.status === "failed") {
          const messages = Array.isArray(row.assertionResults) ? row.assertionResults.flatMap((test: Assertion) => test.failureMessages ?? []) : [];
          result.diagnostic = (result.diagnostic + (typeof row.message === "string" ? row.message : "") + messages.filter((message: unknown) => typeof message === "string").join("\n")).slice(-32_768);
        }
      }
      return result;
    },
    reportCommand: (command: string, report: string) => `${command} ${jest ? "--json" : "--reporter=json"} --outputFile=${report}`,
    readReport(json: string | undefined, copy: string, file: string): Suite | undefined {
      let suites: unknown;
      try { suites = JSON.parse(json ?? "null")?.testResults; } catch { return; }
      if (!Array.isArray(suites) || suites.length !== 1) return;
      const suite = suites[0];
      if (suite?.name !== resolve(copy, file) || typeof suite.message !== "string" || !Array.isArray(suite.assertionResults)) return;
      if (!suite.assertionResults.every((row: Assertion) => row && typeof row.title === "string"
        && typeof row.status === "string" && Array.isArray(row.failureMessages) && row.failureMessages.every(m => typeof m === "string"))) return;
      // Jest repeats assertion failures in message; only an empty suite represents a suite-level failure.
      return jest && suite.assertionResults.length ? { ...suite, message: "" } : suite;
    },
    compilationFailure(output: string) {
      if (jest) {
        const lines = output.split("\n");
        return lines.some(line => line.trimStart().startsWith("● Test suite failed to run"))
          && lines.some(line => line.trimStart().startsWith("SyntaxError:") || line.includes("Transform failed") || /TS\d{4}:/.test(line));
      }
      // Failed-suite framing plus compiler diagnostics, never assertion text.
      return /(?:^|\n)[^\n]*Failed Suites\s+\d+/.test(output)
        && /(?:^|\n)(?:Error: Transform failed with \d+ errors?:|(?:SyntaxError|RollupError): (?:Unexpected|Parse failure|Expected|Invalid))/.test(output);
    },
  };
}
