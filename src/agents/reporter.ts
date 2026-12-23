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
import { account, writerFailures, type Publication, type Row } from "./handover.ts";
import { readReplay, type Replay } from "./replay.ts";
import { failureGroups } from "./failures.ts";
import { readTaught, type Taught } from "./taught.ts";
import { mutationKind } from "./catches.ts";

const number = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, word: string) => `${number(n)} ${word}${n === 1 ? "" : "s"}`;
function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes && ms) return "under a minute";
  return [minutes >= 60 && `${Math.floor(minutes / 60)} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ") || "no time";
}
const local = (time: string) => new Date(time).toTimeString().slice(0, 5);
// Keep untrusted prose on one line and out of GitHub's markup and mention parsers.
function plain(value?: string) {
  return errorDetails(value || "unknown").message.replace(/\s+/g, " ").trim()
    .replace(/[&<>@|`*_~#\[\]\\!]/g, c => `&#${c.charCodeAt(0)};`).replaceAll("://", "&#58;//");
}

/** Share the same replay rules between the live display and the morning report. */
export function bugTally() {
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
    return { planted: caught + missed, caught, missed };
  };
}

export function bugCounter(omitZero = false) {
  const tally = bugTally();
  return (event?: LogEvent) => {
    const counts = tally(event);
    return Object.entries(counts).filter(([, count]) => !omitZero || count).map(([label, count]) => `${number(count)} ${label}`).join(", ") || "No bugs planted";
  };
}

