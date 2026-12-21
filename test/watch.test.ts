import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { readLog, type LogEvent } from "../src/log.ts";
import type { Gap } from "../src/sonar/gap-report.ts";
import { demoStatePointer, readScreen, renderScreen, screenModel, watchDirectory, watchNight } from "../src/watch.ts";

const fixture = resolve("test/fixtures/watch"), now = Date.parse("2026-12-21T20:02:00.000Z");
const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const event = (kind: string, workItem = "close:gap-b", data?: unknown, time = now): LogEvent =>
  ({ event: kind, workItem, data, time: new Date(time).toISOString(), pid: 123, message: kind });
async function savedNight() {
  const dir = await mkdtemp(join(tmpdir(), "watch-")); roots.push(dir);
  for (const file of ["log.jsonl", "night.log"]) await copyFile(join(fixture, file), join(dir, file));
  await writeFile(join(dir, "shift.json"), JSON.stringify({ end: now + 3600_000 }));
  return dir;
}

it("replays fixture counts once, current handoff, health and exactly the last ten night.log lines", async () => {
  const model = await readScreen(fixture, "fixture", now);
  expect(model.counts).toEqual({ planted: 2, caught: 1, missed: 1, proven: 0, published: 0, withdrawn: 0 });
  expect(model.work).toEqual({ agent: "referee", item: "price.js", key: "close:gap-b" });
  expect(model).toMatchObject({ running: true, stale: false, heartbeatAge: 60_000, gate: "passed", tirionFailures: 1, scannerFailures: 1 });
  const lines = (await readFile(join(fixture, "night.log"), "utf8")).trimEnd().split("\n").slice(-10);
  expect(model.lines).toEqual(lines);
  expect(renderScreen(model)).toContain(lines.join("\n"));
});

it.each(["shift.summary", "job.done"])("freezes unattended time at %s rather than later log noise or the wall clock", async kind => {
  const { events } = await readLog(fixture);
  const began = Date.parse(events[0].time), duration = (8 * 60 + 14) * 60_000, closing = began + duration;
  const ended = [...events, event(kind, "report:fixture", undefined, closing)];
  if (kind === "shift.summary") ended.push(event("job.done", "report:fixture", undefined, closing + 10_000));
  ended.push(event("heartbeat", "night", undefined, closing + 60_000), event("report.local", "night", undefined, closing + 120_000));
  for (const later of [closing + 180_000, closing + 9 * 3600_000]) {
    const model = screenModel("fixture", ended, [], new Set(), "", undefined, later);
    expect(model.unattended).toBe(duration);
    expect(model.running).toBe(false);
    expect(model.now).toBe(later);
    expect(renderScreen(model)).toContain("Unattended 8h 14m 00s");
  }
});

it("keeps counting while running and resumes counting after an earlier end marker", async () => {
  const { events } = await readLog(fixture);
  const began = Date.parse(events.find(e => e.event === "started")!.time);
  const model = (journal: LogEvent[], time: number) => screenModel("fixture", journal, [], new Set(), "", undefined, time);
  expect(model(events, now)).toMatchObject({ running: true, unattended: now - began });
  expect(model(events, now + 60_000)).toMatchObject({ running: true, unattended: now + 60_000 - began });
  // An ordinary completed job must not freeze the shift clock.
  expect(model([...events, event("job.done")], now + 60_000).unattended).toBe(now + 60_000 - began);
  for (const kind of ["shift.summary", "job.done"]) {
    const restarted = [...events, event(kind, "report:fixture"), event("resumed"), event("heartbeat")];
    expect(model(restarted, now + 60_000)).toMatchObject({ running: true, unattended: now + 60_000 - began });
    expect(model([...restarted, event("shift.summary", "night", undefined, now + 120_000)], now + 3600_000).unattended)
      .toBe(now + 120_000 - Date.parse(events[0].time));
  }
});

