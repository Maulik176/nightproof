import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createWorkQueue, type WorkQueue, type WorkQueueItem } from "@future-agi/omega-core";
import { bugCounter, report } from "./agents/reporter.ts";
import { captureReceived } from "./agents/writer.ts";
import type { HuntLog } from "./agents/breaker.ts";
import { ConnectionLostError, PlanLimitError, TirionRunError, installTirionShutdown, isShuttingDown } from "./brains/tirion.ts";
import type { NightproofConfig } from "./config.ts";
import { sweepCopies } from "./copies.ts";
import { errorDetails } from "./errors.ts";
import { readOptional } from "./files.ts";
import { hunt } from "./flows/hunt.ts";
import { close } from "./flows/close.ts";
import { publish } from "./flows/publish.ts";
import { learnNights } from "./flows/learn.ts";
import { humanEvent, openLog, readLog, readable } from "./log.ts";
import { openMemory } from "./memory.ts";
import { watchPower } from "./power.ts";
import { hasConnection, lockNight, preflight, prepareNight, publishedGaps, ShiftError, sweepTemps, type Plan } from "./night.ts";
import { collectGaps, readGaps, saveGaps, type Gap } from "./sonar/gap-report.ts";
import { sonarClient } from "./sonar/client.ts";
import { scanMain } from "./sonar/scan.ts";
import { sweepScanners } from "./sonar/scanner.ts";
import { stopRunningTests, testClock } from "./tests/vitest.ts";
import { cleanTirionWorkspaces } from "./brains/workspaces.ts";

