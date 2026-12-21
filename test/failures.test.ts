import { expect, it } from "vitest";
import { failureGroups } from "../src/agents/failures.ts";
import type { LogEvent } from "../src/log.ts";

function event(message: string, kind = "job.wait"): LogEvent {
  return { pid: 1, workItem: "close:a", time: "2026-01-01T01:02:00Z", event: kind, message };
}
it("joins a diagnostic to one outcome only, by process and work item", () => {
  const first = event("error", "tirion.failed"), second = { ...first, time: "2026-01-01T01:04:00Z" };
  const outcome = event("Tirion did not complete");
  const events = [first, { ...outcome, pid: 2 }, outcome, second, { ...outcome, event: "job.failed" }];
  expect(failureGroups(events, new Set(), [first, second])).toEqual([{ cause: "Tirion", count: 3, unknown: 1,
    dominant: { fault: "sandbox compiler failure", count: 2, since: first.time } }]);
});
it("does not guess from a tie, a file name, or a previous interrupted attempt", () => {
  const diagnostic = event("error", "tirion.failed");
  const events = [diagnostic, event("new attempt", "job.started"), event("Tirion did not complete"), event("Tirion lost its connection"),
    { ...event("hunt:scanner.ts:r1: unavailable"), workItem: "hunt:scanner.ts:r1" }];
  expect(failureGroups(events, new Set(), [diagnostic])).toMatchObject([
    { cause: "Tirion", count: 2, unknown: 1, dominant: undefined }, { cause: "Unknown cause", count: 1, unknown: 1 }]);
});
it("separates explicit scanner deadlines, other scanner errors, offline failures and new agent causes", () => {
  const timeout = event("SonarQube scanner failed or timed out");
  const events = [timeout, event("SonarQube scanner failed"), event("The computer is offline"), { ...event("error"), agent: "indexer" }];
  expect(failureGroups(events, new Set([timeout]), [])).toMatchObject([
    { cause: "SonarQube scanner", count: 2, dominant: undefined }, { cause: "Connection", count: 1, dominant: { fault: "computer offline" } },
    { cause: "indexer", count: 1, unknown: 1 }]);
});
