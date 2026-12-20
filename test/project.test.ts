import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { inspectProject, sourceFiles, withProjectCopy } from "../src/project.ts";
import { projectFixture } from "./project-fixture.ts";

let directory: string;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
it("reads a GitHub workspace and creates a copy without registering a worktree or changing source", async () => {
  const f = await projectFixture({ workspace: true, manager: "pnpm", branch: "develop" }); directory = f.directory;
  const info = await inspectProject(f.target);
  expect(info).toMatchObject({ manager: "pnpm", branch: "develop", repository: "sample/project", packages: ["packages/a", "packages/b"] });
  expect(sourceFiles(info.files, ["packages/a/src"])).toEqual([f.source]);
  let copyPath = "";
  await withProjectCopy(f.target, async copy => {
    copyPath = copy;
    await writeFile(join(copy, f.source), "different");
    expect(await readFile(join(f.target, f.source), "utf8")).not.toBe("different");
  });
  await expect(readFile(join(copyPath, f.source))).rejects.toMatchObject({ code: "ENOENT" });
});
it("leaves tooling, examples, benchmarks and private test packages out of product candidates", () => {
  const files = ["src/index.ts", "lib/client.js", "packages/core/src/index.ts", "benchmarks/run.ts", "scripts/release.ts", "playgrounds/demo/src/app.ts", "perf-measures/measure.ts", "examples/demo/src/app.ts", "packages-private/test/src/index.ts", "packages/core/__benchmarks__/run.ts", "sandbox/index.js", "gulpfile.js"];
  expect(sourceFiles(files)).toEqual(files.slice(0, 3));
});
it.each(["missing", "manifest", "metadata", "pnp", "not-root"])("gives a plain fix for unsupported project shape %s", async kind => {
  const f = await projectFixture(); directory = f.directory;
  let path = f.target;
  if (kind === "missing") path = join(directory, "missing");
  if (kind === "manifest") await writeFile(join(f.target, "package.json"), "null");
  if (kind === "metadata") await writeFile(join(f.target, "package.json"), '{"packageManager":3,"scripts":{"test":null}}');
  if (kind === "pnp") await writeFile(join(f.target, ".pnp.cjs"), "");
  if (kind === "not-root") { path = join(f.target, "nested"); await mkdir(path); }
  await expect(inspectProject(path)).rejects.toThrow(/; .+\.$/);
});
