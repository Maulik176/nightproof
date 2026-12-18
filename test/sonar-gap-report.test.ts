import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { collectGaps, genericReport, readGaps, saveGaps, writeGapReport } from "../src/sonar/gap-report.ts";

let directory: string;
const bug = { id: "abc", file: "price.js", line: 3, original: "a - 1", replacement: "a - 2", userSees: "A customer is overcharged", round: 1 };
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "nightproof-gaps-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
async function hunt(name: string, files: Record<string, unknown>) {
  const dir = join(directory, "hunts", name);
  await mkdir(dir, { recursive: true });
  for (const [file, value] of Object.entries(files)) await writeFile(join(dir, file), JSON.stringify(value));
}
it("imports saved gap verdicts only, deduplicates rounds and preserves states and SonarQube keys", async () => {
  const result = { bugs: [bug, { ...bug, id: "caught" }, { ...bug, id: "unusable" }], results: [
    { bugId: "abc", state: "gap" }, { bugId: "caught", state: "caught" }, { bugId: "unusable", state: "unusable" },
  ] };
  await hunt("one", { "referee.json": result });
  await hunt("two", { "referee.json": { ...result, bugs: [{ ...bug, round: 2 }] } });
  let gaps = await collectGaps(directory);
  expect(gaps).toEqual([{ ...bug, key: "gap-abc", state: "not-reached", sonarIssue: null }]);
  gaps[0].state = "proven"; gaps[0].sonarIssue = "issue-a";
  await saveGaps(directory, gaps);
  gaps = await collectGaps(directory);
  expect(gaps[0]).toMatchObject({ state: "proven", sonarIssue: "issue-a", round: 1 });
  const report = await writeGapReport(directory);
  expect(JSON.parse(await readFile(report.path, "utf8"))).toEqual(genericReport(gaps));
  expect(genericReport(gaps)).toMatchObject({ rules: [{ id: "gap", engineId: "nightproof", cleanCodeAttribute: "TESTED", impacts: [{ softwareQuality: "RELIABILITY", severity: "HIGH" }] }],
    issues: [{ ruleId: "gap", primaryLocation: { filePath: "price.js", textRange: { startLine: 3 }, message: "A customer is overcharged [gap-abc]" } }] });
});
it("recovers checked gaps from an interrupted hunt, not unchecked suggestions", async () => {
  await hunt("partial", { "breaker.json": { bugs: [bug, { ...bug, id: "pending" }] }, "referee-progress.json": { results: [{ bugId: "abc", state: "gap" }, null] } });
  await hunt("suggestions-only", { "breaker.json": { bugs: [{ ...bug, id: "not-checked" }] } });
  await writeFile(join(directory, "hunts", "not-a-directory"), "ignored");
  expect((await collectGaps(directory)).map(gap => gap.key)).toEqual(["gap-abc"]);
});
it("writes an empty report before any hunts and refuses corrupt saved state", async () => {
  expect(await readGaps(directory)).toEqual([]);
  expect((await writeGapReport(directory)).gaps).toEqual([]);
  await writeFile(join(directory, "gaps.json"), "broken");
  await expect(readGaps(directory)).rejects.toThrow();
});
it("does not hide malformed hunt or progress JSON", async () => {
  await hunt("broken", { "referee.json": {} });
  await writeFile(join(directory, "hunts", "broken", "referee.json"), "broken");
  await expect(collectGaps(directory)).rejects.toThrow();
  await rm(join(directory, "hunts", "broken", "referee.json"));
  await hunt("broken", { "breaker.json": { bugs: [] }, "referee-progress.json": "wrong" });
  await expect(collectGaps(directory)).rejects.toThrow();
});
