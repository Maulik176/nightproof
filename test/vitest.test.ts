import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NightproofConfig } from "../src/config.ts";
import { INITIAL_TEST_TIMEOUT_MS, runTests, stopRunningTests, testClock, TestCommandError } from "../src/tests/vitest.ts";

let copy: string, base: string;
const commands = (command: string): NightproofConfig["tests"] => ({ related: command, full: command, file: command, coverage: command });

beforeEach(async () => {
  copy = await realpath(await mkdtemp(join(tmpdir(), "nightproof tests-")));
  const script = join(copy, "fake tests.mjs");
  await writeFile(script, `import { writeFileSync, writeSync } from 'node:fs';
    import { spawn } from 'node:child_process';
    writeFileSync('invoked', 'yes');
    const [mode, ...args] = process.argv.slice(2);
    if (mode === 'args') console.log(JSON.stringify({ cwd: process.cwd(), args }));
    if (mode === 'fail') { console.log('assertion failed'); console.error('failure detail'); process.exitCode = 7; }
    if (mode === 'emptyfail') process.exitCode = 3;
    if (mode === 'signal') process.kill(process.pid, 'SIGTERM');
    if (mode === 'lines') {
      for (let index = 0; index < 250; index++) writeSync(1, 'line-' + index + '\\n');
    }
    if (mode === 'partial') {
      writeSync(1, Array.from({ length: 250 }, (_, index) => 'line-' + index).join('\\n'));
    }
    if (mode === 'huge') { writeSync(1, 'x'.repeat(100_000)); writeSync(2, 'THE END'); }
    if (mode === 'env') console.log(JSON.stringify({
      tokensAbsent: ['SONAR_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'].every(name => !Object.hasOwn(process.env, name)),
      ordinary: process.env.NIGHTPROOF_ENV_TEST, named: process.env.NIGHTPROOF_NAMED, path: Boolean(process.env.PATH),
    }));
    if (mode === 'compile') {
      console.error('⎯⎯⎯ Failed Suites 1 ⎯⎯⎯');
      console.error(' FAIL src/example.test.ts [ src/example.test.ts ]');
      console.error('Error: Transform failed with 1 error:');
      console.error('src/example.ts:1:4: ERROR: Expected identifier');
      process.exitCode = 1;
    }
    if (mode === 'assertion') {
      console.error('⎯⎯⎯ Failed Tests 1 ⎯⎯⎯');
      console.error('AssertionError: expected "SyntaxError: Unexpected token" to be empty');
      console.error('Expected: "Error: Transform failed with 1 error:"');
      process.exitCode = 1;
    }
    if (mode === 'stubborn') {
      process.on('SIGTERM', () => writeFileSync('term-' + args[0], 'SIGTERM'));
      setInterval(() => {}, 60000);
      writeFileSync('ready-' + args[0], JSON.stringify({ pid: process.pid }));
    }
    if (mode === 'tree') {
      process.on('SIGTERM', () => { writeFileSync('leader-term-' + args[0], 'SIGTERM'); process.exit(0); });
      const worker = spawn(process.execPath, ['-e', \`const { writeFileSync } = require('node:fs');
        process.on('SIGTERM', () => writeFileSync('term-' + process.argv[1], 'SIGTERM'));
        setInterval(() => {}, 60000); process.send('ready');\`, args[0]], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      worker.on('message', () => writeFileSync('ready-' + args[0], JSON.stringify({ pid: process.pid, worker: worker.pid })));
    }
  `);
  base = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`;
});
afterEach(async () => {
  await stopRunningTests();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(copy, { recursive: true, force: true });
});

it.each(["related", "file"] as const)("runs %s in the copy and substitutes a file as exactly one literal argument", async kind => {
  const file = "src/a b;$(touch sentinel){file}.ts";
  const config = { related: `${base} args --related {file}`, full: "missing", file: `${base} args --file '{file}'` };
  const result = await runTests(copy, config, kind, file);
  expect(result.state).toBe("passed");
  expect(result.ms).toBeGreaterThanOrEqual(0);
  expect(JSON.parse(result.output)).toEqual({ cwd: copy, args: [`--${kind}`, file] });
  await expect(access(join(copy, "sentinel"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("hides recorded failures for the command and restores them even when execution fails", async () => {
  const path = join(copy, "unstable.test.js");
  await writeFile(path, "original test contents");
  await writeFile(join(copy, "excluded.mjs"), "import {existsSync} from 'node:fs'; process.exitCode = existsSync('unstable.test.js') ? 9 : 0;");
  const config = { ...commands(`${JSON.stringify(process.execPath)} excluded.mjs`), excludedFiles: ["unstable.test.js", "missing.test.js"] };
  expect((await runTests(copy, config, "full", "")).state).toBe("passed");
  expect(await readFile(path, "utf8")).toBe("original test contents");
  await expect(runTests(copy, { ...config, full: "does-not-exist" }, "full", "")).rejects.toThrow("Unable to execute");
  expect(await readFile(path, "utf8")).toBe("original test contents");
  await expect(runTests(copy, { ...config, excludedFiles: ["../outside.test.js"] }, "full", "")).rejects.toThrow("Invalid excluded");
  await symlink("/etc/hosts", join(copy, "linked.test.js"));
  await expect(runTests(copy, { ...config, excludedFiles: ["linked.test.js"] }, "full", "")).rejects.toThrow("escapes the copy");
});
it("keeps our type diagnostic even when it scrolls out of the output tail", async () => {
  const file = "price.nightproof.test.ts";
  await writeFile(join(copy, "types.js"), `console.log('${file}(1,4): error TS2322');\nconsole.log('other.ts: error\\n'.repeat(200)); process.exitCode = 2;`);
  const config = { ...commands(base), types: `${JSON.stringify(process.execPath)} types.js` };
  const result = await runTests(copy, config, "types", file);
  expect(result.output).not.toContain(file);
  expect(result.fileDiagnostic).toContain("TS2322");
  for (const other of [`not-${file}`, `other/${file}`, `${file}x`]) {
    await writeFile(join(copy, "types.js"), `process.stdout.write('${other}: error'); process.exitCode = 2;`);
    expect((await runTests(copy, config, "types", file)).fileDiagnostic).toBeUndefined();
  }
});
it("can retain a bounded machine-readable discovery report without trimming its first lines", async () => {
  const result = await runTests(copy, commands(`${base} lines`), "full", "", { captureOutput: true });
  expect(result.output).toMatch(/^line-0\n/);
  expect(result.output).toContain("line-249");
});
it("runs the full command without requiring a file and waits for a zero exit", async () => {
  const result = await runTests(copy, { related: "missing", file: "missing", full: `${base} args` }, "full", "");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output)).toEqual({ cwd: copy, args: [] });
});

it("supports quoted words, concatenated quotes, escaped spaces and empty arguments without expansion", async () => {
  const command = `${base} args "double spaces" 'single spaces' joined" quoted" escaped\\ space "" quote\\\"word 'literal\\slash' '$HOME;|&' "{file}"`;
  const result = await runTests(copy, commands(command), "file", "a.ts");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output).args).toEqual([
    "double spaces", "single spaces", "joined quoted", "escaped space", "", 'quote"word', "literal\\slash", "$HOME;|&", "a.ts",
  ]);
});

