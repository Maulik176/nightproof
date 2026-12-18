import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { rankComponents, rankFiles } from "../src/sonar/rank.ts";
import { sonarClient, type Component } from "../src/sonar/client.ts";
import { fixture } from "./hunt-fixture.ts";

let directory: string;
afterEach(async () => { vi.unstubAllEnvs(); if (directory) await rm(directory, { recursive: true, force: true }); });
async function components(): Promise<Component[]> {
  const pages = await Promise.all([1, 2].map(async page => JSON.parse(await readFile(new URL(`./fixtures/sonar/measures-${page}.json`, import.meta.url), "utf8"))));
  return pages.flatMap(page => page.components);
}
it("explains exact risk arithmetic, accepts 20 lines, excludes tests and puts changed files first", async () => {
  const rows = await components();
  expect(rankComponents(rows).map(row => [row.file, row.score])).toEqual([["src/a.ts", 70], ["src/b.ts", 7], ["src/c.ts", 0]]);
  expect(rankComponents(rows)[0]).toMatchObject({ complexity: 8, uncovered: 12, hotspots: 2, ncloc: 40 });
  expect(rankComponents(rows, new Set(["src/c.ts"]))[0]).toMatchObject({ file: "src/c.ts", changed: true });
  const extra = ["src/z.ts", "src/y.ts", "__tests__/x.ts", "src/x.nightproof.test.ts", "src/readme.md", "fixtures/a.ts"];
  expect(rankComponents(extra.map(path => ({ path, key: path, measures: [{ metric: "ncloc", value: "20" }, { metric: "uncovered_lines", value: "NaN" }] }))).map(row => row.file)).toEqual(["src/y.ts", "src/z.ts"]);
  expect(rankComponents([{ key: "t", path: "src/t.ts", qualifier: "UTS" }, { key: "x", path: "src/x.ts" }])).toEqual([]);
});
it("saves a commit and promotes files changed since the last matching night", async () => {
  const f = await fixture(); directory = f.directory;
  const root = join(directory, "runs"), today = join(root, "2026-12-20");
  await mkdir(today, { recursive: true });
  vi.stubEnv("SONAR_TOKEN", "synthetic-token");
  const client = sonarClient(f.config.sonarqube, { fetch: vi.fn(async () => Response.json({ components: await components(), total: 7 })) });
  const yesterday = join(root, "2026-12-18");
  await mkdir(yesterday);
  await rankFiles(f.config, yesterday, client);
  await mkdir(join(f.target, "src"));
  await writeFile(join(f.target, "src/b.ts"), "export const b = 1;");
  await f.git("add", "src/b.ts");
  await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Change b");
  await mkdir(join(root, "2026-12-19")); // No ranking saved on this night.
  const ranked = await rankFiles(f.config, today, client);
  expect(ranked[0]).toMatchObject({ file: "src/b.ts", changed: true, score: 7 });
  expect(JSON.parse(await readFile(join(today, "rank.json"), "utf8")).files).toEqual(ranked);
  await writeFile(join(root, "2026-12-19", "rank.json"), JSON.stringify({ folder: "other", projectKey: "other" }));
  expect((await rankFiles(f.config, today, client))[0].file).toBe("src/b.ts");
  await writeFile(join(root, "2026-12-19", "rank.json"), "broken");
  await expect(rankFiles(f.config, today, client)).rejects.toThrow();
});
