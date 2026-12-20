import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
const work = process.argv.find(arg => arg.startsWith("-Dsonar.working.directory="))?.split("=").slice(1).join("=") ?? ".scannerwork";
await mkdir(work, { recursive: true });
await writeFile(`${work}/invocation.json`, JSON.stringify({
  args: process.argv.slice(2), hasSonarToken: Boolean(process.env.SONAR_TOKEN),
  hasGitHubToken: Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN),
}));
if (["tail", "hang"].includes(process.env.FAKE_SCANNER)) {
  await new Promise(done => process.stdout.write(Array.from({ length: 230 }, (_, i) => `scanner line ${i}\n`).join(""), done));
  await new Promise(done => process.stdout.write("stdout synthetic-", done));
  await new Promise(done => process.stdout.write("private-token synthetic-github-token synthetic-github-token-longer\n", done));
  await new Promise(done => process.stderr.write("stderr sonar.token=hidden-value Bearer fake-bearer sqp_fakeToken\n", done));
}
if (process.env.FAKE_SCANNER === "tail") process.exit(2);
if (process.env.FAKE_SCANNER === "hang") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
  await writeFile(`${work}/pids.json`, JSON.stringify([process.pid, child.pid]));
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (process.env.FAKE_SCANNER === "fail") process.exit(2);
if (process.env.FAKE_SCANNER !== "no-task") {
  const receipt = process.argv.find(arg => arg.startsWith("-Dsonar.scanner.metadataFilePath="))?.split("=").slice(1).join("=");
  await writeFile(receipt ?? ".scannerwork/report-task.txt", "projectKey=fixture\nceTaskId=task-fixture\n");
  if (process.env.FAKE_SCANNER === "red-gate") {
    console.error("ERROR QUALITY GATE STATUS: FAILED");
    process.exitCode = 3;
  }
}
