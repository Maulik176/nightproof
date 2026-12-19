import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { publish } from "../src/flows/publish.ts";
import { openMemory } from "../src/memory.ts";
import { sonarClient } from "../src/sonar/client.ts";
import { readGaps, saveGaps, type Gap } from "../src/sonar/gap-report.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

const run = promisify(execFile), testFile = "price.nightproof.test.ts";
const authored = "import { it, expect } from 'vitest';\nimport { discount, total } from './price.js';\nit('discount', () => expect(discount(10)).toBe(9));\nit('total', () => expect(total(10)).toBe(20));\n";
const repaired = authored.replace("discount(10)).toBe(9)", "discount(20)).toBe(19)");
const gap = (index: number, title: string): Gap => ({ ...suggestions[index], id: title, key: `gap-${title}`, file: "price.js", round: 1, line: 3,
  state: "proven", sonarIssue: `issue-${title}`, evidence: [{ gapKey: `gap-${title}`, pass: 1, verdict: "CLOSED", reason: "behaviour", output: "", title,
    realRuns: [true, true, true], failsOnBug: true, earlierCaught: true, testFile }] });
let cleanup: () => Promise<void>;
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await cleanup?.(); });
async function setup(verdicts = ["OK"], secondGap = false) {
  const f = await fixture();
  cleanup = () => rm(f.directory, { recursive: true, force: true });
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar-secret");
  vi.stubEnv("GH_TOKEN", "synthetic-gh-secret");
  for (const [key, value] of Object.entries({ GIT_AUTHOR_NAME: "Test", GIT_COMMITTER_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_EMAIL: "test@example.invalid" })) vi.stubEnv(key, value);
  await writeFile(join(f.target, ".gitignore"), "node_modules\ncoverage/\n.scannerwork/\n");
  await writeFile(join(f.target, "vitest.config.js"), "export default {test:{include:['*.test.{js,ts}']}};");
  await f.git("add", ".gitignore", "vitest.config.js");
  await f.git("commit", "--quiet", "-m", "Include Nightproof tests");
  await f.git("switch", "-C", "main");
  const bare = join(f.directory, "remote.git");
  await run("git", ["init", "--bare", "--quiet", bare]);
  await f.git("remote", "add", "origin", bare);
  await f.git("push", "origin", "main");
  const keys = [gap(2, "discount"), ...(secondGap ? [gap(1, "total")] : [])];
  await saveGaps(f.nightDir, keys);
  await mkdir(join(f.nightDir, "tests"));
  await writeFile(join(f.nightDir, "tests", testFile), authored);
  f.config.tests.coverage += " --coverage.reporter=lcov";
  const bins = join(f.directory, "bin"), tools = join(f.directory, "tools.mjs");
  await mkdir(bins);
  await copyFile(new URL("./fixtures/publish-tools.mjs", import.meta.url), tools);
  await chmod(tools, 0o700);
  for (const name of ["gh", "npx"]) await symlink(tools, join(bins, name));
  const planPath = join(f.directory, "publish-plan.json");
  await writeFile(planPath, JSON.stringify({ verdicts, gh: [], scans: [], api: [], tags: {}, comments: {} }));
  vi.stubEnv("PUBLISH_PLAN", planPath);
  vi.stubEnv("PATH", `${bins}:${process.env.PATH}`);
  const modulePath = new URL("./fixtures/publish-api.mjs", import.meta.url).href;
  const { publishFetch } = await import(modulePath);
  const client = sonarClient(f.config.sonarqube, { fetch: publishFetch(planPath) as typeof fetch });
  const memory = await openMemory(join(f.directory, "memory.sqlite"), f.log);
  cleanup = async () => { memory.close(); await rm(f.directory, { recursive: true, force: true }); };
  const command = join(f.directory, "writer.mjs");
  for (const name of ["schema.mjs", "writer.mjs"]) await copyFile(new URL(`./fixtures/${name}`, import.meta.url), join(f.directory, name));
  await chmod(command, 0o700);
  await writeFile(join(f.directory, "plan.json"), JSON.stringify({ steps: [{ files: { [testFile]: repaired } }], calls: [] }));
  const plan = async () => JSON.parse(await readFile(planPath, "utf8"));
  const update = async (values: object) => writeFile(planPath, JSON.stringify({ ...await plan(), ...values }));
  const folder = join(f.nightDir, "worktree");
  const git = async (...args: string[]) => (await run("git", ["-C", folder, ...args])).stdout.trim();
  return { ...f, file: "price.js", client, memory, command, plan, update, git, folder, bare, print: vi.fn() };
}

