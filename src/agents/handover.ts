import { join } from "node:path";
import { readOptional } from "../files.ts";
import type { LogEvent } from "../log.ts";
import type { Gap } from "../sonar/gap-report.ts";
import type { Replay } from "./replay.ts";

export type Row = Pick<Gap, "key" | "state"> & { proven?: boolean; published?: boolean };
export const proven = (row: Row) => row.proven ?? row.state === "proven";
export type Publication = "published" | "earlier" | "withdrawn" | "local" | "unknown";

function publication(row: Row, gap: Gap | undefined, replay?: Replay): Publication {
  if (gap?.carriedProof) return "earlier";
  if (replay?.withdrawn.has(row.key)) return "withdrawn";
  if (row.published === true) return "published";
  if (row.published === false && row.state === "proven") return "local";
  // A rejected batch with no revert receipt isn't necessarily on disk or on the PR.
  return "unknown";
}

/** A carried gap can be newly closed. Only carriedProof means it was published earlier. */
export function account(rows: Row[], gaps: Gap[], events: LogEvent[], replay?: Replay) {
  const details = new Map(gaps.map(g => [g.key, g]));
  const carried = new Set(events.filter(e => e.event === "gap.carried").map(e => e.workItem));
  for (const g of gaps) if (g.carriedProof) carried.add(g.key);
  const counts = { published: 0, earlier: 0, withdrawn: 0, local: 0, unknown: 0 };
  const status = new Map<string, Publication>();
  let publishedCarried = 0, totalCarried = 0;
  const open = rows.filter(row => !proven(row));
  for (const row of rows) {
    if (carried.has(row.key)) totalCarried++;
    if (!proven(row)) continue;
    const result = publication(row, details.get(row.key), replay);
    counts[result]++;
    status.set(row.key, result);
    if (result === "published" && carried.has(row.key)) publishedCarried++;
  }
  const proofs = counts.published + counts.withdrawn + counts.local + counts.unknown;
  return { counts, proofs, open, status, publishedCarried, totalCarried };
}

// Legacy runs recorded only the exit code. Inspect structured shell stderr, never conversation text.
async function sandboxCrash(dir: string, session?: string) {
  if (!session || !/^sess_[\w-]+$/.test(session)) return false;
  const text = await readOptional(join(dir, "tirion-sessions", session, "events.jsonl"));
  return text?.split("\n").some(line => {
    if (!line.includes("serialize.c")) return false;
    try {
      const event = JSON.parse(line);
      const job = event.payload?.job;
      return event.kind === "job_finished" && job?.status === "failed" && job.live_output?.stderr_tail?.includes("serialize.c");
    } catch { return false; }
  });
}

export async function writerFailures(dir: string, events: LogEvent[]) {
  const sessions = new Map<string, string>();
  const failures: LogEvent[] = [];
  for (const [i, e] of events.entries()) {
    if (e.agent !== "writer") continue;
    if (e.event === "tirion.session") sessions.set(e.workItem, (e.data as { sessionId: string }).sessionId);
    if (e.event !== "tirion.failed") continue;
    const next = events[i + 1];
    const full = next?.event === "tirion.sandbox.full" && next.pid === e.pid;
    if (full || e.message.includes("sandbox compiler failed") || await sandboxCrash(dir, sessions.get(e.workItem))) failures.push(e);
    sessions.delete(e.workItem);
  }
  return failures;
}
