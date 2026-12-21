import { execFile, fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { fixture } from "./hunt-fixture.ts";
import * as files from "../src/files.ts";

vi.mock("node:child_process", async original => {
  const actual = await original<typeof import("node:child_process")>();
  return { ...actual, spawn: ((file: string, args: string[], options: object) => {
    if (file === process.execPath && args[1] === "--scanner-child") {
      args = [...args];
      args[2] = fileURLToPath(new URL("./fixtures/sonar/fake-scanner.mjs", import.meta.url));
    }
    return actual.spawn(file, args, options);
  }) };
});

const execute = promisify(execFile);
async function isRunning(pid: number) {
  const { stdout } = await execute("ps", ["-o", "stat=", "-p", String(pid)]).catch(error => {
    if (error.code === 1) return { stdout: "" };
    throw error;
  });
  return stdout.trim() !== "" && !stdout.trim().startsWith("Z");
}
async function scanning() {
  const f = await fixture(), configPath = join(f.directory, "config.json");
  await writeFile(configPath, JSON.stringify(f.config));
  const child = fork(fileURLToPath(new URL("./fixtures/sonar/scan-worker.ts", import.meta.url)), [configPath, f.nightDir], {
    execArgv: ["--import", fileURLToPath(new URL("./fixtures/scanner-preload.mjs", import.meta.url))],
    env: { ...process.env, SONAR_TOKEN: "offline-fixture", FAKE_SCANNER: "hang" },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const closed = once(child, "close");
  let pids: number[] = [];
  try {
    await vi.waitFor(async () => {
      pids = JSON.parse(await readFile(join(f.nightDir, "head.scan.work/pids.json"), "utf8"));
      expect(pids).toHaveLength(2);
    }, { timeout: 5000 });
    return { ...f, child, closed, pids };
  } catch (error) {
    await cleanup(child, pids, f.directory);
    throw error;
  }
}
async function cleanup(child: ChildProcess, pids: number[], directory: string) {
  child.kill("SIGKILL");
  if (pids.length) {
    try { process.kill(-pids[0], "SIGKILL"); } catch { /* Already stopped. */ }
  }
  await rm(directory, { recursive: true, force: true });
}

it("records pid and start time before scanning and recovers its group after SIGKILL", async () => {
  const f = await scanning(), receipt = join(f.nightDir, "scanners", `${f.pids[0]}.json`);
  try {
    const identity = JSON.parse(await readFile(receipt, "utf8"));
    expect(identity).toMatchObject({ pid: f.pids[0], startTime: expect.any(String) });
    expect(identity.startTime).not.toBe("");
    f.child.kill("SIGKILL");
    await f.closed;
    expect(await isRunning(f.pids[0])).toBe(true);
    const { sweepScanners } = await import("../src/sonar/scanner.ts");
    expect(await sweepScanners(f.nightDir)).toBe(1);
    for (const pid of f.pids) expect(await isRunning(pid)).toBe(false);
    await expect(readFile(receipt)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await sweepScanners(f.nightDir)).toBe(0);
  } finally { await cleanup(f.child, f.pids, f.directory); }
}, 10_000);
it("never kills a reused pid whose start time differs from the saved scanner", async () => {
  const f = await scanning(), receipt = join(f.nightDir, "scanners", `${f.pids[0]}.json`);
  try {
    const identity = JSON.parse(await readFile(receipt, "utf8"));
    await writeFile(receipt, JSON.stringify({ ...identity, startTime: identity.startTime + "-old" }));
    f.child.kill("SIGKILL");
    await f.closed;
    const { sweepScanners } = await import("../src/sonar/scanner.ts");
    const signals = vi.spyOn(process, "kill");
    try {
      expect(await sweepScanners(f.nightDir)).toBe(0);
      expect(signals).not.toHaveBeenCalled();
      expect(await isRunning(f.pids[0])).toBe(true);
    } finally { signals.mockRestore(); }
  } finally { await cleanup(f.child, f.pids, f.directory); }
}, 10_000);
it("rejects malformed or unsafe identities and refuses symlinked state", async () => {
  const f = await fixture(), folder = join(f.nightDir, "scanners"), path = join(folder, "2.json");
  const { sweepScanners } = await import("../src/sonar/scanner.ts");
  const signals = vi.spyOn(process, "kill");
  try {
    await mkdir(folder);
    for (const value of ["{", "{}", JSON.stringify({ pid: 2, pgid: 3, startTime: "old" }), JSON.stringify({ pid: 2, pgid: 2, startTime: "" })]) {
      await writeFile(path, value);
      await expect(sweepScanners(f.nightDir)).rejects.toThrow();
      expect(await readFile(path, "utf8")).toBe(value);
    }
    await rm(path);
    await symlink(join(f.target, "price.js"), path);
    await expect(sweepScanners(f.nightDir)).rejects.toThrow("Invalid scanner identity file");
    await rm(folder, { recursive: true });
    await symlink(f.target, folder);
    await expect(sweepScanners(f.nightDir)).rejects.toThrow("scanners folder must not be a symlink");
    expect(signals).not.toHaveBeenCalled();
  } finally { signals.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});
it("discards a dead scanner identity without signalling any process", async () => {
  const f = await fixture(), folder = join(f.nightDir, "scanners"), pid = 999_999_999;
  const { sweepScanners } = await import("../src/sonar/scanner.ts");
  const signals = vi.spyOn(process, "kill");
  try {
    await mkdir(folder);
    await writeFile(join(folder, `${pid}.json`), JSON.stringify({ pid, pgid: pid, startTime: "old" }));
    expect(await sweepScanners(f.nightDir)).toBe(0);
    expect(signals).not.toHaveBeenCalled();
  } finally { signals.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});
it("cannot evaluate a scanner if its parent dies before the durable acknowledgement", async () => {
  const f = await fixture();
  const child = fork(fileURLToPath(new URL("../src/sonar/scanner.ts", import.meta.url)), ["--scanner-child", fileURLToPath(new URL("./fixtures/sonar/fake-scanner.mjs", import.meta.url))], {
    cwd: f.target, execArgv: [], stdio: ["pipe", "ignore", "inherit", "ipc"],
  });
  const closed = once(child, "close");
  try {
    child.stdin!.end();
    expect(await closed).toEqual([1, null]);
    await expect(readFile(join(f.target, ".scannerwork/invocation.json"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally { await cleanup(child, [], f.directory); }
});
it("stops a gated child when its identity cannot be saved, before scanner evaluation", async () => {
  const f = await fixture();
  const { runScanner } = await import("../src/sonar/scanner.ts");
  const save = vi.spyOn(files, "safeWriteFile").mockRejectedValueOnce(new Error("disk full"));
  try {
    await expect(runScanner(f.target, [], f.nightDir)).rejects.toThrow("disk full");
    await expect(readFile(join(f.target, ".scannerwork/invocation.json"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally { save.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});
it.each([["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]] as const)("stops the scanner group before exiting on %s", async (signal, code) => {
  const f = await scanning();
  try {
    f.child.kill(signal);
    expect(await f.closed).toEqual([code, null]);
    for (const pid of f.pids) expect(await isRunning(pid)).toBe(false);
  } finally { await cleanup(f.child, f.pids, f.directory); }
}, 10_000);
it("drains an exited scanner's receipt without resolving inventory commands through PATH", async () => {
  const f = await fixture();
  const bin = join(f.directory, "untrusted-bin"), marker = join(f.directory, "untrusted-ps-used");
  await mkdir(bin);
  await writeFile(join(bin, "ps"), `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'used');\n`, { mode: 0o700 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  const { runScanner } = await import("../src/sonar/scanner.ts");
  const kill = process.kill.bind(process);
  const signals = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid < 0 && signal === "SIGKILL") throw Object.assign(new Error("exited group"), { code: "EPERM" });
    return kill(pid, signal);
  });
  try {
    await runScanner(f.target, [], f.nightDir);
    expect(signals).toHaveBeenCalled();
    expect(await readdir(join(f.nightDir, "scanners"))).toEqual([]);
    await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
  } finally { signals.mockRestore(); await rm(f.directory, { recursive: true, force: true }); }
});
it("cancels an active scanner, drains its receipt and prevents a late scan during shutdown", async () => {
  const f = await fixture();
  const { runScanner, stopRunningScanners } = await import("../src/sonar/scanner.ts");
  vi.stubEnv("FAKE_SCANNER", "hang");
  const pending = runScanner(f.target, [], f.nightDir);
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  let pids: number[] = [];
  try {
    await vi.waitFor(async () => {
      pids = JSON.parse(await readFile(join(f.target, ".scannerwork/pids.json"), "utf8"));
      expect(pids).toHaveLength(2);
    });
    await stopRunningScanners();
    await rejected;
    for (const pid of pids) expect(await isRunning(pid)).toBe(false);
    await expect(readFile(join(f.nightDir, "scanners", `${pids[0]}.json`))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(runScanner(f.target, [], f.nightDir)).rejects.toMatchObject({ name: "AbortError" });
    await stopRunningScanners();
  } finally {
    vi.unstubAllEnvs();
    await stopRunningScanners();
    await rm(f.directory, { recursive: true, force: true });
  }
});
