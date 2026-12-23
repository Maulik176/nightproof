import { execFile } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import type { HuntLog } from "../agents/breaker.ts";
import { runScanner, ScannerTimedOut } from "./scanner.ts";
import { coverageSuite } from "../tests/coverage.ts";
import { sonarClient, SonarError, type GateCondition, type SonarClient } from "./client.ts";
import { saveGaps, writeGapReport } from "./gap-report.ts";
import { readOptional, safeWriteFile } from "../files.ts";

const execute = promisify(execFile);
class ProcessingFailed extends SonarError {}

/** A target's own scanner properties stay authoritative; otherwise use the saved scope. */
export async function scannerScope(config: NightproofConfig, folder: string): Promise<string[]> {
  if (await readOptional(join(folder, "sonar-project.properties")) !== undefined) return [];
  const patterns = config.sonarqube.testInclusions ?? ["**/*.test.*", "**/*.spec.*"];
  return [
    `-Dsonar.sources=${(config.target.sources ?? ["."]).join(",")}`,
    `-Dsonar.tests=${(config.sonarqube.tests ?? config.target.sources ?? ["."]).join(",")}`,
    `-Dsonar.test.inclusions=${patterns.join(",")}`,
    `-Dsonar.exclusions=${(config.sonarqube.exclusions ?? patterns).join(",")}`,
  ];
}

/** Each version owns a receipt outside the checkout, bound to its explicit SCM revision.
 * A restart polls that task, then binds the PR gate and issues to the scanned commit. */
