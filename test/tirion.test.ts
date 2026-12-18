import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ModelRequest } from "@future-agi/omega-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionLostError, createTirionBrain, deleteTirionSessions, installTirionShutdown, PlanLimitError, TirionRunError,
  type PreparedTirionRun } from "../src/brains/tirion.ts";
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
  await chmod(command, 0o700);
  events = [];
});
afterEach(() => rm(night, { recursive: true, force: true }));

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

it("distinguishes connection loss, malformed output, incomplete work and an abrupt death", async () => {
  await expect(setup("disconnect").brain.generate(request)).rejects.toBeInstanceOf(ConnectionLostError);
  for (const prompt of ["bad-json", "partial", "killed"]) {
    await expect(setup(prompt).brain.generate(request)).rejects.toBeInstanceOf(TirionRunError);
  }
  expect(events).toHaveLength(4); // Even the killed process has a session in the log.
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
