import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findHeartbeatHoles, HEARTBEAT_MS, openLog, readLog,
  type LogEvent, type LogInput, type RunLog,
} from "../src/log.ts";

const BASE = Date.parse("2026-01-01T00:00:00.000Z");
let directory: string;
let logs: RunLog[];

function event(offset = 0, name = "heartbeat"): LogEvent {
  return { time: new Date(BASE + offset).toISOString(), pid: 123, event: name, message: "Ready", workItem: "night" };
}

function jsonLine(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

async function start(path = directory): Promise<RunLog> {
  const log = await openLog(path);
  logs.push(log);
  return log;
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nightproof-log-"));
  logs = [];
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(BASE);
});

afterEach(async () => {
  await Promise.all(logs.map((log) => log.close().catch(() => {})));
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true });
});

describe("openLog", () => {
  it("creates the run directory and records metadata and readable one-line events", async () => {
    const path = join(directory, "new", "night");
    const log = await start(path);
    await log.append({
      event: "handoff", message: "First\nsecond 🌙", agent: "breaker", workItem: "hunt:file:r1",
      data: { count: 2, message: "extra\nline" },
    });
    const result = await readLog(path);
    expect(result.warnings).toEqual([]);
    expect(result.events).toEqual([
      { time: new Date(BASE).toISOString(), pid: process.pid, event: "heartbeat", message: "Heartbeat", workItem: "night" },
      {
        time: new Date(BASE).toISOString(), pid: process.pid,
        event: "handoff", message: "First\nsecond 🌙", agent: "breaker", workItem: "hunt:file:r1",
        data: { count: 2, message: "extra\nline" },
      },
    ]);
    const text = await readFile(join(path, "night.log"), "utf8");
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toMatch(/^\d\d:\d\d  breaker  First second 🌙\n$/);
    expect(log.error).toBeUndefined();
  });

  it("keeps machine events only in JSON while preserving human lines", async () => {
    const log = await start();
    const names = ["heartbeat.hole", "hunt.checkpoint", "close.checkpoint", "memory.recalled", "memory.written", "tirion.session", "tirion.session.deleted"];
    for (const event of names) await log.append({ event, message: `Internal ${event}` });
    await log.append({ event: "ready", message: "The crew is ready." });
    expect((await readLog(directory)).events.map(e => e.event)).toEqual(["heartbeat", ...names, "ready"]);
    expect(await readFile(join(directory, "night.log"), "utf8")).toMatch(/^\d\d:\d\d  system  The crew is ready\.\n$/);
  });

  it("uses the run work item for heartbeats and events without an override", async () => {
    const log = await openLog(directory, "report:2026-01-01");
    logs.push(log);
    await log.append({ event: "start", message: "Starting" });
    expect((await readLog(directory)).events.map((value) => value.workItem)).toEqual([
      "report:2026-01-01", "report:2026-01-01",
    ]);
    await expect(openLog(join(directory, "invalid"), " ")).rejects.toThrow("workItem must name");
  });

  it("serializes concurrent writes and snapshots caller data before queuing", async () => {
    const log = await start();
    const data = { count: 1 };
    const first = log.append({ event: "first", message: "One", data });
    data.count = 99;
    const pending = Array.from({ length: 30 }, (_, index) =>
      log.append({ event: `item:${index}`, message: "Queued" }));
    await Promise.all([first, ...pending]);
    await log.flush();
    const { events } = await readLog(directory);
    expect(events[1]?.data).toEqual({ count: 1 });
    expect(events.slice(2).map((value) => value.event)).toEqual(
      Array.from({ length: 30 }, (_, index) => `item:${index}`),
    );
    expect((await readFile(join(directory, "night.log"), "utf8")).split("\n")).toHaveLength(32);
  });

  it("writes every minute and stops immediately while draining queued writes on close", async () => {
    const log = await start();
    await vi.advanceTimersByTimeAsync(2 * HEARTBEAT_MS);
    await log.flush();
    const pending = log.append({ event: "stop", message: "Closing" });
    await log.close();
    await pending;
    const before = await readFile(join(directory, "log.jsonl"), "utf8");
    expect((await readLog(directory)).events.map((value) => value.time)).toEqual([
      new Date(BASE).toISOString(), new Date(BASE + HEARTBEAT_MS).toISOString(),
      new Date(BASE + 2 * HEARTBEAT_MS).toISOString(), new Date(BASE + 2 * HEARTBEAT_MS).toISOString(),
    ]);
    await vi.advanceTimersByTimeAsync(5 * HEARTBEAT_MS);
    await log.close();
    await expect(log.append({ event: "late", message: "No" })).rejects.toThrow("Log is closed");
    expect(await readFile(join(directory, "log.jsonl"), "utf8")).toBe(before);
  });

  it("logs an overdue heartbeat after clock jumps without inventing missed beats", async () => {
    const log = await start();
    vi.setSystemTime(BASE + 4 * HEARTBEAT_MS);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    await log.flush();
    const { events } = await readLog(directory);
    const hole = { began: new Date(BASE + HEARTBEAT_MS).toISOString(), durationMs: 4 * HEARTBEAT_MS };
    expect(events.map((value) => value.event)).toEqual(["heartbeat", "heartbeat.hole", "heartbeat"]);
    expect(events[1]?.data).toEqual(hole);
    expect(findHeartbeatHoles(events)).toEqual([hole]);
    await log.append({ event: "ready", message: "Ready" });
    expect(await readFile(join(directory, "night.log"), "utf8")).not.toContain("Heartbeat");
  });

  it("detects restart holes and preserves earlier records in both logs", async () => {
    const original = jsonLine(event());
    await writeFile(join(directory, "log.jsonl"), original);
    await writeFile(join(directory, "night.log"), "old readable record");
    vi.setSystemTime(BASE + 5 * HEARTBEAT_MS);
    await start();
    expect((await readFile(join(directory, "log.jsonl"), "utf8")).startsWith(original)).toBe(true);
    expect((await readFile(join(directory, "night.log"), "utf8")).startsWith("old readable record\n")).toBe(true);
    expect((await readLog(directory)).events.map((value) => value.event)).toEqual([
      "heartbeat", "heartbeat.hole", "heartbeat",
    ]);
  });

  it.each(["", "\n"])("recovers a broken tail append-only, including trailing newline %j", async (ending) => {
    const original = `${jsonLine(event(0, "start"))}{"truncated":${ending}`;
    await writeFile(join(directory, "log.jsonl"), original);
    const first = await start();
    await first.append({ event: "later", message: "Still readable" });
    await first.close();
    const content = await readFile(join(directory, "log.jsonl"), "utf8");
    expect(content.startsWith(original)).toBe(true);
    const result = await readLog(directory);
    expect(result.events.map((value) => value.event)).toEqual(["start", "log.recovery", "heartbeat", "later"]);
    expect(result.warnings).toEqual([{
      line: 2, message: "Skipped broken recovered log.jsonl line 2", recovered: true,
    }]);
    expect(await readFile(join(directory, "night.log"), "utf8")).toContain("Skipped broken final log.jsonl line 2");
    await start();
    expect((await readLog(directory)).events.filter((value) => value.event === "log.recovery")).toHaveLength(1);
  });

  it("recovers repeatedly torn recovery markers without changing old bytes", async () => {
    const path = join(directory, "log.jsonl"), original = 'broken\n{"time":"2026\n{"event":"log.rec';
    await writeFile(path, original);
    await (await start()).close();
    expect((await readFile(path, "utf8")).startsWith(original)).toBe(true);
    expect((await readLog(directory)).warnings).toMatchObject([{ line: 1, recovered: true }]);
  });

  it("adds only a separator for a valid unterminated final record", async () => {
    const original = JSON.stringify(event());
    await writeFile(join(directory, "log.jsonl"), original);
    await start();
    expect((await readFile(join(directory, "log.jsonl"), "utf8")).startsWith(`${original}\n`)).toBe(true);
    const result = await readLog(directory);
    expect(result.events.map((value) => value.event)).toEqual(["heartbeat", "heartbeat"]);
    expect(result.warnings).toEqual([]);
  });

  it("refuses interior corruption without modifying either existing log", async () => {
    const original = `broken\n${jsonLine(event())}`;
    await writeFile(join(directory, "log.jsonl"), original);
    await writeFile(join(directory, "night.log"), "keep");
    await expect(openLog(directory)).rejects.toThrow("Corrupt log.jsonl at line 1");
    expect(await readFile(join(directory, "log.jsonl"), "utf8")).toBe(original);
    expect(await readFile(join(directory, "night.log"), "utf8")).toBe("keep");
  });

  it("latches timer filesystem errors, stops the timer and exposes failure to callers", async () => {
    const log = await start();
    await rm(join(directory, "log.jsonl"));
    await mkdir(join(directory, "log.jsonl"));
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    await expect(log.flush()).rejects.toThrow();
    expect(log.error).toBeInstanceOf(Error);
    const originalError = log.error;
    await rm(join(directory, "log.jsonl"), { recursive: true });
    await writeFile(join(directory, "log.jsonl"), "unchanged");
    const content = await readFile(join(directory, "log.jsonl"), "utf8");
    await vi.advanceTimersByTimeAsync(2 * HEARTBEAT_MS);
    await expect(log.append({ event: "no-retry", message: "No" })).rejects.toBe(originalError);
    await expect(log.close()).rejects.toBe(originalError);
    expect(await readFile(join(directory, "log.jsonl"), "utf8")).toBe(content);
  });

  it("propagates initial and foreground write failures", async () => {
    await mkdir(join(directory, "night.log"));
    await expect(openLog(directory)).rejects.toThrow();
    await rm(join(directory, "night.log"), { recursive: true });
    const log = await start();
    await rm(join(directory, "log.jsonl"));
    await mkdir(join(directory, "log.jsonl"));
    await expect(log.append({ event: "failure", message: "Fail" })).rejects.toThrow();
    await expect(log.flush()).rejects.toBe(log.error);
  });

  it.each([
    { event: "", message: "Bad" }, { event: "bad", message: 3 },
    { event: "bad", message: "Bad", agent: 1 },
    { event: "bad", message: "Bad", workItem: false },
      { event: "bad", message: "Bad", workItem: "  " },
    { event: "log.recovery", message: "Reserved" },
    { event: "bad", message: "Bad", data: 1n },
  ])("rejects invalid input without poisoning later writes (%#)", async (input) => {
    const log = await start();
    await expect(log.append(input as LogInput)).rejects.toThrow();
    await log.append({ event: "good", message: "Okay" });
    expect((await readLog(directory)).events.map((value) => value.event)).toEqual(["heartbeat", "good"]);
    expect(log.error).toBeUndefined();
  });
});

