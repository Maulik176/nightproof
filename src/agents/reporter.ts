import { OmegaRuntime, ProviderRegistry, type AgentSpec } from "@future-agi/omega-core";
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import { errorDetails } from "../errors.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { findHeartbeatHoles, readLog, type LogEvent, type RunLog } from "../log.ts";
import { readGaps, type Gap } from "../sonar/gap-report.ts";
import type { BugResult } from "./referee.ts";
import { readReplay, type Replay } from "./replay.ts";

const number = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, word: string) => `${number(n)} ${word}${n === 1 ? "" : "s"}`;
function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes && ms) return "under a minute";
  return `${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ""}${minutes % 60} min`;
}
const local = (time: string) => new Date(time).toTimeString().slice(0, 5);
// Keep untrusted prose on one line and out of GitHub's markup and mention parsers.
function plain(value?: string) {
  return errorDetails(value || "unknown").message.replace(/\s+/g, " ").trim()
    .replace(/[&<>@|`*_~#\[\]\\!]/g, c => `&#${c.charCodeAt(0)};`).replaceAll("://", "&#58;//");
}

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
    return `${number(caught + missed)} planted, ${number(caught)} caught, ${number(missed)} missed`;
  };
}

/** Job boundaries measure work, not elapsed shift time or a retry's eventual outcome. */
export function timeAccounting(events: LogEvent[]) {
  const holes = findHeartbeatHoles(events);
  const elapsed = (start: number, end: number) => Math.max(0, end - start - holes.reduce((total, hole) => {
    const began = Date.parse(hole.began);
    return total + Math.max(0, Math.min(end, began + hole.durationMs) - Math.max(start, began));
  }, 0));
  const active = new Map<number, { key: string; start: number; scanner?: number }>();
  let workingMs = 0, lostMs = 0, scannerMs = 0, scannerTimeouts = 0;
  for (const event of events) {
    const time = Date.parse(event.time), attempt = active.get(event.pid);
    if (event.event === "job.started") active.set(event.pid, { key: event.workItem, start: time });
    else if (attempt && ["sonar.coverage", "publish.pull-request"].includes(event.event)) attempt.scanner = time;
    else if (attempt?.key === event.workItem && ["job.done", "job.wait", "job.failed"].includes(event.event)) {
      const ms = elapsed(attempt.start, time);
      if (event.event === "job.done") workingMs += ms;
      else {
        lostMs += ms;
        // Older scanners did not distinguish errors from the ten-minute deadline.
        const legacyTimeout = event.message.includes("SonarQube scanner failed or timed out") && ms >= 600_000;
        if (event.message.includes("SonarQube scanner timed out after five minutes") || legacyTimeout) {
          scannerTimeouts++;
          scannerMs += elapsed(attempt.scanner ?? attempt.start, time);
        }
      }
      active.delete(event.pid);
    }
  }
  const shiftMs = events.length ? Math.max(0, Date.parse(events.at(-1)!.time) - Date.parse(events[0].time)) : 0;
  return { shiftMs, workingMs, lostMs, scannerMs, scannerTimeouts };
}

type Row = Pick<Gap, "key" | "state"> & { proven?: boolean; published?: boolean };
type Summary = { interim?: boolean; gaps: Row[]; failed?: string[]; rejected?: string[]; files?: string[] };
type Options = { config?: NightproofConfig; output?: string; publish?: boolean; log?: Pick<RunLog, "append"> };
const snapshot = (events: LogEvent[]) => events.findLast(e => e.event === "shift.summary")?.data as Summary | undefined;
const proven = (g: Row) => g.proven ?? g.state === "proven";
const location = (g: Gap) => `${plain(g.file)}:${g.line}`;

function emptyFiles(events: LogEvent[]) {
  const hunts = new Map<string, string>();
  for (const e of events) {
    if (e.event === "breaker.empty") hunts.set(e.workItem, (e.data as { file: string }).file);
    if (e.event === "hunt.failed" && (e.data as { message?: string })?.message === "Breaker returned no structurally valid bugs") {
      const file = /^hunt:(.+):r\d+$/.exec(e.workItem)?.[1];
      if (file) hunts.set(e.workItem, file);
    }
    if (e.event === "handoff" && e.agent === "breaker") hunts.delete(e.workItem);
  }
  return [...new Set(hunts.values())];
}

