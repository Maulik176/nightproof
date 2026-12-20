import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import * as targetTests from "../src/tests/vitest.ts";
import { hunt, readHuntCheckpoint } from "../src/flows/hunt.ts";
import type { LogInput } from "../src/log.ts";
import { openMemory } from "../src/memory.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";
import { sonarClient } from "../src/sonar/client.ts";
vi.mock("../src/sonar/client.ts", async original => ({
  ...await original<typeof import("../src/sonar/client.ts")>(),
  sonarClient: vi.fn(() => ({ uncoveredLines: vi.fn(async () => [3]) })),
}));
beforeEach(() => { vi.stubEnv("SONAR_TOKEN", ""); });

let directory: string;
let memory: Awaited<ReturnType<typeof openMemory>> | undefined;
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); memory?.close(); memory = undefined; if (directory) await rm(directory, { recursive: true, force: true }); });
it("runs Breaker then Referee, checkpoints both, writes receipts and recalls a previous hunt after reopening", async () => {
  const f = await fixture(); directory = f.directory;
  const path = join(directory, "memory.sqlite");
  memory = await openMemory(path, f.log);
  vi.stubEnv("SONAR_TOKEN", "synthetic-token");
  const prompts: string[] = [];
  const fakeBreaker: ModelProvider = { id: "fake", supports: ["text"], async generate(request) {
    prompts.push(request.messages.at(-1)!.content as string);
    return { content: JSON.stringify({ bugs: suggestions }) };
  } };
  const options = { ...f, memory, fakeBreaker, file: "price.js", count: 4, round: 1 };
  const first = await hunt(options);
  expect(first.skipped).toBe(false);
  expect(first.results.map(result => [result.state, result.caughtBy])).toEqual([
    ["caught", "related"], ["caught", "full"], ["gap", undefined], ["unusable", undefined],
  ]);
  expect(prompts[0]).toContain("uncovered lines: 3");
  expect(sonarClient).toHaveBeenCalledWith(f.config.sonarqube, { branch: f.config.target.defaultBranch });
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
  expect(f.events.find(event => event.event === "sonar.uncovered")?.message).toContain("unknown (SONAR_TOKEN is not set)");
}, 20_000);
it("tells Breaker uncovered lines are unknown without querying stale SonarQube coverage", async () => {
  const f = await fixture(); directory = f.directory;
  Object.assign(f.config.tests, { coverageAvailable: false });
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  vi.stubEnv("SONAR_TOKEN", "synthetic-token");
  const before = vi.mocked(sonarClient).mock.calls.length;
  const fakeBreaker: ModelProvider = { id: "fake", supports: ["text"], async generate(request) {
    expect(request.messages.at(-1)!.content).toContain("uncovered lines: unknown");
    return { content: JSON.stringify({ bugs: [suggestions[0]] }) };
  } };
  expect((await hunt({ ...f, file: "price.js", round: 1, count: 1, memory, uncoveredLines: [3], fakeBreaker })).results[0].state).toBe("caught");
  expect(vi.mocked(sonarClient).mock.calls.length).toBe(before);
}, 30_000);
it("hunts without uncovered lines when SonarQube is down", async () => {
  const f = await fixture(); directory = f.directory;
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  vi.stubEnv("SONAR_TOKEN", "synthetic-token");
  vi.mocked(sonarClient).mockReturnValueOnce({ uncoveredLines: async () => { throw Error("service offline"); } } as unknown as ReturnType<typeof sonarClient>);
  const result = await hunt({ ...f, file: "price.js", round: 1, count: 1, memory,
    fakeBreaker: { id: "fake", supports: ["text"], async generate() { return { content: JSON.stringify({ bugs: [suggestions[0]] }) }; } } });
  expect(result.results[0].state).toBe("caught"); expect(f.events.find(e => e.event === "sonar.uncovered")?.message).toContain("service offline");
  expect(f.events.find(e => e.event === "handoff" && e.agent === "breaker")?.message).toContain("1 bug in price.js");
}, 30_000);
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
it("saves each known result and resumes only unchecked bugs without duplicate memories", async () => {
  const f = await fixture(); directory = f.directory;
  const database = join(directory, "memory.sqlite");
  memory = await openMemory(database, f.log);
  const run = vi.spyOn(targetTests, "runTests");
  let checked = 0;
  let calls = 0;
  const log = { async append(event: LogInput) {
    await f.log.append(event);
    if (event.event === "bug.checked" && ++checked === 2) throw new Error("stop after two bugs");
  } };
  const options = { ...f, log, memory, file: "price.js", count: 4, round: 1,
    fakeBreaker: { id: "fake", supports: ["text" as const], async generate() {
      calls++; return { content: JSON.stringify({ bugs: suggestions }) };
    } } };
  await expect(hunt(options)).rejects.toThrow("Hunt failed");
  expect(run).toHaveBeenCalledTimes(5); // Two clean commands, related catch, related+full catch.
  const [job] = await readdir(join(f.nightDir, "hunts"));
  const jobDir = join(f.nightDir, "hunts", job);
  const saved = JSON.parse(await readFile(join(jobDir, "referee-progress.json"), "utf8"));
  expect(saved.results.map((result: unknown) => result !== null)).toEqual([true, true, false, false]);
  memory.close(); memory = await openMemory(database, f.log);
  const checkpoint = await readHuntCheckpoint(join(jobDir, "checkpoint.json"));
  const result = await hunt({ ...options, memory, checkpoint });
  expect(result.results.map(item => item.state)).toEqual(["caught", "caught", "gap", "unusable"]);
  expect(run).toHaveBeenCalledTimes(7); // Only the gap's two commands; no clean or checked bug reruns.
  expect(calls).toBe(1);
  const store = await SqliteMemoryStore.open(database);
  try { expect(await store.list("agent")).toHaveLength(4); } finally { store.close(); }
  expect(f.events.filter(event => event.event === "memory.write" && (event.data as { count: number }).count === 1)).toHaveLength(4);
}, 30_000);
it("logs a failed hunt's original error name and message with token values removed", async () => {
  const f = await fixture(); directory = f.directory;
  memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar-value");
  vi.stubEnv("GH_TOKEN", "synthetic-gh-value");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github-value");
  await expect(hunt({ ...f, memory, file: "price.js", count: 1, round: 1,
    fakeBreaker: { id: "fake", supports: ["text"], async generate() {
      const error = new Error("failed synthetic-sonar-value synthetic-gh-value synthetic-github-value");
      error.name = "ProviderDisconnected";
      throw error;
    } } })).rejects.toThrow("Hunt failed");
  const failure = f.events.find(event => event.event === "hunt.failed")!;
  expect(failure.data).toMatchObject({ name: "ProviderDisconnected" });
  expect(failure.message).toContain("failed");
  for (const token of ["synthetic-sonar-value", "synthetic-gh-value", "synthetic-github-value"]) expect(JSON.stringify(failure)).not.toContain(token);
});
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