describe("readLog", () => {
  it("returns empty events and warnings for a missing or empty log", async () => {
    expect(await readLog(directory)).toEqual({ events: [], warnings: [] });
    await writeFile(join(directory, "log.jsonl"), "");
    expect(await readLog(directory)).toEqual({ events: [], warnings: [] });
  });

  it.each(["{broken", "{broken\n", "null", "[]", "{}", "42"])(
    "explicitly warns for an invalid final record %j", async (tail) => {
      await writeFile(join(directory, "log.jsonl"), `${jsonLine(event())}${tail}`);
      expect(await readLog(directory)).toEqual({
        events: [event()], warnings: [{ line: 2, message: "Skipped broken final log.jsonl line 2", recovered: false }],
      });
    },
  );

  it.each([
    { ...event(), time: "not-a-date" }, { ...event(), time: "2026-01-01" },
    { ...event(), pid: 0 }, { ...event(), pid: 1.5 },
    { ...event(), workItem: undefined }, { ...event(), workItem: "" },
    { ...event(), recovery: { line: 1, sha256: "bad" } },
    { ...event(), event: "log.recovery", recovery: null },
    { ...event(), event: "log.recovery", recovery: { line: 0, sha256: "a".repeat(64) } },
    { ...event(), event: "log.recovery", recovery: { line: 1, sha256: 123 } },
    { ...event(), event: "log.recovery", recovery: { line: 1, sha256: "bad" } },
  ])("does not silently accept corrupt interior event schemas (%#)", async (invalid) => {
    await writeFile(join(directory, "log.jsonl"), jsonLine(invalid) + jsonLine(event()));
    await expect(readLog(directory)).rejects.toThrow("Corrupt log.jsonl at line 1");
  });

  it("does not accept an unrelated recovery marker as permission to ignore corruption", async () => {
    await writeFile(join(directory, "log.jsonl"), `broken\n${jsonLine({
      ...event(), event: "log.recovery", recovery: { line: 1, sha256: "a".repeat(64) },
    })}`);
    await expect(readLog(directory)).rejects.toThrow("Corrupt log.jsonl at line 1");
  });

  it("propagates non-missing filesystem errors", async () => {
    await mkdir(join(directory, "log.jsonl"));
    await expect(readLog(directory)).rejects.toThrow();
    await writeFile(join(directory, "not-a-directory"), "file");
    await expect(readLog(join(directory, "not-a-directory"))).rejects.toMatchObject({ code: "ENOTDIR" });
  });
});

describe("findHeartbeatHoles", () => {
  it("counts only overdue time between heartbeats, ignoring non-beats and allowing jitter", () => {
    expect(findHeartbeatHoles([])).toEqual([]);
    expect(findHeartbeatHoles([event()])).toEqual([]);
    expect(findHeartbeatHoles([
      event(), event(60_000), event(150_000), event(151_000, "work"), event(270_000),
    ])).toEqual([{ began: new Date(BASE + 210_000).toISOString(), durationMs: 60_000 }]);
  });

  it("reports separate holes and ignores backwards clock movement", () => {
    expect(findHeartbeatHoles([event(), event(120_000), event(0), event(180_000)])).toEqual([
      { began: new Date(BASE + 60_000).toISOString(), durationMs: 60_000 },
      { began: new Date(BASE + 60_000).toISOString(), durationMs: 120_000 },
    ]);
  });
});