it("accepts a standalone file placeholder in a full command too", async () => {
  const result = await runTests(copy, commands(`${base} args {file}`), "full", "a.ts");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output).args).toEqual(["a.ts"]);
});

it("returns failed with both output streams for nonzero exits, not the text's claimed verdict", async () => {
  const result = await runTests(copy, commands(`${base} fail`), "full", "");
  expect(result.state).toBe("failed");
  expect(result.output).toContain("assertion failed");
  expect(result.output).toContain("failure detail");
});

it.each(["emptyfail", "signal"])("returns failed with evidence when a command ends by %s", async mode => {
  const result = await runTests(copy, commands(`${base} ${mode}`), "full", "");
  expect(result.state).toBe("failed");
  expect(result.output).toContain(mode === "signal" ? "SIGTERM" : "code 3");
});

it.each(["lines", "partial"])("keeps only the final 100 lines (%s)", async mode => {
  const result = await runTests(copy, commands(`${base} ${mode}`), "full", "");
  expect(result.state).toBe("passed");
  expect(result.output.trimEnd().split("\n")).toEqual(Array.from({ length: 100 }, (_, index) => `line-${index + 150}`));
});

it("bounds output even when a single line is huge", async () => {
  const result = await runTests(copy, commands(`${base} huge`), "full", "");
  expect(result.state).toBe("passed");
  expect(result.output.length).toBeLessThanOrEqual(32_768);
  expect(result.output).toMatch(/x+THE END$/);
});

it.each([
  "", "  \t", "'' arg", "node 'unfinished", 'node "unfinished', "node trailing\\",
  "node {file}\n", "node \0 {file}", "node {file} && echo passed", "node {file}; echo passed",
  "node {file} | echo passed", "node {file} > result", "node $(echo passed) {file}", "node `echo passed` {file}",
  "node args", "node {file} {file}", "node --file={file}", "node {unknown}", "{file} args",
])("rejects invalid command %j without executing it", async command => {
  await expect(runTests(copy, commands(command), "related", "a.ts")).rejects.toBeInstanceOf(TestCommandError);
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
});

