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
import { claudeTirion } from "./claude-fixture.ts";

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
  vi.useRealTimers();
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

const valid = '{"kind":"test","reason":"Checks the price","quote":""}';
const askedAgain = () => events.filter(e => e.event === "tirion.ask-again").map(e => e.message);
// The refusal is remembered for the whole process, so each test uses its own model name.
const claude = (model: string, patch?: Partial<PreparedTirionRun>) =>
  setup("Write a test", { providerProfile: "claude-plan", model, outputSchema: writerSchema, ...patch }).brain;

it.each(["result", "stderr"])("moves the schema into the prompt when Tirion refuses the flag on its %s, and remembers it per profile and model", async refuseOn => {
  const calls = await claudeTirion(command, Array.from({ length: 4 }, () => ({ answer: valid })), refuseOn);
  const model = `remembered-${refuseOn}`;
  expect(await claude(model).generate(request)).toMatchObject({ content: valid });
  expect(await claude(model).generate(request)).toMatchObject({ content: valid });
  expect((await calls()).map(c => c.schema)).toEqual([true, false, false]);
  const [refused, first] = await calls();
  expect(refused.prompt).toBe("Write a test");
  expect(first.prompt.startsWith("Write a test\n")).toBe(true);
  expect(first.prompt).toContain("exactly one JSON object");
  expect(first.prompt.endsWith(JSON.stringify(writerSchema))).toBe(true);
  expect(first.args).toEqual(refused.args.slice(0, refused.args.indexOf("--output-schema")));
  await claude(`${model}-other`).generate(request);
  await claude(model, { providerProfile: "claude-plan-work" }).generate(request);
  expect((await calls()).slice(3).map(c => c.schema)).toEqual([true, false, true, false]);
  expect(events.filter(e => e.event === "tirion.failed")).toEqual([]);
});

it("asks again after one extra bracket, keeps Writer's file and counts the usage of both answers", async () => {
  const calls = await claudeTirion(command, [{ answer: valid + "}", file: "price.nightproof.test.ts" }, { answer: "```json\n" + valid + "\n```" }]);
  expect(await claude("extra-bracket").generate(request)).toEqual({ content: valid,
    usage: { inputTokens: 20, outputTokens: 6, reasoningTokens: 2, cacheReadInputTokens: undefined, totalTokens: 28 } });
  const [, , again] = await calls();
  expect(again.prompt).toMatch(/Problem: The answer was not valid JSON: Unexpected .*position \d+/);
  expect(again.prompt).toContain(JSON.stringify(valid + "}"));
  expect(again.prompt).toContain("Keep it as it is: do not edit files");
  expect(await readFile(join(copy, "price.nightproof.test.ts"), "utf8")).toBe("written once");
  expect(askedAgain()).toEqual(["Breaker's answer was not valid JSON; asking again (1 of 2)."]);
});

it("asks at most twice more, then hands over the last answer for the agent to refuse", async () => {
  const calls = await claudeTirion(command, [{ answer: "No JSON" }, { answer: '{"kind":"test"}' }, { answer: valid + "]" }, { answer: valid }]);
  expect(await claude("gives-up").generate(request)).toMatchObject({ content: valid + "]", usage: { inputTokens: 30, totalTokens: 42 } });
  expect(await calls()).toHaveLength(4);
  expect(askedAgain()).toEqual(["Breaker's answer was not valid JSON; asking again (1 of 2).", "Breaker's answer did not match the schema; asking again (2 of 2)."]);
});

it("stops an extra ask like any other run and starts no more", async () => {
  const calls = await claudeTirion(command, [{ answer: "No JSON" }, { hang: true }, { answer: valid }]);
  const brain = claude("stopped");
  const result = expect(brain.generate(request)).rejects.toMatchObject({ name: "AbortError" });
  try { await vi.waitFor(() => readFile(join(copy, "hanging")), { timeout: 5000 }); }
  finally { await brain.stop(); }
  await result;
  expect(await readFile(join(copy, "signal"), "utf8")).toBe("SIGTERM");
  expect(await calls()).toHaveLength(3);
});

