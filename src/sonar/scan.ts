import { execFile, spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import type { HuntLog } from "../agents/breaker.ts";
import { cleanEnvironment } from "../environment.ts";
import { runTests } from "../tests/vitest.ts";
import { sonarClient, SonarError, type SonarClient } from "./client.ts";
import { saveGaps, writeGapReport } from "./gap-report.ts";
import { readOptional, safeWriteFile } from "../files.ts";

const execute = promisify(execFile);
class ProcessingFailed extends SonarError {}
class ScannerTimedOut extends SonarError {}
const scanner = fileURLToPath(new URL("../../node_modules/@sonar/scan/bin/sonar-scanner.js", import.meta.url));

/** Resolve our pinned scanner from Nightproof, never the target or the user's PATH. */
function runScanner(folder: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scanner, ...args], {
      cwd: folder, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...cleanEnvironment(), SONAR_TOKEN: process.env.SONAR_TOKEN },
    });
    let output = "";
    const stop = () => {
      if (child.pid) {
        try { process.kill(-child.pid, "SIGKILL"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL"); }
      }
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => {
      stop();
      reject(new ScannerTimedOut("SonarQube scanner timed out after five minutes"));
    }, 300_000);
    const append = (chunk: string) => {
      output += chunk;
      if (output.length > 8 * 1024 * 1024) {
        clearTimeout(timer);
        stop();
        reject(new Error("Scanner output exceeded its limit"));
      }
    };
    child.stdout.setEncoding("utf8").on("data", append);
    child.stderr.setEncoding("utf8").on("data", append);
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(Object.assign(new Error("Scanner failed"), { code, stdout: output }));
    });
  });
}

/** Each version owns a receipt outside the checkout, bound to its explicit SCM revision.
 * A restart polls that task, then binds the PR gate and issues to the scanned commit. */
export async function scanPullRequest(config: NightproofConfig, folder: string, pullRequest: string, branch: string,
  head: string, receipt: string, client: SonarClient) {
  const resultPath = `${receipt}.result.json`;
  const saved = await readOptional(resultPath);
  if (saved) return JSON.parse(saved) as { status: string; issues: Awaited<ReturnType<SonarClient["testIssues"]>> };
  if (!process.env.SONAR_TOKEN) throw new SonarError("Set SONAR_TOKEN before scanning SonarQube.");
  if (await readOptional(receipt) === undefined) {
    try {
      await runScanner(folder, [
        `-Dsonar.host.url=${config.sonarqube.url}`, `-Dsonar.projectKey=${config.sonarqube.projectKey}`,
        `-Dsonar.organization=${config.sonarqube.organisation}`, `-Dsonar.pullrequest.key=${pullRequest}`,
        `-Dsonar.pullrequest.branch=${branch}`, "-Dsonar.pullrequest.base=main", `-Dsonar.scm.revision=${head}`,
        "-Dsonar.qualitygate.wait=true", `-Dsonar.scanner.metadataFilePath=${receipt}`,
        "-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info", "-Dsonar.typescript.tsconfigPaths=tsconfig.spec.json"]);
    } catch (error) {
      // The scanner exits 1 for a computed red gate too. No other scanner error is a verdict.
      if (error instanceof ScannerTimedOut) {
        await rm(receipt, { force: true });
        throw error;
      }
      const failure = error as { code?: number; stdout?: string; stderr?: string };
      if (failure.code !== 1 || !/QUALITY GATE STATUS: FAILED/.test(`${failure.stdout ?? ""}\n${failure.stderr ?? ""}`)) {
        await rm(receipt, { force: true });
        throw new SonarError("SonarQube scanner failed or timed out; retry publishing.");
      }
    }
  }
  const taskId = /^ceTaskId=(.+)$/m.exec(await readOptional(receipt) ?? "")?.[1].trim();
  if (!taskId) {
    await rm(receipt, { force: true });
    throw new SonarError("Scanner did not write a processing task id.");
  }
  await waitForAnalysis(client, taskId).catch(async error => {
    if (error instanceof ProcessingFailed) await rm(receipt, { force: true });
    throw error;
  });
  const deadline = Date.now() + 120_000;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SonarError("SonarQube PR commit did not become current within two minutes; retry publishing.");
    const current = (await client.pullRequests(remaining)).find(row => row.key === pullRequest);
    if (Date.now() >= deadline) throw new SonarError("SonarQube PR commit did not become current within two minutes; retry publishing.");
    if (current?.commit?.sha === head) break;
    await sleep(Math.min(2000, deadline - Date.now()));
  }
  const { projectStatus } = await client.gate(pullRequest);
  if (!["OK", "ERROR"].includes(projectStatus?.status)) throw new SonarError("SonarQube gate is not computed; retry publishing.");
  const rows = await client.testIssues(pullRequest);
  if (rows.some(issue => typeof issue?.component !== "string" || typeof issue.message !== "string" || typeof issue.key !== "string")) throw new SonarError("SonarQube returned invalid test issues; retry publishing.");
  const issues = rows.filter(issue => /\.nightproof\.test\.tsx?$/.test(issue.component));
  const current = (await client.pullRequests()).find(row => row.key === pullRequest);
  if (current?.commit?.sha !== head) throw new SonarError("SonarQube PR commit changed during the read; retry publishing.");
  const result = { status: projectStatus.status, issues };
  await safeWriteFile(resultPath, JSON.stringify(result));
  return result;
}

