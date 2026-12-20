import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { access, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCopy, removeCopy, sweepCopies } from "../src/copies.ts";

// Inject a refusal for one /proc link only; all other cwd and process lookups are real.
const refusedCwds = new Map<string, string>();
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, async readlink(path: string) {
    const code = refusedCwds.get(path);
    if (code) throw Object.assign(new Error("Cannot inspect cwd"), { code });
    return fs.readlink(path);
  } };
});

const exec = promisify(execFile);
let directory: string;
let target: string;
let night: string;
const children = new Set<ChildProcess>();

async function git(...args: string[]): Promise<string> {
  return (await exec("git", ["-C", target, ...args])).stdout.trimEnd();
}

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "nightproof copies-")));
  target = join(directory, "target");
  night = join(directory, "night");
  await mkdir(target);
  await git("init", "--quiet");
  await writeFile(join(target, "source"), "committed\n");
  await git("add", "source");
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Fixture");
  await mkdir(join(target, "node_modules"));
});

afterEach(async () => {
  refusedCwds.clear();
  vi.restoreAllMocks();
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  }
  children.clear();
  await rm(directory, { recursive: true, force: true });
});

it("makes distinct detached checkouts of the current commit with shared dependencies", async () => {
  await writeFile(join(target, "source"), "uncommitted");
  const copies = await Promise.all([createCopy(target, night, "writer"), createCopy(target, night, "writer")]);
  expect(new Set(copies).size).toBe(2);
  for (const copy of copies) {
    expect(dirname(copy)).toBe(join(night, "copies"));
    expect(basename(copy)).toMatch(new RegExp(`^writer-${process.pid}-\\d+-`));
    expect(await git("-C", copy, "rev-parse", "HEAD")).toBe(await git("rev-parse", "HEAD"));
    expect(await git("-C", copy, "branch", "--show-current")).toBe("");
    expect(await readFile(join(copy, "source"), "utf8")).toBe("committed\n");
    expect((await lstat(join(copy, "node_modules"))).isSymbolicLink()).toBe(true);
    expect(await realpath(join(copy, "node_modules"))).toBe(join(target, "node_modules"));
    await removeCopy(target, night, copy);
    await expect(access(copy)).rejects.toMatchObject({ code: "ENOENT" });
  }
  expect(await git("worktree", "list", "--porcelain")).not.toContain(join(night, "copies"));
  expect(await readFile(join(target, "source"), "utf8")).toBe("uncommitted");
});