/** Job boundaries measure work, not elapsed shift time or a retry's eventual outcome. */
export function timeAccounting(events: LogEvent[], timeouts?: Set<LogEvent>) {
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
          timeouts?.add(event);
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

type Summary = { interim?: boolean; gaps: Row[]; failed?: string[]; rejected?: string[]; files?: string[] };
type Options = { config?: NightproofConfig; output?: string; publish?: boolean; log?: Pick<RunLog, "append"> };
const snapshot = (events: LogEvent[]) => events.findLast(e => e.event === "shift.summary")?.data as Summary | undefined;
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
function failureLines(events: LogEvent[], failures: LogEvent[]) {
  const timeouts = new Set<LogEvent>();
  timeAccounting(events, timeouts);
  return failureGroups(events, timeouts, failures).map(({ cause, count, dominant, unknown }) => {
    const total = cause === "Unknown cause" ? `Unknown cause: ${plural(count, "failed attempt")}` : `${plain(cause)} failed ${plural(count, "time")}`;
    if (!dominant) return `- ${total}; ${unknown ? "fault unknown" : "no single dominant fault"}.`;
    const share = dominant.count === count ? "" : `${number(dominant.count)} due to `;
    return `- ${total}; ${share}${dominant.fault} from ${local(dominant.since)}.`;
  });
}

function gateReplay(events: LogEvent[], replay: Replay, url?: string) {
  const repo = url?.split("/pull/")[0];
  const revision = (head?: string) => head && repo ? ` [${head.slice(0, 8)}](${repo}/commit/${head})` : "";
  const lines = ["## SonarQube · the replay"];
  const { scannerTimeouts, scannerMs } = timeAccounting(events);
  if (scannerTimeouts) lines.push(`- **Scanner timeouts** cost ${duration(scannerMs)} in scanner stages, including setup. A timeout is not a gate rejection.`);
  if (!replay.incidents.length) return [...lines, `- No gate rejection recorded. Final gate: ${replay.final?.status ?? "unknown"}.`].join("\n");
  for (const story of replay.incidents) {
    const file = story.file ? ` · ${plain(story.file)}` : "";
    lines.push("", `### ${local(story.time)}${file}`, `- **SonarQube rejected**${revision(story.head)}. ${story.finding ?? ""}`.trimEnd());
    if (story.attempts) {
      lines.push(`- Writer tried ${plural(story.attempts.length, "repair")}.`, ...story.attempts.map((a, i) => `- Repair ${i + 1}: ${a.text}${revision(a.head)}`));
    } else if (story.repair) lines.push(`- ${story.repair}${revision(story.repairHead)}`);
    const undo = story.withdrawn ? `Nightproof withdrew ${plural(story.count!, "proven test")} in${revision(story.withdrawn)}. ` : "";
    lines.push(`- **${undo}${story.result}**${story.repair || story.attempts ? "" : revision(story.repairHead)}`);
  }
  return lines.join("\n");
}

function taughtSection(rows: Taught[], url?: string) {
  if (!rows.length) return "";
  const repo = url?.split("/pull/")[0];
  return ["## What SonarQube taught the crew", ...rows.map(row => {
    const link = row.head && repo ? ` in [${row.head.slice(0, 8)}](${repo}/commit/${row.head})` : "";
    const title = row.name ? `**${plain(row.name)}** (${plain(row.rule)})` : `**${row.condition ? "Gate condition: " : ""}${plain(row.rule)}**`;
    const result = { fixed: `Tirion fixed it${link}.`, withdrawn: `Nightproof withdrew ${plural(row.tests, "test")}${link}.`, open: "Not settled when this report was written." }[row.outcome];
    const later = row.later ? `${plural(row.later, "later test file")} rejected` : "No later test file rejected";
    return `- ${title} · ${plain(row.file)}. ${result} ${later} for the same ${row.condition ? "condition" : "rule"}.`;
  })].join("\n");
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
  const measured = events.some(e => e.event === "job.started");
  const lost = t.lostMs ? `Lost ${duration(t.lostMs)} to failed attempts.` : "No time lost to failed attempts.";
  return [`- Shift: ${local(events[0].time)} to ${local(events.at(-1)!.time)}.`,
    ...(restarts ? [`- ${plural(restarts, "restart")}.`] : []),
    ...(measured ? [t.workingMs ? `- Finished work: ${duration(t.workingMs)}.` : "- No completed work recorded.", `- ${lost}`] : ["- Finished work and time lost: unknown."])];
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

function setbacks(events: LogEvent[], failures: LogEvent[], summary?: Summary, publicView = false) {
  const holes = findHeartbeatHoles(events), rejected = summary?.rejected;
  const labels: Record<string, string> = {
    "The new test did not fail with the bug": "did not catch the planted bug",
    "Test exported behaviour, not source text or process output": "checked source or process output",
    "Type check failed in the new test file": "failed type checking",
    "Use a single directly named test": "invalid test structure",
  };
  const reasons = rejected?.map(r => r.replace(/^gap-[\w-]+, pass \d+: /, "")).map(r => labels[r] ?? (publicView ? "other Referee rejection" : r));
  const reached = new Set(events.filter(e => e.event === "job.started" && e.workItem.startsWith("hunt:"))
    .map(e => (e.data as { file?: string })?.file));
  const left = summary?.files?.filter(file => !reached.has(file));
  const files = left?.length ? [`- ${plural(left.length, "ranked file")} not reached before closing time.`] : [];
  return [
    ...failureLines(events, failures),
    ...(holes.length ? [`- ${plural(holes.length, "log hole")} (${duration(holes.reduce((n, h) => n + h.durationMs, 0))}).`] : []),
    ...tirionPauses(events),
    ...(rejected ? rejected.length ? [`- ${plural(rejected.length, "test draft")} rejected: ${mainReasons(reasons!, 8)}.`] : [] : ["- Test drafts rejected: unknown."]),
    ...files,
  ];
}

type Card = { gap: Gap; body: string; status: Publication };
type Accounting = ReturnType<typeof account>;
function totals(stats: Accounting) {
  const { counts: c, proofs, open, totalCarried, publishedCarried } = stats;
  const state = (name: string) => open.filter(g => g.state === name).length;
  const split = publishedCarried ? ` (${[c.published > publishedCarried && plural(c.published - publishedCarried, "new gap"), `${number(publishedCarried)} carried`].filter(Boolean).join(" + ")})` : "";
  const outcomes = [c.published && `${number(c.published)} published${split}`, c.withdrawn && `${number(c.withdrawn)} withdrawn`,
    c.local && `${number(c.local)} still local`, c.unknown && `${plural(c.unknown, "publication")} unknown`].filter(Boolean);
  const review = state("might-be-a-bug");
  return [
    ...(totalCarried ? [`- ${plural(totalCarried, "gap")} carried${c.earlier ? `: ${number(c.earlier)} proven on an earlier night` : ""}.`] : []),
    ...(proofs ? [`- **${number(proofs)} proven tonight**: ${outcomes.join(", ")}.`] : []),
    ...(open.length ? [`- **${number(open.length)} without proof**: ${[
      state("gave-up") && `${plural(state("gave-up"), "gap")} given up`,
      state("could-not-tell") && `${number(state("could-not-tell"))} inconclusive`,
      state("not-reached") && `${number(state("not-reached"))} not reached`,
      review && `${number(review)} for review`,
    ].filter(Boolean).join(", ")}.`] : []),
  ];
}
function incident(failures: LogEvent[], replay?: Replay) {
  const final = replay?.final, last = failures.at(-1)?.time;
  if (last && final?.status === "passed" && failures[0].time < final.time && final.time < last) {
    return ["", `**The PR passed at ${local(final.time)}. The Writer’s sandbox failed again at ${local(last)}.**`];
  }
  return [];
}
function review(row: Row, gaps: Gap[]) {
  const gap = gaps.find(g => g.key === row.key);
  const evidence = gap?.evidence?.find(e => e.verdict === "might-be-a-bug");
  return gap ? `${location(gap)} — ${plain(evidence?.reason ?? gap.userSees)} (source: “${plain(evidence?.output)}”)` : plain(row.key);
}
type Context = { config?: NightproofConfig; gaps: Gap[]; stats: Accounting; replay?: Replay; failures: LogEvent[] };
function delivery({ stats, gaps }: Context) {
  const count = stats.counts.published;
  if (!count) return stats.counts.unknown ? "No publication confirmed" : "No tests published";
  const published = gaps.filter(g => stats.status.get(g.key) === "published");
  const files = new Set(published.map(g => g.evidence?.findLast(e => e.verdict === "CLOSED")?.testFile));
  const across = published.length === count && !files.has(undefined) ? ` across ${plural(files.size, "test file")}` : "";
  return `${plural(count, "test")} published${across}`;
}
function headline(events: LogEvent[], context: Context, summary?: Summary) {
  const status = context.replay?.final?.status ?? gateStatus(events);
  const rejections = context.replay?.incidents.length ?? events.filter(e => e.event === "publish.gate" && e.message.includes("rejected")).length;
  const history = status === "passed" && rejections ? ` after ${plural(rejections, "rejection")}` : "";
  const gate = status === "unknown" ? "SonarQube gate unknown" : `SonarQube ${status}${history}`;
  const shift = timeAccounting(events).shiftMs;
  const parts = [summary ? delivery(context) : "Publication unknown", shift > 0 && `${duration(shift)} unattended`, gate];
  return `**${parts.filter(Boolean).join(" · ")}.**`;
}
function screen(events: LogEvent[], context: Context, publicView = false) {
  const { config, gaps, stats, replay, failures } = context;
  const summary = snapshot(events);
  const pr = pullRequest(events, config?.target.repository), empty = emptyFiles(events);
  const display = (events.findLast(e => e.event === "publish.pull-request")?.data as { display?: unknown })?.display;
  let publication = "- No pull request recorded. The report is local only.";
  if (pr) publication = `Review [changes in #${pr.id}](${pr.url}/files) · [Commits](${pr.url}/commits)`;
  else if (typeof display === "string") publication = `- ${plain(display)}.`;
  const bugs = summary?.gaps.filter(g => g.state === "might-be-a-bug") ?? [];
  const count = bugCounter(true); events.forEach(count);
  const counted = events.some(e => e.event === "bug.checked" || e.event === "bug.resumed") || summary?.files !== undefined;
  const skips = [...(config?.tests.skippedProjects ?? []).map(p => p.name), ...config?.tests.excludedFiles ?? []];
  const reviewItem = (g: Row) => {
    const gap = gaps.find(item => item.key === g.key);
    return publicView && gap ? location(gap) : review(g, gaps);
  };
  const low = events.findLast(e => e.event === "power.low");
  const battery = events.some(e => e.event === "power.source" && (e.data as { battery?: boolean })?.battery);
  const power = low ? plain(low.message.split(".")[0]) + "." : "Ran on battery for part or all of the shift.";
  return [headline(events, context, summary), "", ...(summary?.interim ? ["## Needs you · Interim report"] : []),
    publication,
    ...(bugs.length ? [`- Might be a real bug: ${bugs.map(reviewItem).join("; ")}`] : []),
    ...(empty.length ? [`- Needs a person: Breaker returned no usable bugs for ${empty.map(plain).join(", ")}.`] : []),
    "", "## The night", ...timeLines(events),
    `- ${counted ? count() : "Bug counts unknown"}${skips.length && counted ? " by the tests that ran" : ""}.`,
    ...(summary ? totals(stats) : ["- Proof and publication counts unknown."]),
    "", "## What went wrong", ...setbacks(events, failures, summary, publicView),
    ...(low || (battery && !publicView) ? [`- ${power}`] : []),
    ...(skips.length ? [`- Not run: ${skips.map(plain).join(", ")}.`] : []), ...incident(failures, replay), ""].join("\n");
}

export function summarize(events: LogEvent[]) {
  const stats = account(snapshot(events)?.gaps ?? [], [], events);
  return screen(events, { stats, gaps: [], failures: [] }) + "\n" + (snapshot(events)?.failed ?? []).map(plain).join("\n");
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
    return `- **${hour}** · ${jobs.length ? `${plural(jobs.length, "job")} finished: ${mainReasons(jobs, 5)}` : "No jobs finished"}` +
      setbacks.map(e => `\n  - ${local(e.time)} ${plain(e.message)}`).join("");
  }).join("\n");
}

