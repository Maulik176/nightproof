import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { localDateName, main, parseHuntArgs, runCli } from "../src/cli.ts";
import { loadConfig, projectStateRoot } from "../src/config.ts";
import { carryGaps } from "../src/night.ts";
import { watchDirectory, watchNight } from "../src/watch.ts";
vi.mock("../src/watch.ts", () => ({ watchDirectory: vi.fn(async () => "/read-only-night"), watchNight: vi.fn() }));
import { readGaps, saveGaps, type Gap } from "../src/sonar/gap-report.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";
vi.mock("../src/night.ts", async original => ({ ...await original<typeof import("../src/night.ts")>(), carryGaps: vi.fn() }));
import { report } from "../src/agents/reporter.ts";
import { checkProject } from "../src/check.ts";
import { initProject } from "../src/init.ts";
vi.mock("../src/init.ts", () => ({ initProject: vi.fn() }));
vi.mock("../src/check.ts", () => ({ checkProject: vi.fn() }));
vi.mock("../src/agents/reporter.ts", () => ({ report: vi.fn() }));
import { sweepCopies } from "../src/copies.ts";
import { close } from "../src/flows/close.ts";
import { hunt } from "../src/flows/hunt.ts";
import { publish } from "../src/flows/publish.ts";
import { openLog, type LogInput } from "../src/log.ts";
import { openMemory } from "../src/memory.ts";
import { SonarError } from "../src/sonar/client.ts";
import { rankFiles } from "../src/sonar/rank.ts";
import { scanMain } from "../src/sonar/scan.ts";
import { openIssues } from "../src/sonar/next-gap.ts";
import { startShift, status } from "../src/shift.ts";
vi.mock("../src/shift.ts", () => ({ startShift: vi.fn(), status: vi.fn() }));
vi.mock("../src/sonar/rank.ts", () => ({ rankFiles: vi.fn() }));
vi.mock("../src/sonar/scan.ts", () => ({ scanMain: vi.fn() }));
vi.mock("../src/sonar/next-gap.ts", () => ({ openIssues: vi.fn() }));