export async function scanPullRequest(config: NightproofConfig, folder: string, pullRequest: string, branch: string,
  head: string, receipt: string, client: SonarClient, nightDir: string, log?: HuntLog) {
  const resultPath = `${receipt}.result.json`;
  const saved = await readOptional(resultPath);
  if (saved) return JSON.parse(saved) as { status: string; issues: Awaited<ReturnType<SonarClient["testIssues"]>>; conditions?: GateCondition[] };
  if (!process.env.SONAR_TOKEN) throw new SonarError("Set SONAR_TOKEN before scanning SonarQube.");
  if (await readOptional(receipt) === undefined) {
    await mkdir(`${receipt}.work`, { recursive: true });
    try {
      await runScanner(folder, [
        "-Dsonar.sensor.cache.project.enable=false",
        ...await scannerScope(config, folder), `-Dsonar.working.directory=${receipt}.work`,
        `-Dsonar.host.url=${config.sonarqube.url}`, `-Dsonar.projectKey=${config.sonarqube.projectKey}`,
        `-Dsonar.organization=${config.sonarqube.organisation}`, `-Dsonar.pullrequest.key=${pullRequest}`,
        `-Dsonar.pullrequest.branch=${branch}`, `-Dsonar.pullrequest.base=${config.target.defaultBranch ?? "main"}`, `-Dsonar.scm.revision=${head}`,
        "-Dsonar.qualitygate.wait=true", `-Dsonar.scanner.metadataFilePath=${receipt}`,
        ...(config.tests.coverageAvailable === false ? [] : [`-Dsonar.javascript.lcov.reportPaths=${join(nightDir, "coverage", "lcov.info")}`]), ...(config.sonarqube.tsconfigPath ? [`-Dsonar.typescript.tsconfigPaths=${config.sonarqube.tsconfigPath}`] : [])], nightDir, log);
    } catch (error) {
      await rm(receipt, { force: true });
      if (error instanceof ScannerTimedOut) throw error;
      throw new SonarError("SonarQube scanner failed; retry publishing.");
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
  const issues = rows.filter(issue => /\.nightproof\.test\.[cm]?[jt]sx?$/.test(issue.component));
  const current = (await client.pullRequests()).find(row => row.key === pullRequest);
  if (current?.commit?.sha !== head) throw new SonarError("SonarQube PR commit changed during the read; retry publishing.");
  if (projectStatus.status === "ERROR") await log?.append({ event: "sonar.gate.rejected",
    message: `SonarQube's gate rejected pull request #${pullRequest}.`, data: { pullRequest, head } });
  // A red gate that names no issue in our tests still says which of its conditions failed.
  const conditions = projectStatus.status === "ERROR" && !issues.length ? projectStatus.conditions?.filter(c => c.status === "ERROR") : undefined;
  const result = { status: projectStatus.status, issues, ...(conditions?.length ? { conditions } : {}) };
  await safeWriteFile(resultPath, JSON.stringify(result));
  return result;
}

export async function assertCleanMain(folder: string, defaultBranch = "main"): Promise<string> {
  const git = (...args: string[]) => execute("git", ["-C", folder, ...args]);
  const branch = (await git("branch", "--show-current")).stdout.trim();
  if (branch !== defaultBranch) throw new SonarError(`Refusing scan: the target must be on ${defaultBranch}.`);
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
  client: SonarClient = sonarClient(config.sonarqube, { branch: config.target.defaultBranch }), file?: string) {
  if (!process.env.SONAR_TOKEN) throw new SonarError("Set SONAR_TOKEN before scanning SonarQube.");
  const folder = config.target.folder, base = config.target.defaultBranch ?? "main";
  const head = await assertCleanMain(folder, config.target.defaultBranch);
  const { gaps, path } = await writeGapReport(nightDir);
  const coveragePath = join(nightDir, "coverage", "lcov.info");
  await log.append({ event: "sonar.coverage", message: `Running the full suite with coverage before scanning ${base}` });
  let tests: Awaited<ReturnType<typeof coverageSuite>>;
  try { tests = await coverageSuite(config, folder, coveragePath); }
  catch (cause) { throw new SonarError("Refusing scan: fresh coverage failed, was invalid, or changed clean source.", { cause }); }
  if (tests.state !== "passed") throw new SonarError("Refusing scan: the full suite with coverage failed.");
  if (await assertCleanMain(folder, config.target.defaultBranch) !== head) throw new SonarError(`Refusing scan: ${base} changed during coverage.`);
  const work = join(nightDir, "sonar-main"), taskPath = join(work, "report-task.txt");
  await mkdir(work, { recursive: true });
  await rm(taskPath, { force: true });
  try {
    await runScanner(folder, [
      "-Dsonar.sensor.cache.project.enable=false",
      ...await scannerScope(config, folder), `-Dsonar.working.directory=${work}`, `-Dsonar.scanner.metadataFilePath=${taskPath}`,
      `-Dsonar.host.url=${config.sonarqube.url}`, `-Dsonar.projectKey=${config.sonarqube.projectKey}`,
      `-Dsonar.organization=${config.sonarqube.organisation}`, `-Dsonar.branch.name=${config.target.defaultBranch ?? "main"}`,
      `-Dsonar.externalIssuesReportPaths=${path}`,
      ...(config.tests.coverageAvailable === false ? [] : [`-Dsonar.javascript.lcov.reportPaths=${coveragePath}`]),
      ...(config.sonarqube.tsconfigPath ? [`-Dsonar.typescript.tsconfigPaths=${config.sonarqube.tsconfigPath}`] : [])], nightDir, log);
  } catch (error) {
    if (error instanceof ScannerTimedOut) throw error;
    throw new SonarError("SonarQube scanner failed; no issue keys were changed.");
  }
  let taskId: string | undefined;
  try { taskId = /^ceTaskId=(.+)$/m.exec(await readFile(taskPath, "utf8"))?.[1].trim(); }
  catch { /* Missing task receipt is not a completed analysis. */ }
  if (!taskId) throw new SonarError("Scanner did not write a processing task id.");
  await log.append({ event: "sonar.processing", message: `Waiting for SonarQube to process the ${base} scan` });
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
  await log.append({ event: "sonar.listed", message: `Listed ${gaps.length} gaps on SonarQube ${base}`, data: { count: gaps.length } });
  return gaps;
}