type Trace = Record<string, { model?: string; answer?: { reason?: string }; receipt?: unknown }>;
const publicationLabels: Record<Publication, string> = {
  published: "Published tonight.", earlier: "Published on an earlier night.", withdrawn: "Withdrawn.",
  local: "Still local.", unknown: "Publication unknown.",
};
async function makeCard(dir: string, output: string, gap: Gap, status: Publication, events: LogEvent[]): Promise<Card> {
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
  const result = verified ? `${proof.realRuns.length === 1 ? "1 pass" : `${proof.realRuns.length} passes`} on real code, fails with the bug, earlier gaps still caught` : "details unknown";
  return { gap, status, body: [
    `#### ${location(gap)} · ${plain(gap.key)} · SonarQube: ${plain(gap.sonarIssue ?? undefined)}`,
    `- **Bug:** ${plain(gap.userSees)}`,
    `- **Test:** ${plain(proof?.title)} · ${plain(proof?.testFile)}`,
    `- **Why this test:** ${plain(writer?.answer?.reason ?? proof?.reason)}`,
    `- **Proof:** ${result}. ${publicationLabels[status]}`,
    `- **Trail:** ${trail.join("; ") || "unknown"}. Local trace: traces/${name}`, "",
  ].join("\n") };
}

function sensitiveFile(file: string, sensitive: string[]) {
  return Number(sensitive.some(p => file === p || file.startsWith(`${p.replace(/\/$/, "")}/`)));
}
async function proofCards(dir: string, output: string, events: LogEvent[], { gaps, config, stats }: Context) {
  const sensitive = config?.report?.sensitive ?? [];
  const rows = stats.status;
  const rank = JSON.parse(await readOptional(join(dir, "rank.json")) ?? "{}") as { files?: {file: string; score: number}[] };
  const scores = new Map(rank.files?.map(r => [r.file, r.score]));
  const priority = (file: string) => sensitiveFile(file, sensitive);
  const selected = gaps.filter(g => rows.has(g.key) && /^gap-[\w-]+$/.test(g.key));
  selected.sort((a, b) => priority(b.file) - priority(a.file) || (scores.get(b.file) ?? -1) - (scores.get(a.file) ?? -1)
    || a.file.localeCompare(b.file) || a.line - b.line);
  if (selected.length) await mkdir(join(output, "traces"), { recursive: true });
  const cards: Card[] = [];
  for (const gap of selected) cards.push(await makeCard(dir, output, gap, rows.get(gap.key)!, events));
  const files = rank.files?.map(r => r.file) ?? snapshot(events)?.files ?? [];
  return { cards, order: new Map(files.map((file, index) => [file, index])) };
}