vi.mock("../src/config.ts", async original => ({ ...await original<typeof import("../src/config.ts")>(), loadConfig: vi.fn() }));
vi.mock("../src/copies.ts", () => ({ sweepCopies: vi.fn() }));
vi.mock("../src/flows/close.ts", () => ({ close: vi.fn() }));
vi.mock("../src/flows/publish.ts", async importOriginal => ({ ...await importOriginal<typeof import("../src/flows/publish.ts")>(), publish: vi.fn() }));
vi.mock("../src/flows/hunt.ts", () => ({ hunt: vi.fn() }));
vi.mock("../src/log.ts", () => ({ openLog: vi.fn() }));
vi.mock("../src/memory.ts", () => ({ openMemory: vi.fn() }));
const log = { append: vi.fn(async (_event: LogInput) => {}), close: vi.fn(async () => {}), flush: vi.fn(async () => {}), error: undefined };
const memory = { rememberLesson: vi.fn(async () => {}), recallLessons: vi.fn(async () => []), recallWriter: vi.fn(), rememberWriter: vi.fn(), recallBreaker: vi.fn(async () => []), rememberBreaker: vi.fn(async () => {}), close: vi.fn() };
let oldCode: typeof process.exitCode;
beforeEach(() => {
  vi.clearAllMocks();
  oldCode = process.exitCode;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(loadConfig).mockResolvedValue({ target: { folder: "/fake-target", repository: "owner/repo" }, bugsPerFile: 15,
    sonarqube: { projectKey: "fixture", organisation: "example", url: "https://sonar.invalid" } } as Awaited<ReturnType<typeof loadConfig>>);
  vi.mocked(sweepCopies).mockResolvedValue(2);
  vi.mocked(openLog).mockResolvedValue(log);
  vi.mocked(openMemory).mockResolvedValue(memory);
  vi.mocked(hunt).mockResolvedValue({ file: "price.js", bugs: [], skipped: false, baseline: { state: "passed", ms: 1, output: "" }, results: [
    { bugId: "a", state: "gap", ms: 1, output: "" }, { bugId: "b", state: "caught", ms: 1, output: "" },
    { bugId: "c", state: "unusable", ms: 1, output: "" },
  ] });
  vi.mocked(rankFiles).mockResolvedValue([{ file: "src/a.ts", ncloc: 40, complexity: 8, uncovered: 12, hotspots: 2, score: 70, changed: true },
    { file: "src/b.ts", ncloc: 20, complexity: 2, uncovered: 5, hotspots: 0, score: 7, changed: false }]);
  vi.mocked(scanMain).mockResolvedValue([]);
  vi.mocked(openIssues).mockResolvedValue([{ key: "issue-a", component: "fixture:src/a.ts", severity: "CRITICAL", line: 3, message: "Customer overcharged [gap-abc]" }]);
});
afterEach(() => { process.exitCode = oldCode; vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });
it("starts a shift on battery without an AC admission check", async () => {
  await main(["start", "--night", "battery"]);
  expect(console.error).not.toHaveBeenCalled();
  expect(startShift).toHaveBeenCalledOnce();
});
it("starts a named shift and reads status without starting another", async () => {
  await runCli(["start", "--until", "08:30", "--night", "night-1", "--files", "a,b"]);
  expect(startShift).toHaveBeenCalledWith(expect.anything(), resolve("runs/night-1"), "08:30", ["a", "b"]);
  await runCli(["status"]); expect(status).toHaveBeenCalledWith(resolve("runs"));
  for (const args of [["--night", ".."], ["--oops", "1"], ["--files", "a,"], ["--night", "a", "--night", "b"]]) await expect(runCli(["start", ...args])).rejects.toThrow("Usage");
});
it("watches without loading accounts, opening logs or starting a shift, and forwards explicit settings", async () => {
  vi.mocked(watchNight).mockImplementationOnce(async (directory, night) => {
    expect(night).toBe("demo"); expect(await directory()).toBe("/read-only-night");
  });
  await runCli(["watch", "--night", "demo"]);
  expect(watchDirectory).toHaveBeenCalledWith(resolve("runs"), "demo", true);
  expect(loadConfig).not.toHaveBeenCalled(); expect(openLog).not.toHaveBeenCalled();
  expect(startShift).not.toHaveBeenCalled(); expect(openMemory).not.toHaveBeenCalled();
  await runCli(["watch"]); expect(watchNight).toHaveBeenLastCalledWith(expect.any(Function), localDateName());
  vi.mocked(watchNight).mockImplementationOnce(async directory => { await directory(); });
  await runCli(["watch", "--night", "demo", "--config", "selected.json"]);
  expect(watchDirectory).toHaveBeenLastCalledWith(expect.stringContaining(".nightproof"), "demo", false);
  expect(loadConfig).toHaveBeenLastCalledWith("selected.json");
  for (const args of [["--night"], ["--night", ".."], ["--night", "../elsewhere"], ["--other", "a"], ["--night", "a", "--night", "b"]]) {
    await expect(runCli(["watch", ...args])).rejects.toThrow("Usage");
  }
});
it("regenerates locally unless asked to publish and forwards the separate output folder", async () => {
  await runCli(["report", "--night", "old", "--output", "preview"]);
  expect(report).toHaveBeenCalledWith(resolve("runs/old"), expect.objectContaining({ output: resolve("preview"), publish: false }));
  await runCli(["report", "--night", "old", "--publish"]);
  expect(report).toHaveBeenLastCalledWith(resolve("runs/old"), expect.objectContaining({ publish: true }));
  for (const args of [["--output"], ["--publish", "--publish"], ["--output", "--publish"], ["--unknown"]]) {
    await expect(runCli(["report", "--night", "old", ...args])).rejects.toThrow("Usage");
  }
});