function pullRequest(events: LogEvent[], repo?: string) {
  const url = events.findLast(e => e.event === "publish.pull-request")?.message.split(" ").at(-1);
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(url ?? "");
  if (match && match[1].toLowerCase() === repo?.toLowerCase()) return { url, id: match[2] };
}

function mainReasons(reasons: string[], limit = 3) {
  const counts = new Map<string, number>();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([why, n]) => `${plain(why)} (${n})`).join("; ");
}
function cause(e: LogEvent) {
  if (/plan.*reset/i.test(e.message)) return "plan limit";
  if (/scanner/i.test(e.message)) return "scanner";
  if (/offline|connection/i.test(e.message)) return "connection";
  if (/Breaker/.test(e.message)) return "Breaker";
  if (/Tirion/.test(e.message)) return "Tirion";
  if (/whole suite/i.test(e.message)) return "full test suite";
  return e.workItem.split(":")[0];
}

function gateReplay(events: LogEvent[], replay: Replay, url?: string) {
  const repo = url?.split("/pull/")[0];
  const revision = (head?: string) => head && repo ? ` [${head.slice(0, 8)}](${repo}/commit/${head})` : "";
  const lines = ["## SonarQube · the replay"];
  const { scannerTimeouts, scannerMs } = timeAccounting(events);
  if (scannerTimeouts) lines.push(`- **${plural(scannerTimeouts, "scanner timeout")}** · ${duration(scannerMs)} in scanner stages, including setup. A timeout is not a gate rejection.`);
  if (!replay.incidents.length) return [...lines, `- No gate rejection recorded. Final gate: ${replay.final?.status ?? "unknown"}.`].join("\n");
  for (const story of replay.incidents) {
    const file = story.file ? ` · ${plain(story.file)}` : "";
    lines.push("", `### ${local(story.time)}${file}`, `- **SonarQube rejected**${revision(story.head)}. ${story.finding ?? ""}`.trimEnd());
    if (story.repair) lines.push(`- ${story.repair}${revision(story.repairHead)}`);
    const undo = story.withdrawn ? `Nightproof withdrew ${plural(story.count!, "proven test")} in${revision(story.withdrawn)}. ` : "";
    lines.push(`- **${undo}${story.result}**${story.repair ? "" : revision(story.repairHead)}`);
  }
  return lines.join("\n");
}

function gateStatus(events: LogEvent[]) {
  const gate = events.findLast(e => ["publish.gate", "sonar.gate.rejected", "publish.push"].includes(e.event));
  if (gate?.message.includes("passed")) return "passed";
  if (gate?.message.includes("rejected")) return "rejected the pull request";
  return "unknown";
}

function timeLines(events: LogEvent[]) {
  if (!events.length) return ["- Unattended time, finished work and lost time: unknown."];
  const t = timeAccounting(events), restarts = events.filter(e => e.event === "resumed").length;
  const failed = events.filter(e => ["job.wait", "job.failed"].includes(e.event));
  const measured = events.some(e => e.event === "job.started");
  const lost = t.lostMs ? `Lost ${duration(t.lostMs)} to failed attempts: ${mainReasons(failed.map(cause), 6)}.` : "No time lost to failed attempts.";
  return [`- Ran unattended for ${duration(t.shiftMs)}, ${local(events[0].time)} to ${local(events.at(-1)!.time)}, ${restarts ? plural(restarts, "restart") : "no restarts"}.`,
    measured ? `- Finished work: ${duration(t.workingMs)}. ${lost}` : "- Finished work and time lost: unknown."];
}

function tirionPauses(events: LogEvent[]) {
  let start: number | undefined, total = 0;
  const reasons: string[] = [];
  for (const e of events) {
    if (e.event === "tirion.paused" && start === undefined) {
      start = Date.parse(e.time);
      reasons.push((e.data as { reason: string }).reason);
    } else if (e.event === "tirion.recovered" && start !== undefined) {
      total += Math.max(0, Date.parse(e.time) - start); start = undefined;
    }
  }
  if (start !== undefined) total += Math.max(0, Date.parse(events.at(-1)!.time) - start);
  return reasons.length ? [`- Tirion paused for ${duration(total)}: ${mainReasons(reasons)}${start !== undefined ? "; still paused at closing" : ""}.`] : [];
}