const fold = (title: string, body: string) => `\n<details>\n<summary>${title}</summary>\n\n${body}\n\n</details>\n`;
function fullReport(first: string, cards: Card[], history: string) {
  let body = "", file = "";
  for (const card of cards) {
    if (file !== card.gap.file) body += `### ${plain(card.gap.file)}\n\n`;
    body += `${card.body}\n`;
    file = card.gap.file;
  }
  return first + (body ? fold("Proven tests by file", body) : "") + fold("The night hour by hour · local time", history);
}

function draftStory(cards: Card[]) {
  for (const { gap, status } of cards) {
    const drafts = gap.evidence ?? [];
    if (status !== "published" || drafts.length !== 3) continue;
    if (!drafts.every((d, i) => d.pass === i + 1 && d.realRuns?.length === 3 && d.realRuns.every(Boolean))) continue;
    const misses = drafts.slice(0, 2).every(d => d.verdict === "REJECTED" && d.failsOnBug === false && d.reason === "The new test did not fail with the bug");
    const last = drafts[2];
    if (!misses || last.verdict !== "CLOSED" || !last.failsOnBug || !last.earlierCaught) continue;
    return ["## The test that lied", "", location(gap), "",
      "| Writer’s draft | Original code | Planted bug | Referee |", "|---|---|---|---|",
      ...drafts.map(d => `| ${d.pass} | Passed ${d.realRuns.length}/3 | ${d.failsOnBug ? "Caught" : "Missed"} | ${d.verdict === "CLOSED" ? "Accepted" : "Rejected"} |`),
      "", "**The first two tests passed. That was the problem.**"].join("\n");
  }
  return "";
}

