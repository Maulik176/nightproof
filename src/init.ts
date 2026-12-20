import { execFile } from "node:child_process";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { promisify } from "node:util";
import { checkProject, type CheckResult } from "./check.ts";
import { loadConfig, type NightproofConfig } from "./config.ts";
import { errorDetails } from "./errors.ts";
import { inspectProject, ProjectError, sourceFiles, withProjectCopy } from "./project.ts";
import { detectTestTool, supportedTestTools, testTool, testToolCandidates, type TestTool } from "./tests/tool.ts";
import { runTests } from "./tests/vitest.ts";
import { selectBaseline } from "./tests/baseline.ts";

export type Ask = (field: string, sentence: string) => Promise<string>;
async function prompt(field: string, sentence: string): Promise<string> {
  if (!process.stdin.isTTY) throw new ProjectError(`${field} could not be detected; run init in a terminal to provide this setting.`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return await terminal.question(`${sentence}: `); } finally { terminal.close(); }
}
export async function githubBranch(repository: string, query: (command: string, args: string[], options: { timeout: number; killSignal: "SIGKILL" }) => Promise<{ stdout: string }> = promisify(execFile)): Promise<string | undefined> {
  try {
    const { stdout } = await query("gh", ["repo", "view", repository, "--json", "defaultBranchRef"], { timeout: 10_000, killSignal: "SIGKILL" });
    const name = JSON.parse(stdout).defaultBranchRef?.name;
    return typeof name === "string" ? name : undefined;
  } catch { return; }
}
async function outputPath(path: string, target: string): Promise<string> {
  const absolute = resolve(path);
  let parent = dirname(absolute), existing: string;
  for (;;) {
    try { existing = await realpath(parent); break; }
    catch { const next = dirname(parent); if (next === parent) throw new ProjectError("The settings folder cannot be read; choose an accessible folder outside the target."); parent = next; }
  }
  const actual = resolve(existing, relative(parent, absolute));
  if (actual === target || actual.startsWith(target + sep)) throw new ProjectError("Settings must stay outside the target project; choose --config in a separate folder.");
  if (await lstat(absolute).catch(() => undefined)) throw new ProjectError("The settings file already exists; choose a new --config path instead of overwriting it.");
  return absolute;
}
const validLocal = (path: string) => !!path && !isAbsolute(path) && !path.includes("\\") && !path.split("/").includes("..") && !/[\0\r\n,]/.test(path);