export async function startShift(config: NightproofConfig, nightDir: string, until: string, files?: string[], print = console.log) {
  const prior = await readLog(nightDir);
  if (!prior.events.some(e => ["started", "resumed"].includes(e.event))) await preflight(config);
  const lock = await lockNight(nightDir);
  let log: Awaited<ReturnType<typeof openLog>> | undefined, memory: Awaited<ReturnType<typeof openMemory>> | undefined;
  let queue: WorkQueue | undefined, dispose: (() => void) | undefined;
  let power: Awaited<ReturnType<typeof watchPower>> | undefined;
  try {
    const { events } = await readLog(nightDir), counts = bugCounter();
    events.forEach(counts);
    const clock = { beat: Date.now(), holes: 0, discard: (file: string) => log!.append({ event: "test.discarded", workItem: file,
      message: `Sleep interrupted the test of ${file}; discarding it and running it again.` }) };
    let file = "";
    log = await openLog(nightDir, "night", e => {
      const tally = counts(e);
      if (e.event === "heartbeat") clock.beat = Date.parse(e.time);
      if (e.event === "heartbeat.hole") clock.holes++;
      if (humanEvent(e)) {
        const line = readable(e);
        print(`${e.event === "publish.pull-request" ? line : line.slice(0, 160)}${file && !e.message.includes(file) ? `  ${file}` : ""}  |  ${tally}`);
      }
    });
    dispose = installTirionShutdown([], log, stopRunningTests);
    if (lock.stale) await log.append({ event: "lock.stale", message: "Took over the stopped shift's lock." });
    const scanners = await sweepScanners(nightDir);
    if (scanners) await log.append({ event: "sonar.swept", message: `Stopped ${scanners} leftover scanner process groups.`, data: { count: scanners } });
    const stopped = await sweepCopies(config.target.folder, nightDir, captureReceived);
    if (stopped) await log.append({ event: "copies.swept", message: `Stopped ${stopped} leftover worker${stopped === 1 ? "" : "s"} from the stopped shift.`, data: { count: stopped } });
    await sweepTemps(nightDir);
    const cleaned = await cleanTirionWorkspaces(dirname(nightDir));
    if (cleaned) await log.append({ event: "tirion.workspaces.cleaned", message: `Removed ${cleaned} old Nightproof Tirion workspaces.` });
    queue = createWorkQueue({ filePath: join(nightDir, "queue.jsonl"), leaseVisibilityMs: 120_000 });
    const finished = queue.list({ state: "done" }).map(j => j.idempotencyKey);
    await log.append({ event: events.length ? "resumed" : "started", message: events.length ? `Resumed with ${finished.length} jobs already finished.` : "Started the night shift.", data: { finished, stopped } });
    power = await watchPower(log);
    const { signal } = power;
    const plan = await prepareNight(config, nightDir, until, files, log);
    for (const key of plan.carried) if (!events.some(e => e.event === "gap.carried" && e.workItem === key)) {
      await log.append({ event: "gap.carried", workItem: key, message: `Kept ${key} from an earlier night.` });
    }
    memory = await openMemory(join(dirname(nightDir), "memory.sqlite"), log);
    await learnNights(config, nightDir, memory, sonarClient(config.sonarqube), log);
    const journal = log;
    // These receipts follow durable writes. Never interrupt a write or a running test.
    const steps: HuntLog = { async append(event) {
      await journal.append(event);
      if (["hunt.checkpoint", "close.checkpoint", "bug.checked"].includes(event.event) || event.event.startsWith("publish.")) signal.throwIfAborted();
    } };
    const shared = { config, nightDir, memory, log: steps };
    const run = async (job: WorkQueueItem) => {
      file = String(job.payload.file ?? "");
      const round = Number(job.payload.round);
      if (job.kind === "hunt") {
        await hunt({ ...shared, file, count: config.bugsPerFile, round, resume: true });
        await collectGaps(nightDir);
      } else if (job.kind === "list") await scanMain(config, nightDir, shared.log, undefined, file);
      else if (job.kind === "close") await close({ ...shared, key: String(job.payload.gap) });
      else if (job.kind === "publish") await publish({ ...shared, file, batch: { key: job.idempotencyKey, round, gaps: job.payload.gaps as string[] } });
      else await writeReport(config, nightDir, plan, queue!, journal, false);
    };
    const wait = (ms: number) => sleep(ms, undefined, { signal }).catch(error => { if (!signal.aborted) throw error; });
    const paused = await testClock.run(clock, () => workNight(queue!, plan, basename(nightDir), () => readGaps(nightDir), run, journal, Date.now, wait, ms => hasConnection(config.sonarqube.url, ms), signal, events, async job => {
      if (job.kind !== "hunt") return job.kind === "close";
      const key = createHash("sha256").update(job.payload.file).digest("hex").slice(0, 12);
      return await readOptional(join(nightDir, "hunts", `${key}-r${job.payload.round}`, "breaker.json")) === undefined;
    }));
    if (paused) {
      const message = signal.reason.message;
      await log.append({ event: "power.low", message });
      await writeReport(config, nightDir, plan, queue, log, true);
      print(message);
    }
  } finally {
    dispose?.(); queue?.close?.(); memory?.close();
    try { await power?.stop(); } finally {
      try { await log?.close(); } finally { await lock.release(); }
    }
  }
}

async function writeReport(config: NightproofConfig, nightDir: string, plan: Plan, queue: WorkQueue, log: HuntLog, interim: boolean) {
  const gaps = await collectGaps(nightDir), failed = queue.list().filter(j => j.state === "failed" || j.state === "dead");
  if (!interim) {
    for (const j of failed) {
      const gap = gaps.find(g => g.key === j.payload.gap);
      if (gap?.state === "not-reached") gap.state = "gave-up";
    }
    await saveGaps(nightDir, gaps);
  }
  const rejected = gaps.filter(g => !g.carriedProof).flatMap(g => (g.evidence ?? []).filter(e => e.verdict === "REJECTED").map(e => `${g.key}, pass ${e.pass}: ${e.reason}`));
  const published = await publishedGaps(nightDir);
  await log.append({ event: "shift.summary", agent: "reporter", message: interim ? "Saving an interim report." : "Counted the final gap states and failures.", data: {
    interim, files: plan.files, gaps: gaps.map(({ key, state, carriedProof, evidence }) => ({ key, state, proven: state === "proven" || evidence?.some(e => e.verdict === "CLOSED"), published: !!carriedProof || published.has(key) })), rejected, failed: failed.map(j => `${j.idempotencyKey}: ${j.lastError}`) } });
  await report(nightDir, { config, publish: !interim, log });
}