it("starts no extra ask when Omega cancels between two answers", async () => {
  const calls = await claudeTirion(command, [{ answer: "No JSON" }, { answer: valid }]), controller = new AbortController();
  const brain = claude("cancelled", { log: { async append(event: LogInput) { if (event.event === "tirion.ask-again") controller.abort(); } } });
  await expect(brain.generate({ ...request, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(await calls()).toHaveLength(2);
});

it("gives all asks of a job one time limit", async () => {
  const calls = await claudeTirion(command, [{ answer: "No JSON", delay: 1100 }, { hang: true }]), started = performance.now();
  await expect(claude("deadline", { timeoutSeconds: 3 }).generate(request)).rejects.toMatchObject({ name: "AbortError" });
  expect(performance.now() - started).toBeLessThan(3900);
  const limits = (await calls()).map(c => Number(c.args[c.args.indexOf("--timeout") + 1]));
  expect(limits[0]).toBe(3);
  expect(limits[2]).toBeLessThan(3);
});

it.each([
  "You've hit your session limit", "You’ve hit your usage limit", "You've hit your limit", "Claude usage limit reached",
  "Your Claude plan's limit is reached · try again once it resets", "claude-plan is out of quota", "the stated reset (7:30pm) has passed",
])("recognises a Claude plan limit in the error or on stderr: %s", async message => {
  await claudeTirion(command, [{ failed: true, error: message }, { failed: true, error: { type: "error", message } }, { failed: true, stderr: `error: ${message}` }]);
  for (let i = 0; i < 3; i++) {
    const error = await claude("limit").generate(request).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(PlanLimitError);
    expect(error).toHaveProperty("resetAt", undefined);
  }
});

it("defers on a limit during an extra ask, without another ask", async () => {
  const calls = await claudeTirion(command, [{ answer: "No JSON" }, { failed: true, error: "You've hit your session limit" }, { answer: valid }]);
  await expect(claude("limit-later").generate(request)).rejects.toBeInstanceOf(PlanLimitError);
  expect(await calls()).toHaveLength(3);
});

it("never takes a model's own words for a plan limit", async () => {
  const words = "You've hit your usage limit · resets 7:30pm", answer = JSON.stringify({ kind: "test", reason: words, quote: "" });
  await claudeTirion(command, [{ answer }, { failed: true, answer: words, error: "The tool failed", stderr: `tool: shell · grep "${words}" src\n${words}` }]);
  const brain = claude("mention");
  expect(await brain.generate(request)).toMatchObject({ content: answer });
  const error = await brain.generate(request).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(TirionRunError);
  expect((error as Error).message).toContain("The tool failed");
});

it.each([
  // It is 13:00 UTC, 18:30 in Kolkata and 08:00 in New York.
  [{ resetsAtMs: 1798817400000 }, "2027-01-01T15:30:00Z"],
  [{ resetsAt: 1798817400 }, "2027-01-01T15:30:00Z"],
  [{ resetsAt: 1798817400000 }, "2027-01-01T15:30:00Z"],
  [{ resetsAt: "2027-01-01T15:30:00Z" }, "2027-01-01T15:30:00Z"],
  [{ resetsAt: null, resetsAtMs: 1798817400000 }, "2027-01-01T15:30:00Z"],
  ["resets 7:30pm (Asia/Kolkata)", "2026-12-23T14:00:00Z"],
  ["resets 6:30pm (Asia/Kolkata)", "2026-12-23T13:00:00Z"],
  ["resets 6:29pm (Asia/Kolkata)", "2026-12-24T12:59:00Z"],
  ["resets at 12am (America/New_York)", "2026-12-24T05:00:00Z"],
  ["resets 12pm (America/New_York)", "2026-12-23T17:00:00Z"],
  ["it resets in 3d 1h", "2026-12-26T14:00:40Z"],
  ["resets 7pm (Nowhere/Land)", undefined],
  ["resets 19pm", undefined],
  ["resets soon", undefined],
])("reads the reset time from %j", async (reset, expected) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T13:00:40Z") });
  const message = "You've hit your session limit";
  await claudeTirion(command, [{ failed: true, error: typeof reset === "string" ? `${message} · ${reset}` : { message, ...reset } }]);
  const error = await claude("reset").generate(request).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(PlanLimitError);
  expect(error).toHaveProperty("resetAt", expected && new Date(expected));
});

it.each([[12, 23], [20, 24]])("reads an hour without a zone as local time: at %i:00", async (hour, day) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, hour) });
  await claudeTirion(command, [{ failed: true, error: "Claude usage limit reached, resets at 7pm." }]);
  await expect(claude("local").generate(request)).rejects.toHaveProperty("resetAt", new Date(2026, 11, day, 19));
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
