import { join } from "node:path";
import { readOptional } from "../files.ts";
import type { LogEvent } from "../log.ts";
import type { Rejection } from "../sonar/findings.ts";
import { batches, sha, withdrawal } from "./replay.ts";

export interface Taught {
  /** A SonarQube rule key, or the failed gate condition when SonarQube named no issue. */
  rule: string; name?: string; condition: boolean; file: string; time: string;
  outcome: "fixed" | "withdrawn" | "open"; head?: string; tests: number;
  /** Later test files that SonarQube rejected for the same rule this night. A count, never a cause. */
  later: number;
}
type Batch = Awaited<ReturnType<typeof batches>> extends Map<string, infer B> ? B : never;

function outcome(batch: Batch, events: LogEvent[]): Pick<Taught, "outcome" | "head"> {
  const own = events.filter(e => e.workItem === batch.key), last = batch.versions.at(-1);
  // A kill can lose one log line, so the finished job settles an outcome its receipt already holds.
  const done = own.some(e => e.event === "job.done");
  if (last?.rejected === false && (done || own.some(e => e.event === "publish.gate" && e.message.includes("passed")))) return { outcome: "fixed", head: sha(last.head) };
  const revert = withdrawal(batch, events);
  if (revert || (done && batch.outcome === "gave-up")) return { outcome: "withdrawn", head: revert?.head };
  return { outcome: "open" };
}

async function readBatch(batch: Batch, events: LogEvent[], end: string): Promise<Taught[]> {
  const rows = new Map<string, Taught>(), result = outcome(batch, events);
  const file = batch.key.slice("publish:".length, batch.key.lastIndexOf(":"));
  for (const version of batch.versions) {
    const head = version.scanHead ?? version.head;
    const saved = head && await readOptional(join(batch.dir, `${head}.scan.findings.json`));
    if (!saved) continue;
    const { time, findings, conditions }: Rejection = JSON.parse(saved);
    if (time > end) continue;
    const causes = [...findings.map(f => ({ rule: f.rule ?? f.message, name: f.name, condition: false })), ...conditions.map(rule => ({ rule, condition: true }))];
    // A repair rejected for the same rule belongs to the same test file, so it adds no row.
    for (const cause of causes) if (!rows.has(cause.rule)) rows.set(cause.rule, { ...cause, file, time, ...result, tests: batch.gaps.length, later: 0 });
  }
  return [...rows.values()];
}

/** Nights saved before lessons existed have no findings receipts, so their reports stay the same. */
export async function readTaught(dir: string, events: LogEvent[], url?: string): Promise<Taught[]> {
  const end = events.at(-1)?.time;
  if (!end) return [];
  const rows: Taught[] = [];
  for (const batch of (await batches(dir, url)).values()) rows.push(...await readBatch(batch, events, end));
  rows.sort((a, b) => a.time.localeCompare(b.time) || a.rule.localeCompare(b.rule));
  for (const [i, row] of rows.entries()) row.later = rows.slice(i + 1).filter(r => r.rule === row.rule).length;
  return rows;
}