function bestCatches(cards: Card[], order: Map<string, number>, sensitive: string[] = []) {
  const lines = ["## Best catches"];
  const files = new Set<string>();
  const diff = (value: string, sign: string) => errorDetails(value).message.split(/\r\n?|\n/).map(line => `${sign} ${line}`).join("\n");
  const candidates = cards.flatMap(({ gap, status }) => {
    if (status !== "published" || !gap.original || !gap.replacement) return [];
    const change = `${diff(gap.original, "-")}\n${diff(gap.replacement, "+")}`;
    if (change.length > 1200) return [];
    const kind = mutationKind(gap);
    if (kind === "cosmetic") return [];
    return [{ gap, change, sensitive: sensitiveFile(gap.file, sensitive), preferred: Number(kind === "behavior") }];
  });
  // Saved order includes changed-file priority, which sorting by raw score alone would lose.
  const rank = (gap: Gap) => order.get(gap.file) ?? order.size;
  candidates.sort((a, b) => b.sensitive - a.sensitive || b.preferred - a.preferred || rank(a.gap) - rank(b.gap)
    || a.gap.file.localeCompare(b.gap.file, "en") || a.gap.line - b.gap.line || a.gap.key.localeCompare(b.gap.key, "en"));
  for (const { gap, change } of candidates) {
    if (files.has(gap.file)) continue;
    const sentence = gap.userSees.split(/(?<=[.!?])\s/)[0];
    files.add(gap.file);
    lines.push("", `**${location(gap)}** · Breaker’s description: ${plain(sentence)}`, "", "```diff", change, "```");
    if (files.size === 3) break;
  }
  if (!files.size) lines.push("No published catch qualified for a highlight.");
  return lines.join("\n");
}

