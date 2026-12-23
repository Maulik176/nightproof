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
import * as tests from "../src/tests/vitest.ts";

vi.mock("node:child_process", async original => {
  const actual = await original<typeof import("node:child_process")>();
  const mocked = (file: string, args: string[], options: object) => {
    if (file === process.execPath && args[1] === "--scanner-child") {
      args = [...args];
      args[2] = fileURLToPath(new URL("./fixtures/publish-tools.mjs", import.meta.url));
    }
    return actual.spawn(file, args, options);
  };
  return { ...actual, spawn: mocked };
});
const commands = vi.hoisted(() => ({ calls: [] as { command: string; args: string[]; timeout?: number }[], fail: "" }));
vi.mock("node:util", async original => {
  const util = await original<typeof import("node:util")>();
  return { ...util, promisify(fn: typeof execFile) {
    const execute = util.promisify(fn);
    return async (command: string, args: string[], options?: { timeout?: number; maxBuffer?: number }) => {
      if (options?.maxBuffer) {
        commands.calls.push({ command, args, timeout: options.timeout });
        if (args.includes(commands.fail)) throw Object.assign(Error("timed out"), { killed: true, signal: "SIGKILL" });
      }
      return execute(command, args, options ?? {});
    };
  } };
});
const run = promisify(execFile), testFile = "price.nightproof.test.ts";
const authored = "import { it, expect } from 'vitest';\nimport { discount, total } from './price.js';\nit('discount', () => expect(discount(10)).toBe(9));\nit('total', () => expect(total(10)).toBe(20));\n";
// Each repair differs from the last, so a repair that starts from a committed one still changes the file.
const repairOf = (n: number) => authored.replace("discount(10)).toBe(9)", `discount(${10 + 10 * n})).toBe(${9 + 10 * n})`);
const repaired = repairOf(1);
const unproven = repaired.replace("toBe(19)", "toBeGreaterThan(0)");
const steps = (...files: string[]) => JSON.stringify({ steps: files.map(file => ({ files: { [testFile]: file } })), calls: [] });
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
  await copyFile(join(f.target, "price.js"), join(f.target, "other.js"));
  await f.git("add", ".gitignore", "vitest.config.js", "other.js");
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
  for (const name of ["gh"]) await symlink(tools, join(bins, name));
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
  await writeFile(join(f.directory, "plan.json"), steps(repairOf(1), repairOf(2), repairOf(3)));
  const plan = async () => JSON.parse(await readFile(planPath, "utf8"));
  const writer = async (...files: string[]) => writeFile(join(f.directory, "plan.json"), steps(...files));
  const calls = async () => JSON.parse(await readFile(join(f.directory, "plan.json"), "utf8")).calls as { prompt: string }[];
  const update = async (values: object) => writeFile(planPath, JSON.stringify({ ...await plan(), ...values }));
  const folder = join(f.nightDir, "worktree");
  const git = async (...args: string[]) => (await run("git", ["-C", folder, ...args])).stdout.trim();
  const batchDir = join(f.nightDir, "publish", createHash("sha256").update("price.js").digest("hex").slice(0, 16), "r1");
  return { ...f, file: "price.js", client, memory, command, plan, update, git, folder, bare, writer, calls, batchDir, print: vi.fn() };
}

