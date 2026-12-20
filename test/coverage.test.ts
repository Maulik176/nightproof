import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { coverageSuite } from "../src/tests/coverage.ts";
import { projectFixture } from "./project-fixture.ts";

vi.setConfig({ testTimeout: 30_000 });
let directory: string;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
it("collects fresh coverage outside an unignored target and includes uncommitted authored tests", async () => {
  const f = await projectFixture(); directory = f.directory;
  await writeFile(join(f.target, ".gitignore"), "node_modules\n");
  await f.git("add", ".gitignore"); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "No artifact ignores");
  const report = join(directory, "artifacts/lcov.info");
  expect((await coverageSuite(f.config, f.target, report, { files: ["missing.nightproof.test.ts"] })).state).toBe("passed");
  expect(await readFile(report, "utf8")).toContain("SF:src/answer.js");
  expect(await f.git("status", "--porcelain", "--untracked-files=all")).toBe("");
  await writeFile(join(f.target, "src/new.nightproof.test.js"), "import {it} from 'vitest'; it('new test is included', () => { throw new Error('new failure'); });");
  expect((await coverageSuite(f.config, f.target, report, { files: ["src/new.nightproof.test.js"] })).state).toBe("failed");
  await expect(readFile(report)).rejects.toMatchObject({ code: "ENOENT" });
});
it("runs the full suite without requesting coverage when no provider is installed", async () => {
  const f = await projectFixture(); directory = f.directory;
  f.config.tests.coverageAvailable = false; f.config.tests.coverage = "must-not-run";
  const report = join(directory, "artifacts/lcov.info");
  expect((await coverageSuite(f.config, f.target, report)).state).toBe("passed");
  await expect(readFile(report)).rejects.toMatchObject({ code: "ENOENT" });
});
it("normalizes absolute LCOV source paths and refuses tracked source changed by a test command", async () => {
  const f = await projectFixture(); directory = f.directory;
  const report = join(directory, "artifacts/lcov.info");
  const script = "import {mkdirSync,writeFileSync} from 'node:fs';\nimport {resolve} from 'node:path';\nmkdirSync('coverage',{recursive:true});\nwriteFileSync('coverage/lcov.info', 'SF:'+resolve('src/answer.js')+'\\nDA:1,1\\nend_of_record\\n');\n";
  await writeFile(join(f.target, "collect.mjs"), script);
  await f.git("add", "collect.mjs"); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Collector");
  f.config.tests.coverage = `${JSON.stringify(process.execPath)} collect.mjs`;
  await coverageSuite(f.config, f.target, report);
  expect(await readFile(report, "utf8")).toBe("SF:src/answer.js\nDA:1,1\nend_of_record\n");
  await writeFile(join(f.target, "collect.mjs"), script + "writeFileSync('src/answer.js','changed');\n");
  await f.git("add", "collect.mjs"); await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Bad collector");
  await expect(coverageSuite(f.config, f.target, report)).rejects.toThrow("changed during coverage");
});