it("counts only plain-code proofs and completed publications, distinguishing earlier and withdrawn proofs", async () => {
  const dir = await savedNight();
  const gaps = ["local", "published", "earlier", "withdrawn", "open"].map(id => ({ key: `gap-${id}`, state: id === "withdrawn" ? "gave-up" : id === "open" ? "not-reached" : "proven",
    file: "price.js", carriedProof: id === "earlier" ? "old-night" : undefined, evidence: id === "withdrawn" ? [{ verdict: "CLOSED" }] : [] })) as Gap[];
  await writeFile(join(dir, "gaps.json"), JSON.stringify(gaps));
  const batch = join(dir, "publish/file/r1"); await mkdir(batch, { recursive: true });
  const url = "https://github.com/example/fixture/pull/1", head = "a".repeat(40), revert = "b".repeat(40);
  await writeFile(join(batch, "progress.json"), JSON.stringify({ key: "publish:price.js:r1", gaps: ["gap-withdrawn"], pr: { url }, outcome: "gave-up",
    versions: [{ head, rejected: true }, { rejected: true }], steps: ["2:rejection: refused", `2:push: ${revert}`] }));
  const passed = join(dir, "publish/other/r1"); await mkdir(passed, { recursive: true });
  await writeFile(join(passed, "progress.json"), JSON.stringify({ outcome: "proven", gaps: ["gap-published"] }));
  const events = [event("publish.pull-request"), event("publish.gate", "publish:price.js:r1"), event("publish.rejection", "publish:price.js:r1"), event("publish.push", "publish:price.js:r1")];
  events[0].message = `pull request: ${url}`; events[1].message = "gate rejected"; events[3].message = `Pushed ${revert.slice(0, 8)}`;
  await writeFile(join(dir, "log.jsonl"), (await readFile(join(dir, "log.jsonl"), "utf8")) + events.map(e => JSON.stringify(e)).join("\n") + "\n");
  const model = await readScreen(dir, "fixture", now);
  expect(model.counts).toMatchObject({ proven: 3, published: 1, withdrawn: 1 });
  expect(model.remaining).toBe(3600_000);
  expect(model.gate).toBe("rejected");
  await writeFile(join(batch, `${revert}.scan.result.json`), JSON.stringify({ status: "OK", issues: [] }));
  expect((await readScreen(dir, "fixture", now)).gate).toBe("passed");
});

it("turns stale after three minutes, never pretends old work is live, and follows a restarted PID", async () => {
  const { events } = await readLog(fixture);
  const beat = Date.parse(events.at(-1)!.time);
  expect(screenModel("fixture", events, [], new Set(), "", 0, beat + 180_000)).toMatchObject({ running: true, stale: false, remaining: 0 });
  const stale = screenModel("fixture", events, [], new Set(), "", undefined, beat + 180_001);
  expect(stale).toMatchObject({ running: false, stale: true, work: undefined });
  expect(renderScreen(stale, 80, true)).toContain("\x1b[31mHeartbeat age:");
  expect(renderScreen(stale)).toContain("shift not running");
  const restarted = [...events, { ...event("heartbeat"), pid: 456 }, { ...event("resumed"), pid: 456 }, { ...event("job.started", "hunt:new.ts:r1"), pid: 456 }];
  expect(screenModel("fixture", restarted, [], new Set(), "", undefined, now)).toMatchObject({ running: true, stale: false, work: { agent: "breaker" } });
  expect(screenModel("fixture", [...events, { ...event("heartbeat"), pid: 456 }], [], new Set(), "", undefined, beat + 240_000).running).toBe(false);
});

it.each(["job.done", "job.wait", "job.failed"])("clears work on %s and ignores an unrelated completion", async kind => {
  const { events } = await readLog(fixture);
  expect(screenModel("fixture", [...events, event(kind, "other")], [], new Set(), "", undefined, now).work?.agent).toBe("referee");
  expect(screenModel("fixture", [...events, event(kind)], [], new Set(), "", undefined, now).work).toBeUndefined();
});
it.each(["shutdown", "power.low"])("shows a stopped shift immediately after %s", async kind => {
  const { events } = await readLog(fixture);
  expect(screenModel("fixture", [...events, event(kind)], [], new Set(), "", undefined, now).running).toBe(false);
});
it("shows unknowns before startup, clears old work on resume/summary, and handles all job kinds", async () => {
  const { events } = await readLog(fixture);
  expect(screenModel("empty", [])).toMatchObject({ running: false, gate: "unknown", heartbeatAge: undefined, remaining: undefined, unattended: undefined });
  expect(screenModel("resume", [event("heartbeat"), event("resumed")], [], new Set(), "", undefined, now).unattended).toBe(0);
  for (const reset of ["resumed", "shift.summary"]) expect(screenModel("fixture", [...events, event(reset)], [], new Set(), "", undefined, now).work).toBeUndefined();
  expect(screenModel("fixture", [...events, event("job.done", "report:fixture")], [], new Set(), "", undefined, now).running).toBe(false);
  expect(screenModel("fixture", [...events, event("job.done", "report:fixture"), event("resumed")], [], new Set(), "", undefined, now).running).toBe(true);
  for (const [kind, agent] of [["close", "writer"], ["list", "referee"], ["publish", "referee"], ["report", "reporter"], ["other", "system"]]) {
    const model = screenModel("fixture", [...events, event("job.started", `${kind}:item`), event("handoff", `${kind}:item`, { to: { id: "untrusted" } })], [], new Set(), "", undefined, now);
    expect(model.work).toMatchObject({ agent, item: `${kind}:item` });
  }
});