/** Detect without a model; write exclusively outside the target, then run the real check. */
export async function initProject(target: string, settings = "nightproof.config.json", options: {
  ask?: Ask; check?: (config: NightproofConfig) => Promise<CheckResult>;
  githubBranch?: (repository: string) => Promise<string | undefined>;
} = {}): Promise<{ path: string; check: CheckResult }> {
  const info = await inspectProject(target), path = await outputPath(settings, info.folder), ask = options.ask ?? prompt;
  let tool = detectTestTool(info.manifests, info.files);
  if (!tool && testToolCandidates(info.manifests, info.files).length > 1) {
    const selected = await ask("tests.tool", `Test tool (${supportedTestTools.join(" or ")})`);
    if (supportedTestTools.includes(selected as TestTool)) tool = selected as TestTool;
  }
  if (!tool) throw new ProjectError(`No supported test tool was detected; configure ${supportedTestTools.join(" or ")} before running init.`);
  const missing = async (field: string, detected: string | undefined, question: string, valid: (value: string) => boolean) => {
    const value = (detected ?? await ask(field, question)).trim();
    if (!valid(value) || errorDetails(value).message !== value) throw new ProjectError(`${field} is not valid; run init again with the requested value, never a token.`);
    return value;
  };
  const manager = await missing("target.packageManager", info.manager, "Package manager (npm, pnpm or yarn)", v => ["npm", "pnpm", "yarn"].includes(v));
  const repository = await missing("target.repository", info.repository, "GitHub repository (owner/name)", v => /^[a-z\d][\w-]*\/[\w.-]+$/i.test(v) && !v.endsWith("/.."));
  const branch = await missing("target.defaultBranch", info.branch ?? await (options.githubBranch ?? githubBranch)(repository), "Default branch", v => /^[\w][\w./-]*$/.test(v) && !/\.\.|\/\/|\/$|\.lock$/.test(v));
  const adapter = testTool(tool), testConfig = adapter.configuration(info.files, info.package.scripts ?? {});
  if (testConfig && (!validLocal(testConfig) || !info.files.includes(testConfig))) throw new ProjectError("The test configuration is not a committed local file; commit it or fix the test script's config path.");
  let projects: string[], testFiles: string[] = [];
  try {
    projects = await withProjectCopy(info.folder, async copy => {
      const report = ".nightproof-projects.json";
      const commands = adapter.commands({ config: testConfig });
      const run = await runTests(copy, { ...commands, tool, full: adapter.discoveryCommand({ config: testConfig }, report) }, "full", "", { captureOutput: adapter.discoveryFromOutput });
      if (run.state !== "passed") throw new Error("Discovery failed");
      const json = adapter.discoveryFromOutput ? run.output : await readFile(join(copy, report), "utf8");
      if (tool === "vitest") testFiles = adapter.readFiles(json, copy);
      return adapter.readProjects(json);
    });
  } catch { throw new ProjectError("Test projects could not be discovered; install the target dependencies and fix the test configuration before running init."); }
  const require = createRequire(join(info.folder, "package.json"));
  const coverageAvailable = tool === "jest" || ["@vitest/coverage-v8", "@vitest/coverage-istanbul"].some(name => {
    try { require.resolve(name); return true; } catch { return false; }
  });
  const selection = await withProjectCopy(info.folder, copy => selectBaseline(copy, tool, { config: testConfig, clean: true, coverageAvailable }, projects));
  const privateTests = info.packages.filter((folder, index) => {
    const pkg = info.manifests[index + 1];
    return pkg.private === true && /(?:^|[-/])(?:tests?|fixtures?)(?:$|[-/])/.test(pkg.name ?? folder);
  });
  const sources = sourceFiles(info.files).filter(file => !privateTests.some(folder => file.startsWith(folder + "/")));
  const folders = [...new Set(sources.map(file => /^(.*?(?:src|lib|app|source))(?:\/|$)/.exec(dirname(file))?.[1] ?? dirname(file)))];
  const product = folders.filter(folder => /(?:^|\/)(?:src|lib|app|source)$/.test(folder));
  const topLevel = product.filter(folder => !folder.includes("/"));
  const roots = topLevel.length ? topLevel : product.length ? product : folders.includes(".") ? ["."] : folders;
  if (!roots.length) roots.push(await missing("target.sources", undefined, "Relative source folder", validLocal));
  const properties = await readFile(join(info.folder, "sonar-project.properties"), "utf8").catch(() => "");
  const property = (name: string) => {
    for (const line of properties.split("\n")) {
      const text = line.trim();
      if (text.startsWith("#") || text.startsWith("!")) continue;
      const equals = text.indexOf("=");
      if (equals >= 0 && text.slice(0, equals).trim() === name) return text.slice(equals + 1).trim();
    }
  };
  const projectKey = await missing("sonarqube.projectKey", property("sonar.projectKey"), "SonarQube project key (not a token)", v => /^[\w.:-]+$/.test(v));
  const organisation = await missing("sonarqube.organisation", property("sonar.organization"), "SonarQube organisation key (not a token)", v => /^[\w.-]+$/.test(v));
  const url = property("sonar.host.url") ?? "https://sonarcloud.io";
  try { const parsed = new URL(url); if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Unsafe URL"); }
  catch { throw new ProjectError("The SonarQube address is not a safe HTTP base URL; remove credentials and query parameters from sonar.host.url."); }
  const tsconfig = ["tsconfig.spec.json", "tsconfig.test.json", "tsconfig.json"].find(file => info.files.includes(file));
  const hasTypes = sources.some(file => /\.[cm]?tsx?$/.test(file));
  const hasCompiler = info.manifests.some(pkg => pkg.devDependencies?.typescript || pkg.dependencies?.typescript);
  const testFolders = [...new Set(testFiles.filter(file => !selection.excludedFiles.includes(file)).map(file =>
    /^(.*?(?:__tests__|tests?))(?:\/|$)/.exec(file)?.[1] ?? /^(.*?(?:src|lib))(?:\/|$)/.exec(file)?.[1] ?? dirname(file)))];
  const scannerTests = [...new Set([...testFolders, ...roots])].filter(folder =>
    ![...testFolders, ...roots].some(parent => parent !== folder && (parent === "." || folder.startsWith(parent + "/"))));
  const testInclusions = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"].flatMap(ext => [`**/*.test.${ext}`, `**/*.spec.${ext}`]);
  const config: NightproofConfig = {
    target: { folder: info.folder, repository, defaultBranch: branch, packageManager: manager as "npm" | "pnpm" | "yarn", sources: roots },
    tests: { tool, ...(testConfig && { config: testConfig }), ...selection, coverageAvailable, ...adapter.commands({ config: testConfig, ...selection, clean: true }),
      ...(hasTypes && hasCompiler && tsconfig && { types: `node_modules/.bin/tsc -p ${JSON.stringify(tsconfig)} --noEmit` }) },
    closingTime: "07:00", bugsPerFile: 15, maxRounds: 3, tirionTimeoutSeconds: 600,
    models: { everyday: "gpt-6.1-terra", stronger: "gpt-6.2-astra", providerProfile: "chatgpt" },
    sonarqube: { projectKey, organisation, url, ...(tsconfig && { tsconfigPath: tsconfig }),
      tests: scannerTests, testInclusions,
      exclusions: [...testInclusions, ...selection.excludedFiles] },
  };
  await mkdir(dirname(path), { recursive: true });
  await outputPath(path, info.folder);
  let file;
  try { file = await open(path, "wx", 0o600); }
  catch { throw new ProjectError("The settings file could not be created exclusively; choose an unused writable --config path outside the target."); }
  try {
    for (;;) {
      await file.truncate(0);
      await file.write(JSON.stringify(config, null, 2) + "\n", 0, "utf8");
      const check = await (options.check ?? checkProject)(await loadConfig(path));
      const excluded = [...new Set([...config.tests.excludedFiles ?? [], ...check.cleanFailures ?? []])].sort((a, b) => a.localeCompare(b, "en"));
      if (excluded.length === config.tests.excludedFiles?.length || !check.cleanFailures?.length) return { path, check };
      if (!check.testFileCount || excluded.length > check.testFileCount * 0.05) throw new ProjectError(`Stopping: ${excluded.length} of ${check.testFileCount ?? 0} test files would be left out, more than 5%; fix the clean test failures before running init.`);
      config.tests.excludedFiles = excluded;
      Object.assign(config.tests, adapter.commands({ config: testConfig, projects: config.tests.projects, excludedFiles: excluded, clean: true }));
    }
  } finally { await file.close(); }
}
