import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readlink, realpath, rm, stat, symlink } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { maxBuffer: 16 * 1024 * 1024, encoding: "utf8", timeout: 120_000, killSignal: "SIGKILL" } as const;

async function copiesRoot(nightDir: string): Promise<string> {
  const path = resolve(nightDir, "copies");
  await mkdir(path, { recursive: true });
  if (!(await lstat(path)).isDirectory()) throw new Error("The copies folder must not be a symlink.");
  return realpath(path);
}

async function registered(target: string): Promise<string[]> {
  const { stdout } = await run("git", ["-C", target, "worktree", "list", "--porcelain", "-z"], options);
  return stdout.split("\0").filter((s) => s.startsWith("worktree ")).map((s) => s.slice(9));
}

function within(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + sep);
}

async function discard(target: string, path: string, worktrees: string[]): Promise<void> {
  // The checkout may already be missing, or lack its .git marker. Unlink it
  // first, then release exactly its registration (a global prune is unsafe).
  const repo = await realpath(target);
  if (within(repo, path) || within(worktrees[0], path)) {
    throw new Error("Cannot remove the target checkout.");
  }
  await stopWorkers(path);
  await rm(path, { recursive: true, force: true });
  if (worktrees.includes(path)) {
    await run("git", ["-C", target, "worktree", "remove", "--force", "--", path], options);
  }
}

/** Link external packages, but resolve every workspace dependency against the copy.
 * node_modules overlays contain links only, never copied third-party source. */
export async function linkDependencies(target: string, copy: string, settings: { overlay?: boolean } = {}): Promise<void> {
  const source = await realpath(target);
  const { stdout } = await run("git", ["-C", copy, "ls-files", "-z", "--", "package.json", "**/package.json"], options);
  const packages = stdout.split("\0").filter(Boolean).map(file => dirname(file));
  const roots = [...new Set([".", ...packages])];
  const workspace = packages.some(folder => folder !== ".");
  const link = async (from: string, to: string) => {
    try { await symlink(from, to, "dir"); }
    catch (error) {
      if (!hasCode(error, "EEXIST") || !(await lstat(to)).isSymbolicLink() || resolve(dirname(to), await readlink(to)) !== from) throw error;
    }
  };
  const overlay = async (from: string, to: string, level: "modules" | "scope" | "store" | "virtual") => {
    await mkdir(to, { recursive: true });
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const original = join(from, entry.name), destination = join(to, entry.name);
      if ([".vite", ".vite-temp", ".vitest", ".vitest-cache", ".cache"].includes(entry.name)) {
        await mkdir(destination, { recursive: true }); continue;
      }
      // Descend only through dependency containers, not the installed package source.
      const next = level === "store" ? "virtual" : level === "virtual" && entry.name === "node_modules" ? "modules"
        : level === "modules" && entry.name === ".pnpm" ? "store"
        : level === "modules" && (entry.name.startsWith("@") || entry.name === ".bin") ? "scope" : undefined;
      if (next && (entry.isDirectory() || (entry.isSymbolicLink() && (await stat(original)).isDirectory()))) await overlay(original, destination, next);
      else {
        const resolved = await realpath(original);
        const local = within(resolved, source) && !relative(source, resolved).split(sep).includes("node_modules");
        await link(local ? resolve(copy, relative(source, resolved)) : original, destination);
      }
    }
  };
  for (const root of roots) {
    const from = resolve(source, root, "node_modules"), to = resolve(copy, root, "node_modules");
    try { await lstat(from); }
    catch (error) { if (hasCode(error, "ENOENT")) continue; throw error; }
    if (workspace || settings.overlay) {
      const existing = await lstat(to).catch(error => { if (!hasCode(error, "ENOENT")) throw error; });
      if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) throw new Error("Dependency overlays must not follow a checkout symlink.");
      await overlay(from, to, "modules");
    } else await link(from, to);
  }
}

