import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { appendJsonLine } from "./files.ts";

export const HEARTBEAT_MS = 60_000;
const HEARTBEAT_GRACE_MS = 30_000;

export interface LogInput {
  event: string;
  message: string;
  agent?: string;
  workItem?: string;
  data?: unknown;
}

export interface LogEvent extends LogInput {
  workItem: string;
  time: string;
  pid: number;
  recovery?: { line: number; sha256: string };
}

export interface LogWarning {
  line: number;
  message: string;
  recovered: boolean;
}

export interface HeartbeatHole {
  began: string;
  durationMs: number;
}

export interface RunLog {
  append(input: LogInput): Promise<void>;
  /** Wait for queued writes; rejects on any earlier write or timer failure. */
  flush(): Promise<void>;
  /** Stops the timer immediately, then drains writes. Repeated calls are safe. */
  close(): Promise<void>;
  /** A latched write failure, including background timer failures. */
  readonly error: unknown;
}

async function readOptional(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function digest(line: string): string {
  return createHash("sha256").update(line).digest("hex");
}

function parseEvent(line: string): LogEvent {
  const value: LogEvent | null = JSON.parse(line);
  if (!value || typeof value !== "object" ||
      typeof value.time !== "string" || !Number.isFinite(Date.parse(value.time)) ||
      new Date(value.time).toISOString() !== value.time ||
      !Number.isSafeInteger(value.pid) || value.pid <= 0 ||
      typeof value.event !== "string" || value.event.length === 0 ||
      typeof value.message !== "string" ||
      (value.agent !== undefined && typeof value.agent !== "string") ||
      typeof value.workItem !== "string" || value.workItem.trim().length === 0) {
    throw new Error("Invalid log event");
  }
  if (value.recovery !== undefined &&
      (value.event !== "log.recovery" || !value.recovery ||
       !Number.isSafeInteger(value.recovery.line) || value.recovery.line < 1 ||
       typeof value.recovery.sha256 !== "string" ||
       !/^[a-f0-9]{64}$/.test(value.recovery.sha256))) {
    throw new Error("Invalid recovery marker");
  }
  return value;
}

function parseLog(content: string): { events: LogEvent[]; warnings: LogWarning[] } {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const events: LogEvent[] = [];
  const warnings: LogWarning[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    try {
      events.push(parseEvent(line));
    } catch {
      let recovered = false;
      // A kill can tear the recovery append itself, repeatedly. Bind the next
      // marker to the entire damaged suffix. New markers start with a fixed prefix.
      const first = index;
      while (index + 1 < lines.length) {
        const raw = lines[index + 1];
        try {
          const next = parseEvent(raw);
          recovered = next.event === "log.recovery" && next.recovery?.line === first + 1 &&
            next.recovery.sha256 === digest(lines.slice(first, index + 1).join("\n"));
          break;
        } catch {
          const prefixes = ['{"event":"log.recovery"', '{"time":"'];
          if (!raw || !prefixes.some(p => p.startsWith(raw) || raw.startsWith(p))) break;
          index++;
        }
      }
      if (index !== lines.length - 1 && !recovered) {
        throw new Error(`Corrupt log.jsonl at line ${index + 1}`);
      }
      warnings.push({
        line: first + 1,
        message: `Skipped broken ${recovered ? "recovered" : "final"} log.jsonl line ${first + 1}`,
        recovered,
      });
    }
  }
  return { events, warnings };
}

/** Missing logs are empty. A broken final record is returned as an explicit
 * warning; other corruption throws unless an appended recovery marker matches. */
export async function readLog(runDirectory: string): Promise<{
  events: LogEvent[];
  warnings: LogWarning[];
}> {
  return parseLog(await readOptional(join(runDirectory, "log.jsonl")));
}

function heartbeatHole(previous: string, current: string): HeartbeatHole | undefined {
  const elapsed = Date.parse(current) - Date.parse(previous);
  if (elapsed <= HEARTBEAT_MS + HEARTBEAT_GRACE_MS) return undefined;
  return {
    began: new Date(Date.parse(previous) + HEARTBEAT_MS).toISOString(),
    durationMs: elapsed - HEARTBEAT_MS,
  };
}

/** In append order, report time overdue after the next heartbeat was due.
 * Allow 30 seconds of scheduling jitter; do not extrapolate past the last beat. */
export function findHeartbeatHoles(events: readonly LogEvent[]): HeartbeatHole[] {
  const holes: HeartbeatHole[] = [];
  let previous: string | undefined;
  for (const event of events) {
    if (event.event !== "heartbeat") continue;
    const hole = previous === undefined ? undefined : heartbeatHole(previous, event.time);
    if (hole) holes.push(hole);
    previous = event.time;
  }
  return holes;
}

function makeEvent(input: LogInput, workItem: string): LogEvent {
  // Snapshot caller-owned data before queuing and reject unserializable input.
  const event = parseEvent(JSON.stringify({ ...input, workItem: input.workItem ?? workItem, time: new Date().toISOString(), pid: process.pid }));
  if (event.event === "log.recovery" || event.recovery !== undefined) {
    throw new Error("log.recovery is reserved for tail recovery");
  }
  return event;
}

export const humanEvent = (event: LogInput) => !/checkpoint|^memory\.|^tirion\.session|^tirion\.health$|^heartbeat(?:\.|$)/.test(event.event);

export function readable(event: LogEvent): string {
  const date = new Date(event.time);
  const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
  return `${time}  ${event.agent ?? "system"}  ${event.message.replace(/\s+/g, " ").trim()}`;
}

/** One writer per run directory. Starts with a JSON heartbeat, then writes every
 * minute. Human-facing events also reach night.log; writes are serialized, not a cross-file transaction:
 * on failure the logger stops and rejects flush/close rather than hiding it.
 * Recovery only appends separators/markers; it never edits existing bytes.
 * Every record carries workItem, defaulting to the run-level item ("night"). */
export async function openLog(runDirectory: string, workItem = "night", observe?: (event: LogEvent) => void): Promise<RunLog> {
  if (typeof workItem !== "string" || workItem.trim().length === 0) {
    throw new Error("workItem must name the run's work item");
  }
  await mkdir(runDirectory, { recursive: true });
  const jsonPath = join(runDirectory, "log.jsonl");
  const textPath = join(runDirectory, "night.log");
  const content = await readOptional(jsonPath);
  const { events, warnings } = parseLog(content);
  const text = await readOptional(textPath);
  if (content && !content.endsWith("\n")) await appendFile(jsonPath, "\n");
  if (text && !text.endsWith("\n")) await appendFile(textPath, "\n");

  async function write(event: LogEvent): Promise<void> {
    await appendJsonLine(jsonPath, event);
    if (humanEvent(event)) await appendFile(textPath, readable(event) + "\n", "utf8");
    observe?.(event);
  }

  const brokenTail = warnings.find((warning) => !warning.recovered);
  if (brokenTail) {
    const line = content.replace(/\n$/, "").split("\n").slice(brokenTail.line - 1).join("\n");
    await write({
      event: "log.recovery", time: new Date().toISOString(), pid: process.pid,
      message: brokenTail.message, workItem,
      recovery: { line: brokenTail.line, sha256: digest(line) },
    });
  }

  let previousHeartbeat = events.filter((event) => event.event === "heartbeat").at(-1)?.time;
  let tail = Promise.resolve();
  let failure: unknown;
  let failed = false;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  function stopTimer(): void {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }

  function enqueue(action: () => Promise<void>): Promise<void> {
    const operation = tail.then(async () => {
      if (failed) throw failure;
      await action();
    });
    tail = operation.catch((error: unknown) => {
      failure = error;
      failed = true;
      stopTimer();
    });
    return operation;
  }

  function heartbeat(): Promise<void> {
    const event = makeEvent({ event: "heartbeat", message: "Heartbeat" }, workItem);
    return enqueue(async () => {
      const hole = previousHeartbeat === undefined ? undefined : heartbeatHole(previousHeartbeat, event.time);
      if (hole) {
        await write({
          ...event, event: "heartbeat.hole",
          message: `Heartbeat overdue for ${hole.durationMs} ms`,
          data: hole,
        });
      }
      await write(event);
      previousHeartbeat = event.time;
    });
  }

  await heartbeat();
  timer = setInterval(() => {
    // enqueue latches errors for error/flush/close; consume the timer's promise
    // here so a filesystem failure never becomes an unhandled rejection.
    void heartbeat().catch(() => {});
  }, HEARTBEAT_MS);
  timer.unref();

  async function flush(): Promise<void> {
    await tail;
    if (failed) throw failure;
  }

  return {
    async append(input) {
      if (closed) throw new Error("Log is closed");
      const event = makeEvent(input, workItem);
      await enqueue(() => write(event));
    },
    flush,
    async close() {
      closed = true;
      stopTimer();
      await flush();
    },
    get error() { return failure; },
  };
}