type Job = { kind: string; idempotencyKey: string; payload: { file: string; round: number; gap?: string; gaps?: string[] } };
const terminal = (j?: WorkQueueItem) => j && ["done", "failed", "dead"].includes(j.state);

/** Walk in rank order. Deferred work yields to the next file, never to another
 * batch editing the same file. Leases and results, not a volatile cursor, decide what remains. */
async function nextJob(items: readonly WorkQueueItem[], plan: Plan, gaps: Gap[], now: number, allowed: (job: Job) => Promise<boolean>) {
  const jobs = new Map(items.map(j => [j.idempotencyKey, j]));
  const blocked = new Set<string>();
  const ready = (key: string) => !terminal(jobs.get(key)) && (jobs.get(key)?.notBefore ?? 0) <= now;
  for (let round = 1; round <= plan.rounds; round++) for (const file of plan.files) {
    if (blocked.has(file)) continue;
    const suffix = `${file}:r${round}`, payload = { file, round };
    const job = (kind: string, key: string, extra = {}): Job => ({ kind, idempotencyKey: key, payload: { ...payload, ...extra } });
    const hunt = `hunt:${suffix}`, list = `list:${suffix}`;
    if (ready(hunt) && await allowed(job("hunt", hunt))) return job("hunt", hunt);
    if (jobs.get(hunt)?.state !== "done") { blocked.add(file); continue; }
    if (ready(list)) return job("list", list);
    const batch = gaps.filter(g => g.file === file && !g.carriedProof && (plan.carried.includes(g.key) ? round === 1 : g.round === round));
    let fixesPaused = false;
    for (const gap of batch) {
      const key = `close:${gap.key}`, prior = jobs.get(key);
      if ((prior || gap.state === "not-reached") && !terminal(prior)) {
        const close = job("close", key, { gap: gap.key });
        if (!await allowed(close)) { fixesPaused = true; continue; }
        if (ready(key)) return close;
        blocked.add(file); break;
      }
    }
    if (blocked.has(file) || jobs.get(list)?.state !== "done") { blocked.add(file); continue; }
    const base = `publish:${suffix}`;
    const publishes = items.filter(j => j.kind === "publish" && j.payload.file === file && j.payload.round === round);
    const pending = publishes.find(j => !terminal(j));
    if (pending) {
      if (ready(pending.idempotencyKey)) return job("publish", pending.idempotencyKey, { gaps: pending.payload.gaps });
      blocked.add(file); continue;
    }
    if (publishes.some(j => j.state !== "done")) { blocked.add(file); continue; }
    const owned = new Set(publishes.flatMap(j => j.payload.gaps as string[]));
    const fresh = batch.filter(g => g.state === "proven" && jobs.get(`close:${g.key}`)?.state === "done" && !owned.has(g.key)).map(g => g.key).sort((a, b) => a.localeCompare(b, "en"));
    if (fresh.length) return job("publish", publishes.length ? `${base}-${createHash("sha256").update(fresh.join("\n")).digest("hex").slice(0, 16)}` : base, { gaps: fresh });
    if (fixesPaused) blocked.add(file);
  }
}