it.each(["", "bad\0file"])("rejects an invalid file %j before running a valid command", async file => {
  await expect(runTests(copy, commands(`${base} args {file}`), "file", file)).rejects.toBeInstanceOf(TestCommandError);
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("rejects an invalid kind or non-string command safely", async () => {
  await expect(runTests(copy, commands(base), "bad" as "full", "")).rejects.toBeInstanceOf(TestCommandError);
  await expect(runTests(copy, commands(undefined as unknown as string), "full", "")).rejects.toBeInstanceOf(TestCommandError);
});

it("throws safe command errors on missing executables, bad cwd or synchronous spawn errors", async () => {
  for (const [cwd, command] of [[copy, '"./missing executable"'], [join(copy, "missing"), `${base} args`], ["bad\0cwd", `${base} args`]]) {
    await expect(runTests(cwd, commands(command), "full", "")).rejects.toMatchObject({
      name: "TestCommandError", message: "Unable to execute test command.",
    });
  }
});

it("does not expose orchestration tokens to a target process", async () => {
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar");
  vi.stubEnv("GH_TOKEN", "synthetic-gh");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github");
  vi.stubEnv("NIGHTPROOF_ENV_TEST", "synthetic-database-address");
  vi.stubEnv("NIGHTPROOF_NAMED", "named-setting");
  const result = await runTests(copy, commands(`${base} env`), "full", "");
  expect(JSON.parse(result.output)).toEqual({ tokensAbsent: true, path: true });
  const named = await runTests(copy, { ...commands(`${base} env`), environment: ["NIGHTPROOF_NAMED"] }, "full", "");
  expect(JSON.parse(named.output)).toEqual({ tokensAbsent: true, named: "named-setting", path: true });
  await expect(runTests(copy, { ...commands(`${base} env`), environment: ["GH_TOKEN"] }, "full", ""))
    .rejects.toMatchObject({ name: "TestCommandError", message: "Invalid tests.environment setting." });
});

it("recognizes Vitest transform failures without mistaking an assertion's message for compilation", async () => {
  const compile = await runTests(copy, commands(`${base} compile`), "full", "");
  expect(compile).toMatchObject({ state: "failed", compileError: true });
  const assertion = await runTests(copy, commands(`${base} assertion`), "full", "");
  expect(assertion.state).toBe("failed");
  expect(assertion.compileError).not.toBe(true);
});

it("recognizes a real Vitest parse failure rather than counting it as an assertion", async () => {
  await symlink(fileURLToPath(new URL("../node_modules", import.meta.url)), join(copy, "node_modules"));
  await writeFile(join(copy, "broken.ts"), "export const value = ;\n");
  await writeFile(join(copy, "broken.test.ts"), `import { expect, test } from 'vitest';
    import { value } from './broken.ts'; test('value', () => expect(value).toBe(1));`);
  const config = join(copy, "vitest.config.mjs");
  await writeFile(config, "export default { test: { include: ['*.test.ts'], maxWorkers: 1 } };\n");
  const executable = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
  const command = [process.execPath, executable, "run", "--root", copy, "--config", config, "--no-color"].map(arg => JSON.stringify(arg)).join(" ");
  const result = await runTests(copy, commands(command), "full", "", { timeoutMs: 10_000 });
  expect(result).toMatchObject({ state: "failed", compileError: true });
}, 15_000);

it.each([0, -1, NaN, Infinity, 2**31])("rejects an invalid deadline %s before launching", async timeoutMs => {
  await expect(runTests(copy, commands(`${base} args`), "full", "", { timeoutMs })).rejects.toBeInstanceOf(TestCommandError);
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("uses a bounded initial deadline and does not start an already cancelled run", async () => {
  expect(INITIAL_TEST_TIMEOUT_MS).toBe(600_000);
  const controller = new AbortController();
  controller.abort();
  await expect(runTests(copy, commands(`${base} args`), "full", "", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
  await stopRunningTests();
});

it.each(["heartbeat", "overrun"])("discards a sleeping test before returning its verdict: %s", async cause => {
  const clock = { beat: Date.now(), holes: 0, discard: vi.fn(async () => {}) };
  const elapsed = vi.spyOn(Date, "now");
  try {
    const start = Date.now();
    if (cause === "overrun") elapsed.mockReturnValueOnce(start).mockReturnValue(start + 100_000);
    const run = testClock.run(clock, () => runTests(copy, commands(`${base} args`), "full", "", { timeoutMs: 5000 }));
    if (cause === "heartbeat") clock.holes++;
    expect((await run).state).toBe("passed"); expect(clock.discard).toHaveBeenCalledOnce();
  } finally { elapsed.mockRestore(); }
});
it("does not mistake an exited or zombie-only process group for a cleanup failure", async () => {
  const kill = process.kill.bind(process);
  const calls: string[] = [];
  vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid < 0) {
      // macOS can retain a zombie group after a successful runner exits.
      if (signal === 0) return true;
      calls.push(String(signal));
      throw Object.assign(new Error("gone group"), { code: "EPERM" });
    }
    return kill(pid, signal);
  });
  expect((await runTests(copy, commands(`${base} args`), "full", "")).state).toBe("passed");
  expect(calls).toEqual([]); // No live member in ps: never send a signal.
});
it("keeps a real permission error when a live process group cannot be stopped", async () => {
  const kill = process.kill.bind(process);
  const script = join(copy, "denied.mjs");
  await writeFile(script, `import { writeFileSync } from 'node:fs'; writeFileSync('ready-denied', JSON.stringify({pid:process.pid})); setInterval(() => {}, 60000);`);
  const pending = runTests(copy, commands(`${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`), "full", "", { timeoutMs: 500 });
  const rejected = expect(pending).rejects.toThrow("Unable to stop test process group.");
  const group = await ready("denied");
  const spy = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid === -group.pid && signal === "SIGTERM") throw Object.assign(new Error("permission denied"), { code: "EPERM" });
    return kill(pid, signal);
  });
  try { await rejected; }
  finally { spy.mockRestore(); try { kill(-group.pid, "SIGKILL"); } catch { /* Already stopped. */ } }
});
it("a deadline is failed even when a TERM handler exits zero", async () => {
  const script = join(copy, "cooperative.mjs");
  await writeFile(script, `process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 60000);`);
  const result = await runTests(copy, commands(`${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`), "full", "", { timeoutMs: 300 });
  expect(result).toMatchObject({ state: "failed", reason: "the tests never finished" });
});

