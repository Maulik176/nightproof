import { execFile, type ExecFileOptions } from "node:child_process";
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
import { sourceFiles } from "./project.ts";

const exec = promisify(execFile);
export class ShiftError extends Error {}

/** Any HTTP response proves a route; authentication and service health do not matter here. */
export async function hasConnection(sonar = "https://sonarcloud.io", timeoutMs = 10_000) {
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
  try {
    return await Promise.any([`${sonar.replace(/\/$/, "")}/api/system/status`, "https://api.github.com"].map(async url => {
      const response = await fetch(url, { signal, redirect: "error" });
      void response.body?.cancel();
      return true;
    }));
  } catch { return false; }
  finally { controller.abort(); }
}
export async function preflight(config: NightproofConfig,
  check: (command: string, args: string[], options: ExecFileOptions) => Promise<{ stdout: string | Buffer }> = exec) {
  if (!process.env.SONAR_TOKEN) throw new ShiftError("Set SONAR_TOKEN before starting a new night.");
  try {
    const response = await fetch(`${config.sonarqube.url.replace(/\/$/, "")}/api/authentication/validate`, {
      headers: { Authorization: `Bearer ${process.env.SONAR_TOKEN}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (!response.ok || (await response.json()).valid !== true) throw new Error("Invalid authentication");
  } catch { throw new ShiftError("SonarQube could not accept SONAR_TOKEN; check the token and connection before starting."); }
  const run = async (command: string, args: string[], message: string, env = process.env) => {
    try { return (await check(command, args, { timeout: 120_000, killSignal: "SIGKILL", encoding: "utf8", env })).stdout.toString().trim(); }
    catch { throw new ShiftError(message); }
  };
  await run("gh", ["auth", "status"], "gh is not signed in; run gh auth login before starting.");
  const env = { ...process.env };
  for (const key of ["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[key];
  await run("tirion", ["--version"], "Tirion could not run; check its installation before starting.", env);
  const git = (...args: string[]) => run("git", ["-C", config.target.folder, ...args], "Cannot check the target checkout before starting.");
  const base = config.target.defaultBranch ?? "main";
  if (await git("branch", "--show-current") !== base) throw new ShiftError(`Switch the target checkout to ${base} before starting.`);
  if (await git("status", "--porcelain", "--untracked-files=all")) throw new ShiftError("The target checkout must be clean before starting.");
}

/** Only completed publish receipts establish that a proof reached its pull request. */
export async function publishedGaps(dir: string): Promise<Set<string>> {
  const root = join(dir, "publish"), keys = new Set<string>();
  const files = await readdir(root, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  for (const file of files.filter(f => f.isDirectory())) for (const batch of await readdir(join(root, file.name), { withFileTypes: true })) {
    if (!batch.isDirectory()) continue;
    const saved = await readOptional(join(root, file.name, batch.name, "progress.json"));
    if (!saved) continue;
    const progress = JSON.parse(saved);
    if (progress.outcome === "proven") for (const key of progress.gaps) keys.add(key);
  }
  return keys;
}

export function nextClosing(time: string, now = new Date()) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ShiftError("Closing time must be HH:MM in local time.");
  const [hour, minute] = time.split(":").map(Number), end = new Date(now);
  end.setHours(hour, minute, 0, 0);
  if (+end <= +now) end.setDate(end.getDate() + 1);
  return +end;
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
/** Other saved nights of the same checkout and SonarQube project, newest first. */
export async function projectNights(config: NightproofConfig, dir: string) {
  const folder = config.target.folder, projectKey = config.sonarqube.projectKey;
  const history = [];
  for (const e of await readdir(dirname(dir), { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === basename(dir)) continue;
    const other = join(dirname(dir), e.name);
    const rank = JSON.parse(await readOptional(join(other, "rank.json")) ?? "null");
    const meta = rank ?? JSON.parse(await readOptional(join(other, "shift.json")) ?? "null");
    if (meta?.folder === folder && meta.projectKey === projectKey) history.push({ other, rank, time: (await stat(other)).birthtimeMs });
  }
  return history.sort((a, b) => b.time - a.time);
}

/** Preserve the same open gaps before either a new shift or a standalone main scan. */
export async function carryGaps(config: NightproofConfig, dir: string) {
  const git = async (...args: string[]) => (await exec("git", ["-C", config.target.folder, ...args], { maxBuffer: 32 * 1024 * 1024, timeout: 120_000, killSignal: "SIGKILL" })).stdout;
  const history = await projectNights(config, dir);
  const gaps = new Map((await readGaps(dir)).map(g => [g.key, g])), seen = new Set<string>();
  for (const [index, { other }] of history.entries()) {
    const published = await publishedGaps(other);
    for (const gap of await readGaps(other)) {
      if (seen.has(gap.key)) continue;
      seen.add(gap.key);
      if (gap.state === "proven" || gap.state === "gave-up" && gap.evidence?.some(e => e.verdict === "CLOSED")) {
        const origin = gap.carriedProof ?? basename(other);
        const finished = published.has(gap.key) || gap.carriedProof && (await publishedGaps(join(dirname(dir), origin))).has(gap.key);
        if (!finished) {
          gap.state = "not-reached";
          gap.evidence = [];
          delete gap.carriedProof;
          if (!gaps.has(gap.key)) gaps.set(gap.key, gap);
          continue;
        }
        const file = testName(gap.file, config.tests.tool), title = gap.evidence?.findLast(e => e.verdict === "CLOSED")?.title;
        if (title && (await git("ls-tree", "--name-only", config.target.defaultBranch ?? "main", "--", file)).trim()) {
          const authored = await readOptional(join(dirname(dir), origin, "tests", file));
          const body = authored && declarations(file, authored, config.tests.tool).tests.find(t => t.title === title)?.body;
          if (body && declarations(file, await git("show", `${config.target.defaultBranch ?? "main"}:${file}`), config.tests.tool).tests.some(t => t.body === body)) continue;
        }
        gap.carriedProof = origin;
      } else if (index || gap.state !== "not-reached") continue;
      if (!gaps.has(gap.key)) gaps.set(gap.key, gap);
    }
  }
  await saveGaps(dir, [...gaps.values()]);
  return { gaps, history };
}

export async function prepareNight(config: NightproofConfig, dir: string, until: string, selected: string[] | undefined, log: HuntLog): Promise<Plan> {
  const path = join(dir, "shift.json"), saved = await readOptional(path);
  if (saved) return JSON.parse(saved);
  const end = nextClosing(until), folder = config.target.folder, projectKey = config.sonarqube.projectKey;
  const { gaps, history } = await carryGaps(config, dir);
  const git = async (...args: string[]) => (await exec("git", ["-C", folder, ...args], { maxBuffer: 32 * 1024 * 1024, timeout: 120_000, killSignal: "SIGKILL" })).stdout;
  let files: string[] | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { files = (await rankFiles(config, dir)).map(r => r.file); break; }
    catch { /* Three failed requests precede the saved/local fallback. */ }
  }
  if (!files) {
    const cached: string[] | undefined = history.find(h => h.rank)?.rank.files.map((r: {file: string}) => r.file);
    files = cached ?? selected ?? (await git("ls-files", "-z")).split("\0").filter(f => /\.[cm]?[jt]sx?$/.test(f) && !/(^|\/)(tests?|fixtures|__tests__)\//.test(f) && !/\.(test|spec|d)\.[^.]+$/.test(f));
    await log.append({ event: "rank.offline", message: "Ranking unavailable; using the saved or local file order." });
  }
  if (selected) files = [...new Set([...files.filter(f => selected.includes(f)), ...selected])];
  if (config.target.sources) files = sourceFiles(files, config.target.sources);
  const plan = { end, files, rounds: config.maxRounds, folder, projectKey, carried: [...gaps.keys()] };
  await safeWriteFile(path, JSON.stringify(plan));
  return plan;
}
