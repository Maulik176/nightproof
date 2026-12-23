import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMemory } from "../src/memory.ts";
import type { RunLog } from "../src/log.ts";

let directory: string;
let memories: Awaited<ReturnType<typeof openMemory>>[];
const bug = {
  id: "bug-1", original: 'return "🌙";\n// original',
  replacement: 'return "";\n// replacement', userSees: "The night label is blank.\nNo moon appears.",
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nightproof-memory-"));
  memories = [];
});

afterEach(async () => {
  for (const memory of memories) memory.close();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function start(log: Pick<RunLog, "append"> = { append: vi.fn(async () => {}) }) {
  const memory = await openMemory(join(directory, "nested", "memory.sqlite"), log);
  memories.push(memory);
  return memory;
}

describe("openMemory", () => {
  it("keeps one lesson per rule for the whole project and recalls at most five", async () => {
    const memory = await start();
    const seen = (rule: string, key: string, time: string) => ({ rule, key, time, message: `Message of ${key}` });
    for (let i = 1; i <= 6; i++) await memory.rememberLesson("project", seen(`rule-${i}`, "night:a.ts", `2026-12-0${i}`));
    await memory.rememberLesson("project", { ...seen("rule-1", "night:b.ts", "2026-11-01"), repair: { file: "b.ts", change: "+ b", time: "2026-11-01" } });
    await memory.rememberLesson("project", { ...seen("rule-1", "night:c.ts", "2026-10-01"), repair: { file: "c.ts", change: "+ c", time: "2026-10-01" } });
    const lessons = await memory.recallLessons("project");
    expect(lessons.map(l => l.rule)).toEqual(["rule-1", "rule-6", "rule-5", "rule-4", "rule-3"]);
    expect(lessons[0]).toMatchObject({ message: "Message of night:a.ts", rejections: ["night:a.ts", "night:b.ts", "night:c.ts"], repair: { file: "b.ts" } });
    expect(await memory.recallLessons("other")).toEqual([]);
  });
  it("does not lose or duplicate a lesson when logging it fails and the write is repeated", async () => {
    const log = { append: vi.fn<RunLog["append"]>(async () => {}) }, failure = new Error("Log failed after the lesson committed");
    log.append.mockRejectedValueOnce(failure);
    const seen = { rule: "typescript:S5906", key: "night:a.ts", time: "2026-12-01", message: "Be specific" };
    const first = await start(log);
    await expect(first.rememberLesson("project", seen)).rejects.toBe(failure);
    first.close();
    memories = [];
    const second = await start(log);
    await second.rememberLesson("project", seen);
    expect(await second.recallLessons("project")).toEqual([{ rule: seen.rule, message: seen.message, lastSeen: seen.time, rejections: [seen.key] }]);
  });
  it("remembers a Writer rejection only once across restart and only for its source file", async () => {
    const first = await start();
    await first.rememberWriter("a.ts", "night:gap:1", "Missing assertion", "suite passed");
    first.close(); memories = [];
    const next = await start();
    await next.rememberWriter("a.ts", "night:gap:1", "Missing assertion", "suite passed");
    expect(await next.recallWriter("a.ts")).toEqual(["Rejected: Missing assertion\nEvidence: suite passed"]);
    expect(await next.recallWriter("b.ts")).toEqual([]);
  });
  it("stores Writer evidence without deleted Referee paths or report chatter", async () => {
    const memory = await start();
    await memory.rememberWriter("a.ts", "sanitized", "Real code failed", "AssertionError: expected 2 to be 1\n at /tmp/night/copies/referee-123-456-abc/src/a.test.ts:9:3\nJSON report written to /tmp/night/copies/referee-123-456-abc/.nightproof.json\n");
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      const [record] = await store.list("agent");
      expect(record.content).not.toContain("/copies/referee-");
      expect(record.content).not.toContain("JSON report written to");
      expect(record.content).toContain("AssertionError: expected 2 to be 1");
      expect(record.content).toContain("src/a.test.ts:9:3");
    } finally { store.close(); }
  });
  it("creates parents, persists exact bug text and recalls it after reopening", async () => {
    const first = await start();
    await first.rememberBreaker("src/moon.ts", bug, { state: "gap" });
    first.close();
    memories = [];
    const second = await start();
    const recalled = await second.recallBreaker("src/moon.ts");
    expect(recalled).toHaveLength(1);
    for (const text of [bug.original, bug.replacement, bug.userSees, "missed (a gap)"]) {
      expect(recalled[0]).toContain(text);
    }
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      expect(await store.list("agent")).toEqual([expect.objectContaining({
        scope: "agent", agentId: "breaker", tags: ["file:src/moon.ts", "gap"],
        importance: 0.5, metadata: { bugId: bug.id, result: "gap" },
      })]);
    } finally {
      store.close();
    }
  });

  it("isolates exact file tags and agents, and recalls empty files", async () => {
    const memory = await start();
    await memory.rememberBreaker("src/a.ts", bug, { state: "caught", caughtBy: "related" });
    await memory.rememberBreaker("src/a.tsx", bug, { state: "unusable" });
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      await store.put({
        scope: "agent", agentId: "writer", tags: ["file:src/a.ts"],
        content: "Bug Writer only", importance: 1,
      });
    } finally {
      store.close();
    }
    expect(await memory.recallBreaker("src/a.ts")).toEqual([
      expect.stringContaining("caught by the related tests"),
    ]);
    expect(await memory.recallBreaker("src/a.tsx")).toEqual([expect.stringContaining("unusable")]);
    expect(await memory.recallBreaker("missing.ts")).toEqual([]);
  });

  it("keeps unkeyed attempts and different results while capping recall at fifty", async () => {
    const memory = await start();
    await memory.rememberBreaker("src/a.ts", bug, { state: "caught", caughtBy: "full" });
    await memory.rememberBreaker("src/a.ts", bug, { state: "caught" });
    expect(await memory.recallBreaker("src/a.ts")).toEqual(expect.arrayContaining([
      expect.stringContaining("caught by the full tests"), expect.stringContaining("was caught."),
    ]));
    for (let index = 0; index < 51; index++) {
      await memory.rememberBreaker("src/a.ts", bug, { state: "gap" });
    }
    expect(await memory.recallBreaker("src/a.ts")).toHaveLength(50);
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      expect(await store.list("agent")).toHaveLength(53);
    } finally {
      store.close();
    }
  });

  it("remembers keyed occurrences once across reopen but keeps later hunts and occurrences", async () => {
    const log = { append: vi.fn<RunLog["append"]>(async () => {}) };
    const key = "night-1:hunt:src/a.ts:r1:bug:0";
    const first = await start(log);
    await first.rememberBreaker("src/a.ts", bug, { state: "gap" }, key);
    first.close();
    memories = [];
    const second = await start(log);
    await second.rememberBreaker("src/a.ts", bug, { state: "gap" }, key);
    await second.rememberBreaker("src/a.ts", bug, { state: "gap" }, "night-1:hunt:src/a.ts:r1:bug:1");
    await second.rememberBreaker("src/a.ts", bug, { state: "gap" }, "night-1:hunt:src/a.ts:r2:bug:0");
    await second.rememberBreaker("src/a.ts", bug, { state: "gap" }, "night-2:hunt:src/a.ts:r1:bug:0");
    expect(await second.recallBreaker("src/a.ts")).toHaveLength(4);
    const writes = log.append.mock.calls.filter(([entry]) => entry.event === "memory.write");
    expect(writes.map(([entry]) => entry.data)).toEqual(
      [1, 0, 1, 1, 1].map((count) => ({ file: "src/a.ts", count })),
    );
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      const records = await store.list("agent");
      expect(records).toHaveLength(4);
      expect(records[0]?.metadata).toEqual({ bugId: bug.id, result: "gap", recordKey: key });
    } finally {
      store.close();
    }
  });

  it("does not duplicate a committed row when logging fails and the caller reopens and retries", async () => {
    const failure = new Error("Log failed after memory committed");
    const log = { append: vi.fn<RunLog["append"]>(async () => {}) };
    log.append.mockRejectedValueOnce(failure);
    const first = await start(log);
    const key = "night-1:hunt:src/a.ts:r1:bug:0";
    await expect(first.rememberBreaker("src/a.ts", bug, { state: "unusable" }, key))
      .rejects.toBe(failure);
    first.close();
    memories = [];
    const second = await start(log);
    await second.rememberBreaker("src/a.ts", bug, { state: "unusable" }, key);
    expect(await second.recallBreaker("src/a.ts")).toEqual([expect.stringContaining("unusable")]);
    expect(log.append.mock.calls.filter(([entry]) => entry.event === "memory.write")
      .map(([entry]) => entry.data)).toEqual([
      { file: "src/a.ts", count: 1 }, { file: "src/a.ts", count: 0 },
    ]);
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    try {
      expect(await store.list("agent")).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it("finds replay markers beyond the recall cap and ignores other agents' markers", async () => {
    const memory = await start();
    const store = await SqliteMemoryStore.open(join(directory, "nested", "memory.sqlite"));
    const key = "night-1:hunt:src/a.ts:r1:bug:51";
    try {
      await store.put({
        scope: "agent", agentId: "writer", tags: ["file:src/a.ts"],
        content: "Bug Writer only", importance: 1, metadata: { recordKey: key },
      });
      for (let index = 0; index < 52; index++) {
        await memory.rememberBreaker("src/a.ts", { ...bug, id: `bug-${index}` }, { state: "gap" }, `night-1:hunt:src/a.ts:r1:bug:${index}`);
      }
      const records = await store.list("agent");
      const recalled = await memory.recallBreaker("src/a.ts");
      expect(recalled).toHaveLength(50);
      expect(recalled.every((content) => content.includes("missed (a gap)"))).toBe(true);
      const omitted = records.find((record) => record.agentId === "breaker"
        && !recalled.includes(record.content));
      if (!omitted || typeof omitted.metadata?.recordKey !== "string") {
        throw new Error("Expected a keyed Breaker record outside the recall cap");
      }
      await memory.rememberBreaker("src/a.ts", bug, { state: "gap" }, omitted.metadata.recordKey);
      expect(await store.list("agent")).toEqual(records);
    } finally {
      store.close();
    }
  });

  it("serializes overlapping keyed writes and permits retry after a logging failure", async () => {
    const failure = new Error("Log failed");
    const log = { append: vi.fn<RunLog["append"]>(async () => {}) };
    log.append.mockRejectedValueOnce(failure);
    const memory = await start(log);
    const key = "night-1:hunt:src/a.ts:r1:bug:0";
    const writes = await Promise.allSettled([
      memory.rememberBreaker("src/a.ts", bug, { state: "gap" }, key),
      memory.rememberBreaker("src/a.ts", bug, { state: "gap" }, key),
      memory.rememberBreaker("src/a.ts", bug, { state: "gap" }, key),
    ]);
    expect(writes).toEqual([
      { status: "rejected", reason: failure },
      { status: "fulfilled", value: undefined },
      { status: "fulfilled", value: undefined },
    ]);
    expect(await memory.recallBreaker("src/a.ts")).toHaveLength(1);
  });

  it("logs every successful recall and write with agent, file and count", async () => {
    const log = { append: vi.fn<RunLog["append"]>(async () => {}) };
    const memory = await start(log);
    await memory.recallBreaker("src/a.ts");
    await memory.rememberBreaker("src/a.ts", bug, { state: "gap" });
    await memory.recallBreaker("src/a.ts");
    expect(log.append.mock.calls).toEqual([
      [expect.objectContaining({ event: "memory.recall", agent: "breaker", data: { file: "src/a.ts", count: 0 } })],
      [expect.objectContaining({ event: "memory.write", agent: "breaker", data: { file: "src/a.ts", count: 1 } })],
      [expect.objectContaining({ event: "memory.recall", agent: "breaker", data: { file: "src/a.ts", count: 1 } })],
    ]);
  });

  it("propagates logging errors instead of hiding unlogged operations", async () => {
    const failure = new Error("Log failed");
    const memory = await start({ append: vi.fn(async () => { throw failure; }) });
    await expect(memory.recallBreaker("src/a.ts")).rejects.toBe(failure);
    await expect(memory.rememberBreaker("src/a.ts", bug, { state: "unusable" })).rejects.toBe(failure);
  });
});
