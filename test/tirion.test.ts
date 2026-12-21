import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ModelRequest } from "@future-agi/omega-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionLostError, createTirionBrain, deleteTirionSessions, installTirionShutdown, PlanLimitError, TirionRunError,
  type PreparedTirionRun } from "../src/brains/tirion.ts";
import { bugAnswerSchema } from "../src/agents/breaker.ts";
import { writerSchema } from "../src/agents/writer.ts";
import type { LogInput } from "../src/log.ts";

let night: string, copy: string, command: string;
let events: LogInput[];
const request: ModelRequest = {
  agent: { id: "breaker", name: "Breaker", model: "everyday", instructions: "Suggest a bug" },
  messages: [{ role: "user", content: "old" }, { role: "user", content: [{ type: "text", text: "hunt:file" }] }],
  modalities: ["text"], tools: [],
};
function setup(prompt: string, patch?: Partial<PreparedTirionRun>) {
  const plan = { copy, prompt, model: "gpt-6.1-terra", providerProfile: "chatgpt", timeoutSeconds: 30,
    log: { async append(event: LogInput) { events.push(event); } }, ...patch };
  const prepare = vi.fn((_instructions: string, _item: string) => plan);
  return { brain: createTirionBrain("everyday", prepare, command), prepare };
}

beforeEach(async () => {
  night = await realpath(await mkdtemp(join(tmpdir(), "nightproof-tirion-")));
  copy = join(night, "copies", "copy with spaces");
  await mkdir(copy, { recursive: true });
  command = join(night, "fake tirion.mjs");
  await copyFile(new URL("./fixtures/fake-tirion.mjs", import.meta.url), command);
  await copyFile(new URL("./fixtures/schema.mjs", import.meta.url), join(night, "schema.mjs"));
  await chmod(command, 0o700);
  events = [];
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(night, { recursive: true, force: true });
});

it("runs the prepared prompt through Omega in the copy, with per-night sessions and turn usage", async () => {
  const prompt = "usage_limit_reached\n$(not a shell command) 🌙";
  const { brain, prepare } = setup(prompt, { outputSchema: { type: "object" } });
  expect(brain).toMatchObject({ id: "everyday", supports: ["text"] });
  expect(await brain.generate(request)).toEqual({ content: prompt,
    usage: { inputTokens: 23, outputTokens: 5, reasoningTokens: 2, totalTokens: 30, cacheReadInputTokens: 8 } });
  expect(prepare).toHaveBeenCalledWith("Suggest a bug", "hunt:file");
  expect(JSON.parse(await readFile(join(copy, "invocation.json"), "utf8"))).toMatchObject({ prompt, args: [
    "--cd", copy, "--prompt", "-", "--access", "workspace", "--prompt-permission-mode", "fail-on-ask", "--shell-sandbox",
    "required", "--no-subagents", "--no-memory-auto-save", "--session-storage-dir", join(night, "tirion-sessions"),
    "--timeout", "30", "--format", "result-json", "--build-provider-profile", "chatgpt", "--build-base-model", "gpt-6.1-terra",
    "--reasoning-effort", "low", "--output-schema", '{"type":"object"}',
  ] });
  expect(events).toMatchObject([{ event: "tirion.session", agent: "breaker", workItem: "hunt:file", data: { sessionId: "sess_fake" } }]);
});

it("checks the real Breaker and Writer schemas and reports nested schema errors without leaking tokens", async () => {
  for (const outputSchema of [bugAnswerSchema, writerSchema]) expect(await setup("ok", { outputSchema }).brain.generate(request)).toMatchObject({ content: "ok" });
  vi.stubEnv("GH_TOKEN", "schema-secret");
  const outputSchema = { type: "object", properties: { rows: { type: "array", items: { anyOf: [{ "schema-secret": true }] } } } };
  const failure = setup("ok", { outputSchema }).brain.generate(request);
  await expect(failure).rejects.toThrow("exit 2): Unsupported schema keyword: [REDACTED]");
  expect(events.at(-1)?.message).toContain("Unsupported schema keyword: [REDACTED]");
});
it("isolates tokens for both model commands and session cleanup, while preserving ordinary settings", async () => {
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar");
  vi.stubEnv("GH_TOKEN", "synthetic-gh");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github");
  vi.stubEnv("NIGHTPROOF_ENV_TEST", "ordinary-setting");
  await writeFile(command, `#!/usr/bin/env node
    import { writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const absent = ['SONAR_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'].every(name => !Object.hasOwn(process.env, name));
    const evidence = JSON.stringify({ absent, ordinary: process.env.NIGHTPROOF_ENV_TEST });
    if (process.argv[2] === 'sessions') writeFileSync(join(process.env.TIRION_SESSION_STORAGE_DIR, 'environment.json'), evidence);
    else {
      process.stdin.resume();
      process.stdin.on('end', () => {
        writeFileSync('environment.json', evidence);
        console.log(JSON.stringify({ outcome: { status: 'completed' }, final_text: 'done' }));
      });
    }
  `);
  expect(await setup("test").brain.generate(request)).toMatchObject({ content: "done" });
  expect(JSON.parse(await readFile(join(copy, "environment.json"), "utf8"))).toEqual({ absent: true, ordinary: "ordinary-setting" });
  await deleteTirionSessions(night, ["sess_fake"], command);
  expect(JSON.parse(await readFile(join(night, "tirion-sessions", "environment.json"), "utf8"))).toEqual({ absent: true, ordinary: "ordinary-setting" });
});

