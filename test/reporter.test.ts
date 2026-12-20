import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openLog } from "../src/log.ts";
import { report, summarize, timeAccounting } from "../src/agents/reporter.ts";
it("lists unresolved empty Breaker files for a person without flagging a recovered hunt", () => {
  const base = { time: "2026-12-19T20:00:00Z", pid: 1, agent: "breaker", message: "Empty answer" };
  const events = ["a.ts", "b.ts", "a.ts"].map(file => ({ ...base, event: "breaker.empty", workItem: `hunt:${file}:r1`, data: { file, round: 1 } }));
  const text = summarize([...events, { ...base, event: "handoff", workItem: "hunt:b.ts:r1", data: {} }]);
  expect(text).toContain("Needs a person: Breaker returned no usable bugs for a.ts.");
  expect(text).not.toContain("no usable bugs for b.ts");
  expect(text.match(/no usable bugs for a.ts/g)).toHaveLength(1);
  const legacy = summarize([{ ...base, event: "hunt.failed", workItem: "hunt:old.ts:r1", data: { message: "Breaker returned no structurally valid bugs" } }]);
  expect(legacy).toContain("Needs a person: Breaker returned no usable bugs for old.ts.");
  expect(summarize([{ ...base, event: "hunt.failed", workItem: "not-a-hunt", data: { message: "Breaker returned no structurally valid bugs" } }])).not.toContain("Needs a person");
});
it("separates shift time, completed work and failed attempts instead of counting waits as work", () => {
  const event = (minute: number, kind: string, workItem = "night", message = kind) => ({ event: kind, workItem, message, time: new Date(Date.UTC(2026, 11, 19, 20, minute)).toISOString(), pid: 1 });
  const rows = [
    ...Array.from({ length: 21 }, (_, minute) => event(minute, "heartbeat")),
    event(0, "job.started", "hunt:a:r1"), event(2, "job.done", "hunt:a:r1"),
    event(2, "job.started", "list:a:r1"), event(3, "sonar.coverage"),
    event(14, "job.wait", "list:a:r1", "SonarQube scanner failed or timed out; no issue keys were changed."),
    event(16, "job.started", "list:a:r1"), event(18, "job.done", "list:a:r1"),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const text = summarize(rows);
  expect(text).toContain("Time on shift: 0.33 hours. Time working: 0.07 hours. Time lost in failed or timed-out attempts: 0.20 hours.");
  expect(text).toContain("Scanner timeouts: 1; 11.00 minutes in those scanner stages.");
  expect(text).not.toContain("hours worked");
});
it("accounts for holes, immediate scanner errors, interruptions and explicit five-minute timeouts", () => {
  const event = (minute: number, kind: string, workItem = "hunt:a:r1", message = kind, pid = 1) => ({ event: kind, workItem, message, time: new Date(Date.UTC(2026, 11, 19, 20, minute)).toISOString(), pid });
  expect(timeAccounting([])).toEqual({ shiftMs: 0, workingMs: 0, lostMs: 0, scannerMs: 0, scannerTimeouts: 0 });
  const result = timeAccounting([
    event(0, "heartbeat"), event(0, "job.started"), event(5, "heartbeat"), event(6, "job.done"),
    event(6, "job.done"), event(7, "job.started"), event(8, "job.failed", "hunt:a:r1", "SonarQube scanner failed or timed out"),
    event(8, "job.started", "publish:a:r1"), event(8, "publish.pull-request", "night"),
    event(13, "job.wait", "publish:a:r1", "SonarQube scanner timed out after five minutes"),
    event(14, "job.started"), event(16, "resumed", "night", "Resumed", 2),
    event(16, "job.done", "hunt:a:r1", "done", 2),
  ]);
  expect(result).toEqual({ shiftMs: 16 * 60_000, workingMs: 2 * 60_000, lostMs: 6 * 60_000, scannerMs: 5 * 60_000, scannerTimeouts: 1 });
});
it("replays distinct verdicts, final states, failures and rejection reasons from the journal alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "report-"));
  try {
    const log = await openLog(dir);
    await log.append({ event: "gap.carried", workItem: "gap-old", message: "Kept gap" });
    for (const [bugId, state] of [["old", "gap"], ["a", "caught"], ["a", "caught"], ["b", "gap"], ["c", "unusable"]]) {
      await log.append({ event: "bug.resumed", message: "Checked", data: { result: { bugId, state } } });
    }
    for (const event of ["resumed", "job.wait"]) await log.append({ event, message: event });
    await log.append({ event: "shift.summary", message: "Finished", data: { gaps: [{ state: "not-reached" }, { state: "proven", published: true }, { state: "proven" }, { state: "proven", published: false }, { state: "gave-up", proven: true, published: false }], rejected: ["assertion did not fail"], failed: ["publish: unavailable"] } });
    await log.close(); await report(dir);
    const text = await readFile(join(dir, "report.md"), "utf8");
    for (const part of ["2 planted, 1 caught, 1 missed", "1 proven and published", "3 proven, not published yet", "1 not-reached", "Restarts: 1. Waits: 1.", "Tests rejected: 1.", "assertion did not fail", "publish: unavailable"]) expect(text).toContain(part);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
