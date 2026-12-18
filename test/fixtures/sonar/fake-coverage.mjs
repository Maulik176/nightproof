import { mkdir, writeFile } from "node:fs/promises";
if (process.env.SONAR_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) process.exit(9);
if (process.env.FAKE_COVERAGE === "fail") process.exit(1);
await mkdir("coverage", { recursive: true });
if (process.env.FAKE_COVERAGE !== "missing") {
  await writeFile("coverage/lcov.info", process.env.FAKE_COVERAGE === "empty" ? "" : "SF:price.js\nDA:3,0\nend_of_record\n");
}
if (process.env.FAKE_COVERAGE === "dirty") await writeFile("price.js", "changed during coverage");
