import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fixture } from "./hunt-fixture.ts";

export const identity = { GIT_AUTHOR_NAME: "Test", GIT_COMMITTER_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_EMAIL: "test@example.invalid" };
/** The plug test and demo share the same external-tool substitutes and local remote. */
export async function offlineShiftFixture(name: string, bugs = 1, tirionTimeoutSeconds = 10) {
  const f = await fixture(), fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
  const dir = join(f.directory, "runs", name), bins = join(f.directory, "bin"), plan = join(f.directory, "plan.json");
  await mkdir(dir, { recursive: true }); await mkdir(bins);
  for (const file of ["shift-tools.mjs", "schema.mjs", "publish-tools.mjs"]) await copyFile(join(fixtures, file), join(bins, file));
  await chmod(join(bins, "shift-tools.mjs"), 0o700);
  for (const file of ["tirion", "gh", "caffeinate", "systemd-inhibit", ...(name === "demo" ? [] : ["pmset"])]) await symlink("shift-tools.mjs", join(bins, file));
  await writeFile(join(f.target, ".gitignore"), "node_modules\ncoverage/\n.scannerwork/\n");
  await writeFile(join(f.target, "vitest.config.js"), "export default {test:{include:['*.test.{js,ts}'],maxWorkers:1}};");
  await f.git("add", ".gitignore", "vitest.config.js");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Prepare sample");
  await f.git("branch", "-M", "main");
  const remote = join(f.directory, "origin.git");
  await promisify(execFile)("git", ["init", "--bare", "--quiet", remote]);
  await f.git("remote", "add", "origin", remote);
  f.config.maxRounds = 1; f.config.bugsPerFile = bugs; f.config.tirionTimeoutSeconds = tirionTimeoutSeconds; f.config.tests.coverage += " --coverage.reporter=lcov";
  // The demo's private synthetic home must never reach the judge's Tirion storage.
  await mkdir(join(f.directory, "tirion-home"));
  await writeFile(join(f.directory, "nightproof.config.json"), JSON.stringify(f.config));
  await writeFile(plan, JSON.stringify({ verdicts: ["OK"], gh: [], scans: [], api: [], tags: {}, comments: {} }));
  return { ...f, dir, bins, plan, fixtures, remote };
}
