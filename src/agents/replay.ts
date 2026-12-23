import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { readOptional } from "../files.ts";
import type { Progress } from "../flows/publish.ts";
import type { LogEvent } from "../log.ts";

type Scan = { status: string; issues: { rule?: string }[] };
type Batch = Progress & { dir: string };
export type Incident = {
  time: string; file?: string; head?: string; finding?: string; repair?: string; repairHead?: string;
  withdrawn?: string; count?: number; result: string;
  /** One line per repair, only when Writer tried more than one; a single repair keeps the older `repair` line. */
  attempts?: { text: string; head?: string }[];
};
export type Replay = {
  incidents: Incident[]; withdrawn: Set<string>; revisions: Map<string, string>;
  final?: { status: string; time: string };
};

export const sha = (value?: string) => value && /^[a-f0-9]{40}$/.test(value) ? value : undefined;
async function folders(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.filter(e => e.isDirectory()).map(e => join(dir, e.name));
}
/** Without a URL, every batch counts: a local remote has no GitHub pull request to match. */
export async function batches(dir: string, url?: string) {
  const result = new Map<string, Batch>();
  for (const root of await folders(join(dir, "publish"))) {
    for (const folder of await folders(root)) {
      const text = await readOptional(join(folder, "progress.json"));
      if (!text) continue;
      const batch: Progress = JSON.parse(text);
      if (url === undefined || batch.pr?.url === url) result.set(batch.key, { ...batch, dir: folder });
    }
  }
  return result;
}
async function scan(batch: Batch, head?: string): Promise<Scan | undefined> {
  if (!head) return;
  const text = await readOptional(join(batch.dir, `${head}.scan.result.json`));
  return text ? JSON.parse(text) : undefined;
}
function finding(scan?: Scan) {
  const rules = new Set(scan?.issues.map(i => i.rule));
  if (rules.has("typescript:S5976")) return "SonarQube requested parameterized tests.";
  if (rules.has("typescript:S5906")) return "SonarQube flagged generic assertions.";
  return scan?.issues.length ? "SonarQube flagged test issues." : undefined;
}
function refusal(reason?: string) {
  if (!reason?.startsWith("Writer's gate repair is not proven for every gap:")) return "Writer’s repair was rejected.";
  const prefix = "Referee rejected Writer’s repair";
  if (reason.endsWith("The new test did not fail with the bug")) return `${prefix}: it did not catch the planted bug.`;
  if (reason.endsWith("Use a single directly named test")) return `${prefix}: a single directly named test was required.`;
  if (reason.endsWith("Preserve every proven test title")) return `${prefix}: it renamed, added or removed a test.`;
  if (reason.endsWith("Test did not pass on the real code")) return `${prefix}: it did not pass on the real code.`;
  if (/Earlier gap \S+ is no longer caught$/.test(reason)) return `${prefix}: it stopped catching an earlier gap.`;
  return `${prefix}: not every gap was proven.`;
}
// Why one of several repairs ended, from its own receipts: Referee, the whole suite or SonarQube.
async function attempt(batch: Batch, version: Batch["versions"][number]) {
  const head = sha(version.scanHead ?? version.head);
  if (version.rejected === false) return { text: "Referee proved it and SonarQube passed.", head };
  if (!version.rejected) return { text: "Not finished.", head };
  const result = await scan(batch, head);
  if (result) return { text: `SonarQube rejected it. ${finding(result) ?? ""}`.trimEnd(), head };
  if (version.reason?.startsWith("Publish whole suite failed")) return { text: "The whole test suite failed with it." };
  return { text: refusal(version.reason) };
}

