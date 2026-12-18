import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parseBugs } from "../src/agents/breaker.ts";
import { checkBugs, createRefereeBrain, refereeAgent } from "../src/agents/referee.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

let directory: string;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
it("rejects empty, unchanged, absent, overlapping, duplicate and wrong-file originals", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const candidates = [
    { ...suggestions[0], original: "" },
    { ...suggestions[0], replacement: suggestions[0].original },
    suggestions[3],
    { ...suggestions[0], original: "amount" },
    suggestions[2], suggestions[2], suggestions[0],
  ];
  const bugs = parseBugs(JSON.stringify({ bugs: candidates }), "price.js", source, candidates.length, 1);
  bugs.at(-1)!.file = "another.js";
  const result = await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log);
  expect(result.results.map(item => item.state)).toEqual(["unusable", "unusable", "unusable", "unusable", "gap", "unusable", "unusable"]);
  expect(result.results.every(item => item.ms >= 0)).toBe(true);
  expect(await readFile(join(f.target, "price.js"), "utf8")).toBe(source);
}, 20_000);
it("applies replacement dollars literally rather than as String.replace expansion", async () => {
  const f = await fixture(); directory = f.directory;
  const source = await readFile(join(f.target, "price.js"), "utf8");
  const bugs = parseBugs(JSON.stringify({ bugs: [{ original: "amount - 1", replacement: "'$&'", userSees: "A string instead of a number" }] }), "price.js", source, 1, 1);
  // Existing tests do not cover discount; the literal replacement remains valid JS.
  expect((await checkBugs(f.config, f.nightDir, "price.js", bugs, f.log)).results[0].state).toBe("gap");
}, 20_000);
it("requires a textual predecessor handoff on its plain-code brain", async () => {
  const f = await fixture(); directory = f.directory;
  const brain = createRefereeBrain(f.config, f.nightDir, "price.js", f.log);
  expect(brain.id).toBe("plain-code");
  await expect(brain.generate({ agent: refereeAgent, messages: [], modalities: ["text"], tools: [] })).rejects.toThrow("Missing Breaker handoff");
});
