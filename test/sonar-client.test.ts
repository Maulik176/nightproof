import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gapRule, sonarClient } from "../src/sonar/client.ts";

const config = { projectKey: "fixture", organisation: "example", url: "https://sonar.invalid" };
const saved = async (name: string) => JSON.parse(await readFile(new URL(`./fixtures/sonar/${name}.json`, import.meta.url), "utf8"));
const fetcher = vi.fn<typeof fetch>();
const wait = vi.fn(async (_ms: number) => {});
const client = () => sonarClient(config, { fetch: fetcher, wait });
beforeEach(() => { vi.stubEnv("SONAR_TOKEN", "synthetic-sonar-secret"); fetcher.mockReset(); wait.mockClear(); });
afterEach(() => vi.unstubAllEnvs());
it("reads every measures and issues page with the exact filters", async () => {
  for (const name of ["measures-1", "measures-2", "issues-1", "issues-2"]) fetcher.mockResolvedValueOnce(Response.json(await saved(name)));
  expect(await client().components()).toHaveLength(7);
  expect(await client().issues()).toHaveLength(6);
  const urls = fetcher.mock.calls.map(([url]) => url as URL);
  expect(urls[0].searchParams.get("metricKeys")).toBe("ncloc,cognitive_complexity,uncovered_lines,security_hotspots");
  expect(urls[0].searchParams.get("qualifiers")).toBe("FIL");
  expect(urls[0].searchParams.get("strategy")).toBe("leaves");
  expect(urls.map(url => url.searchParams.get("p"))).toEqual(["1", "2", "1", "2"]);
  expect(urls[2].searchParams.get("rules")).toBe(gapRule);
  expect(urls[2].searchParams.get("issueStatuses")).toBe("OPEN,CONFIRMED");
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer synthetic-sonar-secret" });
  expect(urls.every(url => !url.href.includes("secret"))).toBe(true);
});
it("uses the configured default branch for every branch-scoped read", async () => {
  fetcher.mockImplementation(async url => Response.json((url as URL).pathname.includes("component_tree")
    ? { components: [] } : (url as URL).pathname.includes("sources") ? { sources: [] } : { issues: [{ key: "gap" }] }));
  const api = sonarClient(config, { fetch: fetcher, branch: "develop" });
  await api.components(); await api.uncoveredLines("src/a.js"); await api.issues(); await api.comments("gap");
  expect(fetcher.mock.calls.map(([url]) => (url as URL).searchParams.get("branch"))).toEqual(Array(4).fill("develop"));
});
it("reads source windows through the end, distinguishing unexecutable and covered lines", async () => {
  const first = await saved("lines");
  // Expand the saved source answer to one full API window.
  first.sources.push(...Array.from({ length: 496 }, (_, i) => ({ line: i + 5, lineHits: 1 })));
  fetcher.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json({ sources: [{ line: 501, lineHits: 0 }] }));
  expect(await client().uncoveredLines("src/a b.ts")).toEqual([3, 501]);
  const url = fetcher.mock.calls[1][0] as URL;
  expect(url.searchParams.get("from")).toBe("501");
  expect(url.searchParams.get("to")).toBe("1000");
  expect(url.searchParams.get("key")).toBe("fixture:src/a b.ts");
});
it("posts tags and comments and reads PR gates and processing tasks", async () => {
  fetcher.mockImplementation(async () => Response.json({}));
  await client().setTags("issue&1", ["proven", "existing"]);
  await client().addComment("issue&1", "Proven in PR #3");
  await client().gate("3");
  await client().task("task-fixture", 1000);
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", body: "issue=issue%261&tags=proven%2Cexisting", redirect: "error" });
  expect(fetcher.mock.calls[1][1]?.body).toContain("text=Proven+in+PR+%233");
  expect((fetcher.mock.calls[2][0] as URL).searchParams.get("pullRequest")).toBe("3");
  expect((fetcher.mock.calls[3][0] as URL).pathname).toBe("/api/ce/task");
});
it("reads all PR test issues, project PR gates, commit rows and existing gap comments", async () => {
  const answers = await saved("publish");
  fetcher.mockResolvedValueOnce(Response.json({ issues: [], total: 0 }))
    .mockResolvedValueOnce(Response.json({ projectStatus: answers.projectStatus }))
    .mockResolvedValueOnce(Response.json({ pullRequests: answers.pullRequests }))
    .mockResolvedValueOnce(Response.json({ issues: [{ key: "gap-issue" }] }))
    .mockResolvedValueOnce(Response.json({ issues: [] }));
  await client().testIssues("7");
  expect(await client().gate("7")).toEqual({ projectStatus: answers.projectStatus });
  expect(await client().pullRequests()).toEqual(answers.pullRequests);
  expect(await client().comments("gap-issue")).toEqual({ issue: { key: "gap-issue", tags: [], comments: [] } });
  await expect(client().comments("missing")).rejects.toThrow(/did not return/);
  const urls = fetcher.mock.calls.map(([url]) => url as URL);
  expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ pullRequest: "7", resolved: "false" });
  expect(urls[0].searchParams.has("rules")).toBe(false);
  expect(urls[1].pathname).toBe("/api/qualitygates/project_status");
  expect(Object.fromEntries(urls[1].searchParams)).toEqual({ projectKey: "fixture", pullRequest: "7" });
  expect(urls[2].pathname).toBe("/api/project_pull_requests/list");
  expect(Object.fromEntries(urls[2].searchParams)).toEqual({ project: "fixture" });
  expect(Object.fromEntries(urls[3].searchParams)).toMatchObject({ issues: "gap-issue", additionalFields: "comments", branch: "main" });
});
it("reads one rule for the configured organisation without waiting out a rate limit", async () => {
  const { rule } = await saved("publish");
  fetcher.mockResolvedValueOnce(Response.json({ rule }));
  expect(await client().rule("typescript:S5906")).toEqual(rule);
  const url = fetcher.mock.calls[0][0] as URL;
  expect(url.pathname).toBe("/api/rules/show");
  expect(Object.fromEntries(url.searchParams)).toEqual({ key: "typescript:S5906", organization: "example" });
  fetcher.mockResolvedValueOnce(Response.json({}));
  await expect(client().rule("x")).rejects.toThrow("invalid rule at api/rules/show");
  fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(client().rule("x")).rejects.toThrow("while rate limited at api/rules/show");
  expect(wait).not.toHaveBeenCalled();
});
it.each([[401, "invalid or expired"], [403, "needs permission"], [404, "HTTP 404"], [500, "HTTP 500"]])("gives safe actionable HTTP %s errors", async (status, text) => {
  fetcher.mockResolvedValue(new Response("private synthetic-sonar-secret", { status }));
  await expect(client().issues()).rejects.toThrow(String(text));
  await expect(client().issues()).rejects.toThrow(/ at api\/issues\/search$/);
  await expect(client().issues()).rejects.not.toThrow(/synthetic-sonar-secret|fixture|\?/);
});
it("requires a token and hides network and JSON diagnostics", async () => {
  vi.stubEnv("SONAR_TOKEN", "");
  await expect(client().issues()).rejects.toThrow("Set SONAR_TOKEN");
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar-secret");
  fetcher.mockRejectedValueOnce(new Error("synthetic-sonar-secret"));
  await expect(client().issues()).rejects.toThrow("request failed or timed out at api/issues/search");
  fetcher.mockResolvedValueOnce(new Response("synthetic-sonar-secret"));
  await expect(client().issues()).rejects.toThrow("invalid JSON at api/issues/search");
});
it("waits on 429 using seconds, dates or a few minutes, and stops after three retries", async () => {
  fetcher.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "2" } }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": new Date(Date.now() + 60_000).toUTCString() } }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ issues: [], total: 0 }));
  expect(await client().issues()).toEqual([]);
  expect(wait.mock.calls[0][0]).toBe(2000);
  expect(wait.mock.calls[1][0]).toBeGreaterThan(58_000);
  expect(wait.mock.calls[2][0]).toBe(180_000);
  fetcher.mockResolvedValue(new Response(null, { status: 429 }));
  await expect(client().issues()).rejects.toThrow("retry limit reached; try again later at api/issues/search");
  expect(fetcher).toHaveBeenCalledTimes(8);
});
it("does not retry earlier than a long Retry-After header allows", async () => {
  fetcher.mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "3600" } }));
  await expect(client().issues()).rejects.toThrow("retry wait exceeds five minutes; try again later at api/issues/search");
  expect(wait).not.toHaveBeenCalled();
});
it("does not wait past the processing deadline", async () => {
  fetcher.mockResolvedValue(new Response(null, { status: 429 }));
  await expect(client().task("id", 500)).rejects.toThrow("processing timed out while rate limited at api/ce/task");
  expect(wait).not.toHaveBeenCalled();
});
it("rejects malformed and incomplete pages instead of silently dropping results", async () => {
  fetcher.mockResolvedValueOnce(Response.json({ issues: null }));
  await expect(client().issues()).rejects.toThrow("invalid page");
  fetcher.mockResolvedValueOnce(Response.json({ issues: [], total: 1 }));
  await expect(client().issues()).rejects.toThrow("incomplete");
  fetcher.mockResolvedValueOnce(Response.json({ sources: null }));
  await expect(client().uncoveredLines("a")).rejects.toThrow("invalid source");
  fetcher.mockResolvedValueOnce(Response.json({ issues: [] }));
  expect(await client().issues()).toEqual([]);
  fetcher.mockResolvedValueOnce(Response.json({ pullRequests: null }));
  await expect(client().pullRequests()).rejects.toThrow("invalid pull requests at api/project_pull_requests/list");
});
