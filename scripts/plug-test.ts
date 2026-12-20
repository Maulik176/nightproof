import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { chmod, copyFile, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createWorkQueue } from "@future-agi/omega-core";
import { fixture } from "../test/hunt-fixture.ts";
import { sweepCopies } from "../src/copies.ts";
import { readLog } from "../src/log.ts";
import { readGaps } from "../src/sonar/gap-report.ts";

const args = process.argv.slice(2), kills = args.length ? Number(args[1]) : 5;
if (args.length && (args.length !== 2 || args[0] !== "--kills" || !/^\d+$/.test(args[1]) || !Number.isSafeInteger(kills))) throw Error("Use --kills <nonnegative integer>");
const f = await fixture(), fixtures = fileURLToPath(new URL("../test/fixtures/", import.meta.url));
const dir = join(f.directory, "runs", "plug"), bins = join(f.directory, "bin"), plan = join(f.directory, "plan.json");
const signals = ["SIGHUP", "SIGINT", "SIGTERM", "SIGKILL"] as const;
type Cut = { phase: string; signal: NodeJS.Signals; scan?: boolean; recovery?: boolean };
async function alive(pid: number) {
  const { stdout } = await promisify(execFile)("ps", ["-o", "stat=", "-p", String(pid)]).catch(error => {
    if (error.code === 1) return { stdout: "" };
    throw error;
  });
  return stdout.trim() !== "" && !stdout.trim().startsWith("Z");
}
const identity = { GIT_AUTHOR_NAME: "Test", GIT_COMMITTER_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_EMAIL: "test@example.invalid" };
try {
  await mkdir(dir, { recursive: true }); await mkdir(bins);
  for (const name of ["shift-tools.mjs", "schema.mjs", "publish-tools.mjs"]) await copyFile(join(fixtures, name), join(bins, name));
  await chmod(join(bins, "shift-tools.mjs"), 0o700);
  for (const name of ["tirion", "gh", "pmset", "caffeinate", "systemd-inhibit"]) await symlink("shift-tools.mjs", join(bins, name));
  await writeFile(join(f.target, ".gitignore"), "node_modules\ncoverage/\n.scannerwork/\n");
  await writeFile(join(f.target, "vitest.config.js"), "export default {test:{include:['*.test.{js,ts}']}};");
  await f.git("add", ".gitignore", "vitest.config.js");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Prepare sample");
  await f.git("branch", "-M", "main");
  const remote = join(f.directory, "origin.git");
  await promisify(execFile)("git", ["init", "--bare", "--quiet", remote]);
  await f.git("remote", "add", "origin", remote);
  f.config.maxRounds = 1; f.config.bugsPerFile = 1; f.config.tests.coverage += " --coverage.reporter=lcov";
  await writeFile(join(f.directory, "nightproof.config.json"), JSON.stringify(f.config));
  await writeFile(plan, JSON.stringify({ verdicts: ["OK"], gh: [], scans: [], api: [], tags: {}, comments: {} }));
  if (kills) await writeFile(join(dir, "log.jsonl"), '{"partial":');
  const phases = ["hunt", "list", "close", "publish"];
  const cuts: Cut[] = Array.from({ length: kills }, (_, i) => ({
    phase: phases[Math.min(3, Math.floor(4 * (i - 1) / Math.max(1, kills - 1)))],
    signal: (["SIGKILL", "SIGHUP", "SIGINT"] as const)[i % 3], recovery: i === 0,
  }));
  const firstList = cuts.findIndex(cut => phases.indexOf(cut.phase) >= phases.indexOf("list"));
  cuts.splice(firstList < 0 ? cuts.length : firstList, 0, ...signals.map(signal => ({ phase: "list", signal, scan: true })));
  cuts.push(...signals.map(signal => ({ phase: "publish", signal, scan: true })));
  let interruptedCommit = false, previous: number[] = [];
  for (let i = 0; i <= cuts.length + 1; i++) {
    const low = i === cuts.length;
    const cut = cuts[i], injecting = !!cut, phase = cut?.phase ?? "finish", signal = cut?.signal ?? "SIGKILL";
    const child = fork(join(fixtures, "shift-worker.ts"), [], {
      cwd: f.directory, execArgv: ["--import", join(fixtures, "shift-preload.mjs")], stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, ...identity, GH_TOKEN: "", GITHUB_TOKEN: "", SONAR_TOKEN: "offline-fixture", PATH: `${bins}:${process.env.PATH}`,
        PUBLISH_PLAN: plan, PLUG_BATTERY: low ? "15" : "82", PLUG_RECOVERY: cut?.recovery ? "yes" : "",
        PLUG_SCAN_PHASE: cut?.scan ? phase : "", PLUG_PREVIOUS_PIDS: JSON.stringify(previous) },
    });
    let sent = false, timer: NodeJS.Timeout | undefined, scannerPids: number[] = [];
    child.on("message", (msg: { event?: string; workItem?: string; phase?: string; pids?: number[] } | string) => {
      if (!injecting || timer || sent) return;
      if (cut.scan) {
        if (typeof msg !== "string" && msg.event === "plug.scan-ready" && msg.phase === phase) {
          scannerPids = msg.pids!;
          sent = child.kill(signal);
        }
        return;
      }
      if (phase === "publish" && !interruptedCommit) {
        if (typeof msg !== "string" && msg.event === "publish.commit") {
          interruptedCommit = true; sent = child.kill(signal);
        }
        return;
      }
      if (sent) return;
      const reached = typeof msg !== "string" && msg.event === "job.started" &&
        (msg.workItem?.startsWith("report:") || phases.indexOf(msg.workItem!.split(":")[0]) >= phases.indexOf(phase));
      if (msg === "recovering" || reached) timer = setTimeout(() => { sent = child.kill(signal); }, Math.floor(Math.random() * (typeof msg !== "string" && msg.workItem?.startsWith("report:") ? 1 : 250)));
    });
    const watchdog = setTimeout(() => child.kill("SIGKILL"), 120_000);
    const [code, stop] = await new Promise<[number | null, NodeJS.Signals | null]>((done, reject) => {
      child.once("error", reject); child.once("exit", (c, s) => done([c, s]));
    });
    clearTimeout(timer); clearTimeout(watchdog);
    assert.equal(sent, injecting, `missed interruption ${i + 1} during ${phase}`);
    if (injecting) assert.ok(stop === signal || code === ({ SIGINT: 130, SIGHUP: 129, SIGTERM: 143, SIGKILL: 137 } as Record<string, number>)[signal]);
    else assert.equal(code, 0, "shift did not finish");
    if (low) {
      assert.match(await readFile(join(dir, "report.md"), "utf8"), /Interim.*Battery low \(15%\)/s);
      assert.ok(!(await readLog(dir)).events.some(e => e.event === "job.done" && e.workItem === "report:plug"));
    }
    for (const pid of previous) assert.equal(await alive(pid), false, "restart did not stop the previous scanner");
    previous = [];
    if (cut?.scan) {
      assert.equal(scannerPids.length, 2, `did not interrupt the ${phase} scanner and its child`);
      const receipt = join(dir, "scanners", `${scannerPids[0]}.json`);
      if (signal === "SIGKILL") {
        const saved = JSON.parse(await readFile(receipt, "utf8"));
        assert.equal(saved.pid, scannerPids[0]); assert.ok(saved.startTime);
        for (const pid of scannerPids) assert.equal(await alive(pid), true, "SIGKILL fixture did not leave a recoverable scanner");
        previous = scannerPids;
      } else {
        for (const pid of scannerPids) assert.equal(await alive(pid), false, `${signal} left a scanner alive`);
        await assert.rejects(readFile(receipt), { code: "ENOENT" });
      }
    }
  }
  const queue = createWorkQueue({ filePath: join(dir, "queue.jsonl") });
  try {
    const items = queue.list(); assert.deepEqual(items.map(j => j.kind), [...phases.slice(0, 2), "close", "publish", "report"]);
    for (const j of items) {
      assert.equal(j.state, "done", `${j.idempotencyKey}: ${j.lastError}`);
      assert.equal(queue.listEvents().filter(e => e.type === "completed" && e.item.id === j.id).length, 1);
    }
  } finally { queue.close?.(); }
  const gaps = await readGaps(dir); assert.equal(gaps.length, 1); assert.equal(gaps[0].state, "proven"); assert.ok(gaps[0].sonarIssue);
  const commits = (await f.git("log", "--format=%B", "main..nightproof/plug")).stdout.match(/^Nightproof-Job: .+$/gm);
  assert.deepEqual(commits, ["Nightproof-Job: publish:price.js:r1"]);
  assert.match(await readFile(join(dir, "report.md"), "utf8"), /1 planted, 0 caught, 1 missed/);
  const { events, warnings } = await readLog(dir); assert.ok(warnings.every(w => w.recovered));
  for (const signal of ["SIGHUP", "SIGINT"].slice(0, Math.max(0, Math.min(2, kills - 1)))) assert.ok(events.some(e => e.message === `stopped by ${signal}`));
  assert.deepEqual(await readdir(join(dir, "copies")), []); assert.equal(await sweepCopies(f.target, dir), 0);
  assert.deepEqual(await readdir(join(dir, "scanners")), []);
  const published = JSON.parse(await readFile(plan, "utf8"));
  assert.equal(published.scans.length, 1, "repeated a finished publish scan");
  assert.equal(published.gh.filter((args: string[]) => args[0] === "pr" && args[1] === "create").length, 1, "repeated PR creation");
  assert.equal(published.gh.filter((args: string[]) => args[1] === "edit").length, 1, "expected one morning PR update");
  assert.equal(events.filter(e => e.event === "sonar.listed").length, 1, "repeated a finished list scan");
  console.log(`Passed: ${cuts.length} interruptions (eight during list/publish scans), five jobs finished once, one commit, one proven gap, no leftover workers or scanners.`);
} finally { await rm(f.directory, { recursive: true, force: true }); }
