import { mkdir, writeFile } from "node:fs/promises";
await mkdir(".scannerwork", { recursive: true });
await writeFile(".scannerwork/invocation.json", JSON.stringify({
  args: process.argv.slice(2), hasSonarToken: Boolean(process.env.SONAR_TOKEN),
  hasGitHubToken: Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN),
}));
if (process.env.FAKE_SCANNER === "fail") process.exit(2);
if (process.env.FAKE_SCANNER !== "no-task") {
  await writeFile(".scannerwork/report-task.txt", "projectKey=fixture\nceTaskId=task-fixture\n");
}