function setbacks(events: LogEvent[], summary?: Summary) {
  const holes = findHeartbeatHoles(events), waits = events.filter(e => e.event === "job.wait");
  const timing = timeAccounting(events), rejected = summary?.rejected;
  const labels: Record<string, string> = {
    "The new test did not fail with the bug": "passed even with the bug",
    "Test exported behaviour, not source text or process output": "checked source or process output",
    "Type check failed in the new test file": "failed type checking",
  };
  const reasons = rejected?.map(r => r.replace(/^gap-[\w-]+, pass \d+: /, "")).map(r => labels[r] ?? r);
  const reached = new Set(events.filter(e => e.event === "job.started" && e.workItem.startsWith("hunt:"))
    .map(e => (e.data as { file?: string })?.file));
  const left = summary?.files?.filter(file => !reached.has(file));
  const state = (name: string) => summary?.gaps.filter(g => g.state === name && !proven(g)).length ?? "unknown";
  return [
    `- ${plural(waits.length, "wait")}${waits.length ? `: ${mainReasons(waits.map(cause), 6)}` : ""}. ${plural(holes.length, "log hole")}${holes.length ? ` (${duration(holes.reduce((n, h) => n + h.durationMs, 0))})` : ""}.`,
    ...tirionPauses(events),
    ...(timing.scannerTimeouts ? [`- ${plural(timing.scannerTimeouts, "scanner timeout")}; ${duration(timing.scannerMs)} in scanner stages, including setup.`] : []),
    `- ${state("gave-up")} gaps given up, ${state("could-not-tell")} inconclusive, ${state("not-reached")} not reached. Files not reached: ${left?.length ?? "unknown"}.`,
    rejected ? `- ${plural(rejected.length, "weak test")} rejected${reasons?.length ? `: ${mainReasons(reasons)}` : ""}.` : "- Weak tests rejected: unknown.",
  ];
}

type Card = { gap: Gap; body: string };
function review(row: Row, gaps: Gap[]) {
  const gap = gaps.find(g => g.key === row.key);
  const evidence = gap?.evidence?.find(e => e.verdict === "might-be-a-bug");
  return gap ? `${location(gap)} — ${plain(evidence?.reason ?? gap.userSees)} (source: “${plain(evidence?.output)}”)` : plain(row.key);
}
function screen(events: LogEvent[], config?: NightproofConfig, gaps: Gap[] = [], cards: Card[] = []) {
  const summary = snapshot(events), closed = summary?.gaps.filter(proven);
  const published = closed?.filter(g => g.published).length;
  const unknown = closed?.filter(g => g.published === undefined).length;
  const pending = closed?.filter(g => g.published === false).length;
  const extra = [pending && `${pending} still local`, unknown && `${plural(unknown, "publication")} unknown`].filter(Boolean);
  const pr = pullRequest(events, config?.target.repository), empty = emptyFiles(events);
  const display = (events.findLast(e => e.event === "publish.pull-request")?.data as { display?: unknown })?.display;
  let publication = "- No pull request recorded. The report is local only.";
  if (pr) publication = `- Review [pull request #${pr.id}](${pr.url}).`;
  else if (typeof display === "string") publication = `- ${plain(display)}.`;
  const bugs = summary?.gaps.filter(g => g.state === "might-be-a-bug") ?? [];
  const count = bugCounter(); events.forEach(count);
  const counted = events.some(e => e.event === "bug.checked" || e.event === "bug.resumed") || summary?.files !== undefined;
  const skips = [...(config?.tests.skippedProjects ?? []).map(p => p.name), ...config?.tests.excludedFiles ?? []];
  const catches = cards.slice(0, 3).map(({ gap }) => {
    const sentence = gap.userSees.split(/(?<=[.!?])\s/)[0];
    return `- ${plain(sentence)}${/[.!?]$/.test(sentence) ? "" : "."} — ${location(gap)}`;
  });
  const low = events.findLast(e => e.event === "power.low");
  const battery = events.some(e => e.event === "power.source" && (e.data as { battery?: boolean })?.battery);
  const power = low ? plain(low.message.split(".")[0]) + "." : "Ran on battery for part or all of the shift.";
  return [summary?.interim ? "## Needs you · Interim report" : "## Needs you",
    publication,
    ...(bugs.length ? [`- Might be a real bug: ${bugs.map(g => review(g, gaps)).join("; ")}`] : []),
    ...(empty.length ? [`- Needs a person: Breaker returned no usable bugs for ${empty.map(plain).join(", ")}.`] : []),
    "", "## The night", ...timeLines(events),
    `- ${counted ? count() : "Bug counts unknown"}${skips.length && counted ? " by the tests that ran" : ""}.`,
    `- Tests: ${closed?.length ?? "unknown"} proven, ${published ?? "unknown"} published${extra.length ? ` (${extra.join(", ")})` : ""}. SonarQube gate ${gateStatus(events)}.`,
    "", "## Best catches", ...(catches.length ? catches : ["- No proven catch with recorded details."]),
    "", "## What went wrong", ...setbacks(events, summary),
    ...(battery || low ? [`- ${power}`] : []),
    ...(skips.length ? [`- Not run: ${skips.map(plain).join(", ")}.`] : []), ""].join("\n");
}

