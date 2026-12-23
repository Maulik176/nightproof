import { setTimeout as sleep } from "node:timers/promises";
import type { NightproofConfig } from "../config.ts";

export const gapRule = "external_nightproof:gap";
export interface Component {
  key: string; path: string; qualifier?: string;
  measures?: { metric: string; value: string }[];
}
export interface SonarIssue {
  key: string; message: string; component: string; line?: number;
  severity: string; tags?: string[]; creationDate?: string; rule?: string;
}
export interface GateCondition { status: string; metricKey: string; comparator?: string; errorThreshold?: string; actualValue?: string }
export interface SonarRule { name?: string; htmlDesc?: string; descriptionSections?: { key?: string; content?: string }[] }
export interface SourceLine { line: number; lineHits?: number }
export interface PullRequest {
  key: string; status: { qualityGateStatus: string }; analysisDate: string; commit: { sha: string };
}
export class SonarError extends Error { override name = "SonarError"; }

/** Credentials stay in the request header, never in diagnostics or child arguments. */
export function sonarClient(config: NightproofConfig["sonarqube"], options: {
  fetch?: typeof fetch; wait?: (ms: number) => Promise<unknown>; branch?: string;
} = {}) {
  const token = process.env.SONAR_TOKEN;
  const branch = options.branch ?? "main";
  const fetcher = options.fetch ?? fetch;
  const wait = options.wait ?? sleep;
  async function request<T>(path: string, params: Record<string, string> = {}, method = "GET", timeoutMs?: number): Promise<T> {
    const failure = (message: string) => new SonarError(`${message} at ${path}`);
    if (!token) throw failure("Set SONAR_TOKEN to connect to SonarQube");
    const url = new URL(`${config.url.replace(/\/$/, "")}/${path}`);
    const form = new URLSearchParams(params);
    if (method === "GET") url.search = form.toString();
    const deadline = timeoutMs === undefined ? Number.POSITIVE_INFINITY : Date.now() + timeoutMs;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetcher(url, { method, redirect: "error", signal: AbortSignal.timeout(Math.max(1, Math.min(30_000, deadline - Date.now()))),
          headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
          ...(method === "POST" ? { body: form.toString() } : {}) });
      } catch { throw failure("SonarQube request failed or timed out"); }
      if (response.status === 401) throw failure("SonarQube 401: SONAR_TOKEN is invalid or expired");
      if (response.status === 403) throw failure("SonarQube 403: SONAR_TOKEN needs permission for this project");
      if (response.status === 429) {
        if (attempt >= 3) throw failure("SonarQube 429: retry limit reached; try again later");
        const retry = response.headers.get("retry-after");
        const seconds = retry === null ? Number.NaN : Number(retry);
        const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry ?? "") - Date.now();
        const ms = Number.isFinite(delay) ? Math.max(1000, delay) : 180_000;
        // Normal requests may wait a few minutes; task polling also has an overall deadline.
        if (Date.now() + ms >= deadline) throw failure("SonarQube processing timed out while rate limited");
        if (ms > 300_000) throw failure("SonarQube 429: retry wait exceeds five minutes; try again later");
        await response.body?.cancel();
        await wait(ms);
        continue;
      }
      if (!response.ok) throw failure(`SonarQube request failed (HTTP ${response.status})`);
      try { return await response.json() as T; }
      catch { throw failure("SonarQube returned invalid JSON"); }
    }
  }
  async function pages<T>(path: string, field: string, params: Record<string, string>): Promise<T[]> {
    const rows: T[] = [];
    for (let p = 1; ; p++) {
      const answer = await request<Record<string, unknown> & { paging?: { total: number }; total?: number }>(path, { ...params, p: String(p), ps: "500" });
      const page = answer[field];
      if (!Array.isArray(page)) throw new SonarError(`SonarQube returned an invalid page at ${path}`);
      rows.push(...page as T[]);
      const total = answer.paging?.total ?? answer.total;
      if (total === undefined ? page.length < 500 : rows.length >= total) return rows;
      if (!page.length) throw new SonarError(`SonarQube returned an incomplete answer at ${path}`);
    }
  }
  return {
    components: () => pages<Component>("api/measures/component_tree", "components", {
      component: config.projectKey, branch, qualifiers: "FIL", strategy: "leaves",
      metricKeys: "ncloc,cognitive_complexity,uncovered_lines,security_hotspots",
    }),
    async uncoveredLines(file: string): Promise<number[]> {
      const lines: number[] = [];
      for (let from = 1; ; from += 500) {
        const answer = await request<{ sources: SourceLine[] }>("api/sources/lines", {
          key: `${config.projectKey}:${file}`, branch, from: String(from), to: String(from + 499),
        });
        if (!Array.isArray(answer.sources)) throw new SonarError("SonarQube returned invalid source lines at api/sources/lines");
        lines.push(...answer.sources.filter(line => line.lineHits === 0).map(line => line.line));
        if (answer.sources.length < 500) return lines;
      }
    },
    issues: () => pages<SonarIssue>("api/issues/search", "issues", {
      componentKeys: config.projectKey, branch, rules: gapRule, issueStatuses: "OPEN,CONFIRMED",
    }),
    testIssues: (pullRequest: string) => pages<SonarIssue>("api/issues/search", "issues", {
      componentKeys: config.projectKey, pullRequest, resolved: "false",
    }),
    async comments(issue: string) {
      const answer = await request<{ issues: { key: string; tags?: string[]; comments?: { markdown?: string }[] }[] }>("api/issues/search", {
        issues: issue, componentKeys: config.projectKey, branch, additionalFields: "comments",
      });
      const row = answer.issues?.find(item => item.key === issue);
      if (!row) throw new SonarError("SonarQube did not return the gap issue; retry publishing at api/issues/search");
      return { issue: { ...row, tags: row.tags ?? [], comments: row.comments ?? [] } };
    },
    async pullRequests(timeoutMs?: number) {
      const answer = await request<{ pullRequests: PullRequest[] }>("api/project_pull_requests/list", { project: config.projectKey }, "GET", timeoutMs);
      if (!Array.isArray(answer.pullRequests)) throw new SonarError("SonarQube returned invalid pull requests at api/project_pull_requests/list");
      return answer.pullRequests;
    },
    setTags: (issue: string, tags: string[]) => request("api/issues/set_tags", { issue, tags: tags.join(",") }, "POST"),
    addComment: (issue: string, text: string) => request("api/issues/add_comment", { issue, text }, "POST"),
    /** Optional background for Writer, so it gets ten seconds and never a long rate-limit wait. */
    async rule(key: string): Promise<SonarRule> {
      const { rule } = await request<{ rule?: SonarRule }>("api/rules/show", { key, organization: config.organisation }, "GET", 10_000);
      if (!rule || typeof rule !== "object") throw new SonarError("SonarQube returned an invalid rule at api/rules/show");
      return rule;
    },
    gate: (pullRequest: string) => request<{ projectStatus: { status: string; conditions?: GateCondition[] } }>("api/qualitygates/project_status", {
      projectKey: config.projectKey, pullRequest,
    }),
    task: (id: string, timeoutMs: number) => request<{ task: { status: string } }>("api/ce/task", { id }, "GET", timeoutMs),
  };
}
export type SonarClient = ReturnType<typeof sonarClient>;