it("publishes one proven file, pins the scan, preserves tags and comments once", async () => {
  const f = await setup();
  commands.calls = [];
  expect(await publish(f)).toBe("proven");
  expect(commands.calls.filter(c => ["git", "gh"].includes(c.command)).every(c => c.timeout === 120_000)).toBe(true);
  const head = await f.git("rev-parse", "HEAD"), plan = await f.plan();
  expect(await f.git("branch", "--show-current")).toBe("nightproof/night");
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).toContain("Nightproof-Job: publish:price.js:r1");
  expect(await f.git("show", "HEAD:price.nightproof.test.ts")).toBe(authored.trim());
  expect((await run("git", ["--git-dir", f.bare, "rev-parse", "refs/heads/nightproof/night"])).stdout.trim()).toBe(head);
  expect(plan.scans).toHaveLength(1);
  expect(plan.scans[0].args).toEqual(expect.arrayContaining([`-Dsonar.scm.revision=${head}`, "-Dsonar.qualitygate.wait=true", "-Dsonar.pullrequest.key=7", "-Dsonar.pullrequest.branch=nightproof/night", "-Dsonar.pullrequest.base=main"]));
  expect(plan.tags["issue-discount"]).toEqual(["existing", "proven"]);
  expect(plan.comments["issue-discount"][0].markdown).toContain(head);
  expect(f.print.mock.calls.flat()).toEqual(["The whole test suite passed", "Only test files changed, as allowed", `Committed ${head.slice(0, 8)}`, `Pushed ${head.slice(0, 8)}`, expect.stringContaining("pull request"), "SonarQube passed the pull request"]);
  expect(plan.gh.every((args: string[]) => args.at(-1) === "example/fixture")).toBe(true);
  expect(await publish(f)).toBe("proven");
  expect(await f.plan()).toEqual(plan);
  expect(JSON.stringify(f.events)).not.toMatch(/synthetic-(sonar|gh)-secret/);
  expect((await run("git", ["-C", f.target, "branch", "--show-current"])).stdout.trim()).toBe("main");
}, 30_000);

it("uses a local publication receipt's display text without inventing a GitHub link", async () => {
  const f = await setup();
  const display = `published to the local demo remote ${f.bare} (stand-in for a GitHub pull request); branch nightproof/night`;
  await f.update({ pr: { number: 7, url: f.bare, display } });
  expect(await publish(f)).toBe("proven");
  expect(f.print.mock.calls.flat()).toContain(display);
  expect(f.events.find(e => e.event === "publish.pull-request")?.message).toBe(display);
  expect(JSON.stringify((await f.plan()).comments)).not.toContain("github.com/example/fixture/pull/7");
});
it("publishes against a default branch other than main", async () => {
  const f = await setup();
  await run("git", ["-C", f.target, "branch", "-m", "develop"]);
  f.config.target.defaultBranch = "develop";
  expect(await publish(f)).toBe("proven");
  const plan = await f.plan();
  expect(plan.scans[0].args).toContain("-Dsonar.pullrequest.base=develop");
  expect(plan.gh.filter((args: string[]) => args.includes("--base")).every((args: string[]) => args[args.indexOf("--base") + 1] === "develop")).toBe(true);
}, 30_000);
it.each(["push", "pr"])("leaves a timed-out %s command retryable", async command => {
  const f = await setup(); commands.fail = command;
  try { await expect(publish(f)).rejects.toThrow(/retry publishing/); }
  finally { commands.fail = ""; }
  expect((await readGaps(f.nightDir))[0].state).toBe("proven");
  expect(await publish(f)).toBe("proven");
}, 30_000);

it("repairs one rejection, re-proves all gaps, then passes", async () => {
  const f = await setup(["ERROR", "OK"], true);
  await f.update({ testIssue: [true, false] });
  expect(await publish(f)).toBe("proven");
  expect(f.events.some(e => e.event === "sonar.scanner.failed")).toBe(false);
  expect(f.events).toContainEqual(expect.objectContaining({ event: "sonar.gate.rejected", message: expect.stringContaining("gate rejected") }));
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(2);
  expect(plan.scans.at(-1).head).toBe(await f.git("rev-parse", "HEAD"));
  const calls = await f.calls();
  expect(calls).toHaveLength(1);
  expect(calls[0].prompt).toContain("SonarQube gate ERROR; Use a stronger assertion");
  expect(calls[0].prompt).toContain("Repair the existing tests");
  for (const rule of ["keep every directly named test and its literal title", "no test.each or it.each", "move the shared steps into a helper function", "assert the exact value that differs between the original code and the bug"]) expect(calls[0].prompt).toContain(rule);
  expect(f.events.some(e => e.event === "handoff")).toBe(true);
  const messages = f.events.map(e => e.message);
  expect(messages).toContain("SonarQube asked for changes in price.nightproof.test.ts: Use a stronger assertion");
  expect(messages).toContain("Repair 1 of 3 for price.js passed SonarQube.");
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("2");
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).toMatch(/^Nightproof-Job: publish:price\.js:r1:repair$/m);
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual(["proven", "proven"]);
  expect(plan.tags["issue-total"]).toContain("proven");
}, 60_000);

