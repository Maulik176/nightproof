import { execFile } from "node:child_process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { declarations } from "./agents/referee.ts";
import { testName } from "./agents/writer.ts";
import type { HuntLog } from "./agents/breaker.ts";
import type { NightproofConfig } from "./config.ts";
import { readOptional, safeWriteFile } from "./files.ts";
import { readGaps, saveGaps } from "./sonar/gap-report.ts";
import { rankFiles } from "./sonar/rank.ts";

const exec = promisify(execFile);
export class ShiftError extends Error {}
export function nextClosing(time: string, now = new Date()) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ShiftError("Closing time must be HH:MM in local time.");
  const [hour, minute] = time.split(":").map(Number), end = new Date(now);
  end.setHours(hour, minute, 0, 0);
  if (+end <= +now) end.setDate(end.getDate() + 1);
  return +end;
}
export async function requirePower(platform = process.platform, check: () => Promise<{ stdout: string }> = () => exec("pmset", ["-g", "batt"])) {
  if (platform === "darwin" && !/drawing from 'AC Power'/i.test((await check()).stdout)) throw new ShiftError("Connect AC power before starting a night shift.");
}

/** The OS releases this guard on death, including during stale PID takeover. */
export async function lockNight(dir: string) {
  await mkdir(dir, { recursive: true });
  const guard = new DatabaseSync(join(dir, "shift.guard.sqlite")), path = join(dir, "shift.pid");
  try {
    try { guard.exec("BEGIN EXCLUSIVE"); } catch { throw new ShiftError("Another shift holds the night lock."); }
    const old = await readOptional(path);
    if (old) {
      const pid = Number(old);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new ShiftError("Invalid night lock owner.");
      try { process.kill(pid, 0); throw new ShiftError("Another shift owns this night."); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
    await safeWriteFile(path, String(process.pid));
    return { stale: !!old, async release() { try { await rm(path); } finally { guard.close(); } } };
  } catch (error) { guard.close(); throw error; }
}

/** Only mkdtemp-shaped directories containing nothing but safeWriteFile's payload. Never follow links. */
export async function sweepTemps(dir: string) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || [".git", "node_modules", "tirion-sessions"].includes(e.name)) continue;
    const path = join(dir, e.name);
    if (/^\..+-[a-zA-Z0-9]{6}$/.test(e.name) && (await readdir(path)).every(n => n === "content")) await rm(path, { recursive: true });
    else await sweepTemps(path);
  }
}

export interface Plan { files: string[]; rounds: number; end: number; carried: string[]; folder: string; projectKey: string }
export async function prepareNight(config: NightproofConfig, dir: string, until: string, selected: string[] | undefined, log: HuntLog): Promise<Plan> {
  const path = join(dir, "shift.json"), saved = await readOptional(path);
  if (saved) return JSON.parse(saved);
  const end = nextClosing(until), folder = config.target.folder, projectKey = config.sonarqube.projectKey;
  const git = async (...args: string[]) => (await exec("git", ["-C", folder, ...args], { maxBuffer: 32 * 1024 * 1024 })).stdout;
  const history = [];
  for (const e of await readdir(dirname(dir), { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === basename(dir)) continue;
    const other = join(dirname(dir), e.name);
    const rank = JSON.parse(await readOptional(join(other, "rank.json")) ?? "null");
    const meta = rank ?? JSON.parse(await readOptional(join(other, "shift.json")) ?? "null");
    if (meta?.folder === folder && meta.projectKey === projectKey) history.push({ other, rank, time: (await stat(other)).birthtimeMs });
  }
  history.sort((a, b) => b.time - a.time);
  const gaps = new Map((await readGaps(dir)).map(g => [g.key, g])), seen = new Set<string>();
  for (const [index, { other }] of history.entries()) {
    for (const gap of await readGaps(other)) {
      if (seen.has(gap.key)) continue;
      seen.add(gap.key);
      if (gap.state === "proven") {
        const file = testName(gap.file), title = gap.evidence?.findLast(e => e.verdict === "CLOSED")?.title;
        const origin = gap.carriedProof ?? basename(other);
        if (title && (await git("ls-tree", "--name-only", "main", "--", file)).trim()) {
          const authored = await readOptional(join(dirname(dir), origin, "tests", file));
          const body = authored && declarations(file, authored).tests.find(t => t.title === title)?.body;
          if (body && declarations(file, await git("show", `main:${file}`)).tests.some(t => t.body === body)) continue;
        }
        gap.carriedProof = origin;
      } else if (index || gap.state !== "not-reached") continue;
      if (!gaps.has(gap.key)) gaps.set(gap.key, gap);
    }
  }
  await saveGaps(dir, [...gaps.values()]);
  let files: string[];
  try { files = (await rankFiles(config, dir)).map(r => r.file); }
  catch {
    const cached = history.find(h => h.rank)?.rank.files.map((r: {file: string}) => r.file);
    files = cached ?? selected ?? (await git("ls-files", "-z")).split("\0").filter(f => /\.[cm]?[jt]sx?$/.test(f) && !/(^|\/)(tests?|fixtures|__tests__)\//.test(f) && !/\.(test|spec|d)\.[^.]+$/.test(f));
    await log.append({ event: "rank.offline", message: "Ranking unavailable; using the saved or local file order." });
  }
  if (selected) files = [...new Set([...files.filter(f => selected.includes(f)), ...selected])];
  const plan = { end, files, rounds: config.maxRounds, folder, projectKey, carried: [...gaps.keys()] };
  await safeWriteFile(path, JSON.stringify(plan));
  return plan;
}
