import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMemory } from "../src/memory.ts";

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

async function start(log = { append: vi.fn(async () => {}) }) {
  const memory = await openMemory(join(directory, "nested", "memory.sqlite"), log);
  memories.push(memory);
  return memory;
}

describe("openMemory", () => {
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
        content: "Writer only", importance: 1,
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

  it("keeps repeated hunts and different results while capping recall at ten", async () => {
    const memory = await start();
    await memory.rememberBreaker("src/a.ts", bug, { state: "caught", caughtBy: "full" });
    await memory.rememberBreaker("src/a.ts", bug, { state: "caught" });
    expect(await memory.recallBreaker("src/a.ts")).toEqual(expect.arrayContaining([
      expect.stringContaining("caught by the full tests"), expect.stringContaining("was caught."),
    ]));
    for (let index = 0; index < 12; index++) {
      await memory.rememberBreaker("src/a.ts", bug, { state: "gap" });
    }
    expect(await memory.recallBreaker("src/a.ts")).toHaveLength(10);
  });

  it("logs every successful recall and write with agent, file and count", async () => {
    const log = { append: vi.fn(async () => {}) };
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