it.each([undefined, "rule"])("gives every repair the findings and saves one project lesson, rule lookup failure=%s", async fail => {
  const f = await setup(["ERROR", "OK"], true);
  await f.update({ testIssue: [true, false], fail });
  await f.writer(unproven, repaired);
  expect(await publish(f)).toBe("proven");
  const calls = await f.calls();
  expect(calls).toHaveLength(2);
  const name = fail ? "" : ' "The most specific assertion should be used"';
  for (const { prompt } of calls) {
    expect(prompt).toContain(`- price.nightproof.test.ts:3, typescript:S5906${name}: "Use a stronger assertion"`);
    expect(prompt.includes('- SonarQube explains typescript:S5906: "Dedicated matchers read better."')).toBe(!fail);
    expect(prompt).toContain("Referee wins: never use test.each or it.each");
  }
  const [lesson] = await f.memory.recallLessons("fixture");
  expect(lesson).toMatchObject({ rule: "typescript:S5906", message: "Use a stronger assertion", rejections: ["night:publish:price.js:r1"], repair: { file: "price.js" } });
  expect(lesson.repair!.change).toContain("+ it('discount', () => expect(discount(20)).toBe(19));");
  expect(lesson.explanation).toBe(fail ? undefined : "Dedicated matchers read better.");
}, 90_000);

it("gives Writer the failed gate conditions when SonarQube names no issue", async () => {
  const f = await setup(["ERROR", "OK"]);
  expect(await publish(f)).toBe("proven");
  expect((await f.calls())[0].prompt).toContain('- Failed gate condition: "duplicated lines on new code (%): 12.5; the gate allows at most 3"');
  expect(await f.memory.recallLessons("fixture")).toEqual([]);
}, 60_000);

it("neither loses nor duplicates a lesson when it is killed before and after saving it", async () => {
  const f = await setup(["ERROR", "OK"]);
  await f.update({ testIssue: [true, false] });
  const input = join(f.directory, "worker.json");
  await writeFile(input, JSON.stringify({ config: f.config, nightDir: f.nightDir, file: f.file, command: f.command }));
  const worker = fileURLToPath(new URL("./fixtures/publish-worker.mjs", import.meta.url));
  const saved = ["memory.write", "Remembered the SonarQube lesson"];
  // Before the lesson, right after it commits, and right after the passing repair is added to it.
  for (const kill of [["publish.sonar-asked"], saved, saved]) await expect(run(process.execPath, [worker, input, ...kill])).rejects.toMatchObject({ signal: "SIGKILL" });
  await run(process.execPath, [worker, input]);
  const memory = await openMemory(join(f.nightDir, "memory.sqlite"), f.log);
  try {
    expect(await memory.recallLessons("fixture")).toEqual([expect.objectContaining({ rule: "typescript:S5906", rejections: ["night:publish:price.js:r1"], repair: expect.objectContaining({ file: "price.js" }) })]);
  } finally { memory.close(); }
  expect(await f.calls()).toHaveLength(1);
  expect((await f.plan()).scans).toHaveLength(2);
  expect((await f.plan()).api.filter((call: { endpoint: string }) => call.endpoint === "/api/rules/show")).toHaveLength(1);
}, 120_000);

it("accepts a repair on the second attempt and tells Writer why Referee refused the first", async () => {
  const f = await setup(["ERROR", "OK"], true);
  await f.writer(unproven, repaired);
  expect(await publish(f)).toBe("proven");
  const calls = await f.calls();
  expect(calls).toHaveLength(2);
  expect(calls[0].prompt).not.toContain("Referee refused");
  expect(calls[1].prompt).toContain("SonarQube gate ERROR");
  expect(calls[1].prompt).toContain("Referee refused repair 1: The new test did not fail with the bug");
  // The second attempt starts from the last proven file, not from the refused draft.
  expect(JSON.parse(await readFile(join(f.batchDir, "repair-2.json"), "utf8")).before).toBe(authored);
  const messages = f.events.map(e => e.message);
  expect(messages).toContain("Referee refused repair 1 of 3 for price.js: The new test did not fail with the bug");
  expect(messages).toContain("Repair 2 of 3 for price.js passed SonarQube.");
  expect((await f.plan()).scans).toHaveLength(2);
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).toContain("Nightproof-Job: publish:price.js:r1:repair-2");
  expect(await f.git("show", `HEAD:${testFile}`)).toBe(repaired.trim());
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual(["proven", "proven"]);
}, 90_000);

