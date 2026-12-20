import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { NightproofConfig } from "../src/config.ts";
import { testTool } from "../src/tests/tool.ts";

export async function projectFixture(options: { typescript?: boolean; workspace?: boolean; manager?: "npm" | "pnpm" | "yarn"; branch?: string } = {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "nightproof-project-")));
  const target = join(directory, "target"), ext = options.typescript ? "ts" : "js", manager = options.manager ?? "npm";
  await mkdir(target);
  const packageJson = { private: true, type: "module", packageManager: `${manager}@10.0.0`,
    ...(options.workspace && { workspaces: ["packages/*"] }), scripts: { test: "vitest run --config vitest.config.js" },
    devDependencies: { vitest: "5.1.2", "@vitest/coverage-v8": "5.1.2" } };
  await writeFile(join(target, "package.json"), JSON.stringify(packageJson));
  await writeFile(join(target, ".gitignore"), "node_modules/\ncoverage/\n.scannerwork/\n");
  await writeFile(join(target, "vitest.config.js"), "export default {test:{include:['**/*.test.{js,ts}']}};\n");
  if (options.typescript) await writeFile(join(target, "tsconfig.json"), '{"compilerOptions":{"noEmit":true,"allowImportingTsExtensions":true,"module":"nodenext"}}');
  if (manager === "pnpm") await writeFile(join(target, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
  const sourceFolder = options.workspace ? "packages/a/src" : "src";
  const testFolder = options.workspace ? "packages/b/src" : "src";
  for (const folder of [sourceFolder, testFolder]) await mkdir(join(target, folder), { recursive: true });
  const source = `${sourceFolder}/answer.${ext}`;
  await writeFile(join(target, source), `export function answer(value${options.typescript ? ": number" : ""}) { return value + 1; }\n`);
  await writeFile(join(target, testFolder, `answer.test.${ext}`), `import { it, expect } from 'vitest'; import { answer } from '${options.workspace ? "@sample/a" : `./answer.${ext}`}'; it('adds one', () => expect(answer(2)).toBe(3));\n`);
  if (options.workspace) {
    await writeFile(join(target, "packages/a/package.json"), JSON.stringify({ name: "@sample/a", type: "module", exports: `./src/answer.${ext}` }));
    await writeFile(join(target, "packages/b/package.json"), JSON.stringify({ name: "@sample/b", type: "module", dependencies: { "@sample/a": "workspace:*" } }));
  }
  const git = async (...args: string[]) => (await promisify(execFile)("git", ["-C", target, ...args])).stdout.trim();
  await git("init", "-q", "-b", options.branch ?? "main");
  await git("add", ".");
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Fixture");
  await git("remote", "add", "origin", "git@github.com:sample/project.git");
  await git("symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${options.branch ?? "main"}`);
  if (options.workspace) {
    await mkdir(join(target, "node_modules/@sample"), { recursive: true });
    for (const name of await readdir(resolve("node_modules"))) if (name !== "@sample") await symlink(resolve("node_modules", name), join(target, "node_modules", name));
    await symlink(join(target, "packages/a"), join(target, "node_modules/@sample/a"));
    await mkdir(join(target, "packages/b/node_modules/@sample"), { recursive: true });
    await symlink(join(target, "packages/a"), join(target, "packages/b/node_modules/@sample/a"));
  } else await symlink(resolve("node_modules"), join(target, "node_modules"));
  const config: NightproofConfig = { target: { folder: target, repository: "sample/project", defaultBranch: options.branch ?? "main", sources: [sourceFolder] },
    tests: { tool: "vitest", ...testTool().commands({ config: "vitest.config.js" }) }, closingTime: "07:00", bugsPerFile: 3, maxRounds: 1,
    models: { everyday: "fake", stronger: "fake", providerProfile: "fake" }, tirionTimeoutSeconds: 30,
    sonarqube: { projectKey: "sample", organisation: "sample", url: "https://sonar.invalid" } };
  return { directory, target, source, config, git };
}
