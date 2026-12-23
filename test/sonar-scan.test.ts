import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sonarClient } from "../src/sonar/client.ts";
import { assertCleanMain, scanMain, scanPullRequest, scannerScope, waitForAnalysis } from "../src/sonar/scan.ts";
import { readGaps, saveGaps } from "../src/sonar/gap-report.ts";
import { fixture } from "./hunt-fixture.ts";
import * as files from "../src/files.ts";

const { wait } = vi.hoisted(() => ({ wait: vi.fn(async (_ms: number) => {}) }));
vi.mock("node:timers/promises", () => ({ setTimeout: wait }));
vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const mocked = vi.fn((file: string, args: string[], options: object, callback: any) => {
    if (file === process.execPath && args[0].endsWith("/@sonar/scan/bin/sonar-scanner.js")) {
      return actual.execFile(process.execPath, [fileURLToPath(new URL("./fixtures/sonar/fake-scanner.mjs", import.meta.url)), ...args.slice(1)], options, callback);
    }
    return actual.execFile(file, args, options, callback);
  });
  const { promisify } = await import("node:util");
  Object.defineProperty(mocked, promisify.custom, { value: (file: string, args: string[], options: object) =>
    new Promise((resolve, reject) => mocked(file, args, options, (error: Error | null, stdout: string, stderr: string) => {
      if (error) reject(error); else resolve({ stdout, stderr });
    })) });
  const scannerSpawn = vi.fn((file: string, args: string[], options: object) => {
    if (file === process.execPath && args[1] === "--scanner-child") {
      args = [...args];
      args[2] = fileURLToPath(new URL("./fixtures/sonar/fake-scanner.mjs", import.meta.url));
    }
    return actual.spawn(file, args, options);
  });
  return { ...actual, execFile: mocked, spawn: scannerSpawn };
});
vi.setConfig({ testTimeout: 30_000 });
let f: Awaited<ReturnType<typeof fixture>>;
const fetcher = vi.fn<typeof fetch>();
const client = () => sonarClient(f.config.sonarqube, { fetch: fetcher });
const saved = async (name: string) => JSON.parse(await readFile(new URL(`./fixtures/sonar/${name}.json`, import.meta.url), "utf8"));
beforeEach(async () => {
  vi.clearAllMocks();
  wait.mockImplementation(async () => {});
  vi.stubEnv("SONAR_TOKEN", "synthetic-private-token");
  vi.stubEnv("GH_TOKEN", "synthetic-github-token");
  f = await fixture();
  await f.git("switch", "-C", "main");
  await writeFile(join(f.target, ".gitignore"), "node_modules\ncoverage/\n.scannerwork/\n");
  await f.git("add", ".gitignore");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Ignore generated files");
  f.config.tests.coverage = `${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL("./fixtures/sonar/fake-coverage.mjs", import.meta.url)))}`;
  const huntDir = join(f.nightDir, "hunts", "one");
  await mkdir(huntDir, { recursive: true });
  await writeFile(join(huntDir, "referee.json"), JSON.stringify({ bugs: [{ id: "abc", file: "price.js", line: 3,
    original: "amount - 1", replacement: "amount - 2", userSees: "A customer is overcharged", round: 1 }], results: [{ bugId: "abc", state: "gap" }] }));
  fetcher.mockImplementation(async url => {
    if ((url as URL).pathname === "/api/ce/task") return Response.json(await saved("task"));
    if ((url as URL).pathname === "/api/issues/search") return Response.json(await saved(`issues-${(url as URL).searchParams.get("p")}`));
    return Response.json({});
  });
});
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); await rm(f.directory, { recursive: true, force: true }); });
async function failureOutput() {
  const folder = join(f.nightDir, "scanner-failures");
  const names = await readdir(folder);
  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(/^\d{4}-\d{2}-\d{2}T.*\.log$/);
  const path = join(folder, names[0]);
  const event = f.events.find(row => row.event === "sonar.scanner.failed");
  expect(event?.message).toContain(path);
  expect(event?.data).toEqual({ path });
  return readFile(path, "utf8");
}
function expectRedactedTail(output: string) {
  const lines = output.trimEnd().split("\n");
  expect(lines).toHaveLength(200);
  expect(lines[0]).toBe("scanner line 32");
  expect(output).toContain("scanner line 229\nstdout [REDACTED] [REDACTED] [REDACTED]\n");
  expect(output).toContain("stderr sonar.token=[REDACTED] Bearer [REDACTED] [REDACTED]\n");
  expect(output).not.toMatch(/synthetic-|hidden-value|fake-bearer|sqp_fakeToken|environment-not-output/);
  expect(JSON.stringify(f.events)).not.toMatch(/synthetic-|hidden-value|fake-bearer|sqp_fakeToken|environment-not-output/);
}
it.each(["main", "pull request"])("saves only a redacted 200-line output tail for a failed %s scanner and names it in the event", async kind => {
  vi.stubEnv("FAKE_SCANNER", "tail");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github-token-longer");
  vi.stubEnv("UNRELATED_SETTING", "environment-not-output");
  const { scan, receipt } = await savedPullRequest();
  await rm(receipt);
  await expect(kind === "main" ? scanMain(f.config, f.nightDir, f.log, client()) : scan()).rejects.toThrow(/scanner failed/);
  expectRedactedTail(await failureOutput());
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["directory", "file", "log"])("keeps the original scan failure when the diagnostic %s cannot be written", async mode => {
  vi.stubEnv("FAKE_SCANNER", "fail");
  if (mode === "directory") await writeFile(join(f.nightDir, "scanner-failures"), "not a directory");
  if (mode === "file") {
    const save = files.safeWriteFile;
    vi.spyOn(files, "safeWriteFile").mockImplementation((path, content) => path.endsWith(".log") ? Promise.reject(new Error("diagnostic disk full")) : save(path, content));
  }
  if (mode === "log") {
    const append = f.log.append;
    vi.spyOn(f.log, "append").mockImplementation(event => event.event === "sonar.scanner.failed" ? Promise.reject(new Error("log full")) : append(event));
  }
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow("SonarQube scanner failed; no issue keys were changed.");
  if (mode !== "log") expect(f.events).toContainEqual(expect.objectContaining({ event: "sonar.scanner.failed", message: expect.stringContaining("could not save") }));
});
it("keeps an empty failure output without inventing diagnostics and saves nothing on success", async () => {
  await scanMain(f.config, f.nightDir, f.log, client());
  await expect(readdir(join(f.nightDir, "scanner-failures"))).rejects.toMatchObject({ code: "ENOENT" });
  vi.stubEnv("FAKE_SCANNER", "fail");
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow(/scanner failed/);
  expect(await failureOutput()).toBe("");
});
it("runs fresh full-suite coverage, invokes the pinned scanner without a shell, waits and stores issue keys", async () => {
  const gaps = await scanMain(f.config, f.nightDir, f.log, client());
  expect(gaps[0]).toMatchObject({ key: "gap-abc", sonarIssue: "issue-a", state: "not-reached" });
  expect(await readGaps(f.nightDir)).toEqual(gaps);
  const [scanner] = vi.mocked(spawn).mock.calls.filter(call => call[0] === process.execPath && call[1]?.[1] === "--scanner-child");
  expect(scanner[1][2]).toBe(fileURLToPath(new URL("../node_modules/@sonar/scan/bin/sonar-scanner.js", import.meta.url)));
  expect(scanner[1]).toEqual(expect.arrayContaining(["-Dsonar.branch.name=main", "-Dsonar.sensor.cache.project.enable=false",
    "-Dsonar.typescript.tsconfigPaths=tsconfig.spec.json", `-Dsonar.javascript.lcov.reportPaths=${join(f.nightDir, "coverage", "lcov.info")}`,
    expect.stringContaining("-Dsonar.externalIssuesReportPaths=")]));
  expect(scanner[2]).toMatchObject({ cwd: f.target, shell: false, detached: true, env: { SONAR_TOKEN: "synthetic-private-token" } });
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
  const invocation = JSON.parse(await readFile(join(f.nightDir, "sonar-main/invocation.json"), "utf8"));
  expect(invocation).toMatchObject({ hasSonarToken: true, hasGitHubToken: false });
  expect(JSON.stringify(invocation)).not.toContain("synthetic-private-token");
  expect(JSON.stringify(f.events)).not.toContain("synthetic-private-token");
  expect((fetcher.mock.calls[0][0] as URL).searchParams.get("id")).toBe("task-fixture");
});
it("leaves a target clean across repeated scans even when generated folders are not ignored", async () => {
  await writeFile(join(f.target, ".gitignore"), "node_modules\n");
  await f.git("add", ".gitignore");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Do not ignore artifacts");
  await scanMain(f.config, f.nightDir, f.log, client());
  expect((await f.git("status", "--porcelain", "--untracked-files=all")).stdout.trim()).toBe("");
  await expect(scanMain(f.config, f.nightDir, f.log, client())).resolves.toHaveLength(1);
});
it("uses settings for scanner scope only when the target has no properties file", async () => {
  f.config.target.sources = ["src"];
  Object.assign(f.config.sonarqube, { tests: ["test"], testInclusions: ["test/**/*.test.ts"], exclusions: ["src/generated/**"] });
  await scanMain(f.config, f.nightDir, f.log, client());
  const args = vi.mocked(spawn).mock.calls.find(call => call[1]?.[1] === "--scanner-child")![1]!;
  expect(args).toEqual(expect.arrayContaining(["-Dsonar.sources=src", "-Dsonar.tests=test", "-Dsonar.test.inclusions=test/**/*.test.ts", "-Dsonar.exclusions=src/generated/**"]));
});
it("keeps existing scanner properties authoritative for main and pull request scans", async () => {
  await writeFile(join(f.target, "sonar-project.properties"), "sonar.sources=existing-source\nsonar.tests=existing-tests\n");
  expect(await scannerScope(f.config, f.target)).toEqual([]);
});
it("keeps pull request scanner artifacts outside a target that ignores nothing", async () => {
  await writeFile(join(f.target, ".gitignore"), "node_modules\n");
  await f.git("add", ".gitignore"); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "No artifact ignores");
  const { scan, receipt } = await savedPullRequest();
  await rm(receipt);
  expect(await scan()).toMatchObject({ status: "OK" });
  expect((await f.git("status", "--porcelain", "--untracked-files=all")).stdout.trim()).toBe("");
  const invocation = JSON.parse(await readFile(`${receipt}.work/invocation.json`, "utf8"));
  expect(invocation.args).toContain(`-Dsonar.working.directory=${receipt}.work`);
  expect(invocation.args).toContain("-Dsonar.sources=.");
  expect(invocation.args).toContain("-Dsonar.sensor.cache.project.enable=false");
});
it("scans without coverage when no provider is installed", async () => {
  f.config.tests.coverageAvailable = false;
  await scanMain(f.config, f.nightDir, f.log, client());
  const invocation = JSON.parse(await readFile(join(f.nightDir, "sonar-main/invocation.json"), "utf8"));
  expect(invocation.args.some((arg: string) => arg.includes("lcov.reportPaths"))).toBe(false);
});
it("scans the configured default branch and omits an unspecified tsconfig", async () => {
  await f.git("branch", "-m", "develop");
  f.config.target.defaultBranch = "develop";
  delete f.config.sonarqube.tsconfigPath;
  await scanMain(f.config, f.nightDir, f.log, client());
  const invocation = JSON.parse(await readFile(join(f.nightDir, "sonar-main/invocation.json"), "utf8"));
  expect(invocation.args).toContain("-Dsonar.branch.name=develop");
  expect(invocation.args.some((arg: string) => arg.includes("tsconfigPaths"))).toBe(false);
});
it("ignores a hanging npx on PATH for both main and pull request scans", async () => {
  const bins = join(f.directory, "bin"), marker = join(f.directory, "npx-called");
  await mkdir(bins);
  await writeFile(join(bins, "npx"), `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'called');\nsetInterval(() => {}, 1000);\n`);
  await chmod(join(bins, "npx"), 0o700);
  vi.stubEnv("PATH", `${bins}:${process.env.PATH}`);
  await scanMain(f.config, f.nightDir, f.log, client());
  const { api, scan, receipt } = await savedPullRequest();
  await rm(receipt);
  expect(await scan()).toMatchObject({ status: "OK" });
  expect(api.task).toHaveBeenCalled();
  expect(vi.mocked(spawn).mock.calls.filter(call => call[0] === process.execPath && call[1]?.[1] === "--scanner-child")).toHaveLength(2);
  await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
});
it.each(["main", "pull request"])("stops a hanging %s scanner and its child at five minutes", async kind => {
  vi.stubEnv("FAKE_SCANNER", "hang");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github-token-longer");
  const { scan, receipt } = await savedPullRequest();
  await rm(receipt);
  const timeout = globalThis.setTimeout;
  let expire = () => {};
  const timer = vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms: number) => {
    if (ms === 300_000) expire = callback;
    return timeout(callback, ms === 300_000 ? 20_000 : ms);
  }) as typeof setTimeout);
  const kills = vi.spyOn(process, "kill");
  const scanning = kind === "main" ? scanMain(f.config, f.nightDir, f.log, client()) : scan();
  const completed = scanning.then(() => undefined, error => error);
  const pidsPath = kind === "main" ? join(f.nightDir, "sonar-main/pids.json") : `${receipt}.work/pids.json`;
  let pids: number[] | undefined;
  try {
    await vi.waitFor(async () => {
      pids = await readFile(pidsPath, "utf8").then(JSON.parse);
      expect(pids).toHaveLength(2);
    }, { timeout: 15_000 });
    for (const pid of pids!) expect(() => process.kill(pid, 0)).not.toThrow();
    expire();
    expect(await completed).toMatchObject({ message: "SonarQube scanner timed out after five minutes" });
    expect(kills).toHaveBeenCalledWith(-pids![0], "SIGKILL");
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 300_000);
    expectRedactedTail(await failureOutput());
  } finally {
    expire();
    await completed;
    kills.mockRestore(); timer.mockRestore();
  }
  for (const pid of pids!) {
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => execFile("ps", ["-o", "stat=", "-p", String(pid)], (error, stdout) => {
      if (error && error.code !== 1) reject(error); else resolve({ stdout });
    }));
    expect(stdout.trim() === "" || stdout.trim().startsWith("Z")).toBe(true);
  }
  expect(fetcher).not.toHaveBeenCalled();
}, 30_000);
it.each(["feature", "detached", "dirty", "untracked"])("refuses a %s target before coverage or scanner execution", async mode => {
  if (mode === "feature") await f.git("switch", "-c", "feature");
  if (mode === "detached") await f.git("checkout", "--detach");
  if (mode === "dirty") await writeFile(join(f.target, "price.js"), "changed");
  if (mode === "untracked") await writeFile(join(f.target, "surprise"), "new");
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow(/must be (on main|clean)/);
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
  expect(f.events).toEqual([]);
});
it.each(["fail", "missing", "empty", "dirty"])("refuses a scan when fresh coverage is %s, even with an old report", async mode => {
  await mkdir(join(f.target, "coverage"));
  await writeFile(join(f.target, "coverage/lcov.info"), "SF:old.ts\nDA:1,1\nend_of_record\n");
  vi.stubEnv("FAKE_COVERAGE", mode);
  f.config.tests.environment = ["FAKE_COVERAGE"];
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow(/coverage|clean/);
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
});
it.each(["fail", "no-task"])("does not trust an old task receipt when the scanner has %s", async mode => {
  await mkdir(join(f.target, ".scannerwork"));
  await writeFile(join(f.target, ".scannerwork/report-task.txt"), "ceTaskId=stale\n");
  vi.stubEnv("FAKE_SCANNER", mode);
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow(/scanner failed|processing task id/);
  expect(fetcher).not.toHaveBeenCalled();
  expect((await readGaps(f.nightDir))[0].sonarIssue).toBeNull();
});
it("requires a token before touching the target and fails when an imported issue is missing", async () => {
  vi.stubEnv("SONAR_TOKEN", "");
  await expect(scanMain(f.config, f.nightDir, f.log, client())).rejects.toThrow("Set SONAR_TOKEN");
  vi.stubEnv("SONAR_TOKEN", "synthetic-private-token");
  const api = client(); api.issues = vi.fn(async () => []);
  await expect(scanMain(f.config, f.nightDir, f.log, api)).rejects.toThrow("did not return the imported issue");
});
it("imports all files but an unrelated missing issue cannot fail this file's list", async () => {
  await saveGaps(f.nightDir, [{ key: "gap-old", file: "other.js", id: "old", state: "not-reached", round: 1, line: 2, sonarIssue: null, original: "a", replacement: "b", userSees: "Wrong value" }]);
  const gaps = await scanMain(f.config, f.nightDir, f.log, client(), "price.js");
  expect(gaps.map(g => g.sonarIssue)).toEqual([null, "issue-a"]);
  expect(JSON.parse(await readFile(join(f.nightDir, "generic-issues.json"), "utf8")).issues).toHaveLength(2);
});
it("restores terminal tags without erasing unrelated tags", async () => {
  const api = client();
  const issues = (await saved("issues-1")).issues;
  issues[0].tags = ["existing"];
  api.issues = vi.fn(async () => issues);
  const gap = { id: "abc", file: "price.js", line: 3, original: "a", replacement: "b", userSees: "A customer is overcharged", round: 1,
    key: "gap-abc", state: "gave-up" as const, sonarIssue: "issue-a" };
  await saveGaps(f.nightDir, [gap]);
  await scanMain(f.config, f.nightDir, f.log, api);
  const post = fetcher.mock.calls.find(([url]) => (url as URL).pathname === "/api/issues/set_tags");
  expect(post?.[1]?.body).toBe("issue=issue-a&tags=existing%2Cgave-up");
});
async function savedPullRequest() {
  const answers = await saved("publish"), receipt = join(f.nightDir, "head.scan");
  await writeFile(receipt, "ceTaskId=task-1\n");
  const api = client();
  api.task = vi.fn(async () => ({ task: answers.task }));
  api.pullRequests = vi.fn(async () => answers.pullRequests);
  api.gate = vi.fn(async () => ({ projectStatus: answers.projectStatus }));
  api.testIssues = vi.fn(async () => answers.issues.issues);
  const scan = () => scanPullRequest(f.config, f.target, "7", "nightproof/night", "scanned-head", receipt, api, f.nightDir, f.log);
  vi.useFakeTimers({ toFake: ["Date"] });
  wait.mockImplementation(async ms => { vi.setSystemTime(Date.now() + ms); });
  return { api, scan, receipt, answers };
}
it("verifies a CLI exit 3 red gate without recording a scanner failure", async () => {
  const { api, scan, receipt } = await savedPullRequest();
  await rm(receipt);
  vi.stubEnv("FAKE_SCANNER", "red-gate");
  api.gate = vi.fn(async () => ({ projectStatus: { status: "ERROR" } }));
  expect(await scan()).toMatchObject({ status: "ERROR" });
  expect(f.events.map(e => e.event)).toContain("sonar.gate.rejected");
  expect(f.events.map(e => e.event)).not.toContain("sonar.scanner.failed");
});
it("saves the failed conditions from the same gate answer only when no issue is named", async () => {
  const { api, scan, receipt, answers } = await savedPullRequest();
  api.gate = vi.fn(async () => ({ projectStatus: { status: "ERROR", conditions: answers.conditions } }));
  expect(await scan()).not.toHaveProperty("conditions");
  await rm(`${receipt}.result.json`);
  api.testIssues = vi.fn(async () => []);
  expect(await scan()).toEqual({ status: "ERROR", issues: [], conditions: [answers.conditions[1]] });
  expect(api.gate).toHaveBeenCalledTimes(2);
});
it.each(["missing", "older commit"])("waits at most two minutes for a PR row with %s and preserves its scan receipt", async mode => {
  const { api, scan, receipt, answers } = await savedPullRequest();
  api.pullRequests = vi.fn(async () => mode === "missing" ? [] : [{ ...answers.pullRequests[0], commit: { sha: "older" } }]);
  await expect(scan()).rejects.toThrow(/within two minutes; retry publishing/);
  expect(wait).toHaveBeenCalledTimes(60);
  expect(wait.mock.calls.every(([ms]) => ms === 2000)).toBe(true);
  expect(api.gate).not.toHaveBeenCalled();
  expect(api.testIssues).not.toHaveBeenCalled();
  expect(await readFile(receipt, "utf8")).toBe("ceTaskId=task-1\n");
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
  expect(await readFile(`${receipt}.result.json`, "utf8").catch(() => undefined)).toBeUndefined();
});
it("waits through a missing row and an older commit, then reads the scanned commit without scanning again", async () => {
  const { api, scan, answers } = await savedPullRequest();
  vi.mocked(api.pullRequests).mockResolvedValueOnce([{ ...answers.pullRequests[0], key: "8" }])
    .mockResolvedValueOnce([{ ...answers.pullRequests[0], commit: { sha: "older" } }]);
  expect(await scan()).toEqual({ status: "OK", issues: answers.issues.issues });
  expect(wait).toHaveBeenCalledTimes(2);
  expect(api.pullRequests).toHaveBeenCalledTimes(4);
  expect(api.gate).toHaveBeenCalledWith("7");
  expect(api.testIssues).toHaveBeenCalledWith("7");
  expect(api.task).toHaveBeenCalledWith("task-1", expect.any(Number));
  expect(await scan()).toEqual({ status: "OK", issues: answers.issues.issues });
  expect(api.task).toHaveBeenCalledTimes(1);
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
});
it.each(["changed", "missing"])("rejects a commit that is %s after reading issues, then resumes the saved scan", async mode => {
  const { api, scan, receipt, answers } = await savedPullRequest();
  vi.mocked(api.pullRequests).mockResolvedValueOnce(answers.pullRequests)
    .mockResolvedValueOnce(mode === "missing" ? [] : [{ ...answers.pullRequests[0], commit: { sha: "another-head" } }]);
  await expect(scan()).rejects.toThrow(/changed during the read; retry publishing/);
  expect(api.testIssues).toHaveBeenCalledTimes(1);
  expect(await readFile(`${receipt}.result.json`, "utf8").catch(() => undefined)).toBeUndefined();
  expect(await scan()).toMatchObject({ status: "OK" });
  expect(vi.mocked(execFile).mock.calls.some(call => call[0] === "npx")).toBe(false);
});
it("rejects a PR lookup that completes after the polling deadline", async () => {
  const { api, scan, answers } = await savedPullRequest();
  api.pullRequests = vi.fn(async () => { vi.setSystemTime(Date.now() + 120_000); return answers.pullRequests; });
  await expect(scan()).rejects.toThrow(/within two minutes; retry publishing/);
  expect(api.gate).not.toHaveBeenCalled();
});
it("polls queued tasks to success and rejects failed, cancelled and overlong processing", async () => {
  const api = client();
  api.task = vi.fn().mockResolvedValueOnce({ task: { status: "PENDING" } })
    .mockResolvedValueOnce({ task: { status: "IN_PROGRESS" } }).mockResolvedValueOnce(await saved("task"));
  const wait = vi.fn(async (_ms: number) => {});
  await waitForAnalysis(api, "task-fixture", { wait });
  expect(wait).toHaveBeenCalledTimes(2);
  for (const status of ["FAILED", "CANCELED", "UNEXPECTED"]) {
    api.task = vi.fn(async () => ({ task: { status } }));
    await expect(waitForAnalysis(api, "task-fixture", { wait })).rejects.toThrow("did not succeed");
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  api.task = vi.fn(async () => ({ task: { status: "PENDING" } }));
  await expect(waitForAnalysis(api, "task-fixture", { timeoutMs: 1, wait: async ms => { vi.setSystemTime(Date.now() + ms); } })).rejects.toThrow("timed out");
  await expect(waitForAnalysis(api, "task-fixture", { timeoutMs: 0 })).rejects.toThrow("timed out");
  api.task = vi.fn(async () => { vi.setSystemTime(Date.now() + 100); return { task: { status: "SUCCESS" } }; });
  await expect(waitForAnalysis(api, "task-fixture", { timeoutMs: 1 })).rejects.toThrow("timed out");
});