it("withdraws the tests after Referee refuses three repairs", async () => {
  const f = await setup(["ERROR"], true);
  await f.writer(unproven, unproven, unproven);
  expect(await publish(f)).toBe("gave-up");
  const calls = await f.calls();
  expect(calls).toHaveLength(3);
  expect(calls[2].prompt).toContain("Referee refused repair 2: The new test did not fail with the bug");
  const messages = f.events.map(e => e.message);
  for (const n of [1, 2, 3]) expect(messages).toContain(`Referee refused repair ${n} of 3 for price.js: The new test did not fail with the bug`);
  expect(messages).toContain("Withdrawing 2 proven tests for price.js after 3 refused repairs.");
  expect((await f.plan()).scans).toHaveLength(2);
  expect(await f.git("diff", "--name-only", "main")).toBe("");
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual(["gave-up", "gave-up"]);
}, 120_000);

it("repairs again after SonarQube rejects a repair, starting from that proven repair", async () => {
  const f = await setup(["ERROR", "ERROR", "OK"], true);
  expect(await publish(f)).toBe("proven");
  const calls = await f.calls();
  expect(calls).toHaveLength(2);
  expect(calls[1].prompt).toContain("SonarQube also rejected repair 1.");
  expect(JSON.parse(await readFile(join(f.batchDir, "repair-2.json"), "utf8")).before).toBe(repaired);
  expect(f.events.map(e => e.message)).toContain("SonarQube rejected repair 1 of 3 for price.js.");
  expect((await f.plan()).scans).toHaveLength(3);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("3");
  expect(await f.git("show", `HEAD:${testFile}`)).toBe(repairOf(2).trim());
}, 90_000);