it("keeps hoisted and pnpm workspace links inside each copy so another package catches a planted bug", async () => {
  const a = "packages/a", b = "packages/b";
  for (const folder of [a, b]) await mkdir(join(target, folder), { recursive: true });
  await writeFile(join(target, "package.json"), JSON.stringify({ type: "module", workspaces: ["packages/*"] }));
  await writeFile(join(target, a, "package.json"), JSON.stringify({ name: "@fixture/a", type: "module", exports: "./index.js" }));
  await writeFile(join(target, b, "package.json"), JSON.stringify({ name: "@fixture/b", type: "module" }));
  await writeFile(join(target, a, "index.js"), "export const value = 1;\n");
  await writeFile(join(target, b, "value.test.js"), "import { it, expect } from 'vitest'; import { value } from '@fixture/a'; it('cross-package value', () => expect(value).toBe(1));\n");
  await writeFile(join(target, ".gitignore"), "node_modules/\n");
  await git("add", "."); await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Workspace");
  await symlink(join(process.cwd(), "node_modules/.bin"), join(target, "node_modules/.bin"));
  await symlink(join(process.cwd(), "node_modules/vitest"), join(target, "node_modules/vitest"));
  await mkdir(join(target, "node_modules/@fixture"));
  await symlink(join(target, a), join(target, "node_modules/@fixture/a"));
  const store = join(target, b, "node_modules/.pnpm/local/node_modules/@fixture");
  await mkdir(store, { recursive: true });
  await symlink(join(target, a), join(store, "a"));
  await mkdir(join(target, b, "node_modules/@fixture"));
  await symlink(join(store, "a"), join(target, b, "node_modules/@fixture/a"));
  const copy = await createCopy(target, night, "referee");
  for (const dependency of ["node_modules/@fixture/a", `${b}/node_modules/@fixture/a`, `${b}/node_modules/.pnpm/local/node_modules/@fixture/a`]) {
    expect(await realpath(join(copy, dependency))).toBe(join(copy, a));
  }
  const test = () => exec(join(copy, "node_modules/.bin/vitest"), ["run"], { cwd: copy });
  await test();
  await writeFile(join(copy, a, "index.js"), "export const value = 2;\n");
  await expect(test()).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("cross-package value") });
  expect(await readFile(join(target, a, "index.js"), "utf8")).toContain("value = 1");
  await removeCopy(target, night, copy);
}, 30_000);
it("remaps dependencies on the root workspace package too", async () => {
  await mkdir(join(target, "packages/a"), { recursive: true });
  await writeFile(join(target, "package.json"), '{"name":"root-package","workspaces":["packages/*"]}');
  await writeFile(join(target, "packages/a/package.json"), '{"name":"a"}');
  await git("add", "package.json", "packages"); await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Root workspace package");
  await symlink(target, join(target, "node_modules/root-package"));
  const copy = await createCopy(target, night, "referee");
  expect(await realpath(join(copy, "node_modules/root-package"))).toBe(copy);
  await removeCopy(target, night, copy);
});
it("remaps workspace bins and links inside symlinked dependency scopes", async () => {
  await mkdir(join(target, "packages/a"), { recursive: true });
  await writeFile(join(target, "packages/a/package.json"), '{"name":"@fixture/a"}');
  await writeFile(join(target, "packages/a/cli.js"), "console.log('workspace');\n");
  await git("add", "packages"); await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Workspace binary");
  const scope = join(directory, "shared-scope"); await mkdir(scope);
  await symlink(join(target, "packages/a"), join(scope, "a"));
  await symlink(scope, join(target, "node_modules/@fixture"));
  await mkdir(join(target, "node_modules/.bin"));
  await symlink(join(target, "packages/a/cli.js"), join(target, "node_modules/.bin/a"));
  const copy = await createCopy(target, night, "referee");
  expect(await realpath(join(copy, "node_modules/@fixture/a"))).toBe(join(copy, "packages/a"));
  expect(await realpath(join(copy, "node_modules/.bin/a"))).toBe(join(copy, "packages/a/cli.js"));
  await removeCopy(target, night, copy);
});
it("sweeps publish worktree workers but keeps their checkout and outside neighbours", async () => {
  const folder = join(night, "worktree"), neighbour = `${folder}-other`;
  await mkdir(night, { recursive: true });
  await git("worktree", "add", "--detach", folder, "HEAD"); await mkdir(neighbour);
  const child = await worker(folder), outside = await worker(neighbour);
  expect(await sweepCopies(target, night)).toBe(1);
  expect(child.signalCode).toBe("SIGTERM"); expect(outside.signalCode).toBeNull();
  expect(await readFile(join(folder, "source"), "utf8")).toBe("committed\n");
  expect(await git("worktree", "list", "--porcelain")).toContain(folder);
});

it("removes damaged copies and registrations without globally pruning the target's worktrees", async () => {
  const missing = await createCopy(target, night, "breaker");
  await rm(missing, { recursive: true });
  const damaged = await createCopy(target, night, "referee");
  await rm(join(damaged, ".git"));
  const unregistered = await createCopy(target, night, "writer");
  const metadata = await git("-C", unregistered, "rev-parse", "--absolute-git-dir");
  await rm(metadata, { recursive: true });
  const unrelated = join(directory, "other-checkout");
  await git("worktree", "add", "--detach", unrelated, "HEAD");
  await rm(unrelated, { recursive: true });

  expect(await sweepCopies(target, night)).toBe(0);
  expect(await readdir(join(night, "copies"))).toEqual([]);
  const list = await git("worktree", "list", "--porcelain");
  expect(list).toContain(unrelated);
  expect(list).not.toContain(join(night, "copies"));
  await removeCopy(target, night, missing); // idempotent
});

it("rejects path escapes, a symlinked copies root and attempts to remove the target", async () => {
  await expect(createCopy(target, night, "../escape")).rejects.toThrow("agent");
  await expect(removeCopy(target, night, target)).rejects.toThrow("Not a project copy");
  await rm(join(night, "copies"), { recursive: true });
  await symlink(target, join(night, "copies"));
  await expect(sweepCopies(target, night)).rejects.toThrow("symlink");
  const otherNight = join(directory, "other-night");
  await mkdir(join(otherNight, "copies"), { recursive: true });
  const held = join(otherNight, "copies", "subproject");
  await exec("git", ["init", held]);
  await expect(removeCopy(held, otherNight, held)).rejects.toThrow("target checkout");
  await expect(sweepCopies(held, otherNight)).rejects.toThrow("target checkout");
  expect(await git("rev-parse", "HEAD")).not.toBe("");
});

it("cleans partial worktrees if the dependencies cannot be linked", async () => {
  await writeFile(join(target, "node_modules", "tracked"), "fixture");
  await git("add", "-f", "node_modules/tracked");
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Track dependency");
  await expect(createCopy(target, night, "breaker")).rejects.toMatchObject({ code: "EEXIST" });
  expect(await readdir(join(night, "copies"))).toEqual([]);
  expect(await git("worktree", "list", "--porcelain")).not.toContain(join(night, "copies"));
});