it.each([
  ["limit resets at 2027-01-01T15:30:00Z", new Date("2027-01-01T15:30:00Z")],
  ['limit {"resets_at":1798817400}', new Date(1798817400000)],
  ["limit", undefined],
  ["limit resets in 12fortnights", undefined],
  ["limit resets in 1h2m", undefined],
])("reports plan limit: %s", async (prompt, resetAt) => {
  const error = await setup(prompt).brain.generate(request).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(PlanLimitError);
  expect(error).toHaveProperty("resetAt", resetAt);
  expect(events.at(-1)?.message).toContain("usage_limit_reached");
});

it.each([
  ["1h 2m", 3720000],
  ["1 day 2 hours 3 minutes 4 seconds", 93784000],
  ["2 D 0 HOURS 5 m 6 S", 173106000],
  ["0 seconds", 0],
  ["1h not a duration 99m", 3600000],
])("uses a relative reset when the provider gives a wait: %s", async (wait, delay) => {
  const start = Date.now();
  const error = await setup(`limit resets in ${wait}`).brain.generate(request).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(PlanLimitError);
  const time = (error as PlanLimitError).resetAt!.getTime();
  expect(time).toBeGreaterThanOrEqual(start + delay);
  expect(time).toBeLessThanOrEqual(Date.now() + delay);
});

it("saves up to the last 4,000 diagnostic characters and names the redacted file on failure", async () => {
  vi.stubEnv("GH_TOKEN", "synthetic-secret");
  await writeFile(command, `#!/usr/bin/env node
    import { text } from 'node:stream/consumers';
    const prompt = await text(process.stdin);
    console.log(JSON.stringify({ final_text: 'private answer', outcome: { status: 'failed' } }));
    for (let n = 1; n <= 60; n++) console.error('diagnostic ' + n);
    console.error('synthetic-secret', prompt, 'private answer');
    console.error('PRIVATE_ENV=private value');
    console.error('debug:', JSON.stringify({ env: { NAME: 'private value' } }));
    console.error('debug: prompt: private input');
    console.error('debug: final_text: private output');
    process.exitCode = 2;
  `);
  await expect(setup("private prompt").brain.generate(request)).rejects.toThrow("exit 2");
  const event = events.at(-1)!;
  const { path } = event.data as { path: string };
  expect(path.startsWith(join(night, "tirion-failures") + "/")).toBe(true);
  expect(event.message).toContain(path);
  const lines = (await readFile(path, "utf8")).trim().split("\n");
  expect(lines.join("\n").length).toBeLessThanOrEqual(4000);
  expect(lines.join("\n")).not.toMatch(/private|synthetic-secret/);
  expect(lines).toContain("diagnostic 60");
  expect(lines.join("\n")).toContain("[REDACTED]");
});

it("distinguishes connection loss, malformed output, incomplete work and an abrupt death", async () => {
  await expect(setup("disconnect").brain.generate(request)).rejects.toBeInstanceOf(ConnectionLostError);
  for (const prompt of ["bad-json", "partial", "killed"]) {
    await expect(setup(prompt).brain.generate(request)).rejects.toBeInstanceOf(TirionRunError);
  }
  expect(events.filter(e => e.event === "tirion.session")).toHaveLength(4); // Even the killed process has a session in the log.
});

