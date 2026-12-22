import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { supportedTestTools, type TestTool } from "./tests/tool.ts";
import { testVariableProblem } from "./environment.ts";

export interface NightproofConfig {
  target: { folder: string; repository: string; defaultBranch?: string; sources?: string[]; packageManager?: "npm" | "pnpm" | "yarn" };
  tests: { related: string; full: string; file: string; coverage: string; types?: string; tool?: TestTool; config?: string; projects?: string[]; coverageAvailable?: boolean; excludedFiles?: string[]; skippedProjects?: { name: string; reason: string }[]; environment?: string[] };
  report?: { sensitive?: string[] };
  closingTime: string;
  bugsPerFile: number;
  maxRounds: number;
  models: { everyday: string; stronger: string; providerProfile: string };
  tirionTimeoutSeconds: number;
  sonarqube: { projectKey: string; organisation: string; url: string; tsconfigPath?: string; tests?: string[]; testInclusions?: string[]; exclusions?: string[] };
}

/** Legacy commands retain runs/. Explicit settings get an isolated sibling state tree. */
export function projectStateRoot(config: NightproofConfig, settings?: string): string {
  if (settings === undefined) return resolve("runs");
  const identity = JSON.stringify([resolve(settings), config.target.folder, config.target.repository,
    config.sonarqube.url, config.sonarqube.projectKey]);
  const key = createHash("sha256").update(identity).digest("hex");
  return resolve(dirname(resolve(settings)), ".nightproof", key);
}

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: string[]) {
    super(`Invalid Nightproof configuration:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = [...problems];
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Relative target folders are resolved against the configuration file, not cwd. */
export async function loadConfig(path = "nightproof.config.json"): Promise<NightproofConfig> {
  const absolutePath = resolve(path);
  let text: string;
  try {
    text = await readFile(absolutePath, "utf8");
  } catch {
    throw new ConfigError([
      "nightproof.config.json: create a readable JSON file at the requested path; copy nightproof.config.example.json to get started.",
    ]);
  }

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    // Do not echo JSON parse errors: they can include secret values from the file.
    throw new ConfigError(["nightproof.config.json: fix the JSON syntax (double-quoted keys, no comments or trailing commas)."]);
  }

  const problems: string[] = [];
  if (!isObject(input)) {
    problems.push("nightproof.config.json: use a JSON object containing the fields in nightproof.config.example.json.");
  }
  const valueAt = (field: string): unknown => {
    let value = input;
    for (const part of field.split(".")) {
      value = isObject(value) ? value[part] : undefined;
    }
    return value;
  };
  const string = (field: string, fix: string): string => {
    const value = valueAt(field);
    if (typeof value !== "string" || value.trim().length === 0) {
      problems.push(`${field}: ${fix}`);
      return "";
    }
    return value.trim();
  };
  const positiveInteger = (field: string): number => {
    const value = valueAt(field);
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
      problems.push(`${field}: set a positive whole number no greater than ${Number.MAX_SAFE_INTEGER}.`);
      return 0;
    }
    return value;
  };
  const command = (field: string, needsFile: boolean): string => {
    const value = string(field, needsFile
      ? "set a non-empty test command containing {file} for the selected file."
      : "set a non-empty command that runs the whole test suite.");
    if (value && needsFile && !value.includes("{file}")) {
      problems.push(`${field}: include {file} where the selected file's path belongs.`);
    }
    return value;
  };

  const folder = string("target.folder", "set the path to an existing target project folder, relative to this config or absolute.");
  const repository = string("target.repository", "set the GitHub repository as owner/name (not a URL).");
  if (repository && (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]+$/i.test(repository)
    || [".", ".."].includes(repository.split("/")[1]))) {
    problems.push("target.repository: use owner/name, for example octocat/project, not a URL or a local path.");
  }
  const closingTime = string("closingTime", "set a local closing time in 24-hour HH:mm form, for example 07:00.");
  if (closingTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(closingTime)) {
    problems.push("closingTime: use a local 24-hour time in HH:mm form, from 00:00 to 23:59.");
  }
  const url = string("sonarqube.url", "set the SonarQube HTTP(S) base address, for example https://sonarcloud.io.");
  if (url) {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error("Not a base address");
      }
    } catch {
      problems.push("sonarqube.url: use an absolute HTTP(S) base address without credentials, query or fragment; keep tokens in SONAR_TOKEN.");
    }
  }

  const localPath = (value: unknown): value is string => typeof value === "string" && !!value.trim()
    && !value.startsWith("/") && !value.includes("\\") && !value.split("/").includes("..") && !/[\0\r\n,]/.test(value);
  const sensitive = valueAt("report.sensitive");
  if ((valueAt("report") !== undefined && !isObject(valueAt("report"))) ||
    (sensitive !== undefined && (!Array.isArray(sensitive) || !sensitive.every(localPath)))) {
    problems.push("report.sensitive: use a list of relative source folders without parent traversal.");
  }
  const defaultBranch = valueAt("target.defaultBranch");
  if (defaultBranch !== undefined && (typeof defaultBranch !== "string" || !/^[\w][\w./-]*$/.test(defaultBranch)
    || /\.\.|\/\/|\/$|\.lock$/.test(defaultBranch))) problems.push("target.defaultBranch: set a valid Git branch name, for example develop.");
  const sources = valueAt("target.sources");
  if (sources !== undefined && (!Array.isArray(sources) || !sources.length || !sources.every(localPath))) problems.push("target.sources: use a non-empty list of relative source folders without parent traversal.");
  const scope: Partial<Pick<NightproofConfig["sonarqube"], "tests" | "testInclusions" | "exclusions">> = {};
  for (const name of ["tests", "testInclusions", "exclusions"] as const) {
    const value = valueAt(`sonarqube.${name}`);
    if (value !== undefined) {
      if (!Array.isArray(value) || !value.length || !value.every(localPath)) problems.push(`sonarqube.${name}: use a non-empty list of relative paths or patterns without parent traversal.`);
      else scope[name] = value;
    }
  }
  const tsconfigPath = valueAt("sonarqube.tsconfigPath");
  if (tsconfigPath !== undefined && !localPath(tsconfigPath)) problems.push("sonarqube.tsconfigPath: use a relative tsconfig path without parent traversal, or omit it for JavaScript.");
  const manager = valueAt("target.packageManager"), testConfig = valueAt("tests.config"), projects = valueAt("tests.projects");
  if (manager !== undefined && !["npm", "pnpm", "yarn"].includes(manager as string)) problems.push("target.packageManager: use npm, pnpm or yarn.");
  if (testConfig !== undefined && !localPath(testConfig)) problems.push("tests.config: use a relative test configuration path without parent traversal.");
  if (projects !== undefined && (!Array.isArray(projects) || !projects.every(p => typeof p === "string" && p.trim()))) problems.push("tests.projects: use a list of detected project names.");
  const coverageAvailable = valueAt("tests.coverageAvailable");
  if (coverageAvailable !== undefined && typeof coverageAvailable !== "boolean") problems.push("tests.coverageAvailable: use true or false for installed coverage support.");
  const excludedFiles = valueAt("tests.excludedFiles"), skippedProjects = valueAt("tests.skippedProjects");
  if (excludedFiles !== undefined && (!Array.isArray(excludedFiles) || !excludedFiles.every(localPath))) problems.push("tests.excludedFiles: use relative test file paths without parent traversal.");
  if (skippedProjects !== undefined && (!Array.isArray(skippedProjects) || !skippedProjects.every(row => isObject(row) && typeof row.name === "string" && typeof row.reason === "string"))) problems.push("tests.skippedProjects: use project names with plain reasons.");
  // Names only: never echo an entry, since a mistaken entry can be a value.
  const environment = valueAt("tests.environment");
  const environmentProblem = environment === undefined ? undefined
    : Array.isArray(environment) ? environment.map(testVariableProblem).find(Boolean) : testVariableProblem(undefined);
  if (environmentProblem) problems.push(environmentProblem);
  const tool = valueAt("tests.tool");
  if (tool !== undefined && !supportedTestTools.includes(tool as TestTool)) problems.push(`tests.tool: use ${supportedTestTools.join(" or ")}; other test tools are not supported.`);
  const config: NightproofConfig = {
    target: { folder: resolve(dirname(absolutePath), folder), repository,
      ...(manager !== undefined && { packageManager: manager as "npm" | "pnpm" | "yarn" }),
      ...(defaultBranch !== undefined && { defaultBranch: defaultBranch as string }),
      ...(sources !== undefined && { sources: sources as string[] }) },
    tests: {
      ...(tool !== undefined && { tool: tool as TestTool }),
      ...(testConfig !== undefined && { config: testConfig as string }),
      ...(projects !== undefined && { projects: projects as string[] }),
      ...(coverageAvailable !== undefined && { coverageAvailable: coverageAvailable as boolean }),
      ...(excludedFiles !== undefined && { excludedFiles: excludedFiles as string[] }),
      ...(skippedProjects !== undefined && { skippedProjects: skippedProjects as { name: string; reason: string }[] }),
      ...(environment !== undefined && { environment: environment as string[] }),
      related: command("tests.related", true),
      full: command("tests.full", false),
      coverage: command("tests.coverage", false),
      file: command("tests.file", true),
      ...(valueAt("tests.types") !== undefined && { types: string("tests.types", "set a non-empty type-check command, or omit it.") }),
    },
    ...(sensitive !== undefined && { report: { sensitive: sensitive as string[] } }),
    closingTime,
    bugsPerFile: positiveInteger("bugsPerFile"),
    maxRounds: positiveInteger("maxRounds"),
    models: {
      everyday: string("models.everyday", "set the everyday model id, for example gpt-6.1-terra."),
      stronger: string("models.stronger", "set the stronger model id, for example gpt-6.2-astra."),
      providerProfile: string("models.providerProfile", "set a Tirion provider profile, for example chatgpt."),
    },
    tirionTimeoutSeconds: positiveInteger("tirionTimeoutSeconds"),
    sonarqube: {
      ...scope,
      projectKey: string("sonarqube.projectKey", "set the target project's SonarQube project key."),
      organisation: string("sonarqube.organisation", "set the target project's SonarQube organisation key."),
      url,
      ...(tsconfigPath !== undefined && { tsconfigPath: tsconfigPath as string }),
    },
  };
  if (folder) {
    try {
      if (!(await stat(config.target.folder)).isDirectory()) {
        problems.push("target.folder: point to a directory, not a file.");
      }
    } catch {
      problems.push("target.folder: create the target folder or correct its path and filesystem permissions.");
    }
  }
  if (problems.length) throw new ConfigError(problems);
  return config;
}
