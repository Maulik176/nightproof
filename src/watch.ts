import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { account, type Row } from "./agents/handover.ts";
import { bugTally, timeAccounting } from "./agents/reporter.ts";
import { readReplay, type Replay } from "./agents/replay.ts";
import { errorDetails } from "./errors.ts";
import { readOptional } from "./files.ts";
import { readLog, type LogEvent } from "./log.ts";
import { publishedGaps } from "./night.ts";
import { readGaps, type Gap } from "./sonar/gap-report.ts";

/** The demo owns this pointer; observers only read it, including after --fresh. */
export function demoStatePointer(repo: string) {
  const key = createHash("sha256").update(repo).digest("hex").slice(0, 16);
  return process.env.NIGHTPROOF_DEMO_STATE ?? join(tmpdir(), `nightproof-demo-${process.getuid?.() ?? "user"}-${key}`, "current.json");
}

export async function watchDirectory(root: string, night: string, demo = false): Promise<string | undefined> {
  if (!demo) return join(root, night);
  const repo = await realpath(fileURLToPath(new URL("..", import.meta.url)));
  const saved = await readOptional(demoStatePointer(repo));
  return saved ? join(JSON.parse(saved).directory, "runs", "demo") : undefined;
}

type Work = { agent: string; item: string; key: string };
function currentWork(events: LogEvent[]): Work | undefined {
  let work: Work | undefined;
  for (const e of events) {
    if (["started", "resumed", "shutdown", "shift.summary", "power.low"].includes(e.event)) work = undefined;
    if (e.event === "job.started") {
      const kind = e.workItem.split(":")[0];
      const agent = ({ hunt: "breaker", close: "writer", list: "referee", publish: "referee", report: "reporter" })[kind] ?? "system";
      work = { agent, key: e.workItem, item: (e.data as { file?: string })?.file || e.workItem };
    }
    if (!work) continue;
    if (["job.done", "job.wait", "job.failed"].includes(e.event) && e.workItem === work.key) work = undefined;
    else if (e.event === "handoff" && e.workItem === work.key) {
      const to = (e.data as { to?: { id?: string } })?.to?.id;
      if (to && ["breaker", "writer", "referee", "reporter"].includes(to)) work.agent = to;
    }
  }
  return work;
}

function unattendedTime(events: LogEvent[], now: number) {
  const start = events.find(e => e.event === "started") ?? events.find(e => e.event === "resumed");
  if (!start) return undefined;
  const session = events.findLastIndex(e => ["started", "resumed"].includes(e.event));
  const summary = events.findLastIndex(e => e.event === "shift.summary");
  const end = summary > session ? summary : events.findLastIndex(e => e.event === "job.done" && e.workItem.startsWith("report:"));
  // Match the morning report's log boundaries, excluding later reporting noise.
  if (end > session) return timeAccounting(events.slice(0, end + 1)).shiftMs;
  return Math.max(0, now - Date.parse(start.time));
}

export function screenModel(name: string, events: LogEvent[], gaps: Gap[] = [], published = new Set<string>(),
  text = "", end?: number, now = Date.now(), replay?: Replay) {
  const tally = bugTally();
  events.forEach(tally);
  const rows: Row[] = gaps.map(g => ({ key: g.key, state: g.state,
    proven: g.state === "proven" || g.evidence?.some(e => e.verdict === "CLOSED"), published: published.has(g.key) }));
  const stats = account(rows, gaps, events, replay);
  const session = events.findLast(e => ["started", "resumed"].includes(e.event));
  const beat = events.findLast(e => e.event === "heartbeat" && e.pid === session?.pid);
  const heartbeatAge = beat ? Math.max(0, now - Date.parse(beat.time)) : undefined;
  const stale = heartbeatAge === undefined || heartbeatAge > 180_000;
  const lifecycle = events.findLast(e => ["started", "resumed", "shutdown", "power.low", "shift.summary"].includes(e.event) || e.event === "job.done" && e.workItem.startsWith("report:"));
  const running = !!session && !stale && ["started", "resumed"].includes(lifecycle!.event);
  const gate = events.findLast(e => ["publish.gate", "sonar.gate.rejected"].includes(e.event));
  const gateResult = replay?.final && replay.final.status !== "unknown" ? replay.final.status : gate?.message;
  return {
    name, now, unattended: unattendedTime(events, now),
    remaining: Number.isFinite(end) ? Math.max(0, end! - now) : undefined,
    counts: { ...tally(), proven: stats.proofs, published: stats.counts.published, withdrawn: stats.counts.withdrawn },
    work: running ? currentWork(events) : undefined, running, stale, heartbeatAge,
    tirionFailures: events.filter(e => e.event === "tirion.failed").length,
    scannerFailures: events.filter(e => e.event === "sonar.scanner.failed").length,
    gate: gateResult?.includes("passed") ? "passed" : gateResult?.includes("rejected") ? "rejected" : "unknown",
    lines: text.split(/\r?\n/).filter(line => line.trim()).slice(-10),
  };
}

