import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { NightproofConfig } from "../src/config.ts";
import type { LogInput } from "../src/log.ts";

export async function fixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "nightproof-hunt-")));
  const target = join(directory, "target");
  await cp(new URL("./fixtures/project/", import.meta.url), target, { recursive: true });
  const git = async (...args: string[]) => promisify(execFile)("git", ["-C", target, ...args]);
  await git("init", "--quiet");
  await git("add", ".");
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Fixture");
  await symlink(new URL("../node_modules", import.meta.url), join(target, "node_modules"), "dir");
  const nightDir = join(directory, "night");
  await mkdir(nightDir);
  const events: LogInput[] = [];
  const log = { async append(event: LogInput) { events.push(event); } };
  const config: NightproofConfig = {
    target: { folder: target, repository: "example/fixture" },
    tests: { related: "node_modules/.bin/vitest related {file} --run", full: "node_modules/.bin/vitest run", coverage: "node_modules/.bin/vitest run --coverage", file: "node_modules/.bin/vitest run {file}" },
    closingTime: "06:30", bugsPerFile: 4, maxRounds: 3,
    models: { everyday: "fake", stronger: "fake", providerProfile: "fake" }, tirionTimeoutSeconds: 10,
    sonarqube: { projectKey: "fixture", organisation: "example", url: "https://sonarcloud.io", tsconfigPath: "tsconfig.spec.json" },
  };
  return { directory, target, nightDir, config, git, events, log };
}
export const suggestions = [
  { original: "amount + 1", replacement: "amount + 2", userSees: "A customer is overcharged" },
  { original: "amount * 2", replacement: "amount * 3", userSees: "The total is too high" },
  { original: "amount - 1", replacement: "amount - 2", userSees: "The discount is too big" },
  { original: "not in this source", replacement: "anything", userSees: "Cannot apply" },
];
