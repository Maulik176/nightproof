import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cleanEnvironment } from "../environment.ts";
import { errorDetails } from "../errors.ts";
import type { RunLog } from "../log.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { SonarError } from "./client.ts";

const execute = promisify(execFile);
const worker = fileURLToPath(import.meta.url);
const scanner = fileURLToPath(new URL("../../node_modules/@sonar/scan/bin/sonar-scanner.js", import.meta.url));
const running = new Set<{ stop(): void; done: Promise<void> }>();
let stopping = false;
export class ScannerTimedOut extends SonarError {}
interface Identity { pid: number; startTime: string; pgid: number }

async function processIdentity(pid: number): Promise<Identity | undefined> {
  if (process.platform === "linux") {
    let stat: string;
    try { stat = await readFile(`/proc/${pid}/stat`, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (fields[0] === "Z") return;
    const boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
    if (!/^\d+$/.test(fields[19]) || !/^\d+$/.test(fields[2]) || !boot) throw new Error("Cannot read scanner identity.");
    return { pid, pgid: Number(fields[2]), startTime: `${boot}:${fields[19]}` };
  }
  if (process.platform !== "darwin") throw new Error("Unsupported scanner process inventory platform.");
  const { stdout } = await execute("/bin/ps", ["-p", String(pid), "-o", "stat=,pgid=,lstart="], {
    timeout: 5000, env: cleanEnvironment({ LC_ALL: "C" }),
  }).catch(error => { if (error.code === 1) return { stdout: "" }; throw error; });
  const [state, group, ...start] = stdout.trim().split(/\s+/);
  if (!state || state.startsWith("Z")) return;
  if (!/^\d+$/.test(group) || start.length !== 5) throw new Error("Cannot read scanner identity.");
  return { pid, pgid: Number(group), startTime: start.join(" ") };
}

async function scannerFolder(nightDir: string) {
  const folder = resolve(nightDir, "scanners");
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) throw new Error("The scanners folder must not be a symlink.");
  return folder;
}
function liveGroup(table: string, pid: number) {
  return table.trim().split("\n").some(line => {
    const [group, state] = line.trim().split(/\s+/);
    return Number(group) === pid && state && !state.startsWith("Z");
  });
}
function killGroup(pid: number) {
  try { process.kill(-pid, "SIGKILL"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    // A second shutdown stop can race with the last member's exit. macOS may
    // return EPERM for that zombie-only group; don't strand its receipt.
    if ((error as NodeJS.ErrnoException).code === "EPERM" && !liveGroup(execFileSync("/bin/ps", ["-A", "-o", "pgid=,stat="], {
      encoding: "utf8", timeout: 5000, maxBuffer: 8 * 1024 * 1024,
    }), pid)) return;
    throw error;
  }
}
async function waitForGroup(pid: number) {
  const deadline = performance.now() + 5000;
  for (;;) {
    const { stdout } = await execute("/bin/ps", ["-A", "-o", "pgid=,stat="], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    if (!liveGroup(stdout, pid)) return;
    if (performance.now() >= deadline) throw new Error("Scanner process group did not stop; retaining its identity.");
    await sleep(20);
  }
}

/** Startup, under the night lock, before starting any tests or scans. */
export async function sweepScanners(nightDir: string): Promise<number> {
  const folder = await scannerFolder(nightDir);
  let stopped = 0;
  for (const name of await readdir(folder)) {
    if (!/^\d+\.json$/.test(name)) continue;
    const path = join(folder, name);
    if (!(await lstat(path)).isFile()) throw new Error("Invalid scanner identity file.");
    const saved: Identity = JSON.parse((await readOptional(path))!);
    if (!Number.isSafeInteger(saved.pid) || saved.pid <= 1 || saved.pid === process.pid || name !== `${saved.pid}.json`
      || typeof saved.startTime !== "string" || !saved.startTime || saved.pgid !== saved.pid) throw new Error("Invalid scanner identity.");
    const current = await processIdentity(saved.pid);
    if (current?.startTime === saved.startTime && current.pgid === saved.pgid) {
      killGroup(saved.pid);
      await waitForGroup(saved.pid);
      stopped++;
    }
    await rm(path);
  }
  return stopped;
}

/** Stop every active scanner and await group exit and durable receipt cleanup. */
export async function stopRunningScanners(): Promise<void> {
  stopping = true;
  const active = [...running];
  for (const scan of active) scan.stop();
  await Promise.allSettled(active.map(scan => scan.done));
}

/** Keep only scanner output, never its environment or the thrown process object. */
async function saveFailure(output: string, nightDir: string, log?: Pick<RunLog, "append">) {
  let path: string | undefined;
  try {
    const folder = join(nightDir, "scanner-failures");
    await mkdir(folder, { recursive: true });
    const destination = join(folder, `${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.log`);
    // Redact before trimming so a token crossing the retained-line boundary stays private.
    const lines = errorDetails(output).message.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    const tail = lines.slice(-200);
    await safeWriteFile(destination, tail.length ? `${tail.join("\n")}\n` : "");
    path = destination;
  } catch { /* Diagnostics must never replace the scan failure. */ }
  try {
    await log?.append({ event: "sonar.scanner.failed",
      message: path ? `SonarQube scanner failed; output saved to ${path}` : "SonarQube scanner failed; could not save scanner output",
      ...(path ? { data: { path } } : {}),
    });
  } catch { /* A broken log must not hide the original scan error either. */ }
}

/** The gated child cannot evaluate the scanner until its identity is durable. */
export async function runScanner(folder: string, args: string[], nightDir: string, log?: Pick<RunLog, "append">): Promise<void> {
  const cancelled = () => new DOMException("Scanner cancelled", "AbortError");
  if (stopping) throw cancelled();
  const receipts = await scannerFolder(nightDir);
  if (stopping) throw cancelled();
  const child = spawn(process.execPath, [worker, "--scanner-child", scanner, ...args], {
    cwd: folder, shell: false, detached: true, stdio: ["pipe", "pipe", "pipe"],
    env: { ...cleanEnvironment(), SONAR_TOKEN: process.env.SONAR_TOKEN },
  });
  const receipt = child.pid && join(receipts, `${child.pid}.json`);
  let output = "", failure: Error | undefined;
  const closed = new Promise<{ code?: number | null; error?: Error }>(done => {
    child.once("error", error => done({ error }));
    child.once("close", code => done({ code }));
  });
  const stop = () => {
    if (child.pid) killGroup(child.pid);
    child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
  };
  const timer = setTimeout(() => {
    failure = new ScannerTimedOut("SonarQube scanner timed out after five minutes");
    stop();
  }, 300_000);
  const append = (chunk: string) => {
    output += chunk;
    if (output.length > 8 * 1024 * 1024) { failure = new Error("Scanner output exceeded its limit"); stop(); }
  };
  child.stdout.setEncoding("utf8").on("data", append);
  child.stderr.setEncoding("utf8").on("data", append);
  child.stdin.on("error", () => { /* A child that cannot start may close stdin first. */ });
  const done = (async () => {
    try {
      const identity = child.pid && await processIdentity(child.pid);
      if (!identity || !receipt) throw new Error("Cannot record scanner identity.");
      if (identity.pgid !== identity.pid) throw new Error("Scanner did not start in its own process group.");
      await safeWriteFile(receipt, JSON.stringify(identity));
      if (failure || stopping) throw failure ?? cancelled();
      child.stdin.end("start\n");
      const result = await closed;
      if (failure || stopping) throw failure ?? cancelled();
      if (result.error) throw result.error;
      // The wrapper and CLI use different exits for a red gate. The caller still
      // verifies the task, revision and actual verdict via the API.
      if ((result.code === 1 || result.code === 3) && args.includes("-Dsonar.qualitygate.wait=true") && output.includes("QUALITY GATE STATUS: FAILED")) return;
      if (result.code !== 0) throw new Error("Scanner failed");
    } finally {
      clearTimeout(timer);
      stop();
      await closed;
      if (child.pid) await waitForGroup(child.pid);
      if (receipt) await rm(receipt, { force: true });
    }
  })();
  const active = { stop, done };
  running.add(active);
  try { await done; }
  catch (error) { await saveFailure(output, nightDir, log); throw error; }
  finally { running.delete(active); }
}

// If Nightproof dies before sending the durable-receipt acknowledgement, EOF is
// empty and this child exits without evaluating the scanner or creating Java workers.
if (process.argv[2] === "--scanner-child" && resolve(process.argv[1]) === worker) {
  if (await text(process.stdin) !== "start\n") process.exit(1);
  process.argv.splice(1, 2);
  await import(pathToFileURL(process.argv[1]).href);
}