it.each(["sweep", "remove"] as const)("%s keeps the checkout and never signals if process inspection fails", async (action) => {
  const copy = await createCopy(target, night, "referee");
  const cleanup = () => action === "sweep" ? sweepCopies(target, night) : removeCopy(target, night, copy);
  const kill = vi.spyOn(process, "kill");
  const bin = join(directory, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "ps"), "#!/bin/sh\nprintf 'truncated row\\n'\n", { mode: 0o700 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  try {
    await expect(cleanup()).rejects.toThrow("Cannot read the process group table");
    await writeFile(join(bin, "ps"), "#!/bin/sh\nprintf '12x 1 0 S start\\n'\n");
    await expect(cleanup()).rejects.toThrow("Cannot read the process group table");
    await writeFile(join(bin, "ps"), `#!/bin/sh\nprintf '${" ".repeat(30_000)}1 1 0 S\\n'\n`);
    await expect(cleanup()).rejects.toThrow("Cannot read the process group table");
    await writeFile(join(bin, "ps"), "#!/bin/sh\nprintf '1 1 0 S start\\n'\n");
    await expect(cleanup()).rejects.toThrow("Incomplete process group table");
    expect(kill).not.toHaveBeenCalled();
    expect(await readFile(join(copy, "source"), "utf8")).toBe("committed\n");
  } finally {
    vi.unstubAllEnvs();
  }
});

async function worker(cwd: string, handler = ""): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", `${handler}; console.log('ready'); setTimeout(() => {}, 30_000)`], {
    cwd, stdio: ["ignore", "pipe", "inherit"],
  });
  children.add(child);
  await once(child.stdout!, "data");
  return child;
}

it("rechecks a vanished signal target before retrying the verified worker", async () => {
  const copy = await createCopy(target, night, "writer");
  const child = await worker(copy);
  const kill = vi.spyOn(process, "kill")
    .mockImplementationOnce(() => { throw Object.assign(new Error("gone"), { code: "ESRCH" }); });
  expect(await sweepCopies(target, night)).toBe(1);
  expect(kill.mock.calls).toEqual([[child.pid, "SIGTERM"], [child.pid, "SIGTERM"]]);
});

it.each(["sweep", "remove"] as const)("%s retains the copy if signalling a verified worker is refused", async (action) => {
  const copy = await createCopy(target, night, "writer");
  const child = await worker(copy);
  const denied = Object.assign(new Error("Cannot signal worker"), { code: "EPERM" });
  const kill = vi.spyOn(process, "kill").mockImplementationOnce(() => { throw denied; });
  await expect(action === "sweep" ? sweepCopies(target, night) : removeCopy(target, night, copy)).rejects.toBe(denied);
  expect(kill.mock.calls).toEqual([[child.pid, "SIGTERM"]]);
  expect(await readFile(join(copy, "source"), "utf8")).toBe("committed\n");
});

