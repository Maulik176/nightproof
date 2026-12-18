import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { main, parseHuntArgs, runCli } from "../src/cli.ts";
import { loadConfig } from "../src/config.ts";
import { sweepCopies } from "../src/copies.ts";
import { hunt } from "../src/flows/hunt.ts";
import { openLog } from "../src/log.ts";
import { openMemory } from "../src/memory.ts";

vi.mock("../src/config.ts", () => ({ loadConfig: vi.fn() }));
vi.mock("../src/copies.ts", () => ({ sweepCopies: vi.fn() }));
vi.mock("../src/flows/hunt.ts", () => ({ hunt: vi.fn() }));
vi.mock("../src/log.ts", () => ({ openLog: vi.fn() }));
vi.mock("../src/memory.ts", () => ({ openMemory: vi.fn() }));
const log = { append: vi.fn(async () => {}), close: vi.fn(async () => {}), flush: vi.fn(async () => {}), error: undefined };
const memory = { recallBreaker: vi.fn(async () => []), rememberBreaker: vi.fn(async () => {}), close: vi.fn() };
let oldCode: typeof process.exitCode;
beforeEach(() => {
  vi.clearAllMocks();
  oldCode = process.exitCode;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(loadConfig).mockResolvedValue({ target: { folder: "/fake-target", repository: "owner/repo" }, bugsPerFile: 15 } as Awaited<ReturnType<typeof loadConfig>>);
  vi.mocked(sweepCopies).mockResolvedValue(2);
  vi.mocked(openLog).mockResolvedValue(log);
  vi.mocked(openMemory).mockResolvedValue(memory);
  vi.mocked(hunt).mockResolvedValue({ file: "price.js", bugs: [], skipped: false, baseline: { state: "passed", ms: 1, output: "" }, results: [
    { bugId: "a", state: "gap", ms: 1, output: "" }, { bugId: "b", state: "caught", ms: 1, output: "" },
    { bugId: "c", state: "unusable", ms: 1, output: "" },
  ] });
});
afterEach(() => { process.exitCode = oldCode; vi.restoreAllMocks(); });
it("accepts the requested command and defaults the count to configuration", async () => {
  expect(parseHuntArgs(["hunt", "src/a.ts", "--bugs", "15"])).toEqual({ file: "src/a.ts", count: 15 });
  await runCli(["hunt", "price.js"]);
  expect(hunt).toHaveBeenCalledWith(expect.objectContaining({ file: "price.js", count: 15, round: 1, memory, log }));
  expect(sweepCopies).toHaveBeenCalledWith("/fake-target", expect.stringContaining(resolve("runs")));
  expect(openMemory).toHaveBeenCalledWith(undefined, log);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining("1 caught, 1 gaps, 1 unusable"));
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
});
it("uses an explicit count and reports a failing baseline as skipped", async () => {
  vi.mocked(hunt).mockResolvedValue({ file: "a", bugs: [], results: [], skipped: true, reason: "tests already fail", baseline: { state: "failed", ms: 1, output: "failure" } });
  await runCli(["hunt", "a", "--bugs", "2"]);
  expect(hunt).toHaveBeenCalledWith(expect.objectContaining({ count: 2 }));
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Skipped a: tests already fail"));
});
it.each([[], ["other", "a"], ["hunt"], ["hunt", "--bugs"], ["hunt", "a", "--bugs"], ["hunt", "a", "--other", "1"],
  ...["0", "-1", "1.5", "NaN", "9007199254740992"].map(value => ["hunt", "a", "--bugs", value]),
  ["hunt", "a", "--bugs", "2", "extra"],
].map(args => [args]))("rejects invalid arguments %j", args => { expect(() => parseHuntArgs(args)).toThrow("Usage"); });
it("closes resources on workflow and memory-open failures without exposing diagnostics", async () => {
  vi.mocked(hunt).mockRejectedValueOnce(new Error("private diagnostic"));
  await main(["hunt", "a"]);
  expect(process.exitCode).toBe(1);
  expect(console.error).toHaveBeenCalledWith(expect.not.stringContaining("private diagnostic"));
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
  vi.mocked(openMemory).mockRejectedValueOnce(new Error("database unavailable"));
  await expect(runCli(["hunt", "a"])).rejects.toThrow("database unavailable");
  expect(log.close).toHaveBeenCalledTimes(2);
});
it("main accepts its default argv and does not mark successful work failed", async () => {
  const argv = process.argv;
  process.argv = [argv[0], "src/cli.ts", "hunt", "a"];
  try { await main(); } finally { process.argv = argv; }
  expect(process.exitCode).toBe(oldCode);
});
it("commits the explicit own-target configuration without secrets and keeps night logs trackable", async () => {
  const config = JSON.parse(await readFile("nightproof.config.json", "utf8"));
  expect(config).toMatchObject({ target: { folder: "../nightproof-hono", repository: "Maulik176/nightproof-hono" },
    closingTime: "06:30", bugsPerFile: 15, maxRounds: 3, tirionTimeoutSeconds: 600,
    models: { everyday: "gpt-6.1-terra", stronger: "gpt-6.2-astra", providerProfile: "chatgpt" },
    sonarqube: { projectKey: "Maulik176_nightproof-hono", organisation: "maulik176", url: "https://sonarcloud.io" },
  });
  const ignored = await readFile(".gitignore", "utf8");
  expect(ignored).toContain("runs/memory.sqlite*");
  expect(ignored).toContain("runs/*/tirion-sessions/");
  expect(ignored.split("\n")).not.toContain("runs/");
});
