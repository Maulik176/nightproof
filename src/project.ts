import { execFile } from "node:child_process";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { linkDependencies } from "./copies.ts";
import { cleanEnvironment } from "./environment.ts";

const execute = promisify(execFile);
export class ProjectError extends Error {}
export type PackageManager = "npm" | "pnpm" | "yarn";
export interface Package { name?: string; private?: boolean; packageManager?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
export interface Project { folder: string; files: string[]; package: Package; manifests: Package[]; packages: string[]; manager?: PackageManager; branch?: string; repository?: string }
const git = async (folder: string, ...args: string[]) => (await execute("git", ["-C", folder, ...args], {
  timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024, env: cleanEnvironment(),
})).stdout.trimEnd();

export function sourceFiles(files: string[], folders?: string[]): string[] {
  return files.filter(file => /\.[cm]?[jt]sx?$/.test(file)
    && !/(^|\/)(?:node_modules|__tests__|tests?|fixtures?|dist|build|coverage|__benchmarks__|benchmarks?|scripts?|playgrounds?|perf-measures|examples?|packages-private|sandbox)(\/|$)|\.(?:test|spec|d)\.[^.]+$|(?:^|\/)[^/]*config\.[^.]+$|(?:^|\/)(?:gulpfile|Gruntfile)\.[^.]+$/.test(file)
    && (!folders || folders.some(folder => folder === "." || file.startsWith(folder.replace(/\/$/, "") + "/"))));
}

export async function inspectProject(target: string): Promise<Project> {
  let folder: string;
  try { folder = await realpath(target); }
  catch { throw new ProjectError("The target folder cannot be read; use --target with an existing project root."); }
  let files: string[];
  try {
    if (await git(folder, "rev-parse", "--show-toplevel") !== folder) throw new Error("Not root");
    files = (await git(folder, "ls-files", "-z")).split("\0").filter(Boolean);
    await git(folder, "rev-parse", "HEAD");
  } catch { throw new ProjectError("The target is not a committed Git project root; commit the project and select its root folder."); }
  const readPackage = async (file: string): Promise<Package> => {
    try {
      const value = JSON.parse(await readFile(join(folder, file), "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Not an object");
      if (value.packageManager !== undefined && typeof value.packageManager !== "string") throw new Error("Invalid manager");
      for (const key of ["scripts", "dependencies", "devDependencies"]) {
        const group = value[key];
        if (group !== undefined && (!group || typeof group !== "object" || Array.isArray(group)
          || !Object.values(group).every(item => typeof item === "string"))) throw new Error("Invalid package metadata");
      }
      return value;
    } catch { throw new ProjectError("A package manifest cannot be read; fix package.json before trying again."); }
  };
  const pkg = await readPackage("package.json");
  const packages = files.filter(file => file !== "package.json" && file.endsWith("/package.json") && !file.includes("node_modules/")).map(dirname);
  const manifests = await Promise.all(["package.json", ...packages.map(path => `${path}/package.json`)].map(readPackage));
  if (await lstat(join(folder, ".pnp.cjs")).catch(() => undefined) || await lstat(join(folder, ".pnp.js")).catch(() => undefined)) {
    throw new ProjectError("Yarn Plug'n'Play is not supported; configure Yarn's node-modules linker and install dependencies.");
  }
  const declared = pkg.packageManager?.split("@")[0];
  if (declared && !["npm", "pnpm", "yarn"].includes(declared)) throw new ProjectError("This package manager is not supported; use npm, pnpm or Yarn with node_modules.");
  const locks = [["pnpm-lock.yaml", "pnpm"], ["pnpm-workspace.yaml", "pnpm"], ["yarn.lock", "yarn"], ["package-lock.json", "npm"]] as const;
  const detected = new Set(locks.filter(([path]) => files.includes(path)).map(([, manager]) => manager));
  const manager = declared as PackageManager | undefined ?? (detected.size === 1 ? [...detected][0] : undefined);
  let branch: string | undefined, repository: string | undefined;
  try { branch = (await git(folder, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")).replace(/^origin\//, ""); } catch { /* Ask, never assume the current feature branch is the default. */ }
  try {
    const remote = await git(folder, "remote", "get-url", "origin");
    repository = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote)?.[1];
  } catch { /* An absent remote is a missing setting, not a crash. */ }
  return { folder, files, package: pkg, manifests, packages, manager, branch, repository };
}

/** Standalone clone: even init's Git metadata and config-loader caches stay outside the target. */
export async function withProjectCopy<T>(target: string, use: (copy: string) => Promise<T>): Promise<T> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "nightproof-check-"))), copy = join(root, "project");
  try {
    await execute("git", ["clone", "--quiet", "--no-hardlinks", "--", resolve(target), copy], {
      timeout: 120_000, killSignal: "SIGKILL", env: cleanEnvironment(),
    });
    await linkDependencies(target, copy, { overlay: true });
    return await use(copy);
  } finally { await rm(root, { recursive: true, force: true }); }
}