it.each(["ok", "sandbox"])("cleans only its synthetic workspace after %s, preserves diagnostics, and explains sandbox exhaustion", async prompt => {
  const home = join(night, "synthetic-home"); vi.stubEnv("TIRION_HOME", home);
  vi.stubEnv("NIGHTPROOF_FIXTURE_TIRION_HOME", home);
  copy = join(night, "copies", "writer-123-123456-Ab12CD"); await mkdir(copy);
  const run = setup(prompt).brain.generate(request);
  if (prompt === "sandbox") {
    await expect(run).rejects.toThrow("sandbox compiler failed (serialize.c)");
    const failure = events.find(e => e.event === "tirion.failed")!;
    const tail = await readFile((failure.data as { path: string }).path, "utf8");
    expect(tail).toHaveLength(4000);
    expect(tail).toContain("terminated by signal 6");
    expect(tail).toContain("serialize.c");
    expect(events.find(e => e.event === "tirion.sandbox.full")?.message).toBe("Tirion's sandbox has too many old workspaces");
  } else expect(await run).toMatchObject({ content: "ok" });
  expect(await readdir(join(home, "workspaces"))).toEqual([]);
  expect(JSON.parse(await readFile(join(home, "registry.json"), "utf8"))).toEqual([]);
});
it("honors Tirion's cancelled result, even when the parent did not request it", async () => {
  await expect(setup("cancel").brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
});

it("sends SIGTERM at the deadline and waits for the cancelled run", async () => {
  await expect(setup("hang", { timeoutSeconds: 1 }).brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
  expect(await readFile(join(copy, "signal"), "utf8")).toBe("SIGTERM");
});

it("logs a live session before stop, isolates its process group and prevents later launches", async () => {
  const { brain } = setup("hang");
  const result = expect(brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
  try {
    await vi.waitFor(() => expect(events).toHaveLength(1));
    const { pid, args } = JSON.parse(await readFile(join(copy, "invocation.json"), "utf8"));
    expect(args).not.toContain("--output-schema");
    expect(Number((await promisify(execFile)("ps", ["-o", "pgid=", "-p", String(pid)])).stdout)).toBe(pid);
  } finally { await brain.stop(); }
  await result;
  expect(await readFile(join(copy, "signal"), "utf8")).toBe("SIGTERM");
  await expect(brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
});

it("gives a stuck child five seconds to finish before killing it", async () => {
  const { brain } = setup("stubborn");
  const result = expect(brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
  try {
    await vi.waitFor(() => expect(events).toHaveLength(1));
    const started = performance.now();
    await brain.stop();
    await result;
    expect(performance.now() - started).toBeGreaterThanOrEqual(4950);
    expect(await readFile(join(copy, "signal"), "utf8")).toBe("SIGTERM");
    const { pid } = JSON.parse(await readFile(join(copy, "invocation.json"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { await brain.stop(); }
}, 10000);

it("does not start a prepared command after Omega aborts", async () => {
  const controller = new AbortController();
  const { prepare } = setup("hang");
  const brain = createTirionBrain("breaker", (instructions, item) => {
    controller.abort();
    return prepare(instructions, item);
  }, command);
  const req = { ...request, messages: [{ role: "user" as const, content: "hunt:file" }], signal: controller.signal };
  await expect(brain.generate(req)).rejects.toMatchObject({ name: "AbortError" });
  expect(events).toEqual([]);
});

it("rejects a missing item or invalid deadline and maps launch failures to run errors", async () => {
  const { brain, prepare } = setup("test", { timeoutSeconds: 0 });
  await expect(brain.generate({ ...request, messages: [] })).rejects.toThrow("Missing work item");
  await expect(brain.generate(request)).rejects.toThrow("time limit");
  const missing = createTirionBrain("breaker", () => ({ ...prepare("instructions", "item"), timeoutSeconds: 1 }), "/does-not-exist");
  await expect(missing.generate(request)).rejects.toBeInstanceOf(TirionRunError);
});

it("detaches the program's three signal handlers on normal shutdown", () => {
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  const before = signals.map(signal => process.listenerCount(signal));
  const dispose = installTirionShutdown([], { append: vi.fn() });
  try { expect(signals.map(signal => process.listenerCount(signal))).toEqual(before.map(n => n + 1)); }
  finally { dispose(); }
  expect(signals.map(signal => process.listenerCount(signal))).toEqual(before);
});

it("deletes only named sessions with the same per-night store", async () => {
  await deleteTirionSessions(night, [], "/does-not-exist");
  await expect(deleteTirionSessions(night, ["--all"], command)).rejects.toThrow("Invalid");
  await mkdir(join(night, "tirion-sessions"));
  await deleteTirionSessions(night, ["sess_one", "sess_two"], command);
  expect(JSON.parse(await readFile(join(night, "tirion-sessions", "deletion.json"), "utf8"))).toEqual([
    "sessions", "delete", "--yes", "sess_one", "sess_two",
  ]);
});

it("waits for target group escalation and pipe cleanup before exiting on all three shutdown signals", async () => {
  await Promise.all(([['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const).map(async ([signal, code]) => {
    const target = join(copy, signal);
    await mkdir(target);
    const script = join(target, "target.mjs");
    await writeFile(script, `import { spawn } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      process.on('SIGTERM', () => process.exit(0));
      const worker = spawn(process.execPath, ['-e', \`const { writeFileSync } = require('node:fs');
        process.on('SIGTERM', () => writeFileSync('worker-term', 'SIGTERM'));
        setInterval(() => {}, 60000); process.send('ready');\`], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      worker.on('message', () => writeFileSync('pids.json', JSON.stringify({ pid: process.pid, worker: worker.pid })));
    `);
    const program = `
      import { readFile } from 'node:fs/promises';
      import { setTimeout } from 'node:timers/promises';
      import { installTirionShutdown } from './src/brains/tirion.ts';
      import { runTests, stopRunningTests } from './src/tests/vitest.ts';
      const [copy, script] = process.argv.slice(1);
      const log = { async append(event) { process.send(event.event); } };
      installTirionShutdown([], log, stopRunningTests);
      const command = JSON.stringify(process.execPath) + ' ' + JSON.stringify(script);
      const pending = runTests(copy, { full: command }, 'full', '').catch(error => {
        if (error.name === 'AbortError') process.send('tests.cancelled');
        else throw error;
      });
      while (true) {
        try { await readFile(copy + '/pids.json'); break; } catch { await setTimeout(10); }
      }
      process.send('tests.ready');
      await pending;
    `;
    const parent = spawn(process.execPath, ["--input-type=module", "-e", program, target, script], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const closed = once(parent, "close");
    const messages: unknown[] = [];
    parent.on("message", value => messages.push(value));
    let pids: { pid: number; worker: number } | undefined;
    try {
      expect(await Promise.race([once(parent, "message"), closed])).toEqual(["tests.ready", undefined]);
      pids = JSON.parse(await readFile(join(target, "pids.json"), "utf8"));
      const started = performance.now();
      parent.kill(signal);
      expect(await closed).toEqual([code, null]);
      expect(performance.now() - started).toBeGreaterThanOrEqual(4900);
      expect(messages).toContain("shutdown");
      expect(messages).toContain("tests.cancelled");
      expect(await readFile(join(target, "worker-term"), "utf8")).toBe("SIGTERM");
      for (const pid of [pids!.pid, pids!.worker]) {
        await vi.waitFor(async () => {
          const result = await promisify(execFile)("ps", ["-o", "stat=", "-p", String(pid)]).catch(() => ({ stdout: "" }));
          expect(result.stdout.trim() === "" || result.stdout.trim().startsWith("Z")).toBe(true);
        });
      }
    } finally {
      parent.kill("SIGKILL");
      if (pids) { try { process.kill(-pids.pid, "SIGKILL"); } catch { /* Already reaped. */ } }
    }
  }));
}, 12_000);

it.each([['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const)("turns %s into a graceful program shutdown", async (signal, code) => {
  // Exercise real signal handlers in a disposable program, never in Vitest's worker.
  const program = `
    import { createTirionBrain, installTirionShutdown } from './src/brains/tirion.ts';
    const [copy, command] = process.argv.slice(1);
    const log = { async append(event) { process.send(event.event); } };
    const brain = createTirionBrain('everyday', () => ({ copy, prompt:'hang', model:'terra', providerProfile:'chatgpt', timeoutSeconds:10, log }), command);
    installTirionShutdown([brain], log);
    await brain.generate(${JSON.stringify(request)}).catch(() => {});
  `;
  const parent = spawn(process.execPath, ["--input-type=module", "-e", program, copy, command], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const closed = once(parent, "close");
  try {
    expect(await Promise.race([once(parent, "message"), closed])).toEqual(["tirion.session", undefined]);
    const next = once(parent, "message");
    parent.kill(signal);
    expect(await Promise.race([next, closed])).toEqual(["shutdown", undefined]);
    expect(await closed).toEqual([code, null]);
    expect(await readFile(join(copy, "signal"), "utf8")).toBe("SIGTERM");
  } finally { parent.kill(); }
});
