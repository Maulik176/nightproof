import type { LogEvent } from "../log.ts";

type Failure = { cause: string; fault?: string; time: string };
type Group = { count: number; faults: Map<string, { count: number; since: string }> };

// Never classify a source path, a retry instruction or untrusted text in a stack trace.
function classify(e: LogEvent, timeout: boolean, sandbox?: LogEvent): Failure {
  const prefix = `${e.workItem}: `;
  const text = (e.message.startsWith(prefix) ? e.message.slice(prefix.length) : e.message).split("\n")[0];
  const time = e.time;
  if (sandbox || text.includes("sandbox compiler failed")) return { cause: "Tirion", fault: "sandbox compiler failure", time: sandbox?.time ?? time };
  if (timeout || /^SonarQube scanner/i.test(text)) return { cause: "SonarQube scanner", fault: timeout ? "scanner timeout" : undefined, time };
  if (/plan.*reset/i.test(text)) return { cause: "Tirion", fault: "plan limit", time };
  if (/^Tirion lost its connection/i.test(text)) return { cause: "Tirion", fault: "connection lost", time };
  if (/^Tirion|^Paused .*until Tirion/i.test(text)) return { cause: "Tirion", time };
  if (/^Breaker\b/i.test(text)) return { cause: "Breaker", fault: text.includes("no structurally valid bugs") ? "no usable bugs" : undefined, time };
  if (/^(?:Publish )?whole suite|^test suite/i.test(text)) return { cause: "Test suite", time };
  if (/^The computer is offline/i.test(text)) return { cause: "Connection", fault: "computer offline", time };
  return { cause: e.agent || "Unknown cause", time };
}

function record(groups: Map<string, Group>, { cause, fault, time }: Failure) {
  const group = groups.get(cause) ?? { count: 0, faults: new Map() };
  group.count++;
  groups.set(cause, group);
  if (!fault) return;
  const found = group.faults.get(fault) ?? { count: 0, since: time };
  found.count++;
  group.faults.set(fault, found);
}

/** Count job outcomes, not both a component diagnostic and its retry. A fault must explain a strict majority. */
export function failureGroups(events: LogEvent[], timeouts: Set<LogEvent>, sandbox: LogEvent[]) {
  const groups = new Map<string, Group>();
  const diagnostics = new Set(sandbox);
  const pending = new Map<string, LogEvent>();
  for (const e of events) {
    const key = `${e.pid}:${e.workItem}`;
    if (diagnostics.has(e)) pending.set(key, e);
    if (e.event === "job.wait" || e.event === "job.failed") record(groups, classify(e, timeouts.has(e), pending.get(key)));
    if (e.event.startsWith("job.")) pending.delete(key);
  }
  return [...groups].map(([cause, { count, faults }]) => {
    const dominant = [...faults].find(([, item]) => item.count > count / 2);
    const known = [...faults.values()].reduce((n, item) => n + item.count, 0);
    return { cause, count, unknown: count - known, dominant: dominant && { fault: dominant[0], ...dominant[1] } };
  }).sort((a, b) => b.count - a.count);
}
