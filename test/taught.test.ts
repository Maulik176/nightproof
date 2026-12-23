import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readTaught } from "../src/agents/taught.ts";
import type { LogEvent } from "../src/log.ts";

const url = "https://github.com/example/fixture/pull/7", rule = "typescript:S5906";
const sha = (letter: string) => letter.repeat(40), at = (minute: number) => new Date(minute * 60_000).toISOString();
const event = (file: string, event: string, message: string, minute: number): LogEvent => ({ event, message, pid: 1, time: at(minute), workItem: `publish:${file}:r1` });
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "taught-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function batch(file: string, minute: number, progress: object, details: object | undefined = {}) {
  const folder = join(dir, "publish", file, "r1");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "progress.json"), JSON.stringify({ key: `publish:${file}:r1`, gaps: ["gap-1", "gap-2"], pr: { url }, versions: [{ head: sha("a"), rejected: true }], ...progress }));
  const receipt = { time: at(minute), findings: [{ rule, name: "Be specific", file, line: 1, message: "m" }, { rule, file, line: 2, message: "m" }], explanations: {}, conditions: [], ...details };
  if (details) await writeFile(join(folder, `${sha("a")}.scan.findings.json`), JSON.stringify(receipt));
}
const repaired = { versions: [{ head: sha("a"), rejected: true }, { head: sha("b"), rejected: false }], outcome: "proven" };
const reverted = { versions: [{ head: sha("a"), rejected: true }, { rejected: true }], outcome: "gave-up", steps: ["2:rejection: rejected", `2:push: ${sha("c")}`] };

it("links a fix and a withdrawal and counts later test files with the same rule", async () => {
  await batch("a.ts", 1, repaired);
  await batch("b.ts", 2, reverted);
  await batch("c.ts", 3, {});
  const events = [event("a.ts", "publish.gate", "SonarQube passed", 4), event("b.ts", "publish.rejection", "rejected", 5), event("b.ts", "publish.push", "Pushed cccccccc", 6)];
  expect(await readTaught(dir, events, url)).toMatchObject([
    { file: "a.ts", rule, name: "Be specific", outcome: "fixed", head: sha("b"), later: 2 },
    { file: "b.ts", outcome: "withdrawn", head: sha("c"), tests: 2, later: 1 }, { file: "c.ts", outcome: "open", later: 0 }]);
  expect(await readTaught(dir, events, `${url}1`)).toEqual([]);
  expect(await readTaught(dir, events)).toHaveLength(3);
});
it("settles an outcome from the finished job when a kill lost its log line", async () => {
  await batch("a.ts", 1, repaired);
  await batch("b.ts", 2, reverted);
  const events = [event("a.ts", "job.done", "Finished", 4), event("b.ts", "job.done", "Finished", 5)];
  const rows = await readTaught(dir, events, url);
  expect(rows.map(r => [r.outcome, r.head])).toEqual([["fixed", sha("b")], ["withdrawn", undefined]]);
});
it("names a failed condition, and ignores nights without findings and rejections after the report", async () => {
  await batch("old.ts", 1, reverted, undefined);
  await writeFile(join(dir, "publish", "old.ts", "r1", `${sha("a")}.scan.result.json`), JSON.stringify({ status: "ERROR", issues: [{ rule }] }));
  await rm(join(dir, "publish", "old.ts", "r1", `${sha("a")}.scan.findings.json`), { force: true });
  expect(await readTaught(dir, [event("old.ts", "publish.gate", "rejected", 9)], url)).toEqual([]);
  await batch("a.ts", 2, {}, { findings: [], conditions: ["duplicated lines: 12"] });
  await batch("late.ts", 20, {});
  expect(await readTaught(dir, [event("a.ts", "publish.gate", "rejected", 9)], url)).toMatchObject([{ rule: "duplicated lines: 12", condition: true, file: "a.ts", later: 0 }]);
  expect(await readTaught(dir, [], url)).toEqual([]);
});