it.each([80, 40, 10, 2, 1])("keeps every line within %s columns and neutralizes terminal controls and secrets", async columns => {
  const model = await readScreen(fixture, "very-long-night-".repeat(10), now);
  vi.stubEnv("GH_TOKEN", "fake-private-token");
  model.lines = ["\x1b[2J\x1b]0;title\x07中文\t\r fake-private-token " + "x".repeat(200)];
  const output = renderScreen(model, columns, true);
  const plain = stripVTControlCharacters(output);
  expect(plain.split("\n").every(line => line.length < columns || columns === 1 && line.length === 1)).toBe(true);
  expect(plain).not.toContain("fake-private-token");
  expect(output).not.toMatch(/\x1b\[2J|\x1b\]0/);
});

it("preserves Unicode log text while conservatively budgeting wide terminal cells", async () => {
  const model = await readScreen(fixture, "fixture", now);
  model.lines = ["A customer’s 中文 order 🌙", "中文".repeat(80), "e\u0301".repeat(80)];
  const lines = renderScreen(model, 80).split("\n");
  expect(lines).toContain("A customer’s 中文 order 🌙");
  for (const line of lines) expect([...line].reduce((n, char) => n + (char.codePointAt(0)! < 128 ? 1 : 2), 0)).toBeLessThan(80);
});
it("uses only the selected project's state and shares the demo pointer without creating it", async () => {
  const dir = await savedNight(), pointer = join(dir, "current.json");
  expect(await watchDirectory(dir, "tonight")).toBe(join(dir, "tonight"));
  expect(demoStatePointer("/repo")).toMatch(/nightproof-demo-.*current.json$/);
  vi.stubEnv("NIGHTPROOF_DEMO_STATE", pointer);
  expect(demoStatePointer("/repo")).toBe(pointer);
  expect(await watchDirectory("/unused", "demo", true)).toBeUndefined();
  expect((await readScreen(undefined, "demo")).warning).toContain("Waiting for the demo");
  await expect(readFile(pointer)).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(pointer, JSON.stringify({ directory: dir }));
  expect(await watchDirectory("/unused", "demo", true)).toBe(join(dir, "runs/demo"));
  await writeFile(pointer, JSON.stringify({ directory: join(dir, "new") }));
  expect(await watchDirectory("/unused", "demo", true)).toBe(join(dir, "new/runs/demo"));
});

it("reads a real-shaped night without changing any bytes or mtimes, making directories or calling the network", async () => {
  const dir = await savedNight(), fetcher = vi.fn(() => { throw Error("No network allowed"); });
  vi.stubGlobal("fetch", fetcher);
  try {
    const snapshot = async () => Promise.all((await readdir(dir)).sort().map(async file => ({ file, bytes: await readFile(join(dir, file), "utf8"), mtime: (await stat(join(dir, file))).mtimeMs })));
    const before = await snapshot();
    await readScreen(dir, "fixture", now); await readScreen(dir, "fixture", now + 2000);
    expect(await snapshot()).toEqual(before); expect(fetcher).not.toHaveBeenCalled();
    const missing = join(dir, "missing");
    expect((await readScreen(missing, "missing", now)).warning).toContain("Waiting");
    await expect(stat(missing)).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(join(dir, "log.jsonl"), (await readFile(join(dir, "log.jsonl"), "utf8")) + '{"time":');
    const partial = await readScreen(dir, "fixture", now);
    expect(partial.warning).toContain("Log incomplete"); expect(partial.counts.planted).toBe(2);
  } finally { vi.unstubAllGlobals(); }
});

it.each([true, false])("refreshes after unreadable files and exits cleanly on Ctrl+C, tty=%s", async isTTY => {
  const dir = await savedNight(), before = process.listenerCount("SIGINT");
  let attempts = 0, frames = 0;
  const output = { isTTY, columns: 80, write: vi.fn((_text: string) => {
    if (_text.includes("Nightproof |") && ++frames === 2) process.emit("SIGINT");
    return true;
  }) };
  const directory = async () => { if (++attempts === 1) throw Error("temporary failure"); return dir; };
  await watchNight(directory, "fixture", output);
  const text = output.write.mock.calls.map(([line]) => line).join("");
  expect(attempts).toBe(2); expect(text).toContain("Night files unavailable; retrying.");
  expect(text).toContain("Planted 2 | Caught 1 | Missed 1");
  expect(text.includes("\x1b[?1049h\x1b[?25l")).toBe(isTTY);
  if (isTTY) expect(text.endsWith("\x1b[?25h\x1b[?1049l")).toBe(true);
  expect(process.listenerCount("SIGINT")).toBe(before);
}, 10_000);

it("restores the terminal and removes signal handlers even if output fails", async () => {
  const before = process.listenerCount("SIGINT");
  const output = { isTTY: true, columns: undefined, write: vi.fn((_text: string) => true).mockImplementationOnce(() => { throw Error("closed terminal"); }) };
  await expect(watchNight(async () => undefined, "empty", output)).rejects.toThrow("closed terminal");
  expect(output.write).toHaveBeenLastCalledWith("\x1b[?25h\x1b[?1049l");
  expect(process.listenerCount("SIGINT")).toBe(before);
});
