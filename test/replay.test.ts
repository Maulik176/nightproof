import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readReplay } from "../src/agents/replay.ts";
import type { LogEvent } from "../src/log.ts";

const roots: string[] = [];
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});
const url = "https://github.com/example/fixture/pull/7";
const key = "publish:src/a.ts:r1", head = "a".repeat(40), next = "b".repeat(40);
function event(event: string, message: string, minute: number): LogEvent {
  return { event, message, pid: 1, time: new Date(minute * 60_000).toISOString(), workItem: key };
}
async function fixture(status: string, reason = "Use a single directly named test") {
  const dir = await mkdtemp(join(tmpdir(), "replay-"));
  roots.push(dir);
  const batch = join(dir, "publish", "hash", "r1");
  await mkdir(batch, { recursive: true });
  const accepted = status === "accepted";
  const steps = ["2:rejection: rejected", `2:push: ${next}`];
  const repair = accepted ? { rejected: false, head: next } : { rejected: true, reason: `Writer's gate repair is not proven for every gap: ${reason}` };
  const progress = { key, gaps: ["gap-a"], versions: [{ head, rejected: true }, repair], pr: { url }, steps, outcome: accepted ? "proven" : "gave-up" };
  await writeFile(join(batch, "progress.json"), JSON.stringify(progress));
  await writeFile(join(batch, `${head}.scan.result.json`), JSON.stringify({ status: "ERROR", issues: [{ rule: accepted ? "typescript:S5906" : "typescript:S5976" }] }));
  if (status !== "missing") await writeFile(join(batch, `${next}.scan.result.json`), JSON.stringify({ status, issues: [] }));
  const events = [{ ...event("sonar.gate.rejected", "rejected", 0), data: { head } }, event("publish.gate", "gate: rejected", 1),
    event(accepted ? "publish.gate" : "publish.rejection", accepted ? "passed" : "rejected", 2)];
  if (!accepted) events.push(event("publish.push", "Pushed bbbbbbbb", 3));
  return { dir, events };
}
it("links only the accepted repair to the published gap", async () => {
  const { dir, events } = await fixture("accepted");
  const replay = await readReplay(dir, events, url);
  expect(replay.incidents).toMatchObject([{ head, repairHead: next, finding: expect.stringContaining("generic assertions"), result: expect.stringContaining("accepted") }]);
  expect(replay.revisions.get("gap-a")).toBe(next);
  expect(replay.withdrawn.size).toBe(0);
});
it.each([["OK", "passed"], ["ERROR", "still failing"], ["missing", "not confirmed"]])("binds the withdrawal to its own scan: %s", async (status, outcome) => {
  const { dir, events } = await fixture(status);
  const replay = await readReplay(dir, events, url);
  expect(replay.incidents).toMatchObject([{ head, withdrawn: next, count: 1, repair: expect.stringContaining("directly named"), result: expect.stringContaining(outcome) }]);
  expect(replay.withdrawn.has("gap-a")).toBe(true);
  expect(replay.final?.status).toBe(({ OK: "passed", ERROR: "rejected the pull request", missing: "unknown" } as Record<string, string>)[status]);
});
it("does not count a refused repair or an unrelated green scan as a withdrawal", async () => {
  const { dir, events } = await fixture("OK", "The new test did not fail with the bug");
  events.pop();
  events.push({ ...event("publish.gate", "passed", 4), workItem: "other" });
  const replay = await readReplay(dir, events, url);
  expect(replay.incidents[0].repair).toContain("did not catch the planted bug");
  expect(replay.incidents[0].result).toContain("not confirmed");
  expect(replay.withdrawn.size).toBe(0);
  expect((await readReplay(dir, events.slice(0, 1), url)).incidents[0].result).toContain("not confirmed");
  expect((await readReplay(dir, events.slice(1), url + "1")).incidents[0].head).toBeUndefined();
});