// A repair push is not a withdrawal. Only a push *after* this batch's rejection step restores its file.
export function withdrawal(batch: Progress, events: LogEvent[]) {
  const steps = batch.steps ?? [];
  const index = steps.findIndex(step => /^\d+:rejection: /.test(step));
  if (index < 0) return;
  const prefix = `${steps[index].split(":")[0]}:push: `;
  const head = sha(steps.slice(index + 1).find(step => step.startsWith(prefix))?.slice(prefix.length));
  const rejected = events.findIndex(e => e.workItem === batch.key && e.event === "publish.rejection");
  if (!head || rejected < 0) return;
  const push = events.slice(rejected + 1).find(e => e.workItem === batch.key && e.event === "publish.push" && e.message === `Pushed ${head.slice(0, 8)}`);
  if (push) return { head, push };
}
async function describe(batch: Batch, event: LogEvent, events: LogEvent[], replay: Replay) {
  const [first, ...repairs] = batch.versions;
  const head = sha(first.scanHead ?? first.head);
  const incident: Incident = { time: event.time, file: batch.key.slice(8, batch.key.lastIndexOf(":")),
    head, finding: finding(await scan(batch, head)), result: "Recovery not confirmed." };
  replay.incidents.push(incident);
  const repair = repairs.at(-1);
  if (!repair) return;
  incident.repairHead = sha(repair.scanHead ?? repair.head);
  if (repairs.length > 1) {
    incident.attempts = [];
    for (const version of repairs) incident.attempts.push(await attempt(batch, version));
  }
  if (repair.rejected === false && batch.outcome === "proven" && events.some(e => e.workItem === batch.key && e.event === "publish.gate" && e.message.includes("passed"))) {
    incident.result = repairs.length > 1 ? `Writer’s repair ${repairs.length} was accepted. SonarQube passed.` : "Writer’s repair was accepted. SonarQube passed.";
    return;
  }
  if (!repair.rejected) return;
  if (!incident.attempts) incident.repair = refusal(repair.reason);
  const revert = withdrawal(batch, events);
  if (!revert) return;
  incident.withdrawn = revert.head;
  incident.count = batch.gaps.length;
  for (const key of batch.gaps) replay.withdrawn.add(key);
  const result = await scan(batch, revert.head);
  if (!result) return;
  const passed = result.status === "OK" && result.issues.length === 0;
  incident.result = passed ? "Re-scan passed." : "Re-scan still failing.";
  if (replay.final?.time === revert.push.time) replay.final.status = passed ? "passed" : "rejected the pull request";
}

export async function readReplay(dir: string, events: LogEvent[], url?: string): Promise<Replay> {
  const replay: Replay = { incidents: [], withdrawn: new Set(), revisions: new Map() };
  const last = events.findLast(e => ["publish.gate", "sonar.gate.rejected", "publish.push"].includes(e.event));
  if (last) replay.final = { time: last.time, status: last.message.includes("passed") ? "passed" : last.message.includes("rejected") ? "rejected the pull request" : "unknown" };
  const receipts = url ? await batches(dir, url) : new Map<string, Batch>();
  const seen = new Set<string>();
  for (const e of events.filter(e => e.event === "publish.gate")) {
    const batch = receipts.get(e.workItem);
    const version = batch?.versions.at(-1);
    const head = sha(version?.head);
    if (batch && head && batch.outcome === "proven" && e.message.includes("passed")) {
      for (const key of batch.gaps) replay.revisions.set(key, head);
    }
    if (!e.message.includes("rejected") || seen.has(e.workItem)) continue;
    seen.add(e.workItem);
    if (batch) await describe(batch, e, events, replay);
    else replay.incidents.push({ time: e.time, result: "Recovery not confirmed." });
  }
  // A crash can leave only the scanner event, before publish.gate is recorded.
  for (const e of events.filter(e => e.event === "sonar.gate.rejected")) {
    const head = sha((e.data as { head?: string })?.head);
    if (replay.incidents.some(i => head ? [i.head, i.repairHead, i.withdrawn, ...(i.attempts ?? []).map(a => a.head)].includes(head) : i.time === e.time)) continue;
    replay.incidents.push({ time: e.time, head, result: "Recovery not confirmed." });
  }
  replay.incidents.sort((a, b) => a.time.localeCompare(b.time));
  return replay;
}
