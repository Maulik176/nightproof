import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createWorkQueue } from "@future-agi/omega-core";
import { identity, offlineShiftFixture } from "../test/offline-shift-fixture.ts";
import { sweepCopies } from "../src/copies.ts";
import { readLog } from "../src/log.ts";
import { readGaps } from "../src/sonar/gap-report.ts";

const args = process.argv.slice(2), kills = args.length ? Number(args[1]) : 5;
if (args.length && (args.length !== 2 || args[0] !== "--kills" || !/^\d+$/.test(args[1]) || !Number.isSafeInteger(kills))) throw Error("Use --kills <nonnegative integer>");
const f = await offlineShiftFixture("plug");
const { dir, bins, plan, fixtures } = f;
const signals = ["SIGHUP", "SIGINT", "SIGTERM", "SIGKILL"] as const;
type Cut = { phase: string; signal: NodeJS.Signals; scan?: boolean; recovery?: boolean; repair?: boolean };
async function alive(pid: number) {
  const { stdout } = await promisify(execFile)("ps", ["-o", "stat=", "-p", String(pid)]).catch(error => {
    if (error.code === 1) return { stdout: "" };
    throw error;
  });
  return stdout.trim() !== "" && !stdout.trim().startsWith("Z");
}
try {
  if (kills) await writeFile(join(dir, "log.jsonl"), '{"partial":');
  // SonarQube rejects the first pull request scan, so Writer repairs the test file once.
  await writeFile(plan, JSON.stringify({ ...JSON.parse(await readFile(plan, "utf8")), verdicts: ["ERROR", "OK"] }));
  const phases = ["hunt", "list", "close", "publish"];
  const cuts: Cut[] = Array.from({ length: kills }, (_, i) => ({
    phase: phases[Math.min(3, Math.floor(4 * (i - 1) / Math.max(1, kills - 1)))],
    signal: (["SIGKILL", "SIGHUP", "SIGINT"] as const)[i % 3], recovery: i === 0,
  }));
  const firstList = cuts.findIndex(cut => phases.indexOf(cut.phase) >= phases.indexOf("list"));
  cuts.splice(firstList < 0 ? cuts.length : firstList, 0, ...signals.map(signal => ({ phase: "list", signal, scan: true })));
  cuts.push(...signals.map(signal => ({ phase: "publish", signal, scan: true })));
  cuts.push({ phase: "publish", signal: "SIGKILL", repair: true });
  let interruptedCommit = false, previous: number[] = [];
  for (let i = 0; i <= cuts.length + 1; i++) {
    const low = i === cuts.length;
    const cut = cuts[i], injecting = !!cut, phase = cut?.phase ?? "finish", signal = cut?.signal ?? "SIGKILL";
    const child = fork(join(fixtures, "shift-worker.ts"), [], {
      cwd: f.directory, execArgv: ["--import", join(fixtures, "shift-preload.mjs")], stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, ...identity, GH_TOKEN: "", GITHUB_TOKEN: "", SONAR_TOKEN: "offline-fixture", PATH: `${bins}:${process.env.PATH}`,
        NIGHTPROOF_FIXTURE_TIRION_HOME: join(f.directory, "tirion-home"), PUBLISH_PLAN: plan, PLUG_BATTERY: low ? "15" : "82", PLUG_RECOVERY: cut?.recovery ? "yes" : "",
        PLUG_SCAN_PHASE: cut?.scan ? phase : "", PLUG_PREVIOUS_PIDS: JSON.stringify(previous),
        PLUG_HOLD_JOB: cut && !cut.scan && !cut.repair && phase === "publish" && interruptedCommit ? "publish" : "" },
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
      if (cut.repair) {
        if (typeof msg !== "string" && msg.event === "publish.repair") sent = child.kill(signal);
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
  assert.deepEqual(commits, ["Nightproof-Job: publish:price.js:r1:repair", "Nightproof-Job: publish:price.js:r1"]);
  assert.match(await readFile(join(dir, "report.md"), "utf8"), /1 planted, 1 missed/);
  const { events, warnings } = await readLog(dir); assert.ok(warnings.every(w => w.recovered));
  // The kill lands as the repair's log line is written, so that one line may be lost; it must never repeat.
  assert.ok(events.filter(e => e.event === "publish.repair").length <= 1, "repeated a started repair");
  assert.ok(events.some(e => e.message === "Repair 1 of 3 for price.js passed SonarQube."), "the repair did not pass");
  for (const signal of ["SIGHUP", "SIGINT"].slice(0, Math.max(0, Math.min(2, kills - 1)))) assert.ok(events.some(e => e.message === `stopped by ${signal}`));
  assert.deepEqual(await readdir(join(dir, "copies")), []); assert.equal(await sweepCopies(f.target, dir), 0);
  assert.deepEqual(await readdir(join(dir, "scanners")), []);
  assert.deepEqual(await readdir(join(f.directory, "tirion-home", "workspaces")), [], "left a Tirion workspace behind");
  assert.deepEqual(JSON.parse(await readFile(join(f.directory, "tirion-home", "registry.json"), "utf8")), [], "left a Tirion workspace registered");
  const published = JSON.parse(await readFile(plan, "utf8"));
  assert.equal(published.scans.length, 2, "repeated a finished publish scan");
  assert.equal(published.gh.filter((args: string[]) => args[0] === "pr" && args[1] === "create").length, 1, "repeated PR creation");
  assert.equal(published.gh.filter((args: string[]) => args[1] === "edit").length, 1, "expected one morning PR update");
  assert.equal(events.filter(e => e.event === "sonar.listed").length, 1, "repeated a finished list scan");
  console.log(`Passed: ${cuts.length} interruptions (eight during list/publish scans, one during a gate repair), five jobs finished once, one commit and one repair, one proven gap, no leftover workers or scanners.`);
} finally { await rm(f.directory, { recursive: true, force: true }); }
