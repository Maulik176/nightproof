import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanTirionWorkspaces } from "../src/brains/workspaces.ts";

let dir: string, home: string, state: string, command: string;
type Row = { id: string; label: string; paths: string[] };
let rows: Row[];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nightproof-workspaces-")); home = join(dir, "home"); state = join(dir, "runs");
  await mkdir(join(home, "workspaces"), { recursive: true });
  command = join(dir, "tirion.mjs");
  await copyFile(new URL("./fixtures/fake-tirion.mjs", import.meta.url), command);
  await copyFile(new URL("./fixtures/schema.mjs", import.meta.url), join(dir, "schema.mjs"));
  await chmod(command, 0o700);
  vi.stubEnv("TIRION_HOME", join(dir, "personal-home"));
  vi.stubEnv("NIGHTPROOF_FIXTURE_TIRION_HOME", home); rows = [];
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });
async function register(label: string, paths = [join(state, "old-night", "copies", label)]) {
  const row = { id: String(rows.length + 1).padStart(32, "0"), label, paths };
  rows.push(row);
  const path = join(home, "workspaces", `${label}-${row.id}`);
  await mkdir(path); await writeFile(join(home, "registry.json"), JSON.stringify(rows));
  return { row, path };
}
it("forgets and deletes only the exact job's workspace, retaining other jobs and personal workspaces", async () => {
  const own = await register("writer-123-123456-Ab12CD");
  const other = await register("breaker-123-123456-Ab12CD");
  await register("my-project", [join(dir, "personal")]);
  expect(await cleanTirionWorkspaces(state, own.row.paths[0], command)).toBe(1);
  await expect(readdir(own.path)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readdir(other.path)).toEqual([]);
  expect(JSON.parse(await readFile(join(home, "registry.json"), "utf8"))).toHaveLength(2);
});
it("sweeps earlier nights but never similarly named workspaces outside this project's state root or shared aliases", async () => {
  await register("breaker-123-123456-Ab12CD");
  await register("writer-123-123456-Zz12CD", [join(state, "today", "copies", "writer-123-123456-Zz12CD")]);
  await register("writer-123-123456-Xx12CD", [join(dir, "other", "copies", "writer-123-123456-Xx12CD")]);
  await register("writer-123-123456-Qq12CD", [join(state, "old", "copies", "writer-123-123456-Qq12CD"), join(dir, "personal")]);
  expect(await cleanTirionWorkspaces(state, undefined, command)).toBe(2);
  expect(await readdir(join(home, "workspaces"))).toHaveLength(2);
  expect(await cleanTirionWorkspaces(state, undefined, command)).toBe(0);
  expect(await cleanTirionWorkspaces(state, join(state, "copies", "not-our-copy"), "missing")).toBe(0);
});
it("removes stale registry aliases even when their storage folder is already gone", async () => {
  const own = await register("breaker-123-123456-Ab12CD"); await rm(own.path, { recursive: true });
  expect(await cleanTirionWorkspaces(state, undefined, command)).toBe(1);
});
it("refuses symlinked workspace storage and never deletes its destination", async () => {
  const own = await register("breaker-123-123456-Ab12CD");
  const outside = join(dir, "personal"); await mkdir(outside);
  await rm(own.path, { recursive: true }); await symlink(outside, own.path);
  await expect(cleanTirionWorkspaces(state, undefined, command)).rejects.toThrow("symlink");
  expect(await readdir(outside)).toEqual([]);
  expect(JSON.parse(await readFile(join(home, "registry.json"), "utf8"))).toHaveLength(1);
});
it("fails closed on malformed inventories, storage responses, identities, and failed forget commands", async () => {
  const own = await register("writer-123-123456-Ab12CD");
  const valid = { command: "workspaces.list", data: rows };
  for (const body of ["{}", JSON.stringify({ command: "workspaces.list", data: [{ ...own.row, id: "../escape" }] })]) {
    await writeFile(command, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(body)});`);
    await expect(cleanTirionWorkspaces(state, undefined, command)).rejects.toThrow();
  }
  await writeFile(command, `#!/usr/bin/env node\nconsole.log(JSON.stringify(process.argv[2] === 'workspaces' ? ${JSON.stringify(valid)} : {command:'storage.paths',data:{tirion_home:'relative'}}));`);
  await expect(cleanTirionWorkspaces(state, undefined, command)).rejects.toThrow("locate");
  await writeFile(command, `#!/usr/bin/env node\nif(process.argv[3]==='forget') process.exit(2);\nconsole.log(JSON.stringify(process.argv[2] === 'workspaces' ? ${JSON.stringify(valid)} : {command:'storage.paths',data:{tirion_home:${JSON.stringify(home)}}}));`);
  await expect(cleanTirionWorkspaces(state, undefined, command)).rejects.toThrow();
  expect(basename(own.path)).toContain(own.row.id);
  await expect(readdir(own.path)).rejects.toMatchObject({ code: "ENOENT" });
  expect(JSON.parse(await readFile(join(home, "registry.json"), "utf8"))).toHaveLength(1);
});
