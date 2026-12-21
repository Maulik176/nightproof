import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { account, writerFailures, type Row } from "../src/agents/handover.ts";
import type { LogEvent } from "../src/log.ts";
import type { Gap } from "../src/sonar/gap-report.ts";

function event(event: string, workItem: string, data?: unknown): LogEvent {
  return { event, workItem, agent: "writer", pid: 1, message: event, time: "2026-12-21T02:07:00Z", data };
}
it.each([
  { planted: 5, caught: 1, published: 2, carried: 1, earlier: 1, withdrawn: 1, local: 1, open: 1 },
  { planted: 4, caught: 1, published: 1, carried: 0, earlier: 0, withdrawn: 0, local: 1, open: 1 },
])("balances the $planted planted bugs separately from prior proofs and reopened gaps", night => {
  const rows: Row[] = [], gaps: Gap[] = [], events: LogEvent[] = [], withdrawn = new Set<string>();
  const add = (count: number, state: Row["state"], published: boolean, source?: string) => {
    for (let i = 0; i < count; i++) {
      const key = `gap-${rows.length}`;
      rows.push({ key, state, published, proven: state === "proven" || source === "withdrawn" });
      if (source === "earlier") gaps.push({ key, carriedProof: "trial" } as Gap);
      if (source === "carried" || source === "earlier") events.push(event("gap.carried", key));
      if (source === "withdrawn") withdrawn.add(key);
    }
  };
  add(night.published - night.carried, "proven", true);
  add(night.carried, "proven", true, "carried");
  add(night.earlier, "proven", true, "earlier");
  add(night.withdrawn, "gave-up", false, "withdrawn");
  add(night.local, "proven", false);
  add(night.open, "gave-up", false);
  const result = account(rows, gaps, events, { withdrawn, incidents: [], revisions: new Map() });
  expect(result.counts).toEqual({ published: night.published, withdrawn: night.withdrawn, earlier: night.earlier, local: night.local, unknown: 0 });
  expect(result.publishedCarried).toBe(night.carried);
  expect(result.open).toHaveLength(night.open);
  const { published, withdrawn: removed, local, unknown, earlier } = result.counts;
  expect(result.proofs).toBe(published + removed + local + unknown);
  expect(result.proofs + earlier + result.open.length).toBe(night.planted - night.caught + result.totalCarried);
});
it("does not infer a withdrawal or a local file from an unconfirmed publication", () => {
  const rows: Row[] = [{ key: "a", state: "gave-up", proven: true, published: false }, { key: "b", state: "proven" }];
  const result = account(rows, [], []);
  expect(result.counts).toMatchObject({ unknown: 2, local: 0, withdrawn: 0 });
  expect(result.proofs).toBe(2);
});
it("identifies the sandbox from structured stderr or a matching explicit event, not prose or another agent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diagnostics-"));
  try {
    const session = join(dir, "tirion-sessions", "sess_123");
    await mkdir(session, { recursive: true });
    const key = "close:gap-a", failure = event("tirion.failed", key);
    const entries = [event("tirion.session", key, { sessionId: "sess_123" }), failure];
    const path = join(session, "events.jsonl");
    await writeFile(path, 'broken serialize.c\n{"message":"serialize.c"}');
    expect(await writerFailures(dir, entries)).toEqual([]);
    await writeFile(path, JSON.stringify({ kind: "job_finished", payload: { job: { status: "failed", live_output: { stderr_tail: "file serialize.c" } } } }));
    expect(await writerFailures(dir, [...entries, failure])).toEqual([failure]);
    const full = event("tirion.sandbox.full", "night");
    expect(await writerFailures(dir, [failure, full, { ...failure, agent: "breaker" }, full])).toEqual([failure]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