it("initializes outside the target and prints the shared check result", async () => {
  vi.mocked(initProject).mockResolvedValue({ path: "/settings.json", check: { ok: true, problems: [], proof: { tests: true, coverage: true, mutation: true }, ready: { tirion: true, github: true, sonarqube: true } } });
  await runCli(["init", "--target", "/project", "--config", "/settings.json"]);
  expect(initProject).toHaveBeenCalledWith("/project", "/settings.json");
  expect(console.log).toHaveBeenCalledWith("Wrote /settings.json.");
  expect(openLog).not.toHaveBeenCalled();
  for (const args of [["init"], ["init", "--target"], ["init", "--other", "a"], ["init", "--target", "a", "extra"]]) await expect(runCli(args)).rejects.toThrow("Usage");
});
it("checks a selected project and prints one actionable sentence per problem", async () => {
  vi.mocked(checkProject).mockResolvedValue({ ok: false, problems: ["Clean tests failed; fix the tests."],
    proof: { tests: false, coverage: false, mutation: false }, ready: { tirion: true, github: false, sonarqube: false } });
  await runCli(["check", "--config", "sample.json"]);
  expect(checkProject).toHaveBeenCalledWith(await loadConfig("sample.json"));
  expect(console.log).toHaveBeenCalledWith("Clean tests failed; fix the tests.");
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Tirion: ready"));
  expect(process.exitCode).toBe(1);
  expect(openLog).not.toHaveBeenCalled();
  await expect(runCli(["check", "extra"])).rejects.toThrow("Usage");
});
it("selects settings for every command and isolates nights, memory and status across projects", async () => {
  await runCli(["hunt", "price.js", "--config", "alpha.json"]);
  const first = vi.mocked(hunt).mock.calls.at(-1)![0].nightDir;
  expect(loadConfig).toHaveBeenLastCalledWith("alpha.json");
  expect(openMemory).toHaveBeenLastCalledWith(resolve(first, "..", "memory.sqlite"), log);
  await runCli(["--config", "beta.json", "hunt", "price.js"]);
  const second = vi.mocked(hunt).mock.calls.at(-1)![0].nightDir;
  expect(second).not.toBe(first);
  await runCli(["status", "--config", "alpha.json"]);
  expect(status).toHaveBeenLastCalledWith(resolve(first, ".."));
  await runCli(["rank", "--config", "alpha.json"]);
  expect(rankFiles).toHaveBeenLastCalledWith(expect.anything(), first, expect.anything());
  await runCli(["list", "--config", "alpha.json"]);
  expect(scanMain).toHaveBeenLastCalledWith(expect.anything(), first, log, expect.anything());
  await runCli(["report", "--night", "old", "--config", "alpha.json"]);
  expect(report).toHaveBeenLastCalledWith(resolve(first, "..", "old"), expect.objectContaining({ publish: false, config: expect.anything() }));
  await runCli(["close", "gap-abc", "--config", "alpha.json"]);
  expect(close).toHaveBeenLastCalledWith(expect.objectContaining({ nightDir: first }));
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar");
  await runCli(["publish", "price.js", "--config", "alpha.json"]);
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ nightDir: first }));
  await runCli(["start", "--night", "new", "--config", "alpha.json"]);
  expect(startShift).toHaveBeenLastCalledWith(expect.anything(), resolve(first, "..", "new"), undefined, undefined);
  for (const args of [["hunt", "a", "--config"], ["status", "--config", "a", "--config", "b"]]) await expect(runCli(args)).rejects.toThrow("Usage");
});
it("accepts the requested command and defaults the count to configuration", async () => {
  expect(parseHuntArgs(["hunt", "src/a.ts", "--bugs", "15"])).toEqual({ file: "src/a.ts", count: 15 });
  await runCli(["hunt", "price.js"]);
  expect(hunt).toHaveBeenCalledWith(expect.objectContaining({ file: "price.js", count: 15, round: 1, memory, log }));
  expect(sweepCopies).toHaveBeenCalledWith("/fake-target", expect.stringContaining(resolve("runs")), expect.any(Function));
  expect(openMemory).toHaveBeenCalledWith(undefined, log);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining("1 caught, 1 gaps, 1 unusable"));
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
});
it("sweeps and closes one named gap with readable progress", async () => {
  await runCli(["close", "gap-abc"]);
  expect(close).toHaveBeenCalledWith(expect.objectContaining({ key: "gap-abc", print: console.log, memory, log }));
  expect(sweepCopies).toHaveBeenCalledOnce();
  await expect(runCli(["close", "../bad"])).rejects.toThrow("Usage");
  await runCli(["close", "gap-abc", "--night", "previous-night"]);
  expect(close).toHaveBeenLastCalledWith(expect.objectContaining({ nightDir: resolve("runs", "previous-night") }));
  for (const args of [["--night"], ["--night", "../escape"], ["--wrong", "night"]]) await expect(runCli(["close", "gap-abc", ...args])).rejects.toThrow("Usage");
});
it("publishes a named file and refuses missing credentials before any changes", async () => {
  vi.stubEnv("SONAR_TOKEN", "");
  await expect(runCli(["publish", "price.js"])).rejects.toThrow("Set SONAR_TOKEN");
  expect(openLog).not.toHaveBeenCalled();
  expect(sweepCopies).not.toHaveBeenCalled();
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar");
  await runCli(["publish", "price.js", "--night", "previous-night"]);
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ file: "price.js", nightDir: resolve("runs", "previous-night"), memory, log, print: console.log }));
  await runCli(["publish", "price.js"]);
  for (const args of [["publish"], ["publish", "--night"], ["publish", "a", "--night"], ["publish", "a", "--night", "../bad"], ["publish", "a", "--wrong", "night"]]) await expect(runCli(args)).rejects.toThrow("Usage");
});
it("names the run folder using the local calendar date across a UTC year boundary", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:30:00.000Z"));
  expect(new Date().toISOString().slice(0, 10)).toBe("2026-01-01");
  expect(localDateName()).toBe("2025-12-31");
  expect(localDateName(new Date(2026, 0, 2, 12))).toBe("2026-01-02");
  await runCli(["hunt", "price.js"]);
  expect(openLog).toHaveBeenCalledWith(resolve("runs", "2025-12-31"), "hunt:price.js:r1");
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
  expect(log.append).toHaveBeenCalledWith(expect.objectContaining({ event: "cli.failed", workItem: "a",
    data: { name: "Error", message: "private diagnostic" } }));
  expect(log.append.mock.invocationCallOrder.at(-1)).toBeLessThan(memory.close.mock.invocationCallOrder[0]);
  expect(log.append.mock.invocationCallOrder.at(-1)).toBeLessThan(log.close.mock.invocationCallOrder[0]);
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
  vi.mocked(openMemory).mockRejectedValueOnce(new Error("database unavailable"));
  await expect(runCli(["hunt", "a"])).rejects.toThrow("database unavailable");
  expect(log.close).toHaveBeenCalledTimes(2);
  expect(log.append).toHaveBeenLastCalledWith(expect.objectContaining({ event: "cli.failed",
    data: { name: "Error", message: "database unavailable" } }));
});
it("writes only redacted error names and messages for a failed hunt", async () => {
  vi.stubEnv("SONAR_TOKEN", "fake-sonar-private");
  vi.stubEnv("GH_TOKEN", "fake-gh-private");
  vi.stubEnv("GITHUB_TOKEN", "fake-github-private");
  const failure = new Error("Rejected fake-sonar-private fake-gh-private fake-github-private Bearer embedded-private");
  failure.name = "Failure:fake-sonar-private:ghp_fakeEmbedded";
  vi.mocked(hunt).mockRejectedValueOnce(failure);
  await main(["hunt", "a"]);
  const event = log.append.mock.calls.find(([event]) => event.event === "cli.failed")?.[0];
  expect(event).toMatchObject({ event: "cli.failed", data: {
    name: "Failure:[REDACTED]:[REDACTED]", message: "Rejected [REDACTED] [REDACTED] [REDACTED] Bearer [REDACTED]",
  } });
  for (const secret of ["fake-sonar-private", "fake-gh-private", "fake-github-private", "embedded-private", "ghp_fakeEmbedded"]) {
    expect(JSON.stringify(log.append.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(secret);
  }
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
});
it("closes resources even when recording a failure or closing memory fails", async () => {
  vi.mocked(hunt).mockRejectedValueOnce(new Error("hunt failed"));
  log.append.mockResolvedValueOnce().mockRejectedValueOnce(new Error("log unavailable"));
  await expect(runCli(["hunt", "a"])).rejects.toThrow("log unavailable");
  expect(memory.close).toHaveBeenCalledOnce();
  expect(log.close).toHaveBeenCalledOnce();
  memory.close.mockImplementationOnce(() => { throw new Error("memory close failed"); });
  await expect(runCli(["hunt", "a"])).rejects.toThrow("memory close failed");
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
    closingTime: "08:30", bugsPerFile: 15, maxRounds: 3, tirionTimeoutSeconds: 600,
    tests: { coverage: "node_modules/.bin/vitest run --config vitest.nightproof.config.ts --coverage" },
    models: { everyday: "gpt-6.1-terra", stronger: "gpt-6.2-astra", providerProfile: "chatgpt" },
    sonarqube: { projectKey: "Maulik176_nightproof-hono", organisation: "maulik176", url: "https://sonarcloud.io" },
  });
  const ignored = await readFile(".gitignore", "utf8");
  expect(ignored).toContain("runs/memory.sqlite*");
  expect(ignored).toContain("runs/*/tirion-sessions/");
  expect(ignored.split("\n")).not.toContain("runs/");
});
it("prints explainable short ranking lines with a default and explicit limit", async () => {
  await runCli(["rank", "--top", "1"]);
  expect(console.log).toHaveBeenCalledExactlyOnceWith("1. src/a.ts — 70 = 8 complexity + 12 uncovered + 25 × 2 hotspots (changed first)");
  expect(log.append).toHaveBeenCalledWith(expect.objectContaining({ event: "sonar.ranked", data: expect.objectContaining({ score: 70 }) }));
  expect(openMemory).not.toHaveBeenCalled();
  vi.mocked(console.log).mockClear();
  await runCli(["rank"]);
  expect(console.log).toHaveBeenCalledTimes(2);
  vi.mocked(rankFiles).mockResolvedValueOnce([]);
  await runCli(["rank"]);
  expect(console.log).toHaveBeenLastCalledWith("No source files with at least 20 lines of code.");
});
it("carries an unfinished gap but drops a proof merged on main before a new day's standalone list", async () => {
  const f = await fixture();
  try {
    const settings = resolve(f.directory, "config.json"), root = projectStateRoot(f.config, settings);
    const old = resolve(root, "earlier"), test = "price.nightproof.test.ts";
    await mkdir(resolve(root, localDateName()), { recursive: true });
    const source = "import {it} from 'vitest'; it('merged', () => {});";
    await mkdir(resolve(old, "tests"), { recursive: true });
    await mkdir(resolve(old, "publish/file/r1"), { recursive: true });
    await writeFile(resolve(old, "shift.json"), JSON.stringify({ folder: f.target, projectKey: "fixture" }));
    await writeFile(resolve(old, "tests", test), source);
    await writeFile(resolve(f.target, test), source);
    await f.git("add", test);
    await f.git("-c", "user.name=Test", "-c", "user.email=a@example.invalid", "commit", "-qm", "Merge proof");
    await f.git("branch", "-M", "main");
    await writeFile(resolve(old, "publish/file/r1/progress.json"), JSON.stringify({ outcome: "proven", gaps: ["gap-merged"] }));
    await saveGaps(old, ["unfinished", "merged"].map((id, i) => ({ ...suggestions[0], id, key: `gap-${id}`, file: "price.js", line: 1, round: 1,
      state: i ? "proven" : "not-reached", sonarIssue: null, evidence: i ? [{ verdict: "CLOSED", title: "merged" }] : [] })) as Gap[]);
    vi.mocked(loadConfig).mockResolvedValueOnce(f.config);
    const actual = await vi.importActual<typeof import("../src/night.ts")>("../src/night.ts");
    vi.mocked(carryGaps).mockImplementationOnce(actual.carryGaps);
    vi.mocked(scanMain).mockImplementationOnce(async (_config, dir) => {
      expect((await readGaps(dir)).map(g => g.key)).toEqual(["gap-unfinished"]);
      return [];
    });
    await runCli(["list", "--config", settings]);
    expect(scanMain).toHaveBeenCalledOnce();
    expect(rankFiles).not.toHaveBeenCalled();
    expect(startShift).not.toHaveBeenCalled();
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
it("imports gaps then prints SonarQube's readable Writer work list", async () => {
  await runCli(["list"]);
  expect(scanMain).toHaveBeenCalledWith(expect.anything(), expect.stringContaining(resolve("runs")), log, expect.anything());
  expect(console.log).toHaveBeenLastCalledWith("CRITICAL src/a.ts:3 — Customer overcharged [gap-abc]");
  expect(vi.mocked(scanMain).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(openIssues).mock.invocationCallOrder[0]);
  vi.mocked(openIssues).mockResolvedValueOnce([{ key: "b", component: "fixture:src/b.ts", severity: "MAJOR", message: "Another gap" }]);
  await runCli(["list"]);
  expect(console.log).toHaveBeenLastCalledWith("MAJOR src/b.ts:1 — Another gap");
  vi.mocked(openIssues).mockResolvedValueOnce([]);
  await runCli(["list"]);
  expect(console.log).toHaveBeenLastCalledWith("No open gaps waiting for Writer.");
});
it.each([["rank", "--top", "0"], ["rank", "--top", "1.5"], ["rank", "--top", "9007199254740992"],
  ["rank", "--top"], ["rank", "--other", "2"], ["list", "extra"]].map(args => [args]))("rejects malformed SonarQube command arguments %j", async args => {
  await expect(runCli(args)).rejects.toThrow("Usage");
  expect(loadConfig).not.toHaveBeenCalled();
});
it("logs SonarQube failures, closes the log and prints safe 401/403 guidance", async () => {
  vi.mocked(rankFiles).mockRejectedValueOnce(new SonarError("SonarQube 403: SONAR_TOKEN needs permission for this project."));
  await main(["rank"]);
  expect(console.error).toHaveBeenCalledWith("SonarQube 403: SONAR_TOKEN needs permission for this project.");
  expect(log.close).toHaveBeenCalledOnce();
  expect(log.append).toHaveBeenCalledWith(expect.objectContaining({ event: "cli.failed" }));
});
