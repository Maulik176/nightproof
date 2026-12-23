import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createWorkQueue, type WorkQueueItem } from "@future-agi/omega-core";
import { expect, it, vi } from "vitest";
import { ConnectionLostError, PlanLimitError, TirionRunError } from "../src/brains/tirion.ts";
import type { LogInput } from "../src/log.ts";
import type { Gap } from "../src/sonar/gap-report.ts";
import { startShift, status, workNight } from "../src/shift.ts";
import { hunt } from "../src/flows/hunt.ts";
import { close } from "../src/flows/close.ts";
import { publish } from "../src/flows/publish.ts";
import { scanMain } from "../src/sonar/scan.ts";
import * as scanners from "../src/sonar/scanner.ts";
import * as copies from "../src/copies.ts";
import { rankFiles } from "../src/sonar/rank.ts";
import { preflight } from "../src/night.ts";
import { cleanTirionWorkspaces } from "../src/brains/workspaces.ts";
vi.mock("../src/brains/workspaces.ts", () => ({ cleanTirionWorkspaces: vi.fn(async () => 0) }));
vi.mock("../src/night.ts", async original => ({ ...await original<typeof import("../src/night.ts")>(), preflight: vi.fn(async () => {}) }));
import { readGaps, saveGaps } from "../src/sonar/gap-report.ts";
vi.mock("../src/flows/hunt.ts", () => ({ hunt: vi.fn() }));
vi.mock("../src/flows/close.ts", () => ({ close: vi.fn() }));
vi.mock("../src/flows/publish.ts", () => ({ publish: vi.fn() }));
vi.mock("../src/sonar/scan.ts", () => ({ scanMain: vi.fn() }));
vi.mock("../src/sonar/rank.ts", () => ({ rankFiles: vi.fn() }));
import { fixture, suggestions } from "./hunt-fixture.ts";
import { watchPower } from "../src/power.ts";
vi.mock("../src/power.ts", () => ({ watchPower: vi.fn(async () => ({ signal: new AbortController().signal, stop: async () => {} })) }));

