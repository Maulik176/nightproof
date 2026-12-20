import { OmegaRuntime, ProviderRegistry, type AgentSpec } from "@future-agi/omega-core";
import { join } from "node:path";
import { safeWriteFile } from "../files.ts";
import { findHeartbeatHoles, readLog, type LogEvent } from "../log.ts";
import type { BugResult } from "./referee.ts";
import type { GapState } from "../sonar/gap-report.ts";

/** Share the same replay rules between the live display and the morning report. */
export function bugCounter() {
  const seen = new Set<string>();
  let caught = 0, missed = 0;
  return (event?: LogEvent) => {
    if (event?.event === "gap.carried") seen.add(event.workItem.slice(4));
    if (event && ["bug.checked", "bug.resumed"].includes(event.event)) {
      const { result } = event.data as { result: BugResult };
      if (!seen.has(result.bugId) && result.state !== "unusable") {
        seen.add(result.bugId);
        if (result.state === "caught") caught++; else missed++;
      }
    }
    return `${caught + missed} planted, ${caught} caught, ${missed} missed`;
  };
}

export function summarize(events: LogEvent[]) {
  const count = bugCounter();
  for (const event of events) count(event);
  const holes = findHeartbeatHoles(events);
  const ms = events.length ? Date.parse(events.at(-1)!.time) - Date.parse(events[0].time) : 0;
  const hours = Math.max(0, ms - holes.reduce((n, h) => n + h.durationMs, 0)) / 3_600_000;
  const byKind = (name: string) => events.filter(e => e.event === name);
  const emptyHunts = new Map<string, string>();
  for (const event of events) {
    if (event.event === "breaker.empty") emptyHunts.set(event.workItem, String((event.data as { file: string }).file));
    // Older nights logged this only as a failed hunt; do not rewrite their journal.
    if (event.event === "hunt.failed" && (event.data as { message?: string })?.message === "Breaker returned no structurally valid bugs") {
      const file = /^hunt:(.+):r\d+$/.exec(event.workItem)?.[1];
      if (file) emptyHunts.set(event.workItem, file);
    }
    if (event.event === "handoff" && event.agent === "breaker") emptyHunts.delete(event.workItem);
  }
  const needsPerson = [...new Set(emptyHunts.values())].map(file => `Needs a person: Breaker returned no usable bugs for ${file}.`);
  const snapshot = byKind("shift.summary").at(-1)?.data as { gaps: { state: GapState; proven?: boolean; published?: boolean }[]; failed: string[]; rejected: string[] } | undefined;
  const proven = snapshot?.gaps.filter(g => g.proven ?? g.state === "proven") ?? [];
  const states = [`${proven.filter(g => g.published).length} proven and published`, `${proven.filter(g => !g.published).length} proven, not published yet`,
    ...["might-be-a-bug", "could-not-tell", "gave-up", "not-reached"].map(s => `${snapshot?.gaps.filter(g => g.state === s && !proven.includes(g)).length ?? 0} ${s}`)];
  return ["# Night report", "", ...needsPerson, `${hours.toFixed(2)} hours worked. ${count()}.`, `Gaps: ${states.join(", ")}.`,
    `Restarts: ${byKind("resumed").length}. Waits: ${byKind("job.wait").length}. Log holes: ${holes.length}.`,
    ...holes.map(h => `- Heartbeat overdue by ${Math.round(h.durationMs / 1000)} seconds.`),
    `Jobs that failed: ${snapshot?.failed.length ?? 0}.`, ...(snapshot?.failed ?? []).map(s => `- ${s}`),
    `Tests rejected: ${snapshot?.rejected.length ?? 0}.`, ...(snapshot?.rejected ?? []).map(s => `- ${s}`), ""].join("\n");
}

const agent: AgentSpec = { id: "reporter", name: "Reporter", model: "plain-code", tools: [], instructions: "Count the night log." };
export async function report(nightDir: string) {
  const providers = new ProviderRegistry().register({ id: agent.model, supports: ["text"], async generate() {
    const content = summarize((await readLog(nightDir)).events);
    return { content };
  } });
  const run = await new OmegaRuntime({ providers }).run(agent, { input: "Report" });
  if (typeof run.content !== "string") throw new Error("Reporter did not produce text.");
  await safeWriteFile(join(nightDir, "report.md"), run.content);
}
