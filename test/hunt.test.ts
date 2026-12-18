import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import { afterEach, expect, it } from "vitest";
import { hunt, readHuntCheckpoint } from "../src/flows/hunt.ts";
import type { LogInput } from "../src/log.ts";
import { openMemory } from "../src/memory.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

let directory: string;
let memory: Awaited<ReturnType<typeof openMemory>> | undefined;
afterEach(async () => { memory?.close(); memory = undefined; if (directory) await rm(directory, { recursive: true, force: true }); });
it("runs Breaker then Referee, checkpoints both, writes receipts and recalls a previous hunt after reopening", async () => {
  const f = await fixture(); directory = f.directory;
  const path = join(directory, "memory.sqlite");
  memory = await openMemory(path, f.log);
  const prompts: string[] = [];
  const fakeBreaker: ModelProvider = { id: "fake", supports: ["text"], async generate(request) {
    prompts.push(request.messages.at(-1)!.content as string);
    return { content: JSON.stringify({ bugs: suggestions }) };
  } };
  const options = { ...f, memory, fakeBreaker, file: "price.js", count: 4, round: 1, uncoveredLines: [3] };
  const first = await hunt(options);
  expect(first.skipped).toBe(false);
  expect(first.results.map(result => [result.state, result.caughtBy])).toEqual([
    ["caught", "related"], ["caught", "full"], ["gap", undefined], ["unusable", undefined],
  ]);
  expect(prompts[0]).toContain("uncovered lines: 3");
  const [job] = await readdir(join(f.nightDir, "hunts"));
  const jobDir = join(f.nightDir, "hunts", job);
  const checkpoint = await readHuntCheckpoint(join(jobDir, "checkpoint.json"));
  expect(checkpoint).toBeTruthy();
  for (const [from, to] of [["breaker", "referee"], ["referee", "reporter"]]) {
    expect(JSON.parse(await readFile(join(jobDir, `${from}-handoff.json`), "utf8"))).toMatchObject({
      from: { id: from }, to: { id: to }, workItem: "hunt:price.js:r1",
    });
  }
  expect(f.events.filter(event => event.event === "hunt.checkpoint").length).toBeGreaterThanOrEqual(2);
  expect(f.events.filter(event => event.event === "handoff")).toHaveLength(2);
  expect(f.events.filter(event => event.event === "memory.write")).toHaveLength(4);
  memory.close(); memory = await openMemory(path, f.log);
  const second = await hunt({ ...options, memory, round: 2 });
  expect(second.results.map(result => result.state)).toEqual(first.results.map(result => result.state));
  for (const bug of suggestions) {
    expect(prompts[1]).toContain(bug.original);
    expect(prompts[1]).toContain(bug.replacement);
    expect(prompts[1]).toContain(bug.userSees);
  }
  expect(prompts[1]).toContain("missed (a gap)");
  expect(prompts[1]).toContain("Do not repeat");
  expect(await readdir(join(f.nightDir, "copies"))).toEqual([]);
  expect((await f.git("status", "--porcelain")).stdout.trim()).toBe("?? node_modules");
}, 60_000);
it("skips a project whose full suite already fails and writes no false verdicts or memories", async () => {
  const f = await fixture(); directory = f.directory;
  await writeFile(join(f.target, "related.test.js"), "import { it, expect } from 'vitest'; it('broken baseline', () => expect(1).toBe(2));\n");
  await f.git("add", "related.test.js");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Fail baseline");
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  const result = await hunt({ ...f, memory, file: "price.js", count: 4, round: 1,
    fakeBreaker: { id: "fake", supports: ["text"], async generate() { return { content: JSON.stringify({ bugs: suggestions }) }; } } });
  expect(result).toMatchObject({ skipped: true, results: [], baseline: { state: "failed" } });
  expect(result.reason).toContain("already fail");
  expect(await memory.recallBreaker("price.js")).toEqual([]);
  expect(f.events.some(event => event.event === "hunt.skipped")).toBe(true);
}, 20_000);
it("resumes a failed Referee from its checkpoint without asking Breaker again", async () => {
  const f = await fixture(); directory = f.directory;
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  let calls = 0;
  let failOnce = true;
  const log = { async append(event: LogInput) {
    if (event.event === "bug.checked" && failOnce) { failOnce = false; throw new Error("interrupted referee"); }
    await f.log.append(event);
  } };
  const options = { ...f, log, memory, file: "price.js", count: 1, round: 1,
    fakeBreaker: { id: "fake", supports: ["text" as const], async generate() {
      calls++; return { content: JSON.stringify({ bugs: [suggestions[0]] }) };
    } } };
  await expect(hunt(options)).rejects.toThrow("Hunt failed");
  const [job] = await readdir(join(f.nightDir, "hunts"));
  const checkpoint = await readHuntCheckpoint(join(f.nightDir, "hunts", job, "checkpoint.json"));
  expect((await hunt({ ...options, checkpoint })).results[0]).toMatchObject({ state: "caught", caughtBy: "related" });
  expect(calls).toBe(1);
}, 30_000);
it("rejects invalid counts and preserves workflow failures", async () => {
  const f = await fixture(); directory = f.directory;
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  const options = { ...f, memory, file: "price.js", count: 0, round: 1 };
  await expect(hunt(options)).rejects.toThrow("count or round");
  await expect(hunt({ ...options, count: 1, fakeBreaker: { id: "fake", supports: ["text"], async generate() {
    throw new Error("fake breaker failed");
  } } })).rejects.toThrow("Hunt failed");
  expect(await readdir(join(f.nightDir, "copies"))).toEqual([]);
});
