import { execFile } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import type { NightproofConfig } from "../config.ts";
import { cleanEnvironment } from "../environment.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { withProjectCopy } from "../project.ts";
import { runTests } from "./vitest.ts";

/** Keep runner output out of the checkout, including for legacy commands with fixed output paths. */
export async function coverageSuite(config: NightproofConfig, folder: string, report: string,
  options: { files?: string[]; signal?: AbortSignal } = {}) {
  await mkdir(dirname(report), { recursive: true });
  await rm(report, { force: true });
  return withProjectCopy(folder, async copy => {
    for (const file of options.files ?? []) {
      const contents = await readOptional(join(folder, file));
      if (contents !== undefined) {
        await mkdir(dirname(join(copy, file)), { recursive: true });
        await safeWriteFile(join(copy, file), contents);
      }
    }
    const run = await runTests(copy, { ...config.tests, full: config.tests.coverageAvailable === false ? config.tests.full : config.tests.coverage }, "full", "", { signal: options.signal });
    if (run.state !== "passed") return run;
    const dirty = (await promisify(execFile)("git", ["-C", copy, "diff", "--name-only", "-z"], { env: cleanEnvironment() })).stdout.split("\0").filter(Boolean);
    if (dirty.some(file => !options.files?.includes(file))) throw new Error("Refusing scan: clean source changed during coverage.");
    if (config.tests.coverageAvailable === false) return run;
    const coverage = await readFile(join(copy, "coverage/lcov.info"), "utf8").catch(() => "");
    if (!/^SF:.+/m.test(coverage) || !/^DA:\d+,\d+/m.test(coverage) || !/^end_of_record$/m.test(coverage)) throw new Error("The suite did not produce fresh coverage/lcov.info, or it is invalid.");
    await safeWriteFile(report, coverage.replace(/^SF:(.+)$/gm, (_line, path: string) => `SF:${path.startsWith("/") ? relative(copy, path) : path}`));
    return run;
  });
}
