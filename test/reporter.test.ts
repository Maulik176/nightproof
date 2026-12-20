import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openLog } from "../src/log.ts";
import { report, summarize } from "../src/agents/reporter.ts";
it("lists unresolved empty Breaker files for a person without flagging a recovered hunt", () => {
  const base = { time: "2026-12-19T20:00:00Z", pid: 1, agent: "breaker", message: "Empty answer" };
  const events = ["a.ts", "b.ts", "a.ts"].map(file => ({ ...base, event: "breaker.empty", workItem: `hunt:${file}:r1`, data: { file, round: 1 } }));
  const text = summarize([...events, { ...base, event: "handoff", workItem: "hunt:b.ts:r1", data: {} }]);
  expect(text).toContain("Needs a person: Breaker returned no usable bugs for a.ts.");
  expect(text).not.toContain("no usable bugs for b.ts");
  expect(text.match(/no usable bugs for a.ts/g)).toHaveLength(1);
  const legacy = summarize([{ ...base, event: "hunt.failed", workItem: "hunt:old.ts:r1", data: { message: "Breaker returned no structurally valid bugs" } }]);
  expect(legacy).toContain("Needs a person: Breaker returned no usable bugs for old.ts.");
  expect(summarize([{ ...base, event: "hunt.failed", workItem: "not-a-hunt", data: { message: "Breaker returned no structurally valid bugs" } }])).not.toContain("Needs a person");
});
it("replays distinct verdicts, final states, failures and rejection reasons from the journal alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "report-"));
  try {
    const log = await openLog(dir);
    await log.append({ event: "gap.carried", workItem: "gap-old", message: "Kept gap" });
    for (const [bugId, state] of [["old", "gap"], ["a", "caught"], ["a", "caught"], ["b", "gap"], ["c", "unusable"]]) {
      await log.append({ event: "bug.resumed", message: "Checked", data: { result: { bugId, state } } });
    }
    for (const event of ["resumed", "job.wait"]) await log.append({ event, message: event });
    await log.append({ event: "shift.summary", message: "Finished", data: { gaps: [{ state: "not-reached" }, { state: "proven", published: true }, { state: "proven" }, { state: "proven", published: false }, { state: "gave-up", proven: true, published: false }], rejected: ["assertion did not fail"], failed: ["publish: unavailable"] } });
    await log.close(); await report(dir);
    const text = await readFile(join(dir, "report.md"), "utf8");
    for (const part of ["2 planted, 1 caught, 1 missed", "1 proven and published", "3 proven, not published yet", "1 not-reached", "Restarts: 1. Waits: 1.", "Tests rejected: 1.", "assertion did not fail", "publish: unavailable"]) expect(text).toContain(part);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