export function summarize(events: LogEvent[]) {
  return screen(events) + "\n" + (snapshot(events)?.failed ?? []).map(plain).join("\n");
}

function timeline(events: LogEvent[]) {
  const hours = new Map<string, LogEvent[]>();
  for (const e of events) {
    const date = new Date(e.time);
    const key = `${date.toDateString()} ${local(e.time).slice(0, 2)}:00`;
    if (!hours.has(key)) hours.set(key, []);
    hours.get(key)!.push(e);
  }
  return [...hours].map(([hour, rows]) => {
    const jobs = rows.filter(e => e.event === "job.done").map(e => e.workItem.split(":")[0]);
    const setbacks = rows.filter(e => ["resumed", "job.wait", "job.failed", "test.discarded"].includes(e.event));
    return `- **${hour}** · ${plural(jobs.length, "job")} finished${jobs.length ? `: ${mainReasons(jobs, 5)}` : ""}` +
      setbacks.map(e => `\n  - ${local(e.time)} ${plain(e.message)}`).join("");
  }).join("\n");
}

type Trace = Record<string, { model?: string; answer?: { reason?: string }; receipt?: unknown }>;
async function makeCard(dir: string, output: string, gap: Gap, row: Row, events: LogEvent[]): Promise<Card> {
  const name = `${gap.key}.json`, source = join(dir, "traces", name);
  const trace: Trace = JSON.parse(await readOptional(source) ?? "{}");
  const attempts = gap.evidence ?? [], proof = attempts.findLast(e => e.verdict === "CLOSED");
  const writer = trace[`${proof?.pass}:writer`];
  const trail = attempts.map(e => {
    const model = trace[`${e.pass}:writer`]?.model ?? trace[`${e.pass}:referee`]?.model;
    return `Pass ${e.pass} (${plain(model)}): ${e.verdict === "REJECTED" ? `rejected — ${plain(e.reason)}` : plain(e.verdict)}`;
  });
  const handoffs = events.filter(e => e.workItem === `close:${gap.key}` && e.event === "handoff").map(e => e.data);
  const json = JSON.stringify({ ...trace, attempts, handoffs }, (_, value) => typeof value === "string" ? errorDetails(value).message : value, 2);
  await safeWriteFile(join(output, "traces", name), json);
  const verified = proof?.realRuns?.length && proof.realRuns.every(Boolean) && proof.failsOnBug && proof.earlierCaught;
  const result = verified ? `${proof.realRuns.length} passes on real code, fails with the bug, earlier gaps still caught` : "details unknown";
  return { gap, body: [
    `#### ${location(gap)} · ${plain(gap.key)} · SonarQube: ${plain(gap.sonarIssue ?? undefined)}`,
    `- **Bug:** ${plain(gap.userSees)}`,
    `- **Test:** ${plain(proof?.title)} · ${plain(proof?.testFile)}`,
    `- **Why this test:** ${plain(writer?.answer?.reason ?? proof?.reason)}`,
    `- **Proof:** ${result}. ${row.published ? "Published after the gate passed." : "Publication not confirmed."}`,
    `- **Trail:** ${trail.join("; ") || "unknown"}. Local trace: traces/${name}`, "",
  ].join("\n") };
}