export async function createCopy(target: string, nightDir: string, agent: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(agent)) throw new Error("Invalid agent name for a project copy.");
  const root = await copiesRoot(nightDir);
  const copy = await mkdtemp(join(root, `${agent}-${process.pid}-${Date.now()}-`));
  try {
    await run("git", ["-C", target, "worktree", "add", "--detach", "--", copy, "HEAD"], options);
    await linkDependencies(target, copy);
    return copy;
  } catch (error) {
    await discard(target, copy, await registered(target));
    throw error;
  }
}

export async function removeCopy(target: string, nightDir: string, copy: string): Promise<void> {
  const root = await copiesRoot(nightDir);
  const path = resolve(copy);
  if (dirname(path) !== root) throw new Error("Not a project copy in this night's copies folder.");
  await discard(target, path, await registered(target));
}

interface Member {
  pid: number;
  pgid: number;
  uid: number;
  key: string;
}

async function members(): Promise<Member[]> {
  // No command lines: use PID + start time as identity, never the worker name.
  const { stdout } = await run("ps", ["-A", "-o", "pid=,pgid=,uid=,stat=,lstart="], options);
  const rows = stdout.trim().split("\n").map((line) => {
    const fields = Array.from(line.matchAll(/\S+/g));
    if (fields.length < 5 || !fields.slice(0, 3).every(field => /^\d+$/.test(field[0]))) {
      throw new Error("Cannot read the process group table.");
    }
    const [pid, pgid, uid, state] = fields.map(field => field[0]);
    const start = line.slice(fields[4].index);
    return { pid: Number(pid), pgid: Number(pgid), uid: Number(uid), key: `${pid}/${start}`, zombie: state.startsWith("Z") };
  });
  if (!rows.some((p) => p.pid === process.pid)) throw new Error("Incomplete process group table.");
  return rows.filter((p) => !p.zombie);
}

async function macCwds(uid: number): Promise<Map<number, string>> {
  const { stdout } = await run("lsof", ["-nP", "-a", "-u", String(uid), "-d", "cwd", "-F0pn"], options);
  const paths = new Map<number, string>();
  let pid = 0;
  // lsof terminates fields with NUL and separates records with a newline.
  for (const raw of stdout.split("\0")) {
    const field = raw.startsWith("\n") ? raw.slice(1) : raw;
    if (field.startsWith("p")) pid = Number(field.slice(1));
    if (pid && field.startsWith("n/")) paths.set(pid, field.slice(1));
  }
  return paths;
}

function hasCode(error: unknown, ...codes: string[]): boolean {
  return error instanceof Error && codes.includes((error as NodeJS.ErrnoException).code ?? "");
}

async function linuxCwds(uid: number): Promise<Map<number, string>> {
  const paths = new Map<number, string>();
  for (const member of await members()) {
    if (member.uid !== uid) continue;
    try {
      paths.set(member.pid, await readlink(`/proc/${member.pid}/cwd`));
    } catch (error) {
      // No verified cwd: never target this PID. If still live, it remains in
      // the group inventory, so its group cannot be signalled as a whole.
      if (!hasCode(error, "ENOENT", "ESRCH", "EACCES", "EPERM")) throw error;
    }
  }
  return paths;
}

interface Snapshot { all: Member[]; workers: Member[] }

async function snapshot(root: string): Promise<Snapshot> {
  const uid = process.getuid!();
  const paths = process.platform === "darwin" ? await macCwds(uid) : await linuxCwds(uid);
  if (!paths.has(process.pid)) throw new Error("Incomplete cwd inventory.");
  const all = await members(); // Keep unknown cwds and other users in the membership check.
  const workers = all.filter((p) => {
    const path = paths.get(p.pid);
    return p.uid === uid && path !== undefined && within(path, root);
  });
  if (workers.some((p) => p.pid <= 1 || p.pid === process.pid)) {
    throw new Error("Cannot sweep from inside the copies folder.");
  }
  return { all, workers };
}

const graceMs = 5_000;
type Sent = { term: number; killed?: number };
type Signal = "SIGTERM" | "SIGKILL";