/** Single worker. The queue is the retry ledger; only eligibility is recomputed on restart. */
export async function workNight(queue: WorkQueue, plan: Plan, night: string, gaps: () => Promise<Gap[]>,
  run: (j: WorkQueueItem) => Promise<void>, log: HuntLog, now = Date.now, wait: (ms: number) => Promise<unknown> = sleep,
  online: (timeoutMs: number) => Promise<boolean> = ms => hasConnection(undefined, ms), pause?: AbortSignal,
  history: { event: string; data?: unknown }[] = [], needsTirion: (job: Job) => Promise<boolean> = async j => ["hunt", "close"].includes(j.kind)) {
  const reportKey = `report:${night}`, planLimit = "Waiting for the plan to reset";
  const offline = "The computer is offline; waiting for a connection.", tirion = "Tirion lost its connection; waiting before trying again.";
  let offlineDelay = 60_000, tirionDelay = 60_000;
  type Health = { reason: string; jobs: string[]; pausedAt?: number; retryAt?: number };
  let health: Health = (history.findLast(e => e.event === "tirion.health")?.data as Health | undefined) ?? { reason: "", jobs: [] };
  const saveHealth = () => log.append({ event: "tirion.health", message: "Saved Tirion retry state.", data: { ...health, jobs: [...health.jobs] } });
  const allowed = async (job: Job) => health.pausedAt === undefined ||
    (job.kind === "close" ? now() >= health.retryAt! : !await needsTirion(job));
  // The PID lock and startup sweep established that no old worker can settle its lease.
  queue.expireLeases();
  for (const j of queue.list({ state: "leased" })) queue.defer(j.leaseId!, "Previous worker stopped");
  for (;;) {
    if (isShuttingDown()) return;
    const items = queue.list(), reporter = items.find(j => j.idempotencyKey === reportKey);
    if (reporter?.state === "done") return;
    if (pause?.aborted) return true;
    if (terminal(reporter)) throw new ShiftError("Reporter failed; see the night log.");
    const connection = items.find(j => j.state === "queued" && [offline, tirion].includes(j.lastError ?? ""));
    if (!reporter && connection && now() < plan.end) {
      if (connection.notBefore! > now()) { await wait(Math.min(connection.notBefore!, plan.end) - now()); continue; }
      if (connection.lastError === offline && !await online(Math.min(10_000, plan.end - now()))) {
        const held = queue.lease("shift", { idempotencyKey: connection.idempotencyKey });
        if (held) queue.defer(held.leaseId, offline, { retryInMs: offlineDelay });
        offlineDelay = Math.min(300_000, offlineDelay * 2);
        continue;
      }
    }
    const paused = items.find(j => j.state === "queued" && j.lastError === planLimit && j.notBefore! > now());
    if (!reporter && paused && paused.notBefore! < plan.end && now() < plan.end) { await wait(paused.notBefore! - now()); continue; }
    let job: Job | undefined;
    if (!reporter && now() < plan.end && !paused) job = await nextJob(items, plan, await gaps(), now(), allowed);
    if (!job || now() >= plan.end) {
      const wake = Math.min(...items.filter(j => j.state === "queued" && j.notBefore! > now()).map(j => j.notBefore!),
        health.pausedAt !== undefined && health.retryAt! > now() ? health.retryAt! : Infinity);
      if (!reporter && !paused && wake < Infinity && now() < plan.end) { await wait(Math.max(1, Math.min(wake, plan.end) - now())); continue; }
      job = { kind: "report", idempotencyKey: reportKey, payload: { file: "", round: 0 } };
      if (reporter?.notBefore && reporter.notBefore > now()) { await wait(reporter.notBefore - now()); continue; }
    }
    if (pause?.aborted) return true;
    queue.enqueue(job);
    if (job.kind !== "report" && now() >= plan.end) continue;
    const lease = queue.lease("shift", { idempotencyKey: job.idempotencyKey });
    if (!lease) continue;
    const { item, leaseId } = lease, workItem = item.idempotencyKey;
    const note = (event: string, message: string) => log.append({ event, workItem, message, data: item.payload });
    await note("job.started", `Starting ${item.kind}${item.payload.file ? ` for ${item.payload.file}` : ""}.`);
    if (isShuttingDown()) return;
    let renewalError: unknown;
    const timer = setInterval(() => { try { queue.renewLease(leaseId); } catch (e) { renewalError = e; } }, 20_000);
    try {
      pause?.throwIfAborted();
      await run(item);
    } catch (error) {
      if (isShuttingDown()) return;
      if (pause?.aborted) {
        queue.defer(leaseId, "Paused at low battery");
        return true;
      }
      if (queue.get(item.id)?.leaseExpiresAt! <= now()) { queue.expireLeases(); continue; }
      if (error instanceof TirionRunError) {
        const reason = errorDetails(error).message.replace(/^Tirion did not complete \(exit \d+\): /, "").slice(0, 180);
        if (health.pausedAt === undefined) {
          if (reason !== health.reason) health = { reason, jobs: [] };
          if (!health.jobs.includes(workItem)) health.jobs.push(workItem);
          if (health.jobs.length >= 3) {
            health.pausedAt = now();
            await log.append({ event: "tirion.paused", message: `Tirion keeps failing the same way: ${reason}. Pausing fixes and carrying on with work that needs no Tirion.`, data: { reason } });
          }
        }
        if (health.pausedAt !== undefined) {
          health.retryAt = now() + 600_000;
          await saveHealth();
          queue.defer(leaseId, `Tirion paused: ${health.reason}`, { retryInMs: 600_000 });
          await note("job.wait", `Paused ${workItem} until Tirion's next check.`);
          continue;
        }
        await saveHealth();
      }
      const connected = item.kind === "report" || now() >= plan.end || await online(Math.min(10_000, plan.end - now()));
      if (!connected || error instanceof ConnectionLostError) {
        const message = connected ? tirion : offline, delay = connected ? tirionDelay : offlineDelay;
        queue.defer(leaseId, message, { retryInMs: delay });
        if (connected) tirionDelay = Math.min(600_000, delay * 2);
        else offlineDelay = Math.min(300_000, delay * 2);
        await note("job.wait", message);
      } else if (error instanceof PlanLimitError) {
        const delay = Math.max(60_000, (error.resetAt?.getTime() ?? now() + 900_000) - now());
        queue.defer(leaseId, planLimit, { retryInMs: delay });
        await note("job.wait", delay + now() >= plan.end ? "The plan resets after closing; ending the shift." : `Waiting ${Math.ceil(delay / 60_000)} minutes for the plan to reset.`);
      } else {
        const remote = ["list", "publish"].includes(item.kind);
        const delay = remote && item.attempts === 0 ? 60_000 : (remote ? 600_000 : 1000) * 2 ** item.attempts;
        const reason = errorDetails(error).message;
        const next = queue.fail(leaseId, reason, { retryInMs: delay, retryable: item.attempts < 3 });
        await note(terminal(next) ? "job.failed" : "job.wait", `${workItem}: ${reason}. ${terminal(next) ? "Gave up" : `Trying again in ${delay / 1000} seconds`}.`);
      }
      continue;
    } finally { clearInterval(timer); }
    if (isShuttingDown()) return;
    if (queue.get(item.id)?.leaseExpiresAt! <= now()) { queue.expireLeases(); continue; }
    if (renewalError) throw renewalError;
    if (item.kind === "close") {
      if (health.pausedAt !== undefined && item.kind === "close") {
        await log.append({ event: "tirion.recovered", message: "Tirion is working again", data: { reason: health.reason, pausedMs: now() - health.pausedAt } });
        health = { reason: "", jobs: [] };
        await saveHealth();
      } else if (health.pausedAt === undefined && health.jobs.length) {
        health = { reason: "", jobs: [] };
        await saveHealth();
      }
    }
    offlineDelay = tirionDelay = 60_000;
    queue.complete(leaseId);
    await note("job.done", `Finished ${item.kind}${item.payload.file ? ` for ${item.payload.file}` : ""}.`);
  }
}

export async function status(root: string) {
  const dirs = await readdir(root, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  let latest = "", text = "No shift recorded.";
  for (const dir of dirs.filter(e => e.isDirectory())) {
    const { events } = await readLog(join(root, dir.name));
    const last = events.at(-1);
    if (!last || last.time <= latest || !events.some(e => ["started", "resumed"].includes(e.event))) continue;
    latest = last.time;
    const count = bugCounter(); events.forEach(count);
    const state = events.findLast(e => e.event !== "heartbeat")!;
    text = `${dir.name}: ${readable(state)}. ${count()}.`;
  }
  return text;
}