function proofIndex(cards: Card[], replay: Replay, url: string) {
  const groups = new Map<string, Gap[]>();
  for (const { gap, status } of cards) {
    if (status !== "published") continue;
    const id = `${gap.file}:${replay.revisions.get(gap.key) ?? ""}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(gap);
  }
  return [...groups.values()].map(group => {
    const gap = group[0], head = replay.revisions.get(gap.key);
    const path = gap.evidence?.findLast(e => e.verdict === "CLOSED")?.testFile;
    const safe = path && !path.startsWith("/") && !path.split("/").includes("..");
    const repo = url.split("/pull/")[0];
    const link = head && safe ? `[${plain(gap.file)}](${repo}/blob/${head}/${path.split("/").map(encodeURIComponent).join("/")})` : plain(gap.file);
    return `| ${link} | ${group.length} | ${group.map(g => g.line).join(", ")} |`;
  });
}

// Budget whole sections and index rows; never splice a Markdown link, fence or disclosure.
function preview(first: string, sections: string[], rows: string[]) {
  const budget = 15_000;
  let body = first.split("\n").map(line => line.length > 1200 ? `${line.slice(0, 1200)}…` : line).join("\n");
  for (const part of sections) {
    if (body.length + part.length < budget - 200) body += `\n${part}\n`;
    else body += "\nAdditional evidence omitted for length.\n";
  }
  if (!rows.length) return body;
  let table = "| Source → regression tests | Proofs | Source lines |\n|---|---:|---|";
  let kept = 0;
  for (const row of rows) {
    if (body.length + table.length + row.length > budget - 200) break;
    table += `\n${row}`;
    kept++;
  }
  const more = kept < rows.length ? ` · ${plural(rows.length - kept, "row")} omitted` : "";
  return body + fold(`Published tests by source file${more}`, table);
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
  const replay = await readReplay(nightDir, events, pr?.url);
  const stats = account(snapshot(events)?.gaps ?? [], gaps, events, replay);
  const context = { config, gaps, stats, replay, failures: await writerFailures(nightDir, events) };
  const { cards, order } = await proofCards(nightDir, output, events, context);
  const taught = taughtSection(await readTaught(nightDir, events, pr?.url), pr?.url);
  const sections = [gateReplay(events, replay, pr?.url), taught, draftStory(cards), bestCatches(cards, order, config?.report?.sensitive)].filter(Boolean);
  const first = [screen(events, context), ...sections, ""].join("\n\n");
  const history = [timeline(events), ...warnings.map(w => plain(w.message)), ...(snapshot(events)?.failed ?? []).map(plain)].join("\n");
  const providers = new ProviderRegistry().register({ id: agent.model, supports: ["text"], async generate() {
    return { content: fullReport(first, cards, history) };
  } });
  const run = await new OmegaRuntime({ providers }).run(agent, { input: "Report" });
  if (typeof run.content !== "string") throw new Error("Reporter did not produce text.");
  const path = join(output, "report.md"), body = join(output, "pull-request.md");
  await safeWriteFile(path, run.content);
  const saved = `Wrote ${path}.`;
  if (!pr || !repo) {
    // Only a non-GitHub remote (the demo's local remote) records a display line instead of a GitHub URL.
    const elsewhere = typeof (events.findLast(e => e.event === "publish.pull-request")?.data as { display?: unknown })?.display === "string";
    const message = `${saved} ${elsewhere ? "Kept the report locally because the remote has no GitHub pull request to update." : "No pull request recorded; kept the report locally."}`;
    await log?.append({ event: "report.local", message });
    return message;
  }
  await safeWriteFile(body, preview(screen(events, context, true), sections, proofIndex(cards, replay, pr.url!)));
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
