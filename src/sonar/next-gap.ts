import type { SonarClient, SonarIssue } from "./client.ts";

export const finishedTags = ["proven", "might-be-a-bug", "could-not-tell", "gave-up"] as const;
const severity: Record<string, number> = { BLOCKER: 5, CRITICAL: 4, MAJOR: 3, MINOR: 2, INFO: 1 };

/** SonarQube is the work list: priority first, oldest first within a priority. */
export async function openIssues(client: SonarClient): Promise<SonarIssue[]> {
  return (await client.issues()).filter(issue => !issue.tags?.some(tag => finishedTags.some(done => done === tag)))
    .sort((a, b) => (severity[b.severity] ?? 0) - (severity[a.severity] ?? 0)
      || (a.creationDate ?? "").localeCompare(b.creationDate ?? "") || a.key.localeCompare(b.key));
}
export async function nextGap(client: SonarClient): Promise<SonarIssue | undefined> {
  return (await openIssues(client))[0];
}