async function proofCards(dir: string, output: string, events: LogEvent[], gaps: Gap[], sensitive: string[]) {
  const rows = new Map(snapshot(events)?.gaps.filter(proven).map(row => [row.key, row]));
  const rank = JSON.parse(await readOptional(join(dir, "rank.json")) ?? "{}") as { files?: {file: string; score: number}[] };
  const scores = new Map(rank.files?.map(r => [r.file, r.score]));
  const priority = (file: string) => Number(sensitive.some(p => file === p || file.startsWith(`${p.replace(/\/$/, "")}/`)));
  const selected = gaps.filter(g => rows.has(g.key) && /^gap-[\w-]+$/.test(g.key));
  selected.sort((a, b) => priority(b.file) - priority(a.file) || (scores.get(b.file) ?? -1) - (scores.get(a.file) ?? -1)
    || a.file.localeCompare(b.file) || a.line - b.line);
  if (selected.length) await mkdir(join(output, "traces"), { recursive: true });
  const cards: Card[] = [];
  for (const gap of selected) cards.push(await makeCard(dir, output, gap, rows.get(gap.key)!, events));
  return cards;
}

const fold = (title: string, body: string) => `\n<details>\n<summary>${title}</summary>\n\n${body}\n\n</details>\n`;
function render(first: string, cards: Card[], history: string, limit = Infinity) {
  const title = "Proven tests by file";
  const hours = fold("The night hour by hour · local time", history);
  const footer = hours.length + first.length < limit - 500 ? hours : "\nFull timeline only in report.md.\n";
  const budget = limit - first.length - footer.length - fold(title, "").length - 100;
  let body = "", kept = 0, file = "";
  for (const card of cards) {
    const heading = file === card.gap.file ? "" : `### ${plain(card.gap.file)}\n\n`;
    const next = `${heading}${card.body}\n`;
    if (body.length + next.length > budget) break;
    body += next; file = card.gap.file; kept++;
  }
  const omitted = cards.length - kept;
  return first + (omitted ? `\n${omitted} cards only in report.md.\n` : "") + (kept ? fold(title, body) : "") + footer;
}

const agent: AgentSpec = { id: "reporter", name: "Reporter", model: "plain-code", tools: [], instructions: "Count the night log." };
export async function report(nightDir: string, options: Options = {}) {
  const { config, output = nightDir, log } = options;
  const { events: journal, warnings } = await readLog(nightDir);
  // Publishing and finishing the report itself cannot change a replay of that report.
  const end = journal.findLastIndex(e => e.event === "shift.summary");
  const events = end < 0 ? journal : journal.slice(0, end + 1);
  const gaps = await readGaps(nightDir), repo = config?.target.repository;
  const pr = pullRequest(events, repo);
  await mkdir(output, { recursive: true });
  const cards = await proofCards(nightDir, output, events, gaps, config?.report?.sensitive ?? []);
  const replay = await readReplay(nightDir, events, pr?.url);
  const first = screen(events, config, gaps, cards) + "\n" + gateReplay(events, replay, pr?.url) + "\n";
  const history = [timeline(events), ...warnings.map(w => plain(w.message)), ...(snapshot(events)?.failed ?? []).map(plain)].join("\n");
  const providers = new ProviderRegistry().register({ id: agent.model, supports: ["text"], async generate() {
    return { content: render(first, cards, history) };
  } });
  const run = await new OmegaRuntime({ providers }).run(agent, { input: "Report" });
  if (typeof run.content !== "string") throw new Error("Reporter did not produce text.");
  const path = join(output, "report.md"), body = join(output, "pull-request.md");
  await safeWriteFile(path, run.content);
  const saved = `Wrote ${path}.`;
  if (!pr || !repo) {
    const message = `${saved} No pull request recorded; kept the report locally.`;
    await log?.append({ event: "report.local", message });
    return message;
  }
  const preview = first.split("\n").map(line => line.length > 2000 ? `${line.slice(0, 2000)}… See report.md.` : line).join("\n");
  await safeWriteFile(body, render(preview, cards, history, 60_000));
  if (!options.publish) return saved;
  try {
    await promisify(execFile)("gh", ["pr", "edit", pr.id, "--body-file", body, "--repo", repo], { timeout: 120_000, killSignal: "SIGKILL" });
    return `${saved} Updated pull request #${pr.id}.`;
  } catch {
    const message = `${saved} GitHub could not update pull request #${pr.id}; retry report with --publish.`;
    await log?.append({ event: "report.publish.failed", message });
    return message;
  }
}
