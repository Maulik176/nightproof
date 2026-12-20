import { execFile, spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { cleanEnvironment } from "./environment.ts";
import { readOptional } from "./files.ts";
import { HEARTBEAT_MS, type RunLog } from "./log.ts";

type Log = Pick<RunLog, "append">;
type Supply = { battery: boolean; level?: number };
const level = (text?: string) => text && /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : undefined;

async function readPower(platform: string, root: string): Promise<Supply | undefined> {
  if (platform === "darwin") {
    const { stdout } = await promisify(execFile)("pmset", ["-g", "batt"], { timeout: 5000, env: cleanEnvironment() });
    if (stdout.includes("'AC Power'")) return { battery: false };
    if (stdout.includes("'Battery Power'")) return { battery: true, level: level(/\b(\d+)%/.exec(stdout)?.[1]) };
  }
  if (platform === "linux") {
    for (const name of await readdir(root)) {
      const read = async (field: string) => (await readOptional(join(root, name, field)))?.trim();
      if (await read("type") !== "Battery" || await read("scope") === "Device") continue;
      const state = await read("status");
      if (state === "Discharging") return { battery: true, level: level(await read("capacity")) };
      if (state === "Charging" || state === "Full") return { battery: false };
    }
  }
}

/** On abrupt parent death caffeinate watches our PID; Linux cat sees EOF on its private pipe. */
function inhibit(log: Log, platform: string) {
  const mac = platform === "darwin";
  const child = spawn(mac ? "caffeinate" : "systemd-inhibit", mac ? ["-i", "-w", String(process.pid)] :
    ["--what=sleep", "--mode=block", "--who=Nightproof", "--why=Night shift", "cat"],
  { stdio: ["pipe", "ignore", "ignore"], env: cleanEnvironment() });
  let stopping = false;
  child.on("error", () => { /* Spawn errors are followed by close. */ });
  const closed = new Promise<void>(resolve => child.once("close", () => resolve())).then(async () => {
    if (!stopping) await log.append({ event: "power.warning", message: "Could not keep the computer awake. Continuing without sleep protection." });
  });
  void closed.catch(() => { /* Awaited at shutdown. */ });
  return async () => {
    stopping = true;
    child.stdin.end();
    if (mac) child.kill();
    const deadline = setTimeout(() => child.kill("SIGKILL"), 2000);
    try { await closed; } finally { clearTimeout(deadline); }
  };
}

export async function watchPower(log: Log, platform = process.platform, root = "/sys/class/power_supply") {
  const low = new AbortController();
  let previous: Supply | undefined;
  async function sample() {
    const supply = await readPower(platform, root).catch(() => undefined);
    if (!supply) return;
    const { battery, level } = supply;
    if (previous?.battery !== battery) {
      const left = level === undefined ? "level unknown" : `${level}% left`;
      await log.append({ event: "power.source", data: supply, message: battery ? `Running on battery, ${left}.` : "Running on AC power." });
      previous = supply;
    }
    if (battery && level !== undefined && level <= 15) {
      low.abort(new Error(`Battery low (${level}%). Everything is saved. Plug in and run the same command to continue.`));
    }
  }
  const release = inhibit(log, platform);
  try {
    await sample();
    if (!previous) await log.append({ event: "power.source", message: "Power source unknown." });
  } catch (error) { await release(); throw error; }
  let pending = Promise.resolve();
  const timer = setInterval(() => {
    pending = pending.then(sample);
    void pending.catch(() => { /* RunLog latches errors; stop drains the outstanding write. */ });
  }, HEARTBEAT_MS);
  return { signal: low.signal, async stop() {
    clearInterval(timer);
    try { await pending; } finally { await release(); }
  } };
}