export async function readScreen(dir: string | undefined, name: string, now = Date.now()) {
  if (!dir) return { ...screenModel(name, [], [], new Set(), "", undefined, now), warning: "Waiting for the demo. Run npm run demo in another window." };
  const [{ events, warnings }, gaps, published, text, plan] = await Promise.all([
    readLog(dir), readGaps(dir), publishedGaps(dir), readOptional(join(dir, "night.log")), readOptional(join(dir, "shift.json")),
  ]);
  const url = events.findLast(e => e.event === "publish.pull-request")?.message.split(" ").at(-1);
  const replay = await readReplay(dir, events, url);
  return { ...screenModel(name, events, gaps, published, text ?? "", plan ? JSON.parse(plan).end : undefined, now, replay),
    warning: warnings.length ? "Log incomplete; showing only readable records." : events.length ? "" : "Waiting for the night's files." };
}

type Screen = ReturnType<typeof screenModel> & { warning?: string };
const elapsed = (ms?: number) => {
  if (ms === undefined) return "unknown";
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}m ${String(seconds % 60).padStart(2, "0")}s`;
};
// Keep log prose, but never let it issue terminal commands or reorder the display.
const terminalText = (text: string) => stripVTControlCharacters(errorDetails(text).message).replace(/\p{Cc}|\p{Bidi_Control}/gu, " ");
function clip(text: string, width: number) {
  // Conservatively allow two cells for every non-ASCII code point. This preserves
  // Unicode without depending on the terminal's emoji/combining-width tables.
  const cells = (char: string) => char.codePointAt(0)! < 128 ? 1 : 2;
  if ([...text].reduce((n, char) => n + cells(char), 0) <= width) return text;
  const dots = ".".repeat(Math.min(3, width));
  let result = "", used = 0;
  for (const char of text) {
    if (used + cells(char) > width - dots.length) break;
    result += char; used += cells(char);
  }
  return result + dots;
}

export function renderScreen(model: Screen, columns = 80, color = false): string {
  const c = model.counts;
  const lines = [
    `Nightproof | ${model.name} | ${new Date(model.now).toLocaleTimeString()}`,
    `Unattended ${elapsed(model.unattended)} | Closing in ${elapsed(model.remaining)}`,
    model.running ? "Shift running (heartbeat fresh)" : "shift not running",
    `Planted ${c.planted} | Caught ${c.caught} | Missed ${c.missed}`,
    `Proven ${c.proven} | Published ${c.published} | Withdrawn ${c.withdrawn}`,
    model.work ? `Working: ${model.work.agent} | ${model.work.item}` : "Working: none recorded",
    `Heartbeat age: ${elapsed(model.heartbeatAge)}${model.stale ? " (stale)" : ""}`,
    `Failures: Tirion ${model.tirionFailures} | Scanner ${model.scannerFailures}`,
    `Latest SonarQube gate: ${model.gate}`,
    model.warning || "Read only | Refresh 2s | Ctrl+C to exit",
    "--- night.log (last 10 lines, newest at bottom) ---",
    ...model.lines,
  ];
  const width = Math.max(1, columns - 1);
  return lines.map((line, i) => {
    const clipped = clip(terminalText(line), width);
    return color && model.stale && i === 6 ? `\x1b[31m${clipped}\x1b[0m` : clipped;
  }).join("\n");
}

export async function watchNight(directory: () => Promise<string | undefined>, name: string,
  output: { write(text: string): unknown; isTTY?: boolean; columns?: number } = process.stdout) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, stop);
  try {
    if (output.isTTY) output.write("\x1b[?1049h\x1b[?25l");
    while (!controller.signal.aborted) {
      let model: Screen;
      try { model = await readScreen(await directory(), name); }
      catch { model = { ...screenModel(name, []), warning: "Night files unavailable; retrying. No shift files were changed." }; }
      if (controller.signal.aborted) break;
      output.write(`${output.isTTY ? "\x1b[H\x1b[2J" : ""}${renderScreen(model, output.columns ?? 80, !!output.isTTY)}\n`);
      await sleep(2000, undefined, { signal: controller.signal }).catch(error => { if (!controller.signal.aborted) throw error; });
    }
  } finally {
    for (const signal of signals) process.removeListener(signal, stop);
    if (output.isTTY) output.write("\x1b[?25h\x1b[?1049l");
  }
}