it("survives a SIGKILL during each repair attempt without repeating a finished attempt, commit or scan", async () => {
  const f = await setup(["ERROR"]);
  const input = join(f.directory, "worker.json");
  await writeFile(input, JSON.stringify({ config: f.config, nightDir: f.nightDir, file: f.file, command: f.command }));
  const worker = fileURLToPath(new URL("./fixtures/publish-worker.mjs", import.meta.url));
  const kills = [["publish.repair", "Repair 1 of 3"], ["publish.commit"], ["publish.gate"], ["publish.repair", "Repair 2 of 3"],
    ["publish.repair-refused", "repair 2"], ["publish.repair", "Repair 3 of 3"], ["publish.rejection"]];
  for (const kill of kills) await expect(run(process.execPath, [worker, input, ...kill])).rejects.toMatchObject({ signal: "SIGKILL" });
  await run(process.execPath, [worker, input]);
  expect(await f.calls()).toHaveLength(3);
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(5);
  expect(new Set(plan.scans.map((s: { head: string }) => s.head)).size).toBe(5);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("5");
  const events = (await readFile(join(f.nightDir, "worker-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const count = (name: string) => events.filter(e => e.event === `publish.${name}`).length;
  expect(["repair", "repair-refused", "commit", "gate", "rejection"].map(count)).toEqual([3, 3, 4, 4, 1]);
  expect(await f.git("diff", "--name-only", "main")).toBe("");
  expect(await publish(f)).toBe("gave-up");
}, 180_000);

it.each(["during its repair", "while withdrawing"])("resumes a night saved by the single-repair version %s", async moment => {
  const f = await setup(["ERROR", "OK"]);
  if (moment === "while withdrawing") await f.writer(unproven);
  const input = join(f.directory, "worker.json");
  await writeFile(input, JSON.stringify({ config: f.config, nightDir: f.nightDir, file: f.file, command: f.command }));
  const worker = fileURLToPath(new URL("./fixtures/publish-worker.mjs", import.meta.url));
  const kill = moment === "while withdrawing" ? ["publish.repair-refused"] : ["publish.repair"];
  await expect(run(process.execPath, [worker, input, ...kill])).rejects.toMatchObject({ signal: "SIGKILL" });
  // Rewrite the receipt as the single-repair version saved it: none of the new steps, and a started withdrawal.
  const path = join(f.batchDir, "progress.json");
  const state = JSON.parse(await readFile(path, "utf8"));
  state.steps = state.steps.filter((id: string) => !/^\d+:(sonar-asked|repair|repair-refused): /.test(id));
  if (moment === "while withdrawing") state.steps.push(`2:rejection: rejected: ${state.versions[1].reason}`);
  await writeFile(path, JSON.stringify(state));
  expect(await publish(f)).toBe(moment === "while withdrawing" ? "gave-up" : "proven");
  expect(await f.calls()).toHaveLength(1);
  if (moment === "while withdrawing") {
    expect(await f.git("diff", "--name-only", "main")).toBe("");
    expect((await f.plan()).scans).toHaveLength(2);
  } else expect(await f.git("show", "-s", "--format=%B", "HEAD")).toMatch(/^Nightproof-Job: publish:price\.js:r1:repair$/m);
}, 90_000);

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

it.each(["gh", "scanner", "no-task", "task", "api", "json", "pending", "changed", "gate-http"])("keeps the commit and gaps retryable on %s failure", async fail => {
  const f = await setup();
  await f.update({ fail });
  await expect(publish(f)).rejects.toThrow(fail === "gate-http" ? "SonarQube request failed (HTTP 404) at api/qualitygates/project_status" : undefined);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("1");
  expect((await readGaps(f.nightDir))[0].state).toBe("proven");
  expect(await f.memory.recallWriter(f.file)).toEqual([]);
  expect(JSON.parse(await readFile(join(f.directory, "plan.json"), "utf8")).calls).toEqual([]);
  const before = await f.plan();
  if (["task", "api", "json", "pending", "gate-http"].includes(fail)) expect(before.api.some((call: { endpoint: string }) => call.endpoint === "/api/issues/search")).toBe(false);
  await f.update({ fail: undefined });
  expect(await publish(f)).toBe("proven");
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(["scanner", "no-task", "task"].includes(fail) ? 2 : 1);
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
  const weaker = repaired.replace("total(10)).toBe(20)", "total(10)).toBeGreaterThan(0)");
  await writeFile(path, steps(weaker, weaker, weaker));
  expect(await publish(f)).toBe("gave-up");
  expect(f.events.map(e => e.message)).toContain("Referee refused repair 3 of 3 for price.js: The new test did not fail with the bug");
  expect((await f.plan()).scans).toHaveLength(2);
  expect(await f.git("diff", "--name-only", "main")).toBe("");
  expect((await readGaps(f.nightDir)).every(g => g.state === "gave-up")).toBe(true);
}, 60_000);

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
}, 30_000);

async function publishOther(f: Awaited<ReturnType<typeof setup>>) {
  const other = { ...gap(2, "other"), file: "other.js" };
  await saveGaps(f.nightDir, [...await readGaps(f.nightDir), other]);
  await writeFile(join(f.nightDir, "tests", "other.nightproof.test.ts"), authored.replace("./price.js", "./other.js"));
  expect(await publish({ ...f, file: "other.js" })).toBe("proven");
}

it.each(["invalid repair", "unproven repair", "repair suite", "red gate", "new suite"])("keeps the next file publishable after %s gives up", async reason => {
  // Only repairs that reach SonarQube add scans before the revert's and the next file's.
  const f = await setup(reason === "new suite" ? ["OK"] : reason === "red gate" ? ["ERROR", "ERROR", "ERROR", "ERROR", "ERROR", "OK"] : ["ERROR", "ERROR", "OK"]);
  if (reason === "invalid repair") await writeFile(join(f.directory, "plan.json"), JSON.stringify({ steps: [1, 2, 3].map(() => ({ raw: "not JSON" })), calls: [] }));
  if (reason === "unproven repair") await f.writer(unproven, unproven, unproven);
  if (reason === "new suite" || reason === "repair suite") {
    const real = tests.runTests;
    vi.spyOn(tests, "runTests").mockImplementation(async (...args) => {
      const content = await readFile(join(args[0], testFile), "utf8").catch(() => "");
      if (args[1].full === f.config.tests.coverage && (reason === "new suite" ? content === authored : content && content !== authored)) {
        return { state: "failed", ms: 1, output: "interaction with another suite", reason: "suite conflict" };
      }
      return real(...args);
    });
    // Each repair's suite failure is repeated once before it spends the attempt.
    for (let i = 0; i < (reason === "repair suite" ? 3 : 1); i++) await expect(publish(f)).rejects.toThrow(/whole suite failed/);
    expect(await f.git("status", "--porcelain")).toBe("");
  }
  expect(await publish(f)).toBe("gave-up");
  expect((await readGaps(f.nightDir))[0].state).toBe("gave-up");
  expect(f.events.some(e => e.message.includes(reason.includes("suite") ? "interaction with another suite" : "rejected"))).toBe(true);
  if (reason === "repair suite") expect(f.events.map(e => e.message)).toContain("The whole test suite rejected repair 3 of 3 for price.js.");
  if (reason === "red gate") expect(f.events.map(e => e.message)).toContain("SonarQube rejected repair 3 of 3 for price.js.");
  expect(await f.git("diff", "--name-only", "main")).toBe("");
  await publishOther(f);
  expect(await f.git("diff", "--name-only", "main")).toBe("other.nightproof.test.ts");
  expect(await f.git("status", "--porcelain")).toBe("");
  expect((await f.plan()).scans.at(-1).head).toBe(await f.git("rev-parse", "HEAD"));
}, 60_000);

it.each(["OK", "ERROR"])("retries an older file against the current Nightproof head with gate %s", async status => {
  const f = await setup(status === "OK" ? ["OK", "OK", "OK"] : ["OK", "OK", "ERROR", "ERROR", "ERROR", "ERROR", "OK"]);
  await f.update({ fail: "scanner" });
  await expect(publish(f)).rejects.toThrow(/scanner/);
  await f.update({ fail: undefined });
  await publishOther(f);
  const newer = await f.git("rev-parse", "HEAD");
  expect(await publish(f)).toBe(status === "OK" ? "proven" : "gave-up");
  const plan = await f.plan();
  expect(plan.scans[2].head).toBe(newer);
  expect(await f.git("show", "HEAD:other.nightproof.test.ts")).toBe(authored.replace("./price.js", "./other.js").trim());
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual([status === "OK" ? "proven" : "gave-up", "proven"]);
}, 60_000);

it("retries the scan after reverting without letting its red gate reject again", async () => {
  const f = await setup(["ERROR", "ERROR", "ERROR", "ERROR"]);
  const log = { async append(event: Parameters<typeof f.log.append>[0]) {
    await f.log.append(event);
    if (event.event === "publish.push" && (await f.git("show", "-s", "--format=%B", "HEAD")).includes(":revert")) await f.update({ fail: "scanner" });
  } };
  await expect(publish({ ...f, log })).rejects.toThrow(/scanner/);
  const head = await f.git("rev-parse", "HEAD");
  expect(await f.git("diff", "--name-only", "main")).toBe("");
  await f.update({ fail: undefined });
  expect(await publish(f)).toBe("gave-up");
  expect(await f.git("rev-parse", "HEAD")).toBe(head);
  expect((await f.plan()).scans.at(-1).head).toBe(head);
  expect(await f.calls()).toHaveLength(3);
}, 90_000);

it("publishes a second proven batch in the same round with its own durable key", async () => {
  const f = await setup();
  await writeFile(join(f.nightDir, "tests", testFile), authored.split("it('total'")[0]);
  expect(await publish(f)).toBe("proven");
  const first = await f.git("rev-parse", "HEAD");
  await saveGaps(f.nightDir, [...await readGaps(f.nightDir), gap(1, "total"), gap(0, "fee")]);
  await writeFile(join(f.nightDir, "tests", testFile), authored.replace("discount, total", "discount, total, fee") + "it('fee', () => expect(fee(10)).toBe(11));\n");
  expect(await publish(f)).toBe("proven");
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("2");
  const batch = createHash("sha256").update("gap-fee\ngap-total").digest("hex").slice(0, 16);
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).toContain(`Nightproof-Job: publish:price.js:r1-${batch}`);
  expect(await f.git("show", "-s", "--format=%B", "HEAD")).not.toContain("gap-discount");
  const plan = await f.plan();
  expect(plan.scans).toHaveLength(2);
  expect(plan.comments["issue-discount"]).toHaveLength(1);
  expect(plan.comments["issue-discount"][0].markdown).toContain(first);
  f.print.mockClear();
  expect(await publish(f)).toBe("proven");
  expect(await f.plan()).toEqual(plan);
  expect(f.print.mock.calls.flat()).toEqual([expect.stringMatching(/nothing new to publish/i)]);
}, 30_000);