it("stops an orphan by its cwd, escalates after grace, and spares outside members of a mixed group", async () => {
  const copy = await createCopy(target, night, "breaker");
  const nested = join(copy, "nested");
  await mkdir(nested);
  const sibling = join(night, "copies-sibling");
  await mkdir(sibling);
  const unrelated = await worker(sibling);
  const mixed = await worker(nested); // shares a process group with the unrelated worker

  // The intermediate parent exits. Its worker has its own group, no copy
  // path in argv, and a finite lifetime even if this test is interrupted.
  const script = `process.on('SIGTERM', () => require('node:fs').writeFileSync('term', 'received'));
    require('node:fs').writeSync(1, String(process.pid)); require('node:fs').closeSync(1); setTimeout(() => {}, 30_000)`;
  const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(script)}],
    {detached:true, stdio:['ignore', 1, 'ignore']}).unref()`;
  const orphan = Number((await exec(process.execPath, ["-e", parent], { cwd: nested })).stdout.trim());
  expect(orphan).toBeGreaterThan(1);
  const kill = vi.spyOn(process, "kill");
  const start = performance.now();
  const swept = sweepCopies(target, night);
  // Assert inside the grace period, not just that a delete happened eventually.
  await Promise.all([swept, vi.waitFor(async () => {
    expect(await readFile(join(nested, "term"), "utf8")).toBe("received");
  }, { timeout: 10_000 })]);
  expect(await swept).toBe(2);
  expect(performance.now() - start).toBeGreaterThanOrEqual(5_000);
  expect(kill).toHaveBeenCalledWith(-orphan, "SIGTERM");
  expect(kill).toHaveBeenCalledWith(-orphan, "SIGKILL");
  expect(kill).toHaveBeenCalledWith(mixed.pid, "SIGTERM");
  expect(mixed.signalCode).toBe("SIGTERM");
  expect(unrelated.exitCode).toBeNull();
  expect(unrelated.signalCode).toBeNull();
  expect(process.kill(unrelated.pid!, 0)).toBe(true);
  expect(await readdir(join(night, "copies"))).toEqual([]);
}, 45_000);

it("removeCopy stops nested workers and a stubborn orphan without touching sibling copies or outside processes", async () => {
  const copy = await createCopy(target, night, "referee");
  const nested = join(copy, "nested");
  await mkdir(nested);
  const sibling = await createCopy(target, night, "writer");
  const siblingWorker = await worker(sibling);
  const prefixSibling = `${copy}-sibling`;
  await mkdir(prefixSibling);
  const outside = await worker(prefixSibling);
  const mixed = await worker(nested);
  const script = `process.on('SIGTERM', () => require('node:fs').writeFileSync('term', 'received'));
    require('node:fs').writeSync(1, String(process.pid)); require('node:fs').closeSync(1); setTimeout(() => {}, 30_000)`;
  const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(script)}],
    {detached:true, stdio:['ignore', 1, 'ignore']}).unref()`;
  const orphan = Number((await exec(process.execPath, ["-e", parent], { cwd: nested })).stdout.trim());
  expect(orphan).toBeGreaterThan(1);
  const kill = vi.spyOn(process, "kill");
  try {
    const started = performance.now();
    const removed = removeCopy(target, night, copy);
    await Promise.all([removed, vi.waitFor(async () => {
      expect(await readFile(join(nested, "term"), "utf8")).toBe("received");
      expect(await readFile(join(copy, "source"), "utf8")).toBe("committed\n");
    }, { timeout: 10_000 })]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(5_000);
    expect(kill).toHaveBeenCalledWith(-orphan, "SIGTERM");
    expect(kill).toHaveBeenCalledWith(-orphan, "SIGKILL");
    expect(kill).toHaveBeenCalledWith(mixed.pid, "SIGTERM");
    expect(kill.mock.calls.every(([pid]) => pid === -orphan || pid === mixed.pid)).toBe(true);
    await expect(access(copy)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(sibling, "source"), "utf8")).toBe("committed\n");
    expect(await git("worktree", "list", "--porcelain")).toContain(sibling);
    expect(await git("worktree", "list", "--porcelain")).not.toContain(copy);
    for (const child of [siblingWorker, outside]) {
      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
      expect(process.kill(child.pid!, 0)).toBe(true);
    }
  } finally {
    try { process.kill(orphan, "SIGKILL"); } catch { /* Already reaped. */ }
  }
}, 45_000);

async function workerGroup(copy: string) {
  const script = `require('node:child_process').spawn(process.execPath,
    ['-e', "console.log(process.pid); setTimeout(() => {}, 30_000)"], {stdio: ['ignore', 1, 'ignore']});
    setTimeout(() => {}, 30_000)`;
  const leader = spawn(process.execPath, ["-e", script], {
    cwd: copy, detached: true, stdio: ["ignore", "pipe", "inherit"],
  });
  children.add(leader);
  const [pid] = await once(leader.stdout!, "data");
  return { leader, memberPid: Number(pid) };
}

it.runIf(process.platform === "linux").each(["EACCES", "EPERM"])("does not signal a group member with unreadable cwd (%s)", async code => {
  const copy = await createCopy(target, night, "referee");
  const { leader, memberPid } = await workerGroup(copy);
  refusedCwds.set(`/proc/${leader.pid}/cwd`, code);
  const kill = vi.spyOn(process, "kill");
  expect(await sweepCopies(target, night)).toBe(1);
  expect(kill.mock.calls).toEqual([[memberPid, "SIGTERM"]]);
  expect(process.kill(leader.pid!, 0)).toBe(true);
}, 15_000);

it("signals a wholly in-scope group once and counts both workers", async () => {
  const copy = await createCopy(target, night, "referee");
  const { leader } = await workerGroup(copy);
  const kill = vi.spyOn(process, "kill");
  expect(await sweepCopies(target, night)).toBe(2);
  expect(kill.mock.calls).toEqual([[-leader.pid!, "SIGTERM"]]);
}, 15_000);

it.each(["sweep", "remove"] as const)("%s revalidates cwd before SIGKILL and keeps a copy if its worker is still alive outside", async (action) => {
  const copy = await createCopy(target, night, "writer");
  const mover = await worker(copy, "process.on('SIGTERM', () => process.chdir('../..'))");
  const kill = vi.spyOn(process, "kill");
  await expect(action === "sweep" ? sweepCopies(target, night) : removeCopy(target, night, copy)).rejects.toThrow("retaining project copies");
  expect(kill).toHaveBeenCalledWith(mover.pid, "SIGTERM");
  expect(kill.mock.calls.every(([, signal]) => signal !== "SIGKILL")).toBe(true);
  expect(await readFile(join(copy, "source"), "utf8")).toBe("committed\n");
}, 30_000);