export async function assertCleanMain(folder: string): Promise<string> {
  const git = (...args: string[]) => execute("git", ["-C", folder, ...args]);
  const branch = (await git("branch", "--show-current")).stdout.trim();
  if (branch !== "main") throw new SonarError("Refusing scan: the target must be on main.");
  if ((await git("status", "--porcelain", "--untracked-files=all")).stdout) throw new SonarError("Refusing scan: the target must be clean (including untracked files).");
  return (await git("rev-parse", "HEAD")).stdout.trim();
}

export async function waitForAnalysis(client: SonarClient, id: string, options: {
  timeoutMs?: number; wait?: (ms: number) => Promise<unknown>;
} = {}) {
  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SonarError("SonarQube processing timed out.");
    const { task } = await client.task(id, remaining);
    if (Date.now() >= deadline) throw new SonarError("SonarQube processing timed out.");
    if (task.status === "SUCCESS") return task;
    if (!["PENDING", "IN_PROGRESS"].includes(task.status)) throw new ProcessingFailed(`SonarQube processing did not succeed (${task.status === "FAILED" ? "FAILED" : "cancelled or unknown status"}).`);
    await (options.wait ?? sleep)(Math.min(2000, Math.max(1, deadline - Date.now())));
  }
}

/** Scan only main, and only with fresh full-suite coverage; scanner output stays private. */
export async function scanMain(config: NightproofConfig, nightDir: string, log: HuntLog,
  client: SonarClient = sonarClient(config.sonarqube), file?: string) {
  if (!process.env.SONAR_TOKEN) throw new SonarError("Set SONAR_TOKEN before scanning SonarQube.");
  const folder = config.target.folder;
  const head = await assertCleanMain(folder);
  const { gaps, path } = await writeGapReport(nightDir);
  const coveragePath = join(folder, "coverage", "lcov.info");
  await rm(coveragePath, { force: true });
  await log.append({ event: "sonar.coverage", message: "Running the full suite with coverage before scanning main" });
  const tests = await runTests(folder, { ...config.tests, full: config.tests.coverage }, "full", "");
  if (tests.state !== "passed") throw new SonarError("Refusing scan: the full suite with coverage failed.");
  let coverage: string;
  try { coverage = await readFile(coveragePath, "utf8"); }
  catch { throw new SonarError("Refusing scan: coverage/lcov.info was not produced by the full suite."); }
  if (!/^SF:.+/m.test(coverage) || !/^DA:\d+,\d+/m.test(coverage) || !/^end_of_record$/m.test(coverage)) {
    throw new SonarError("Refusing scan: coverage/lcov.info is empty or invalid.");
  }
  if (await assertCleanMain(folder) !== head) throw new SonarError("Refusing scan: main changed during coverage.");
  const taskPath = join(folder, ".scannerwork", "report-task.txt");
  await rm(taskPath, { force: true });
  try {
    await runScanner(folder, [
      `-Dsonar.host.url=${config.sonarqube.url}`, `-Dsonar.projectKey=${config.sonarqube.projectKey}`,
      `-Dsonar.organization=${config.sonarqube.organisation}`, "-Dsonar.branch.name=main",
      `-Dsonar.externalIssuesReportPaths=${path}`, "-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info",
      "-Dsonar.typescript.tsconfigPaths=tsconfig.spec.json"]);
  } catch (error) {
    if (error instanceof ScannerTimedOut) throw error;
    throw new SonarError("SonarQube scanner failed; no issue keys were changed.");
  }
  let taskId: string | undefined;
  try { taskId = /^ceTaskId=(.+)$/m.exec(await readFile(taskPath, "utf8"))?.[1].trim(); }
  catch { /* Missing task receipt is not a completed analysis. */ }
  if (!taskId) throw new SonarError("Scanner did not write a processing task id.");
  await log.append({ event: "sonar.processing", message: "Waiting for SonarQube to process the main scan" });
  await waitForAnalysis(client, taskId);
  const issues = await client.issues();
  for (const gap of gaps) {
    // The import always includes every gap; this job owns only this file's issue keys.
    if (file && gap.file !== file) continue;
    const issue = issues.find(row => row.message.endsWith(`[${gap.key}]`));
    if (!issue) throw new SonarError(`SonarQube did not return the imported issue for ${gap.key}.`);
    gap.sonarIssue = issue.key;
    await saveGaps(nightDir, gaps);
    if (gap.state !== "not-reached") await client.setTags(issue.key, [...new Set([...(issue.tags ?? []), gap.state])]);
  }
  await log.append({ event: "sonar.listed", message: `Listed ${gaps.length} gaps on SonarQube main`, data: { count: gaps.length } });
  return gaps;
}
