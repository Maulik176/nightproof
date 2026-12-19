import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { fixture, suggestions } from "./hunt-fixture.ts";
import { lockNight, nextClosing, prepareNight, requirePower, sweepTemps } from "../src/night.ts";
import { readGaps, saveGaps, type Gap } from "../src/sonar/gap-report.ts";
import { rankFiles } from "../src/sonar/rank.ts";
vi.mock("../src/sonar/rank.ts", () => ({ rankFiles: vi.fn() }));
let dir: string;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
it("uses tomorrow morning at night, and today's closing time before dawn", () => {
  for (const [hour, day] of [[23, 20], [4, 19]]) expect(new Date(nextClosing("08:30", new Date(2026, 11, 19, hour)))).toEqual(new Date(2026, 11, day, 8, 30));
  expect(() => nextClosing("24:00")).toThrow("HH:MM");
});
it("requires AC on macOS, never invokes pmset elsewhere", async () => {
  const batt = vi.fn(async () => ({ stdout: "Now drawing from 'Battery Power'", stderr: "" }));
  await requirePower("linux", batt); expect(batt).not.toHaveBeenCalled();
  await expect(requirePower("darwin", batt)).rejects.toThrow("AC power");
  await requirePower("darwin", async () => ({ stdout: "Now drawing from 'AC Power'", stderr: "" }));
});
it("excludes live writers, takes over a stale PID, and only removes abandoned temp directories", async () => {
  const f = await fixture(); dir = f.directory;
  const lock = join(f.nightDir, "shift.pid");
  await writeFile(lock, "2147483647");
  const owner = await lockNight(f.nightDir);
  expect(owner.stale).toBe(true); expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  await expect(lockNight(f.nightDir)).rejects.toThrow("Another shift"); await owner.release();
  await writeFile(lock, String(process.pid)); await expect(lockNight(f.nightDir)).rejects.toThrow("owns");
  for (const name of [".gaps.json-abc123", ".keep-ABC123", "keep"]) await mkdir(join(f.nightDir, "hunt", name), { recursive: true });
  await writeFile(join(f.nightDir, "hunt/.keep-ABC123/notes"), "keep");
  await sweepTemps(f.nightDir); expect(await readdir(join(f.nightDir, "hunt"))).toEqual([".keep-ABC123", "keep"]);
});
it("carries unfinished and unmerged proofs, not terminal or merged tests, and pins the plan on restart", async () => {
  const f = await fixture(); dir = f.directory;
  const old = join(dir, "older"), file = "price.nightproof.test.ts";
  await mkdir(join(old, "tests"), { recursive: true });
  const source = "import {it} from 'vitest'; it('merged', () => {});";
  await writeFile(join(f.target, file), source); await f.git("add", file);
  await f.git("-c", "user.name=Test", "-c", "user.email=a@example.invalid", "commit", "-qm", "Merge one proof"); await f.git("branch", "-M", "main");
  await writeFile(join(old, "tests", file), source + "it('open',()=>{});");
  await writeFile(join(old, "rank.json"), JSON.stringify({ folder: f.target, projectKey: "fixture", files: [{ file: "price.js" }] }));
  const gaps = ["not-reached", "proven", "proven", "could-not-tell"].map((state, i) => ({ ...suggestions[2], id: `${i}`, key: `gap-${i}`, file: "price.js", state, line: 3, round: 1, sonarIssue: null,
    evidence: [{ gapKey: `gap-${i}`, verdict: "CLOSED", title: i === 1 ? "merged" : "open" }] })) as Gap[];
  await saveGaps(old, gaps);
  vi.mocked(rankFiles).mockRejectedValue(new Error("offline"));
  const plan = await prepareNight(f.config, f.nightDir, "08:30", undefined, f.log);
  expect(plan).toMatchObject({ files: ["price.js"], carried: ["gap-0", "gap-2"] });
  expect((await readGaps(f.nightDir))[1]).toMatchObject({ state: "proven", carriedProof: "older" });
  expect(await prepareNight(f.config, f.nightDir, "11:59", ["other.js"], f.log)).toEqual(plan);
});