it("publishes one proven file, pins the scan, preserves tags and comments once", async () => {
  const f = await setup();
  expect(await publish(f)).toBe("proven");
  const head = await f.git("rev-parse", "HEAD"), plan = await f.plan();
  expect(await f.git("branch", "--show-current")).toBe("nightproof/night");
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).toContain("Nightproof-Job: publish:price.js:r1");
  expect(await f.git("show", "HEAD:price.nightproof.test.ts")).toBe(authored.trim());
  expect((await run("git", ["--git-dir", f.bare, "rev-parse", "refs/heads/nightproof/night"])).stdout.trim()).toBe(head);
  expect(plan.scans).toHaveLength(1);
  expect(plan.scans[0].args).toEqual(expect.arrayContaining([`-Dsonar.scm.revision=${head}`, "-Dsonar.qualitygate.wait=true", "-Dsonar.pullrequest.key=7", "-Dsonar.pullrequest.branch=nightproof/night", "-Dsonar.pullrequest.base=main"]));
  expect(plan.tags["issue-discount"]).toEqual(["existing", "proven"]);
  expect(plan.comments["issue-discount"][0].markdown).toContain(head);
  expect(f.print.mock.calls.map(([line]) => line.split(":")[0])).toEqual(["suite", "guard", "commit", "push", "pull request", "gate"]);
  expect(plan.gh.every((args: string[]) => args.at(-1) === "example/fixture")).toBe(true);
  expect(await publish(f)).toBe("proven");
  expect(await f.plan()).toEqual(plan);
  expect(JSON.stringify(f.events)).not.toMatch(/synthetic-(sonar|gh)-secret/);
  expect((await run("git", ["-C", f.target, "branch", "--show-current"])).stdout.trim()).toBe("main");
}, 30_000);

it.each(["OK", "ERROR"])("repairs one rejection, re-proves all gaps, then finishes with %s", async status => {
  const f = await setup(["ERROR", status], true);
  expect(await publish(f)).toBe(status === "OK" ? "proven" : "gave-up");
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(2);
  const calls = JSON.parse(await readFile(join(f.directory, "plan.json"), "utf8")).calls;
  expect(calls).toHaveLength(1);
  expect(calls[0].prompt).toContain("SonarQube gate ERROR");
  expect(calls[0].prompt).toContain("Repair the existing tests");
  expect(f.events.some(e => e.event === "handoff")).toBe(true);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe(status === "OK" ? "2" : "3");
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual([status === "OK" ? "proven" : "gave-up", status === "OK" ? "proven" : "gave-up"]);
  if (status === "ERROR") expect(await f.git("diff", "--name-only", "main")).toBe("");
  else expect(plan.tags["issue-total"]).toContain("proven");
}, 60_000);

it.each(["dirty", "untracked", "committed"])("refuses a forbidden %s branch file before pushing anything", async kind => {
  const f = await setup();
  const log = { async append(event: Parameters<typeof f.log.append>[0]) {
    await f.log.append(event);
    if (event.event === "publish.suite") {
      await writeFile(join(f.folder, kind === "untracked" ? "surprise.txt" : "price.js"), "forbidden source change");
      if (kind === "committed") { await f.git("add", "price.js"); await f.git("commit", "-m", "Forbidden source change"); }
    }
  } };
  await expect(publish({ ...f, log })).rejects.toThrow(/guard refused/);
  expect((await f.plan()).gh).toEqual([]);
  expect(await f.git("ls-remote", "--heads", "origin", "refs/heads/nightproof/night")).toBe("");
  expect(f.events.some(e => e.message.includes(`refused forbidden files: ${kind === "untracked" ? "surprise.txt" : "price.js"}`))).toBe(true);
}, 30_000);

