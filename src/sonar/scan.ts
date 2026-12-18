import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import type { HuntLog } from "../agents/breaker.ts";
import { cleanEnvironment } from "../environment.ts";
import { runTests } from "../tests/vitest.ts";
import { sonarClient, SonarError, type SonarClient } from "./client.ts";
import { saveGaps, writeGapReport } from "./gap-report.ts";

const execute = promisify(execFile);
export async function assertCleanMain(folder: string): Promise<string> {
  const git = (...args: string[]) => execute("git", ["-C", folder, ...args]);
  const branch = (await git("branch", "--show-current")).stdout.trim();
  if (branch !== "main") throw new SonarError("Refusing scan: the target must be on main.");
  if ((await git("status", "--porcelain", "--untracked-files=all")).stdout) throw new SonarError("Refusing scan: the target must be clean (including untracked files).");
  return (await git("rev-parse", "HEAD")).stdout.trim();
}

export async function waitForAnalysis(client: SonarClient, id: string, options: {
  timeoutMs?: number; wait?: (ms: number) => Promise<unknown>;
} = {}): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SonarError("SonarQube processing timed out.");
    const { task } = await client.task(id, remaining);
    if (Date.now() >= deadline) throw new SonarError("SonarQube processing timed out.");
    if (task.status === "SUCCESS") return;
    if (!["PENDING", "IN_PROGRESS"].includes(task.status)) throw new SonarError(`SonarQube processing did not succeed (${task.status === "FAILED" ? "FAILED" : "cancelled or unknown status"}).`);
    await (options.wait ?? sleep)(Math.min(2000, Math.max(1, deadline - Date.now())));
  }
}

/** Scan only main, and only with fresh full-suite coverage; scanner output stays private. */
export async function scanMain(config: NightproofConfig, nightDir: string, log: HuntLog,
  client: SonarClient = sonarClient(config.sonarqube)) {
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
    await execute("npx", ["-y", "@sonar/scan@5.1.0",
      `-Dsonar.host.url=${config.sonarqube.url}`, `-Dsonar.projectKey=${config.sonarqube.projectKey}`,
      `-Dsonar.organization=${config.sonarqube.organisation}`, "-Dsonar.branch.name=main",
      `-Dsonar.externalIssuesReportPaths=${path}`, "-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info",
      "-Dsonar.typescript.tsconfigPaths=tsconfig.spec.json"], {
      cwd: folder, shell: false, timeout: 600_000, maxBuffer: 8 * 1024 * 1024,
      env: { ...cleanEnvironment(), SONAR_TOKEN: process.env.SONAR_TOKEN },
    });
  } catch { throw new SonarError("SonarQube scanner failed or timed out; no issue keys were changed."); }
  let taskId: string | undefined;
  try { taskId = /^ceTaskId=(.+)$/m.exec(await readFile(taskPath, "utf8"))?.[1].trim(); }
  catch { /* Missing task receipt is not a completed analysis. */ }
  if (!taskId) throw new SonarError("Scanner did not write a processing task id.");
  await log.append({ event: "sonar.processing", message: "Waiting for SonarQube to process the main scan" });
  await waitForAnalysis(client, taskId);
  const issues = await client.issues();
  for (const gap of gaps) {
    const issue = issues.find(row => row.message.endsWith(`[${gap.key}]`));
    if (!issue) throw new SonarError(`SonarQube did not return the imported issue for ${gap.key}.`);
    gap.sonarIssue = issue.key;
    await saveGaps(nightDir, gaps);
    if (gap.state !== "not-reached") await client.setTags(issue.key, [...new Set([...(issue.tags ?? []), gap.state])]);
  }
  await log.append({ event: "sonar.listed", message: `Listed ${gaps.length} gaps on SonarQube main`, data: { count: gaps.length } });
  return gaps;
}
