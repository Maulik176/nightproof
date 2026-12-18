import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { sonarClient } from "../src/sonar/client.ts";
import { nextGap, openIssues } from "../src/sonar/next-gap.ts";

afterEach(() => vi.unstubAllEnvs());
it("gives Writer the highest open issue for our rule, skipping all four terminal tags", async () => {
  vi.stubEnv("SONAR_TOKEN", "fake-token");
  const pages = await Promise.all([1, 2].map(async page => JSON.parse(await readFile(new URL(`./fixtures/sonar/issues-${page}.json`, import.meta.url), "utf8"))));
  const fetcher = vi.fn<typeof fetch>(async url => Response.json(pages[Number((url as URL).searchParams.get("p")) - 1]));
  const client = sonarClient({ url: "https://sonar.invalid", projectKey: "fixture", organisation: "example" }, { fetch: fetcher });
  expect((await nextGap(client))?.key).toBe("issue-a");
  expect((await openIssues(client)).map(issue => issue.key)).toEqual(["issue-a", "issue-f"]);
  expect((fetcher.mock.calls[0][0] as URL).searchParams.get("rules")).toBe("external_nightproof:gap");
});
it("breaks priority ties by age then key, tolerates missing tags and returns nothing when done", async () => {
  const client = { issues: vi.fn(async () => [
    { key: "z", severity: "MAJOR", creationDate: "2026-12-19" },
    { key: "b", severity: "MAJOR", creationDate: "2026-12-18" },
    { key: "a", severity: "MAJOR", creationDate: "2026-12-18" },
    { key: "unknown2", severity: "NEW" },
    { key: "unknown", severity: "NEW" },
  ]) } as unknown as ReturnType<typeof sonarClient>;
  expect((await openIssues(client)).map(issue => issue.key)).toEqual(["a", "b", "z", "unknown", "unknown2"]);
  client.issues = vi.fn(async () => []);
  expect(await nextGap(client)).toBeUndefined();
});