it.each(["commit", "push", "scan", "gate"])("survives SIGKILL after %s without repeating completed work", async step => {
  const f = await setup();
  const input = join(f.directory, "worker.json");
  await writeFile(input, JSON.stringify({ config: f.config, nightDir: f.nightDir, file: f.file }));
  const worker = fileURLToPath(new URL("./fixtures/publish-worker.mjs", import.meta.url));
  if (step === "scan") await f.update({ killScan: true });
  await expect(run(process.execPath, [worker, input, `publish.${step}`])).rejects.toMatchObject({ signal: "SIGKILL" });
  if (step === "commit") {
    // Also exercise the real commit existing before its local head receipt was saved.
    const path = join(f.nightDir, "publish", createHash("sha256").update(f.file).digest("hex").slice(0, 16), "r1", "progress.json");
    const state = JSON.parse(await readFile(path, "utf8"));
    delete state.versions[0].head;
    await writeFile(path, JSON.stringify(state));
  }
  await run(process.execPath, [worker, input]);
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(1);
  expect(plan.gh.filter((args: string[]) => args[1] === "create")).toHaveLength(1);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("1");
  expect(plan.comments["issue-discount"]).toHaveLength(1);
  const events = (await readFile(join(f.nightDir, "worker-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  for (const name of ["suite", "guard", "commit", "push", "pull-request", "gate"]) expect(events.filter(e => e.event === `publish.${name}`)).toHaveLength(1);
  expect(await publish(f)).toBe("proven");
}, 30_000);

it.each(["gh", "scanner", "no-task", "task", "api", "json", "pending", "stale"])("keeps the commit and gaps retryable on %s failure", async fail => {
  const f = await setup();
  await f.update({ fail });
  await expect(publish(f)).rejects.toThrow();
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("1");
  expect((await readGaps(f.nightDir))[0].state).toBe("proven");
  expect(await f.memory.recallWriter(f.file)).toEqual([]);
  expect(JSON.parse(await readFile(join(f.directory, "plan.json"), "utf8")).calls).toEqual([]);
  const before = await f.plan();
  if (["task", "api", "json", "pending", "stale"].includes(fail)) expect(before.api.some((call: { endpoint: string }) => call.endpoint === "/api/issues/search")).toBe(false);
  await f.update({ fail: undefined });
  expect(await publish(f)).toBe("proven");
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(["scanner", "no-task", "task", "stale"].includes(fail) ? 2 : 1);
  expect(plan.gh.filter((args: string[]) => args[1] === "create")).toHaveLength(1);
  expect(JSON.stringify(f.events)).not.toMatch(/synthetic-(sonar|gh)-secret/);
}, 30_000);

it("rejects an open issue in our tests even when the gate is green", async () => {
  const f = await setup(["OK", "OK"]);
  await f.update({ testIssue: [true, false] });
  expect(await publish(f)).toBe("proven");
  expect((await f.plan()).scans).toHaveLength(2);
}, 30_000);

it("does not accept a repair that stops catching a different proven gap", async () => {
  const f = await setup(["ERROR", "OK"], true);
  const path = join(f.directory, "plan.json");
  const plan = JSON.parse(await readFile(path, "utf8"));
  plan.steps[0].files[testFile] = repaired.replace("total(10)).toBe(20)", "total(10)).toBeGreaterThan(0)");
  await writeFile(path, JSON.stringify(plan));
  await expect(publish(f)).rejects.toThrow(/every gap/);
  expect((await f.plan()).scans).toHaveLength(1);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("1");
  expect((await readGaps(f.nightDir)).every(g => g.state === "proven")).toBe(true);
}, 30_000);

it("refuses absent credentials, repository, proven gaps and issue keys before Git effects", async () => {
  const f = await setup();
  vi.stubEnv("SONAR_TOKEN", "");
  await expect(publish(f)).rejects.toThrow(/SONAR_TOKEN/);
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar-secret");
  for (const repository of ["", "owner/..", "https://github.invalid/a/b"]) {
    await expect(publish({ ...f, config: { ...f.config, target: { ...f.config.target, repository } } })).rejects.toThrow(/repository/);
  }
  await saveGaps(f.nightDir, []);
  await expect(publish(f)).rejects.toThrow(/No proven gaps/);
  await saveGaps(f.nightDir, [{ ...gap(2, "discount"), sonarIssue: null }]);
  await expect(publish(f)).rejects.toThrow(/issue key/);
  expect((await f.plan()).gh).toEqual([]);
});

it("checks the whole suite before committing, and requires fresh coverage", async () => {
  const f = await setup();
  await writeFile(join(f.nightDir, "tests", testFile), authored.replace("toBe(9)", "toBe(0)"));
  await expect(publish(f)).rejects.toThrow(/whole suite failed/);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("0");
  await writeFile(join(f.nightDir, "tests", testFile), authored);
  f.config.tests.coverage = `${JSON.stringify(process.execPath)} -e ''`;
  await expect(publish(f)).rejects.toThrow(/fresh coverage/);
  expect((await f.plan()).gh).toEqual([]);
}, 30_000);
