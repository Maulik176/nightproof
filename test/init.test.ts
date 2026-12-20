import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, matchesGlob } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { githubBranch, initProject } from "../src/init.ts";
import { checkProject } from "../src/check.ts";
import { withProjectCopy } from "../src/project.ts";
import { runTests } from "../src/tests/vitest.ts";
import { projectFixture } from "./project-fixture.ts";
import { testName } from "../src/agents/writer.ts";
import { scannerScope } from "../src/sonar/scan.ts";

// Init now executes discovery, clean projects and coverage, not just metadata.
vi.setConfig({ testTimeout: 30_000 });
let directory: string;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
const checked = { ok: true, problems: [], proof: { tests: true, coverage: true, mutation: true }, ready: { tirion: true, github: true, sonarqube: true } };
const ask = vi.fn(async (field: string) => ({ "sonarqube.projectKey": "sample-project", "sonarqube.organisation": "sample-org" }[field] ?? "unexpected"));
it.each([{ typescript: true }, {}, { workspace: true, manager: "pnpm" as const, branch: "develop" }])("detects settings, asks only missing SonarQube names, then runs check: %j", async options => {
  const f = await projectFixture(options); directory = f.directory; ask.mockClear();
  if (!options.workspace) {
    await mkdir(join(f.target, "adapters/demo/src"), { recursive: true });
    await writeFile(join(f.target, "adapters/demo/src/index.js"), "export const adapter = true;\n");
    await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Adapter support package");
  } else {
    await mkdir(join(f.target, "packages/runtime-test/src"), { recursive: true });
    await writeFile(join(f.target, "packages/runtime-test/package.json"), JSON.stringify({ name: "@sample/runtime-test", private: true }));
    await writeFile(join(f.target, "packages/runtime-test/src/index.js"), "export const helper = true;\n");
    await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Private test package");
  }
  const path = join(directory, "settings.json"), check = vi.fn(async () => checked);
  const result = await initProject(f.target, path, { ask, check });
  expect(result.check).toEqual(checked);
  const config = JSON.parse(await readFile(path, "utf8"));
  expect(config.target).toMatchObject({ folder: f.target, repository: "sample/project", packageManager: options.manager ?? "npm", defaultBranch: options.branch ?? "main" });
  expect(config.target.sources).toEqual([options.workspace ? "packages/a/src" : "src"]);
  expect(config.tests).toMatchObject({ tool: "vitest", config: "vitest.config.js", projects: [] });
  expect(Boolean(config.sonarqube.tsconfigPath)).toBe(Boolean(options.typescript));
  expect(config.tests.types).toBeUndefined();
  expect(config.sonarqube.tests).toEqual(options.workspace ? ["packages/b/src", "packages/a/src"] : ["src"]);
  expect(config.sonarqube.testInclusions).toContain("**/*.test.ts");
  expect(config.sonarqube.exclusions).toContain("**/*.test.ts");
  expect(config).toMatchObject({ bugsPerFile: 15, maxRounds: 3 });
  expect(ask.mock.calls.map(([field]) => field)).toEqual(["sonarqube.projectKey", "sonarqube.organisation"]);
  expect(check).toHaveBeenCalledWith(expect.objectContaining({ target: expect.objectContaining({ folder: f.target }) }));
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
  await expect(initProject(f.target, path, { ask, check })).rejects.toThrow("already exists");
});
it.each([
  { layout: "Vue", sources: ["packages/a/src", "packages/b/src"], tests: ["packages/a/__tests__", "packages/b/__tests__"] },
  { layout: "axios", sources: ["lib"], tests: ["tests/unit"] },
  { layout: "Hono", sources: ["src"], tests: ["src/__tests__"] },
])("indexes Writer's test in every $layout source folder as tests only, without overlapping roots", async ({ sources, tests }) => {
  const f = await projectFixture(); directory = f.directory;
  if (sources[0] !== "src") {
    await mkdir(dirname(join(f.target, sources[0])), { recursive: true });
    await rename(join(f.target, "src"), join(f.target, sources[0]));
  }
  await rm(join(f.target, sources[0], "answer.test.js"));
  for (const [index, folder] of sources.entries()) {
    await mkdir(join(f.target, folder), { recursive: true });
    await mkdir(join(f.target, tests[index]), { recursive: true });
    await writeFile(join(f.target, folder, "answer.js"), "export const answer = true;\n");
    await writeFile(join(f.target, tests[index], "answer.test.js"), "import { it } from 'vitest'; it('passes', () => {});\n");
  }
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Product and test layouts");
  const path = join(directory, "settings.json");
  await initProject(f.target, path, { ask, check: async () => checked });
  const config = JSON.parse(await readFile(path, "utf8"));
  expect(config.target.sources).toEqual(sources);
  const scope = Object.fromEntries((await scannerScope(config, f.target)).map(arg => arg.slice(2).split("=")));
  const roots: string[] = scope["sonar.tests"].split(",");
  const contains = (root: string, file: string) => root === "." || file.startsWith(root + "/");
  for (const root of roots) expect(roots.filter(other => contains(other, root))).toEqual([]);
  expect(new Set(roots).size).toBe(roots.length);
  for (const folder of sources) {
    const file = testName(`${folder}/answer.js`, config.tests.tool);
    expect(roots.some(root => contains(root, file))).toBe(true);
    expect(scope["sonar.test.inclusions"].split(",").some((pattern: string) => matchesGlob(file, pattern))).toBe(true);
    const sourceScope = scope["sonar.sources"].split(",").some((root: string) => contains(root, file))
      && !scope["sonar.exclusions"].split(",").some((pattern: string) => matchesGlob(file, pattern));
    expect(sourceScope).toBe(false);
  }
  const properties = "sonar.sources=own-source\nsonar.tests=own-tests\n";
  await writeFile(join(f.target, "sonar-project.properties"), properties);
  expect(await scannerScope(config, f.target)).toEqual([]);
  expect(await readFile(join(f.target, "sonar-project.properties"), "utf8")).toBe(properties);
});
it("detects named test projects and SonarQube properties without asking for secrets", async () => {
  const f = await projectFixture(); directory = f.directory;
  await writeFile(join(f.target, "vitest.config.js"), "export default {test:{projects:[{test:{name:'unit',include:['src/*.test.js']}}]}};");
  await writeFile(join(f.target, "sonar-project.properties"), "  # sonar.projectKey=ignored\r\n! sonar.organization=ignored\nno equals here\n  sonar.projectKey = found  \r\n\tsonar.organization=found-org\t\nsonar.host.url=https://sonarcloud.io\nsonar.token=never-copy-this\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Configuration");
  const prompt = vi.fn(async () => "must not ask"), path = join(directory, "settings.json");
  await initProject(f.target, path, { ask: prompt, check: async () => checked });
  const text = await readFile(path, "utf8"), config = JSON.parse(text);
  expect(prompt).not.toHaveBeenCalled();
  expect(config.tests.projects).toEqual(["unit"]);
  expect(config.sonarqube).toMatchObject({ projectKey: "found", organisation: "found-org" });
  expect(text).not.toContain("never-copy-this");
});
it("keeps runnable projects and excludes only failed clean files from every command", async () => {
  const f = await projectFixture(); directory = f.directory;
  await mkdir(join(f.target, "browser"));
  await writeFile(join(f.target, "browser/browser.test.js"), "throw new Error('Browser executable does not exist');");
  for (let index = 0; index < 20; index++) await writeFile(join(f.target, `src/ok-${index}.test.js`), "import {it} from 'vitest'; it('passes', () => {});\n");
  await writeFile(join(f.target, "src/unbuilt.test.js"), "import './missing-built-package.js';");
  await writeFile(join(f.target, "vitest.config.js"), "export default {test:{projects:[{test:{name:'unit',include:['src/*.test.js'],exclude:['**/unused/**']}},{test:{name:'browser',include:['browser/*.test.js']}}]}};");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Mixed projects");
  const path = join(directory, "settings.json");
  await initProject(f.target, path, { ask, check: async () => checked });
  const config = JSON.parse(await readFile(path, "utf8"));
  expect(config.tests.projects).toEqual(["unit"]);
  expect(config.tests.excludedFiles).toEqual(["src/unbuilt.test.js"]);
  expect(config.tests.skippedProjects).toEqual([{ name: "browser", reason: expect.stringMatching(/could not run.*clean/i) }]);
  for (const kind of ["full", "related", "file", "coverage"]) {
    expect(config.tests[kind]).toContain('--project "unit"');
    expect(config.tests[kind]).toContain('--exclude "src/unbuilt.test.js"');
    expect(config.tests[kind]).not.toContain('--project "browser"');
  }
  await withProjectCopy(f.target, async copy => {
    expect((await runTests(copy, config.tests, "full", "")).state).toBe("passed");
  });
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
}, 30_000);
it("stops rather than dropping more than five percent of clean test files", async () => {
  const f = await projectFixture(); directory = f.directory;
  await writeFile(join(f.target, "src/unbuilt.test.js"), "import './missing-built-package.js';");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Too many failures");
  const path = join(directory, "settings.json");
  await expect(initProject(f.target, path, { ask, check: async () => checked })).rejects.toThrow(/more than 5%/);
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
});
it("updates its own new settings if the final check finds another clean-only failure", async () => {
  const f = await projectFixture(); directory = f.directory;
  const path = join(directory, "settings.json");
  const check = vi.fn().mockResolvedValueOnce({ ...checked, ok: false, cleanFailures: ["src/Z.test.js", "src/a.test.js"], testFileCount: 41,
    proof: { tests: true, coverage: false, mutation: false } }).mockResolvedValueOnce(checked);
  const result = await initProject(f.target, path, { ask, check });
  expect(result.check).toEqual(checked);
  const config = JSON.parse(await readFile(path, "utf8"));
  expect(config.tests.excludedFiles).toEqual(["src/a.test.js", "src/Z.test.js"]);
  for (const kind of ["full", "related", "file", "coverage"]) {
    expect(config.tests[kind]).toContain('--exclude "src/a.test.js"');
    expect(config.tests[kind]).toContain('--exclude "src/Z.test.js"');
  }
  expect(check).toHaveBeenCalledTimes(2);
});
it("keeps the five-percent limit when a later smoke check finds new clean failures", async () => {
  const f = await projectFixture(); directory = f.directory;
  const path = join(directory, "settings.json");
  await expect(initProject(f.target, path, { ask, check: async () => ({ ...checked, ok: false,
    cleanFailures: ["src/flaky.test.js"], testFileCount: 1 }) })).rejects.toThrow("more than 5%");
  expect(JSON.parse(await readFile(path, "utf8")).tests.excludedFiles).toEqual([]);
});
it("reads safe GitHub default-branch metadata and handles unavailable or malformed replies", async () => {
  const query = vi.fn(async () => ({ stdout: '{"defaultBranchRef":{"name":"trunk"}}' }));
  expect(await githubBranch("sample/project", query)).toBe("trunk");
  expect(query).toHaveBeenCalledWith("gh", ["repo", "view", "sample/project", "--json", "defaultBranchRef"], expect.objectContaining({ timeout: 10_000 }));
  for (const stdout of ["{", "null", "{}", '{"defaultBranchRef":{"name":3}}']) {
    query.mockResolvedValueOnce({ stdout }); expect(await githubBranch("sample/project", query)).toBeUndefined();
  }
  query.mockRejectedValueOnce(new Error("offline")); expect(await githubBranch("sample/project", query)).toBeUndefined();
});
it.each(["discovery", "config-path", "sonar-url", "secret", "noninteractive"])("gives a safe fix and writes no settings for %s", async kind => {
  const f = await projectFixture(); directory = f.directory;
  if (kind === "discovery") await writeFile(join(f.target, "vitest.config.js"), "throw new Error('broken config');");
  if (kind === "config-path") {
    const pkg = JSON.parse(await readFile(join(f.target, "package.json"), "utf8")); pkg.scripts.test = "vitest --config ../outside.js";
    await writeFile(join(f.target, "package.json"), JSON.stringify(pkg));
  }
  if (kind === "sonar-url") await writeFile(join(f.target, "sonar-project.properties"), "sonar.host.url=https://user:secret@sonar.invalid\n");
  await f.git("add", "."); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Bad setting");
  const path = join(directory, "settings.json");
  const original = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
  try {
    await expect(initProject(f.target, path, { ...(kind !== "noninteractive" && { ask: kind === "secret" ? async () => "sqp_not-a-project" : ask }), check: async () => checked })).rejects.toThrow(/; .+\.$/);
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
  } finally { if (original) Object.defineProperty(process.stdin, "isTTY", original); else Reflect.deleteProperty(process.stdin, "isTTY"); }
});
it("runs the real smoke check at the end and keeps settings when a service is not ready", async () => {
  const f = await projectFixture(); directory = f.directory;
  const path = join(directory, "settings.json");
  const result = await initProject(f.target, path, { ask, check: config => checkProject(config, {
    probe: async () => { throw new Error("offline service"); }, client: { components: async () => { throw new Error("offline service"); } },
  }) });
  expect(result.check).toMatchObject({ ok: false, proof: { tests: true, coverage: true, mutation: true } });
  expect(JSON.parse(await readFile(path, "utf8")).target.folder).toBe(f.target);
});
it("uses GitHub metadata only when the remote HEAD is missing and diagnoses invalid input", async () => {
  const f = await projectFixture(); directory = f.directory;
  await f.git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  const branch = vi.fn(async () => "trunk");
  const path = join(directory, "settings.json");
  await initProject(f.target, path, { ask, githubBranch: branch, check: async () => checked });
  expect(branch).toHaveBeenCalledWith("sample/project");
  expect(JSON.parse(await readFile(path, "utf8")).target.defaultBranch).toBe("trunk");
  await expect(initProject(f.target, join(directory, "invalid.json"), { ask: async () => "", githubBranch: async () => undefined })).rejects.toThrow("target.defaultBranch is not valid");
});
it("refuses direct and symlinked output inside the target before asking anything", async () => {
  const f = await projectFixture(); directory = f.directory;
  await symlink(f.target, join(directory, "alias"));
  const prompt = vi.fn(async () => "");
  for (const path of [join(f.target, "settings.json"), join(directory, "alias/new/settings.json")]) {
    await expect(initProject(f.target, path, { ask: prompt, check: async () => checked })).rejects.toThrow("outside the target");
  }
  expect(prompt).not.toHaveBeenCalled();
});
it("asks for genuinely missing metadata and normalizes unsupported tools", async () => {
  const f = await projectFixture(); directory = f.directory;
  await f.git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD"); await f.git("remote", "remove", "origin");
  const pkg = JSON.parse(await readFile(join(f.target, "package.json"), "utf8")); delete pkg.packageManager;
  await writeFile(join(f.target, "package.json"), JSON.stringify(pkg)); await f.git("add", ".");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "No metadata");
  const fields: string[] = [];
  await initProject(f.target, join(directory, "settings.json"), { ask: async field => { fields.push(field); return { "target.packageManager": "npm", "target.repository": "sample/project", "target.defaultBranch": "develop", "sonarqube.projectKey": "sample", "sonarqube.organisation": "org" }[field] ?? "unexpected"; }, check: async () => checked, githubBranch: async () => undefined });
  expect(fields).toContain("target.defaultBranch"); expect(fields).toContain("target.repository"); expect(fields).toContain("target.packageManager");
  await rm(join(f.target, "vitest.config.js")); delete pkg.devDependencies; pkg.scripts.test = "mocha";
  await writeFile(join(f.target, "package.json"), JSON.stringify(pkg)); await f.git("add", ".");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Unsupported");
  await expect(initProject(f.target, join(directory, "other.json"), { ask, check: async () => checked })).rejects.toThrow(/supported test tool.*; .+\.$/);
});