it.each([1, 2])("publishes only new gaps in round %s and preserves earlier gaps on rejection", async round => {
  const f = await setup(["OK", "ERROR", "ERROR", "ERROR"]);
  const discountOnly = authored.split("it('total'")[0];
  await writeFile(join(f.nightDir, "tests", testFile), discountOnly);
  expect(await publish(f)).toBe("proven");
  await saveGaps(f.nightDir, [...await readGaps(f.nightDir), { ...gap(1, "total"), round }]);
  await writeFile(join(f.nightDir, "tests", testFile), authored);
  expect(await publish(f)).toBe("gave-up");
  expect((await readGaps(f.nightDir)).map(g => g.state)).toEqual(["proven", "gave-up"]);
  expect(await f.git("show", `HEAD:${testFile}`)).toBe(discountOnly.trim());
  const messages = await f.git("log", "--format=%B", "main..HEAD");
  const keys = messages.split("\n").filter(line => line.startsWith("Nightproof-Job:"));
  expect(new Set(keys).size).toBe(keys.length);
  f.print.mockClear();
  await publish(f);
  expect(f.print.mock.calls.flat()).toEqual([expect.stringMatching(/nothing new to publish/i)]);
}, 60_000);

it("cleans only leftover files belonging to this night's gaps before another file publishes", async () => {
  const f = await setup();
  // Leave both an untracked test and a dirty tracked test, as an interrupted suite can.
  expect(await publish(f)).toBe("proven");
  await writeFile(join(f.folder, testFile), "broken leftover");
  const leftover = { ...gap(2, "leftover"), file: "leftover.js", state: "gave-up" as const };
  await saveGaps(f.nightDir, [...await readGaps(f.nightDir), leftover]);
  await writeFile(join(f.folder, "leftover.nightproof.test.ts"), "broken leftover");
  await f.git("add", "leftover.nightproof.test.ts");
  expect(await publish(f)).toBe("proven");
  expect(await f.git("status", "--porcelain")).toBe("");
  await publishOther(f);
  expect(await f.git("status", "--porcelain")).toBe("");
  expect(await readFile(join(f.folder, testFile), "utf8")).toBe(authored);
}, 30_000);

it("checks the whole suite before committing, and requires fresh coverage", async () => {
  const f = await setup();
  await writeFile(join(f.nightDir, "tests", testFile), authored.replace("toBe(9)", "toBe(0)"));
  await expect(publish(f)).rejects.toThrow(/whole suite failed/);
  expect(await f.git("rev-list", "--count", "main..HEAD")).toBe("0");
  expect(await f.git("status", "--porcelain")).toBe("");
  await writeFile(join(f.nightDir, "tests", testFile), authored);
  f.config.tests.coverage = `${JSON.stringify(process.execPath)} -e ''`;
  await expect(publish(f)).rejects.toThrow(/fresh coverage/);
  expect((await f.plan()).gh).toEqual([]);
}, 30_000);
