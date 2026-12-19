import type { Dirent } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Bug } from "../agents/breaker.ts";
import type { CloseEvidence, HuntResult } from "../agents/referee.ts";
import { safeWriteFile } from "../files.ts";

export type GapState = "not-reached" | "proven" | "might-be-a-bug" | "could-not-tell" | "gave-up";
export interface Gap extends Bug { key: string; state: GapState; sonarIssue: string | null; carriedProof?: string; evidence?: CloseEvidence[] }
export async function readGaps(nightDir: string): Promise<Gap[]> {
  try { return JSON.parse(await readFile(join(nightDir, "gaps.json"), "utf8")) as Gap[]; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
}
export async function saveGaps(nightDir: string, gaps: Gap[]): Promise<void> {
  await safeWriteFile(join(nightDir, "gaps.json"), JSON.stringify(gaps, null, 2));
}

/** Only saved plain-code Referee results create gaps, including interrupted hunts. */
export async function collectGaps(nightDir: string): Promise<Gap[]> {
  await mkdir(nightDir, { recursive: true });
  const gaps = new Map((await readGaps(nightDir)).map(gap => [gap.key, gap]));
  let hunts: Dirent[];
  try { hunts = await readdir(join(nightDir, "hunts"), { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; hunts = []; }
  for (const hunt of hunts.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const directory = join(nightDir, "hunts", hunt.name);
    let result: Pick<HuntResult, "bugs" | "results">;
    try { result = JSON.parse(await readFile(join(directory, "referee.json"), "utf8")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      try {
        const bugs = JSON.parse(await readFile(join(directory, "breaker.json"), "utf8")).bugs;
        const progress = JSON.parse(await readFile(join(directory, "referee-progress.json"), "utf8"));
        result = { bugs, results: progress.results.filter(Boolean) };
      } catch (missing) { if ((missing as NodeJS.ErrnoException).code === "ENOENT") continue; throw missing; }
    }
    for (const bug of result.bugs) {
      const key = `gap-${bug.id}`;
      if (result.results.some(row => row.bugId === bug.id && row.state === "gap") && !gaps.has(key)) {
        gaps.set(key, { ...bug, key, state: "not-reached", sonarIssue: null });
      }
    }
  }
  const rows = [...gaps.values()];
  await saveGaps(nightDir, rows);
  return rows;
}

/** Keep terminal issues present on main; their tags, not a model, remove them from Writer's queue. */
export function genericReport(gaps: Gap[]) {
  return {
    rules: [{ id: "gap", engineId: "nightproof", name: "Missing regression test", description: "A realistic behaviour change passed the related tests and full suite.", cleanCodeAttribute: "TESTED",
      impacts: [{ softwareQuality: "RELIABILITY", severity: "HIGH" }] }],
    issues: gaps.map(gap => ({ ruleId: "gap", primaryLocation: {
      message: `${gap.userSees} [${gap.key}]`, filePath: gap.file, textRange: { startLine: gap.line },
    } })),
  };
}
export async function writeGapReport(nightDir: string): Promise<{ gaps: Gap[]; path: string }> {
  const gaps = await collectGaps(nightDir);
  const path = resolve(nightDir, "generic-issues.json");
  await safeWriteFile(path, JSON.stringify(genericReport(gaps), null, 2));
  return { gaps, path };
}
