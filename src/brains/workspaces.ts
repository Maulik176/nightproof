import { execFile } from "node:child_process";
import { lstat, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { cleanEnvironment } from "../environment.ts";

const execute = promisify(execFile);
const labelPattern = /^(?:breaker|writer)-\d+-\d+-[a-zA-Z0-9]{6}$/;
const inside = (path: string, root: string) => path.startsWith(resolve(root) + sep);
/** Remove only disposable Nightproof copy identities, never another workspace.
 * Scope is this project's state root (including earlier nights), or one exact copy.
 * Global `workspaces clean` would forget unrelated missing checkouts; don't use it.
 */
export async function cleanTirionWorkspaces(stateRoot: string, copy?: string, command = "tirion"): Promise<number> {
  if (copy && !labelPattern.test(basename(copy))) return 0;
  const run = async (args: string[]) => {
    const { stdout } = await execute(command, args, { env: cleanEnvironment(), timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
    return JSON.parse(stdout);
  };
  const inventory = await run(["workspaces", "list", "--json"]);
  if (inventory.command !== "workspaces.list" || !Array.isArray(inventory.data)) throw new Error("Cannot read Tirion's workspace list.");
  const owned = (path: unknown): path is string => typeof path === "string" && isAbsolute(path) &&
    labelPattern.test(basename(path)) && basename(dirname(path)) === "copies" && inside(path, stateRoot) &&
    (!copy || resolve(path) === resolve(copy));
  const selected = inventory.data.filter((row: { label?: string; paths?: unknown[] }) =>
    labelPattern.test(row.label ?? "") && Array.isArray(row.paths) && row.paths.length > 0 && row.paths.every(path => owned(path) && basename(path) === row.label));
  if (!selected.length) return 0;
  const storage = await run(["storage", "paths", "--json"]);
  const home = storage.data?.tirion_home;
  if (storage.command !== "storage.paths" || typeof home !== "string" || !isAbsolute(home)) throw new Error("Cannot locate Tirion's workspace storage.");
  const root = resolve(home, "workspaces");
  if (!(await lstat(root)).isDirectory()) throw new Error("Tirion's workspace storage must not be a symlink.");
  let removed = 0;
  for (const row of selected) {
    if (!/^[a-f0-9]{32}$/.test(row.id)) throw new Error("Invalid Tirion workspace identity.");
    const path = row.state_path;
    if (typeof path !== "string" || !isAbsolute(path) || path !== resolve(path) || dirname(path) !== root
      || !basename(path).endsWith(`-${row.id}`)) throw new Error("Invalid Tirion workspace folder.");
    const entry = await lstat(path).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (entry && !entry.isDirectory()) throw new Error("Tirion's workspace folder must not be a symlink.");
    // Delete first: if killed between operations, the registry still proves ownership
    // on restart. Forgetting first could strand an unidentifiable storage folder.
    if (entry) await rm(path, { recursive: true });
    await run(["workspaces", "forget", row.id, "--json"]);
    removed++;
  }
  return removed;
}
