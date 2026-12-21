import { copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { breakerAgent, bugAnswerSchema, buildBreakerPrompt, createBreakerBrain, parseBugs, sourcePath } from "../src/agents/breaker.ts";
import { openMemory } from "../src/memory.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

let directory: string;
afterEach(async () => { vi.unstubAllEnvs(); if (directory) await rm(directory, { recursive: true, force: true }); });
it("defines an Omega Breaker with a concrete answer schema and realistic visible mistakes", () => {
  expect(breakerAgent.model).toBe("breaker-brain");
  expect(bugAnswerSchema.required).toEqual(["bugs"]);
  const prompt = buildBreakerPrompt("price.js", "source", 15, ["already tried"], [2, 5]);
  for (const text of ["15", "mistakes developers really make", "user would notice", "exactly once", "types, comments or log", "still parse and run", "already tried", "2, 5"]) expect(prompt).toContain(text);
  expect(buildBreakerPrompt("a", "b", 1, [], [])).toContain("lines: none");
  expect(buildBreakerPrompt("a", "b", 1, [])).toContain("unknown");
});
it("derives stable ids and line numbers in plain code and rejects malformed top-level answers", () => {
  const source = "header\namount + 1";
  const [bug] = parseBugs(JSON.stringify({ bugs: [suggestions[0]] }), "price.js", source, 1, 3);
  expect(bug).toMatchObject({ line: 2, round: 3, file: "price.js" });
  expect(parseBugs(JSON.stringify({ bugs: [suggestions[0]] }), "price.js", source, 1, 4)[0].id).toBe(bug.id);
  expect(parseBugs(JSON.stringify({ bugs: [suggestions[3]] }), "price.js", source, 1, 1)[0].line).toBe(0);
  for (const answer of ["not JSON", "null", "[]", "4", "{}", '{"bugs":{}}', '{"bugs":[]}', '{"bugs":[null]}', '{"bugs":[{"original":4}]}']) {
    expect(() => parseBugs(answer, "price.js", source, 1, 1)).toThrow();
  }
});
it("accepts fewer suggestions, caps valid bugs and ignores every extra row", () => {
  const answer = JSON.stringify({ bugs: [suggestions[0]] });
  expect(parseBugs(answer, "price.js", "amount + 1", 15, 1)).toHaveLength(1);
  const onDrop = vi.fn();
  const extra = JSON.stringify({ bugs: [suggestions[0], suggestions[1], null, suggestions[2]] });
  expect(parseBugs(extra, "price.js", "amount + 1", 2, 1, onDrop).map(bug => bug.original))
    .toEqual([suggestions[0].original, suggestions[1].original]);
  expect(onDrop).not.toHaveBeenCalled();
});
it("drops malformed objects, missing or wrong fields and blank strings without consuming the cap", () => {
  const malformed = [null, [], "private-row", 42, {}, { ...suggestions[0], original: 4 },
    { ...suggestions[0], replacement: "" }, { ...suggestions[0], userSees: "  \n " }];
  const onDrop = vi.fn();
  const bugs = parseBugs(JSON.stringify({ bugs: [...malformed, suggestions[0], suggestions[1], suggestions[2]] }),
    "price.js", "amount + 1", 2, 1, onDrop);
  expect(bugs).toHaveLength(2);
  expect(onDrop).toHaveBeenCalledTimes(malformed.length);
  expect(onDrop.mock.calls.map(([, index]) => index)).toEqual(malformed.map((_, index) => index));
  expect(JSON.stringify(onDrop.mock.calls)).not.toContain("private-row");
  expect(() => parseBugs(JSON.stringify({ bugs: malformed }), "price.js", "source", 2, 1, onDrop))
    .toThrow("no structurally valid bugs");
});
it("leaves source matching and unchanged mutations for Referee, not the model or parser", () => {
  const unchanged = { ...suggestions[0], replacement: suggestions[0].original, id: "model-id", line: 123, round: 100 };
  const bugs = parseBugs(JSON.stringify({ bugs: [unchanged, suggestions[3]] }), "price.js", "amount + 1", 2, 1);
  expect(bugs[0]).toMatchObject({ original: "amount + 1", replacement: "amount + 1", line: 1, round: 1 });
  expect(bugs[0].id).not.toBe("model-id");
  expect(bugs[1].line).toBe(0);
});
it.each([false, true])("awaits one safe log per malformed row even when all rows are invalid (%s)", async allInvalid => {
  const f = await fixture(); directory = f.directory;
  const log = { async append(event: Parameters<typeof f.log.append>[0]) {
    await new Promise(resolve => setTimeout(resolve, 1));
    f.events.push(event);
  } };
  const memory = await openMemory(join(directory, "memory.sqlite"), log);
  const bugs = [null, { original: "private-malformed-row", replacement: 7 }, ...(allInvalid ? [] : [suggestions[0]])];
  const brain = createBreakerBrain({ ...f, log, memory, file: "price.js", count: 4, round: 1,
    fakeBreaker: { id: "fake", supports: ["text"], async generate() { return { content: JSON.stringify({ bugs }) }; } } });
  try {
    const result = brain.generate({ agent: breakerAgent, messages: [], modalities: ["text"], tools: [] });
    if (allInvalid) await expect(result).rejects.toThrow("no structurally valid bugs");
    else expect(JSON.parse((await result).content as string).bugs).toHaveLength(1);
    const dropped = f.events.filter(event => event.event === "breaker.bug-dropped");
    expect(dropped).toHaveLength(2);
    expect(dropped.map(event => (event.data as { index: number }).index)).toEqual([0, 1]);
    expect(dropped.every(event => event.agent === "breaker" && event.workItem === "price.js")).toBe(true);
    expect(JSON.stringify(f.events)).not.toContain("private-malformed-row");
    expect((await f.git("worktree", "list", "--porcelain")).stdout).not.toContain(f.nightDir);
  } finally { await brain.stop(); memory.close(); }
});
it("logs an empty Breaker answer as its own plain sentence", async () => {
  const f = await fixture(); directory = f.directory;
  const memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  const brain = createBreakerBrain({ ...f, memory, file: "price.js", count: 1, round: 1,
    fakeBreaker: { id: "fake", supports: ["text"], async generate() { return { content: '{"bugs":[]}' }; } } });
  try {
    await expect(brain.generate({ agent: breakerAgent, messages: [], modalities: ["text"], tools: [] })).rejects.toThrow("no structurally valid bugs");
    expect(f.events.find(e => e.event === "breaker.empty")).toMatchObject({
      agent: "breaker", workItem: "hunt:price.js:r1", message: "Breaker returned no usable bugs for price.js.", data: { file: "price.js", round: 1 },
    });
  } finally { await brain.stop(); memory.close(); }
});
it("refuses source path escapes including symlinks", async () => {
  const f = await fixture(); directory = f.directory;
  for (const file of ["", "/etc/passwd", "../outside", "."]) await expect(sourcePath(f.target, file)).rejects.toThrow();
  await symlink(f.nightDir, join(f.target, "outside"));
  await expect(sourcePath(f.target, "outside")).rejects.toThrow("escapes");
  expect(await readFile(await sourcePath(f.target, "price.js"), "utf8")).toContain("amount + 1");
});
it("prepares the real Tirion transport without putting the source prompt in log work items", async () => {
  const f = await fixture(); directory = f.directory;
  const bin = join(directory, "bin");
  await mkdir(bin);
  await copyFile(new URL("./fixtures/schema.mjs", import.meta.url), join(bin, "schema.mjs"));
  await writeFile(join(bin, "tirion"), `#!/usr/bin/env node
    import { fixtureWorkspaces } from './schema.mjs';
    fixtureWorkspaces(process.argv.slice(2));
    async function answer() {
    let prompt = '';
    for await (const chunk of process.stdin) prompt += chunk;
    const args = process.argv.slice(2);
    if (!args.includes('--output-schema') || !prompt.includes('Suggest 1 distinct bugs')) process.exit(2);
    console.error('tirion: session sess_fake_breaker');
    console.log(JSON.stringify({ outcome: { status: 'completed' }, final_text: ${JSON.stringify(JSON.stringify({ bugs: [suggestions[0]] }))} }));
    }
    answer().catch(() => { process.exitCode = 1; });
  `, { mode: 0o700 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  const memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  const brain = createBreakerBrain({ ...f, memory, file: "price.js", count: 1, round: 1 });
  try {
    const result = await brain.generate({ agent: breakerAgent, messages: [{ role: "user", content: "hunt:price.js:r1" }], modalities: ["text"], tools: [] });
    expect(JSON.parse(result.content as string).bugs[0]).toMatchObject(suggestions[0]);
    expect(f.events.find(event => event.event === "tirion.session")).toMatchObject({ workItem: "hunt:price.js:r1" });
  } finally { await brain.stop(); memory.close(); }
});
it("cleans up its copy when a fake Breaker fails or returns non-text", async () => {
  const f = await fixture(); directory = f.directory;
  const memory = await openMemory(join(directory, "memory.sqlite"), f.log);
  const request = { agent: breakerAgent, messages: [], modalities: ["text" as const], tools: [] };
  try {
    for (const generate of [async () => { throw new Error("failed fake"); }, async () => ({ content: [] })]) {
      const brain = createBreakerBrain({ ...f, memory, file: "price.js", count: 1, round: 1,
        fakeBreaker: { id: "fake", supports: ["text"], generate } });
      await expect(brain.generate(request)).rejects.toThrow();
      await brain.stop();
    }
    expect((await f.git("worktree", "list", "--porcelain")).stdout).not.toContain(f.nightDir);
  } finally { memory.close(); }
});
