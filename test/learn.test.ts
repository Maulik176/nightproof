import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changedLines, handLessons, learnNights } from "../src/flows/learn.ts";
import { openMemory } from "../src/memory.ts";
import { fixture } from "./hunt-fixture.ts";

const head = "a".repeat(40), fixed = "b".repeat(40);
const rule = vi.fn(async () => ({ name: "Be specific", htmlDesc: "<p>Use exact matchers.</p>" }));
let f: Awaited<ReturnType<typeof fixture>>, memory: Awaited<ReturnType<typeof openMemory>>;
beforeEach(async () => { rule.mockClear(); f = await fixture(); memory = await openMemory(join(f.directory, "memory.sqlite"), f.log); });
afterEach(async () => { memory.close(); await rm(f.directory, { recursive: true, force: true }); });

/** A night as the version before lessons saved it: scan results and drafts, no findings receipts. */
async function oldNight(name: string, passed: boolean, projectKey = "fixture") {
  const night = join(f.directory, name), dir = join(night, "publish", "hash", "r1");
  await mkdir(dir, { recursive: true });
  await writeFile(join(night, "shift.json"), JSON.stringify({ folder: f.target, projectKey }));
  const versions = [{ head, rejected: true }, passed ? { head: fixed, rejected: false } : { rejected: true, reason: "refused" }];
  await writeFile(join(dir, "progress.json"), JSON.stringify({ key: "publish:src/a.ts:r1", gaps: ["gap-a"], versions, outcome: passed ? "proven" : "gave-up" }));
  const issues = [{ key: "1", rule: "typescript:S5906", line: 24, message: "Prefer toBe", component: "fixture:src/a.nightproof.test.ts" }];
  await writeFile(join(dir, `${head}.scan.result.json`), JSON.stringify({ status: "ERROR", issues }));
  await writeFile(join(dir, `${fixed}.scan.result.json`), JSON.stringify({ status: "OK", issues: [] }));
  await writeFile(join(dir, "repair.json"), JSON.stringify({ before: "shared\nexpect(a).toBeTruthy()", test: "shared\nexpect(a).toBe(2)" }));
  return dir;
}
const learn = () => learnNights(f.config, f.nightDir, memory, { rule }, f.log);

it("learns once from an earlier night of the same project without touching that night", async () => {
  const dir = await oldNight("older", true), files = await readdir(dir);
  await oldNight("foreign", true, "another-project");
  await learn();
  await learn();
  const lessons = await memory.recallLessons("fixture");
  expect(lessons).toEqual([expect.objectContaining({ rule: "typescript:S5906", name: "Be specific", explanation: "Use exact matchers.", message: "Prefer toBe",
    rejections: ["older:publish:src/a.ts:r1"], repair: expect.objectContaining({ file: "src/a.ts", change: "- expect(a).toBeTruthy()\n+ expect(a).toBe(2)" }) })]);
  expect(await memory.recallLessons("another-project")).toEqual([]);
  expect(rule).toHaveBeenCalledTimes(1);
  expect(await readdir(dir)).toEqual(files);
  expect(f.events.filter(e => e.message.startsWith("Remembered the SonarQube lesson"))).toHaveLength(1);
});
it("keeps a lesson without a repair, asks an unreadable rule once and fills it in later", async () => {
  await oldNight("one", false);
  await oldNight("two", false);
  rule.mockRejectedValueOnce(new Error("offline"));
  await learn();
  expect(rule).toHaveBeenCalledTimes(1);
  const [lesson] = await memory.recallLessons("fixture");
  expect(lesson.rejections).toHaveLength(2);
  expect(lesson).not.toHaveProperty("repair");
  expect(lesson).not.toHaveProperty("explanation");
  await learn();
  expect((await memory.recallLessons("fixture"))[0]).toMatchObject({ explanation: "Use exact matchers.", rejections: lesson.rejections });
});
it("skips a damaged receipt with a plain sentence and still learns the rest", async () => {
  await writeFile(join(await oldNight("broken", true), "progress.json"), "{");
  await oldNight("good", true);
  await learn();
  expect(f.events.map(e => e.message)).toContainEqual(expect.stringContaining("Could not learn from a saved rejection of broken; carrying on without it"));
  expect(await memory.recallLessons("fixture")).toHaveLength(1);
});
it("logs one plain sentence when it hands lessons over, and nothing without lessons", async () => {
  expect(await handLessons(memory, "fixture", "src/b.ts", "close:gap-b", f.log)).toEqual([]);
  expect(f.events.some(e => e.event === "handoff")).toBe(false);
  await oldNight("older", true);
  await learn();
  expect(await handLessons(memory, "fixture", "src/b.ts", "close:gap-b", f.log)).toHaveLength(1);
  expect(f.events.filter(e => e.event === "handoff").map(e => e.message)).toEqual(["Gave Writer 1 lesson from earlier SonarQube rejections before it writes the test for src/b.ts."]);
});
it("keeps only a few changed lines", () => {
  const lines = (word: string) => Array.from({ length: 9 }, (_, i) => `${word} ${i}`).join("\n");
  expect(changedLines(lines("old"), lines("new")).split("\n")).toHaveLength(12);
  expect(changedLines("same", "same")).toBe("");
});