function due(sent: Sent | undefined, now: number): Signal | undefined {
  if (!sent) return "SIGTERM";
  if (sent.killed === undefined) return now - sent.term >= graceMs ? "SIGKILL" : undefined;
  if (now - sent.killed >= graceMs) throw new Error("A worker survived SIGKILL; retaining project copies.");
}

function recipients(before: Member[], after: Snapshot, sent: Map<string, Sent>, now: number) {
  const confirmed = after.workers.filter((p) => before.some((q) => p.key === q.key && p.pgid === q.pgid));
  const first = confirmed[0];
  if (!first) return;
  const signal = due(sent.get(first.key), now)!;
  const ready = confirmed.filter((p) => p.pgid === first.pgid && due(sent.get(p.key), now) === signal);
  const wholeGroup = first.pgid > 1 && after.all.filter((p) => p.pgid === first.pgid)
    .every((p) => ready.some((q) => q.key === p.key));
  // For a shared group signal only this freshly rechecked worker, then rescan.
  return wholeGroup ? { target: -first.pgid, workers: ready, signal } : { target: first.pid, workers: [first], signal };
}

function checkOutstanding(snapshot: Snapshot, sent: Map<string, Sent>, now: number): boolean {
  const outstanding = snapshot.all.filter((p) => sent.has(p.key));
  // A TERM handler may chdir while shutting down. Don't escalate outside the
  // folder, or delete its checkout until the already-signalled worker exits.
  for (const p of outstanding) {
    if (!snapshot.workers.some((w) => w.key === p.key) && now - sent.get(p.key)!.term >= graceMs) {
      throw new Error("A live worker no longer has a verified cwd; retaining project copies.");
    }
  }
  return outstanding.length > 0 || snapshot.workers.length > 0;
}

async function stopWorkers(root: string): Promise<number> {
  if (process.platform !== "darwin" && process.platform !== "linux") throw new Error("Unsupported cwd inventory platform.");
  const sent = new Map<string, Sent>();
  for (;;) {
    const before = await snapshot(root);
    const now = performance.now();
    if (!checkOutstanding(before, sent, now)) return sent.size;
    const pending = before.workers.filter((p) => due(sent.get(p.key), now));
    if (!pending.length) {
      await sleep(100);
      continue;
    }

    // Never reuse a cached PID or group for escalation. New helpers get their
    // own full grace period; a group member which left the folder is excluded.
    const plan = recipients(pending, await snapshot(root), sent, now);
    if (!plan) continue;
    try {
      process.kill(plan.target, plan.signal);
    } catch (error) {
      if (hasCode(error, "ESRCH")) continue;
      throw error;
    }
    const time = performance.now();
    for (const p of plan.workers) {
      if (plan.signal === "SIGTERM") sent.set(p.key, { term: time });
      else sent.get(p.key)!.killed = time;
    }
  }
}

/** Startup only, before this night starts creating new copies. */
export async function sweepCopies(target: string, nightDir: string, beforeDiscard?: (night: string, copy: string) => Promise<void>): Promise<number> {
  const root = await copiesRoot(nightDir);
  const project = await realpath(target);
  const worktrees = await registered(target);
  if (within(project, root) || within(worktrees[0], root)) {
    throw new Error("The target checkout must be outside the copies folder.");
  }
  const publish = resolve(nightDir, "worktree");
  const checkout = await lstat(publish).catch(error => { if (error.code !== "ENOENT") throw error; });
  if (checkout && !checkout.isDirectory()) throw new Error("The publish worktree must not be a symlink.");
  if (within(project, publish) || within(worktrees[0], publish)) throw new Error("The target checkout must be outside the publish worktree.");
  const count = await stopWorkers(root) + (checkout ? await stopWorkers(await realpath(publish)) : 0);
  const paths = new Set([
    ...(await readdir(root)).map((name) => join(root, name)),
    ...worktrees.filter((path) => dirname(path) === root),
  ]);
  for (const path of paths) {
    await beforeDiscard?.(nightDir, path);
    await discard(target, path, worktrees);
  }
  return count;
}