async function ready(id: string): Promise<{ pid: number; worker?: number }> {
  let data: { pid: number; worker?: number } | undefined;
  await vi.waitFor(async () => { data = JSON.parse(await readFile(join(copy, "ready-" + id), "utf8")); });
  return data!;
}

async function expectDead(pid: number): Promise<void> {
  await vi.waitFor(async () => {
    const result = await promisify(execFile)("ps", ["-o", "stat=", "-p", String(pid)]).catch(() => ({ stdout: "" }));
    // A killed orphan may briefly remain as a zombie until the OS reaps it.
    expect(result.stdout.trim() === "" || result.stdout.trim().startsWith("Z")).toBe(true);
  });
}

it("kills stubborn leaders and descendants after five seconds, on deadline, cancellation and global stop", async () => {
  const controller = new AbortController();
  const timeout = runTests(copy, commands(`${base} tree deadline`), "full", "", { timeoutMs: 600 });
  const cancel = expect(runTests(copy, commands(`${base} tree cancel`), "full", "", { signal: controller.signal }))
    .rejects.toMatchObject({ name: "AbortError" });
  const [deadlineGroup, cancelGroup] = await Promise.all([ready("deadline"), ready("cancel")]);
  for (const group of [deadlineGroup, cancelGroup]) {
    const { stdout } = await promisify(execFile)("ps", ["-o", "pgid=", "-p", String(group.pid)]);
    expect(Number(stdout)).toBe(group.pid);
  }
  const started = performance.now();
  controller.abort();
  await cancel;
  const result = await timeout;
  expect(result).toMatchObject({ state: "failed", reason: "the tests never finished" });
  expect(performance.now() - started).toBeGreaterThanOrEqual(4900);
  for (const id of ["deadline", "cancel"]) {
    expect(await readFile(join(copy, "leader-term-" + id), "utf8")).toBe("SIGTERM");
    expect(await readFile(join(copy, "term-" + id), "utf8")).toBe("SIGTERM");
  }
  await Promise.all([deadlineGroup, cancelGroup].flatMap(group => [expectDead(group.pid), expectDead(group.worker!)]));

  const first = expect(runTests(copy, commands(`${base} stubborn stop-one`), "full", "")).rejects.toMatchObject({ name: "AbortError" });
  const second = expect(runTests(copy, commands(`${base} tree stop-two`), "full", "")).rejects.toMatchObject({ name: "AbortError" });
  const [one, two] = await Promise.all([ready("stop-one"), ready("stop-two")]);
  const stopping = stopRunningTests();
  await Promise.all([stopping, stopRunningTests(), first, second]);
  expect(await readFile(join(copy, "term-stop-one"), "utf8")).toBe("SIGTERM");
  await Promise.all([expectDead(one.pid), expectDead(two.pid), expectDead(two.worker!)]);
  // Explicit stop cancels active calls, not the runner's ability to start later calls.
  expect((await runTests(copy, commands(`${base} args`), "full", "")).state).toBe("passed");
}, 15_000);