it("reopens a real disk queue and reports the same verified gap once across restarts", async () => {
  const f = await fixture(), root = join(f.directory, "runs"), dir = join(root, "night"), file = "price.js";
  const scannerSweep = vi.spyOn(scanners, "sweepScanners");
  const bug = { ...suggestions[2], file, line: 3, id: "discount", round: 1 };
  const result = { bugId: bug.id, state: "gap" as const, ms: 10, output: "" };
  try {
    expect(await status(root)).toBe("No shift recorded.");
    await mkdir(dir, { recursive: true }); await writeFile(join(dir, "shift.pid"), "2147483647");
    f.config.maxRounds = 1;
    vi.mocked(rankFiles).mockResolvedValue([{ file, score: 1, changed: false, complexity: 1, uncovered: 0, hotspots: 0, ncloc: 20 }]);
    vi.mocked(hunt).mockImplementation(async o => {
      expect(scannerSweep).toHaveBeenCalledWith(dir);
      expect(cleanTirionWorkspaces).toHaveBeenCalledWith(root);
      const output = { file, bugs: [bug], results: [result], skipped: false, baseline: { state: "passed" as const, ms: 5, output: "" } };
      await mkdir(join(dir, "hunts", "sample"), { recursive: true });
      await writeFile(join(dir, "hunts/sample/referee.json"), JSON.stringify(output));
      await o.log.append({ event: "bug.checked", agent: "referee", message: "The discount was missed", workItem: bug.id, data: { bug, file, result } });
      return output;
    });
    vi.mocked(scanMain).mockImplementation(async () => { const rows = await readGaps(dir); rows[0].sonarIssue = "issue-1"; await saveGaps(dir, rows); return rows; });
    vi.mocked(close).mockImplementation(async () => { const rows = await readGaps(dir); rows[0].state = "proven"; await saveGaps(dir, rows); return rows[0]; });
    const gh = join(f.directory, "gh"), edited = join(f.directory, "edited");
    await writeFile(gh, `#!/bin/sh\necho "$*" >> "${edited}"\n`);
    await chmod(gh, 0o700);
    vi.stubEnv("PATH", `${f.directory}:${process.env.PATH}`);
    vi.mocked(publish).mockImplementation(async o => {
      await o.log.append({ event: "publish.pull-request", message: `pull request: https://github.com/${f.config.target.repository}/pull/7` });
      return "proven";
    });
    const print = vi.fn(); await startShift(f.config, dir, "08:30", [file], print);
    expect(await status(root)).toContain("1 planted, 0 caught, 1 missed");
    expect(await readFile(join(dir, "report.md"), "utf8")).toContain("1 proven");
    expect(print.mock.calls.some(([line]) => line.includes("referee") && line.includes(file) && line.includes("1 planted"))).toBe(true);
    vi.mocked(preflight).mockRejectedValueOnce(Error("SonarQube is down"));
    await startShift(f.config, dir, "08:30", [file], print);
    vi.mocked(preflight).mockReset();
    expect(publish).toHaveBeenCalledOnce(); expect(hunt).toHaveBeenCalledOnce();
    expect(await readFile(join(dir, "night.log"), "utf8")).toContain("Resumed with 5 jobs already finished");
    expect(await readFile(edited, "utf8")).toBe(`pr edit 7 --body-file ${join(dir, "pull-request.md")} --repo ${f.config.target.repository}\n`);
  } finally { vi.unstubAllEnvs(); scannerSweep.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});
it("does not start tests or new scan jobs if leftover scanner cleanup fails", async () => {
  const f = await fixture(), dir = join(f.directory, "night");
  const scannerSweep = vi.spyOn(scanners, "sweepScanners").mockRejectedValueOnce(new Error("Cannot inspect scanner identity"));
  const hunts = vi.mocked(hunt).mock.calls.length, scans = vi.mocked(scanMain).mock.calls.length;
  try {
    await expect(startShift(f.config, dir, "08:30", ["price.js"], vi.fn())).rejects.toThrow("Cannot inspect scanner identity");
    expect(hunt).toHaveBeenCalledTimes(hunts);
    expect(scanMain).toHaveBeenCalledTimes(scans);
    await expect(readFile(join(dir, "queue.jsonl"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally { scannerSweep.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});

it("refuses failed preflight before creating a new night folder", async () => {
  const f = await fixture(), dir = join(f.directory, "new-night");
  vi.mocked(preflight).mockRejectedValueOnce(Error("gh is not signed in"));
  try {
    await expect(startShift(f.config, dir, "08:30")).rejects.toThrow("gh is not signed in");
    await expect(readFile(join(dir, "shift.pid"))).rejects.toMatchObject({ code: "ENOENT" });
    const { stat } = await import("node:fs/promises");
    await expect(stat(dir)).rejects.toMatchObject({ code: "ENOENT" });
  } finally { vi.mocked(preflight).mockReset(); await rm(f.directory, { recursive: true, force: true }); }
});

it("pauses at the next saved step, writes an interim report and resumes the same disk queue", async () => {
  const f = await fixture(), print = vi.fn(), low = new AbortController(), stop = vi.fn(async () => {});
  const message = "Battery low (15%). Everything is saved. Plug in and run the same command to continue.";
  const args = [f.config, f.nightDir, "08:30", ["price.js", "other.js"], print] as const;
  try {
    f.config.maxRounds = 1;
    vi.mocked(rankFiles).mockResolvedValue([]);
    vi.mocked(watchPower).mockResolvedValueOnce({ signal: low.signal, stop });
    const jobs: string[] = [];
    vi.mocked(scanMain).mockImplementation(async () => { jobs.push("list"); return []; });
    vi.mocked(hunt).mockImplementation(async o => {
      jobs.push(o.file);
      if (jobs.length === 3) {
        low.abort(new Error(message));
        await o.log.append({ event: "hunt.checkpoint", message: "saved" });
        jobs.push("past checkpoint");
      }
      return { file: o.file, bugs: [], results: [], skipped: false, baseline: { state: "passed", ms: 1, output: "" } };
    });
    const resume = () => startShift(args[0], args[1], args[2], [...args[3]], args[4]);
    await resume();
    expect(stop).toHaveBeenCalledOnce();
    expect(jobs).toEqual(["price.js", "list", "other.js"]);
    expect(print).toHaveBeenLastCalledWith(message);
    expect(await readFile(join(f.nightDir, "report.md"), "utf8")).toMatch(/Interim.*Battery low \(15%\)/s);
    expect(await readFile(join(f.nightDir, "queue.jsonl"), "utf8")).not.toContain("report:night");
    await resume();
    expect(jobs).toEqual(["price.js", "list", "other.js", "other.js", "list"]);
    const queue = createWorkQueue({ filePath: join(f.nightDir, "queue.jsonl") });
    try {
      expect(queue.list({ state: "done" })).toHaveLength(5);
      expect(queue.list().every(j => !j.attempts)).toBe(true);
    } finally { queue.close?.(); }
    expect(await readFile(join(f.nightDir, "report.md"), "utf8")).not.toContain("Interim");
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});

it.each([[0, ""], [1, "Stopped 1 leftover worker from the stopped shift."], [2, "Stopped 2 leftover workers from the stopped shift."]])("says plainly when a restart stopped %i leftover workers", async (count, line) => {
  const f = await fixture(), print = vi.fn();
  const sweep = vi.spyOn(copies, "sweepCopies").mockResolvedValueOnce(count);
  try {
    f.config.maxRounds = 1;
    vi.mocked(rankFiles).mockResolvedValue([]);
    vi.mocked(scanMain).mockResolvedValue([]);
    vi.mocked(hunt).mockResolvedValue({ file: "price.js", bugs: [], results: [], skipped: false, baseline: { state: "passed", ms: 1, output: "" } });
    await startShift(f.config, f.nightDir, "08:30", ["price.js"], print);
    const text = await readFile(join(f.nightDir, "night.log"), "utf8");
    expect(text.match(/leftover workers? from the stopped shift/g) ?? []).toHaveLength(count ? 1 : 0);
    if (line) {
      expect(text).toContain(line);
      expect(print.mock.calls.filter(([printed]) => printed.includes(line))).toHaveLength(1);
    }
  } finally { sweep.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});

function night(rounds = 1) {
  let time = 0;
  const now = () => time, advance = (ms: number) => { time += ms; };
  const queue = createWorkQueue({ now }), gaps: Gap[] = [], events: LogInput[] = [], calls: string[] = [];
  const plan = { files: ["a", "b", "c"], rounds, end: 8 * 3_600_000, carried: [] as string[], folder: "fixture", projectKey: "fixture" };
  const run = async (intercept: (j: WorkQueueItem) => void = () => {}, online = async () => true) => workNight(queue, plan, "night", async () => gaps, async j => {
    const file = String(j.payload.file), round = Number(j.payload.round), id = `${file}-${round}`;
    calls.push(j.idempotencyKey); intercept(j);
    if (j.kind === "hunt") gaps.push({ ...suggestions[2], id, key: `gap-${id}`, file, line: 3, round, sonarIssue: null, state: "not-reached" });
    if (j.kind === "list") for (const g of gaps) g.sonarIssue = g.key;
    if (j.kind === "close") gaps.find(g => g.key === j.payload.gap)!.state = "proven";
    if (j.kind === "publish") for (const key of j.payload.gaps as string[]) expect(gaps.find(g => g.key === key)).toMatchObject({ state: "proven", sonarIssue: key });
  }, { async append(e) { events.push(e); } }, now, async ms => { advance(ms); }, online);
  return { calls, queue, events, plan, gaps, now, advance, run };
}
it("finishes each ranked file before the next, then repeats in round two", async () => {
  const n = night(2); await n.run();
  expect(n.calls).toEqual([1, 2].flatMap(r => n.plan.files.flatMap(f => [`hunt:${f}:r${r}`, `list:${f}:r${r}`, `close:gap-${f}-${r}`, `publish:${f}:r${r}`])).concat("report:night"));
  await n.run(); expect(n.calls.filter(k => k === "report:night")).toHaveLength(1);
});
it("isolates failures at every stage across three files and catches up without duplicate jobs", async () => {
  const n = night(), failures = new Set(["hunt:a:r1", "list:b:r1", "close:gap-c-1", "publish:a:r1"]);
  await n.run(j => { if (failures.delete(j.idempotencyKey)) throw Error("once"); });
  expect(failures.size).toBe(0); expect(n.queue.list()).toHaveLength(13);
  expect(n.queue.list().every(j => j.state === "done")).toBe(true);
  expect(n.calls.indexOf("hunt:c:r1")).toBeLessThan(n.calls.lastIndexOf("hunt:a:r1"));
  expect(n.calls.indexOf("publish:b:r1")).toBeGreaterThan(n.calls.lastIndexOf("list:b:r1"));
});
it.each(["hunt", "list", "close", "publish"])("bounds permanent %s failure and finishes the other files", async kind => {
  const n = night(), times: number[] = [];
  await n.run(j => { if (j.kind === kind && j.payload.file === "a") { times.push(n.now()); throw Error("permanent"); } });
  const failed = n.queue.list({ state: "failed" }); expect(failed).toHaveLength(1);
  expect(failed[0]).toMatchObject({ lastError: "permanent", attempts: 4 }); expect(times).toHaveLength(4);
  expect(times[3] - times[2]).toBeGreaterThan(times[2] - times[1]);
  for (const f of ["b", "c"]) expect(n.calls.filter(k => k === `publish:${f}:r1`)).toHaveLength(1);
  expect(n.events.some(e => e.event === "job.failed" && e.message.includes("permanent"))).toBe(true);
  if (kind === "list") { expect(n.calls).not.toContain("publish:a:r1"); expect(n.gaps).toHaveLength(3); }
});
it.each(["list", "publish"])("retries the first failed %s scan after one minute", async kind => {
  const n = night(), times: number[] = [];
  await n.run(j => {
    if (j.kind === kind && j.payload.file === "a") {
      times.push(n.now());
      if (times.length === 1) throw Error("scanner timed out");
    }
  });
  expect(times).toEqual([0, 60_000]);
});
it.each(["list", "publish"])("catches up a one-hour %s outage", async kind => {
  const n = night(); await n.run(j => { if (j.kind === kind && n.now() < 3_600_000) throw Error("offline"); });
  expect(n.queue.list({ kind: "publish", state: "done" })).toHaveLength(3);
});
it("keeps local gaps and finishes hunting when SonarQube is down all night", async () => {
  const n = night(); await n.run(j => { if (j.kind === "list") throw Error("SonarQube unavailable"); });
  expect(n.queue.list({ kind: "hunt", state: "done" })).toHaveLength(3);
  expect(n.queue.list({ kind: "publish" })).toHaveLength(0); expect(n.gaps.map(g => g.state)).toEqual(["proven", "proven", "proven"]);
  expect(n.calls.at(-1)).toBe("report:night");
});
it("never closes or publishes a carried proof, even if hunt finds it again", async () => {
  const n = night(); n.plan.carried.push("gap-a-1");
  await n.run(j => { if (j.payload.file === "a" && j.kind === "list") Object.assign(n.gaps[0], { state: "proven", carriedProof: "yesterday" }); });
  expect(n.calls).not.toContain("publish:a:r1"); expect(n.calls).not.toContain("close:gap-a-1");
});
it("defers a plan wait without spending a try, and retries a disconnect soon", async () => {
  const n = night(); let i = 0;
  await n.run(j => { if (j.idempotencyKey !== "hunt:a:r1") return;
    if (i++ === 0) throw new PlanLimitError(new Date(3600_000));
    if (i === 2) throw new ConnectionLostError("lost connection");
  });
  expect(n.now()).toBe(3660_000); expect(n.queue.list()[0].attempts).toBe(0);
  expect(n.events.filter(e => e.event === "job.wait")).toHaveLength(2);
});
it.each(["hunt", "close", "publish"])("never spends a %s try on a plan limit, however often it comes back", async kind => {
  const n = night(); let limits = 0;
  await n.run(j => { if (j.kind === kind && limits < 6) { limits++; throw new PlanLimitError(); } });
  expect(limits).toBe(6); expect(n.now()).toBe(6 * 15 * 60_000);
  expect(n.queue.list().every(j => j.state === "done" && j.attempts === 0)).toBe(true);
});
it("finishes an in-flight job, or reports immediately on a weekly limit", async () => {
  for (const weekly of [true, false]) {
    const n = night(); await n.run(j => { if (j.kind === "hunt") { if (weekly) throw new PlanLimitError(new Date(n.plan.end + 1)); n.advance(n.plan.end); } });
    expect(n.calls).toEqual(["hunt:a:r1", "report:night"]);
    if (weekly) expect(n.now()).toBe(0); else expect(n.gaps[0].state).toBe("not-reached");
  }
});
it.each([15 * 60_000, 3 * 3_600_000])("loses no turns across 60 files during a %i ms outage", async drop => {
  for (const connectionLost of [false, true]) {
    const n = night(); n.plan.end = 9 * 3_600_000; n.plan.files = Array.from({ length: 60 }, (_, i) => `file-${i}`);
    await n.run(j => {
      if (j.kind !== "report" && n.now() < drop) throw connectionLost ? new ConnectionLostError("lost") : Error("Wi-Fi down");
    }, async () => connectionLost || n.now() >= drop);
    expect(n.queue.list({ kind: "publish", state: "done" })).toHaveLength(60);
    expect(n.queue.list().every(j => j.state === "done" && j.attempts === 0)).toBe(true);
    expect(n.now()).toBeGreaterThanOrEqual(drop);
    expect(n.now()).toBeLessThan(drop + (connectionLost ? 600_000 : 300_000));
    expect(n.calls.filter(k => k.startsWith("hunt:file-1:"))).toHaveLength(1);
    if (!connectionLost) expect(n.events.filter(e => e.event === "job.wait")).toHaveLength(1);
  }
});
it("retains the connection pause across a worker restart without spending a try", async () => {
  const n = night();
  n.queue.enqueue({ kind: "hunt", idempotencyKey: "hunt:a:r1", payload: { file: "a", round: 1 } });
  const lease = n.queue.lease("old", { idempotencyKey: "hunt:a:r1" })!;
  n.queue.defer(lease.leaseId, "The computer is offline; waiting for a connection.", { retryInMs: 120_000 });
  await n.run();
  expect(n.now()).toBe(120_000); expect(n.calls[0]).toBe("hunt:a:r1");
  expect(n.queue.list().every(j => j.state === "done" && j.attempts === 0)).toBe(true);
});
it.each([false, true])("caps connection waits at closing, online=%s", async online => {
  const n = night(); n.plan.end = 90_000;
  await n.run(j => { if (j.kind !== "report") throw new ConnectionLostError("lost"); }, async () => online);
  expect(n.now()).toBe(90_000); expect(n.calls.at(-1)).toBe("report:night");
  expect(n.queue.list()[0]).toMatchObject({ state: "queued", attempts: 0 });
});
it("waits at least a minute when a plan reset is in the past", async () => {
  const n = night(); let first = true;
  await n.run(() => { if (first) { first = false; throw new PlanLimitError(new Date(-1)); } });
  expect(n.now()).toBe(60_000); expect(n.queue.list()[0].attempts).toBe(0);
});
it("pauses after three matching failures on different jobs, keeps model-free work going, and probes one close every ten minutes", async () => {
  const n = night();
  // All Breaker answers were saved before the Writer outage.
  for (const file of n.plan.files) {
    n.queue.enqueue({ kind: "hunt", idempotencyKey: `hunt:${file}:r1`, payload: { file, round: 1 } });
    const held = n.queue.lease("setup", { idempotencyKey: `hunt:${file}:r1` })!; n.queue.complete(held.leaseId);
    n.gaps.push({ ...suggestions[2], id: file, key: `gap-${file}-1`, file, line: 3, round: 1, sonarIssue: null, state: "not-reached" });
  }
  const closes: number[] = [], calls: string[] = [];
  await workNight(n.queue, n.plan, "night", async () => n.gaps, async j => {
    calls.push(j.idempotencyKey);
    if (j.kind === "close") {
      closes.push(n.now());
      if (closes.length <= 4) throw new TirionRunError("terminated by signal 6");
      n.gaps.find(g => g.key === j.payload.gap)!.state = "proven";
    }
  }, { async append(e) { n.events.push(e); } }, n.now, async ms => n.advance(ms), async () => true);
  expect(closes.slice(0, 5)).toEqual([0, 0, 0, 600_000, 1_200_000]);
  expect(n.events.filter(e => e.event === "tirion.paused")).toHaveLength(1);
  expect(n.events.find(e => e.event === "tirion.paused")?.message).toBe("Tirion keeps failing the same way: terminated by signal 6. Pausing fixes and carrying on with work that needs no Tirion.");
  expect(n.events.find(e => e.event === "tirion.recovered")).toMatchObject({ message: "Tirion is working again", data: { pausedMs: 1_200_000 } });
  expect(calls.filter(k => k.startsWith("list:"))).toHaveLength(3);
  expect(n.queue.list({ kind: "close" }).every(j => j.state === "done" && j.attempts <= 1)).toBe(true);
});
it("does not trip on different failure kinds, repeated attempts of one job, or failures separated by success", async () => {
  for (const same of [false, true]) {
    const n = night();
    await n.run(j => { if (j.kind === "close" && (same ? j.payload.file === "a" : true)) throw new TirionRunError(same ? "signal 6" : `failure ${j.payload.file}`); });
    expect(n.events.filter(e => e.event === "tirion.paused")).toEqual([]);
  }
});
it("carries on with saved hunts and publishes proven tests while fixes are paused", async () => {
  const n = night(); n.plan.files = ["saved", "ready", "new"]; n.plan.end = 300_000;
  const heldHealth = [{ event: "tirion.health", data: { reason: "signal 6", jobs: ["x", "y", "z"], pausedAt: 0, retryAt: 600_000 } }];
  for (const key of ["hunt:ready:r1", "list:ready:r1", "close:gap-proven"]) {
    n.queue.enqueue({ kind: key.split(":")[0], idempotencyKey: key, payload: { file: "ready", round: 1 } });
    const held = n.queue.lease("setup", { idempotencyKey: key })!; n.queue.complete(held.leaseId);
  }
  for (const [id, state] of [["proven", "proven"], ["waiting", "not-reached"]] as const) n.gaps.push({ ...suggestions[2], id, key: `gap-${id}`, file: "ready", round: 1, line: 3, sonarIssue: id, state });
  const calls: string[] = [];
  await workNight(n.queue, n.plan, "night", async () => n.gaps, async j => { calls.push(j.idempotencyKey); },
    { async append(e) { n.events.push(e); } }, n.now, async ms => n.advance(ms), async () => true, undefined, heldHealth,
    async job => job.kind === "close" || job.kind === "hunt" && job.payload.file !== "saved");
  expect(calls).toEqual(["hunt:saved:r1", "list:saved:r1", "publish:ready:r1", "report:night"]);
  expect(n.events.some(e => e.event === "tirion.recovered")).toBe(false);
});
it("retains a Tirion pause across restarts, skips new Breaker calls, and caps the probe at closing", async () => {
  const n = night(); n.plan.end = 300_000;
  const history = [{ event: "tirion.health", data: { reason: "signal 6", jobs: ["x", "y", "z"], pausedAt: 0, retryAt: 600_000 } }];
  const calls: string[] = [];
  await workNight(n.queue, n.plan, "night", async () => n.gaps, async j => { calls.push(j.idempotencyKey); },
    { async append(e) { n.events.push(e); } }, n.now, async ms => n.advance(ms), async () => true, undefined, history);
  expect(calls).toEqual(["report:night"]); expect(n.now()).toBe(n.plan.end);
});
it("renews the lease during a long job", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const n = night(); const renew = vi.spyOn(n.queue, "renewLease");
    await n.run(j => { if (j.kind === "hunt") vi.advanceTimersByTime(40_000); });
    expect(renew).toHaveBeenCalledTimes(6);
  } finally { vi.useRealTimers(); }
});
