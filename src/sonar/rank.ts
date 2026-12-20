import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import { safeWriteFile } from "../files.ts";
import { sourceFiles } from "../project.ts";
import { sonarClient, type Component, type SonarClient } from "./client.ts";

export function rankComponents(components: Component[], changed = new Set<string>()) {
  return components.filter(item => item.qualifier !== "UTS" && /\.[cm]?[jt]sx?$/.test(item.path)
    && !/(^|\/)(?:__tests__|tests?|fixtures?)(\/|$)|\.(?:test|spec|nightproof\.test)\.[^.]+$|\.d\.ts$/.test(item.path))
    .map(item => {
      const measure = (metric: string) => {
        const value = Number(item.measures?.find(row => row.metric === metric)?.value ?? 0);
        return Number.isFinite(value) && value >= 0 ? value : 0;
      };
      const ncloc = measure("ncloc"), complexity = measure("cognitive_complexity");
      const uncovered = measure("uncovered_lines"), hotspots = measure("security_hotspots");
      return { file: item.path, ncloc, complexity, uncovered, hotspots,
        score: complexity + uncovered + 25 * hotspots, changed: changed.has(item.path) };
    }).filter(item => item.ncloc >= 20)
    .sort((a, b) => Number(b.changed) - Number(a.changed) || b.score - a.score || a.file.localeCompare(b.file));
}

/** Remember the ranked commit, so next night's changed files go to the front. */
export async function rankFiles(config: NightproofConfig, nightDir: string, client: SonarClient = sonarClient(config.sonarqube, { branch: config.target.defaultBranch })) {
  const git = (...args: string[]) => promisify(execFile)("git", ["-C", config.target.folder, ...args]);
  const head = (await git("rev-parse", "HEAD")).stdout.trim();
  const changed = new Set<string>();
  const nights = (await readdir(dirname(nightDir), { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).filter(name => name < basename(nightDir)).sort((a, b) => b.localeCompare(a));
  for (const night of nights) {
    let previous: { projectKey: string; folder: string; head: string };
    try { previous = JSON.parse(await readFile(join(dirname(nightDir), night, "rank.json"), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (previous.projectKey !== config.sonarqube.projectKey || previous.folder !== config.target.folder) continue;
    const diff = await git("diff", "--name-only", "-z", previous.head, head, "--");
    for (const file of diff.stdout.split("\0").filter(Boolean)) changed.add(file);
    break;
  }
  const ranked = rankComponents(await client.components(), changed);
  const allowed = config.target.sources && new Set(sourceFiles(ranked.map(row => row.file), config.target.sources));
  const files = allowed ? ranked.filter(row => allowed.has(row.file)) : ranked;
  await safeWriteFile(join(nightDir, "rank.json"), JSON.stringify({ projectKey: config.sonarqube.projectKey, folder: config.target.folder, head, files }, null, 2));
  return files;
}
