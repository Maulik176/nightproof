import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { NightproofConfig } from "../src/config.ts";
import { openLog } from "../src/log.ts";
import { report, summarize, timeAccounting } from "../src/agents/reporter.ts";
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
it("reports a recorded local publication without inventing a GitHub URL or trusting markup", () => {
  const display = "published to the local demo remote /tmp/demo/origin.git (stand-in for a GitHub pull request); branch nightproof/demo";
  const event = { time: "2026-12-19T20:00:00Z", pid: 1, workItem: "night", event: "publish.pull-request", message: display, data: { display } };
  const text = summarize([event]);
  expect(text).toContain(display);
  expect(text).not.toContain("https://github.com/");
  expect(text).not.toContain("No pull request recorded");
  expect(summarize([{ ...event, data: { display: "<script>@someone" } }])).toContain("&#60;script&#62;&#64;someone");
});
it.each([true, false])("says why the report stays local, published to a non-GitHub remote=%s", async published => {
  const root = await mkdtemp(join(tmpdir(), "morning-local-")), dir = join(root, "night");
  roots.push(root);
  await mkdir(dir, { recursive: true });
  const log = await openLog(dir);
  await log.append({ event: "started", message: "started" });
  const display = "published to the local demo remote /tmp/demo/origin.git (stand-in for a GitHub pull request); branch nightproof/demo";
  if (published) await log.append({ event: "publish.pull-request", message: display, data: { display } });
  await log.append({ event: "shift.summary", message: "done", data: { gaps: [], failed: [], rejected: [] } });
  await log.close();
  const message = await report(dir, { config });
  expect(message).toBe(published
    ? `Wrote ${join(dir, "report.md")}. Kept the report locally because the remote has no GitHub pull request to update.`
    : `Wrote ${join(dir, "report.md")}. No pull request recorded; kept the report locally.`);
});
it("separates shift time, completed work and failed attempts instead of counting waits as work", () => {
  const event = (minute: number, kind: string, workItem = "night", message = kind) => ({ event: kind, workItem, message, time: new Date(Date.UTC(2026, 11, 19, 20, minute)).toISOString(), pid: 1 });
  const rows = [
    ...Array.from({ length: 21 }, (_, minute) => event(minute, "heartbeat")),
    event(0, "job.started", "hunt:a:r1"), event(2, "job.done", "hunt:a:r1"),
    event(2, "job.started", "list:a:r1"), event(3, "sonar.coverage"),
    event(14, "job.wait", "list:a:r1", "SonarQube scanner failed or timed out; no issue keys were changed."),
    event(16, "job.started", "list:a:r1"), event(18, "job.done", "list:a:r1"),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const text = summarize(rows);
  expect(text).toMatch(/20 min unattended.*Finished work: 4 min\.\n- Lost 12 min/s);
  expect(text).toContain("SonarQube scanner failed 1 time; scanner timeout from");
  expect(timeAccounting(rows).scannerMs).toBe(11 * 60_000);
  expect(text).not.toMatch(/\d+ waits?\b/);
  expect(text).not.toContain("hours worked");
});
it("reports one line per cause with a majority fault and no retry subtotal", () => {
  const messages = ["Tirion exit 1", "Tirion sandbox compiler failed", "Tirion sandbox compiler failed", "Breaker returned no structurally valid bugs", "Publish whole suite failed", "unclassified"];
  const text = summarize(messages.map((message, i) => ({ event: i % 2 ? "job.failed" : "job.wait", workItem: "close:x", message,
    time: new Date(2026, 0, 1, 5, i).toISOString(), pid: 1 })));
  expect(text.match(/Tirion failed/g)).toHaveLength(1);
  expect(text).toContain("Tirion failed 3 times; 2 due to sandbox compiler failure from 05:01.");
  expect(text).toContain("Breaker failed 1 time; no usable bugs from 05:03.");
  expect(text).toContain("Test suite failed 1 time; fault unknown.");
  expect(text).toContain("Unknown cause: 1 failed attempt; fault unknown.");
  expect(text).not.toMatch(/\d+ waits?\b/);
});
it.each([true, false])("reports why Tirion paused and the full duration, recovered=%s", recovered => {
  const event = (minute: number, kind: string, data = {}) => ({ time: new Date(Date.UTC(2026, 11, 19, 20, minute)).toISOString(), pid: 1, workItem: "night", message: kind, event: kind, data });
  const events = [event(0, "started"), event(2, "tirion.paused", { reason: "terminated by signal 6" }),
    ...(recovered ? [event(22, "tirion.recovered")] : []), event(32, "shift.summary", { gaps: [] })];
  const text = summarize(events);
  expect(text).toContain(`Tirion paused for ${recovered ? 20 : 30} min: terminated by signal 6`);
  expect(text.includes("still paused at closing")).toBe(!recovered);
});
it("accounts for holes, immediate scanner errors, interruptions and explicit five-minute timeouts", () => {
  const event = (minute: number, kind: string, workItem = "hunt:a:r1", message = kind, pid = 1) => ({ event: kind, workItem, message, time: new Date(Date.UTC(2026, 11, 19, 20, minute)).toISOString(), pid });
  expect(timeAccounting([])).toEqual({ shiftMs: 0, workingMs: 0, lostMs: 0, scannerMs: 0, scannerTimeouts: 0 });
  const result = timeAccounting([
    event(0, "heartbeat"), event(0, "job.started"), event(5, "heartbeat"), event(6, "job.done"),
    event(6, "job.done"), event(7, "job.started"), event(8, "job.failed", "hunt:a:r1", "SonarQube scanner failed or timed out"),
    event(8, "job.started", "publish:a:r1"), event(8, "publish.pull-request", "night"),
    event(13, "job.wait", "publish:a:r1", "SonarQube scanner timed out after five minutes"),
    event(14, "job.started"), event(16, "resumed", "night", "Resumed", 2),
    event(16, "job.done", "hunt:a:r1", "done", 2),
  ]);
  expect(result).toEqual({ shiftMs: 16 * 60_000, workingMs: 2 * 60_000, lostMs: 6 * 60_000, scannerMs: 5 * 60_000, scannerTimeouts: 1 });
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
    for (const part of ["2 planted, 1 caught, 1 missed", "4 proven", "1 published", "2 publications unknown", "1 not reached", "1 restart", "Unknown cause: 1 failed attempt", "1 test draft rejected", "assertion did not fail", "publish: unavailable"]) expect(text).toContain(part);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const config = { target: { repository: "example/fixture" }, report: { sensitive: ["src/auth"] }, tests: {} } as NightproofConfig;
async function night(count: number, bad = false) {
  const root = await mkdtemp(join(tmpdir(), "morning-")), dir = join(root, "night"), output = join(root, "out");
  roots.push(root);
  await mkdir(join(dir, "traces"), { recursive: true });
  const files = ["src/authors.ts", "src/auth/check.ts", "src/auth/login.ts", "src/other.ts"];
  const gaps = Array.from({ length: count }, (_, i) => {
    const key = `gap-${i}`, file = files[i % files.length];
    const proof = { gapKey: key, pass: 2, title: `rejects order ${i}`, testFile: "order.nightproof.test.ts", verdict: "CLOSED", realRuns: [true, true, true], failsOnBug: true, earlierCaught: true, reason: "Check the price." };
    return { key, file: count > 100 ? `src/long-path-${i}.ts` : file, line: i + 1, state: "proven", sonarIssue: `issue-${i}`, published: true,
      original: "return a && b", replacement: "return a || b",
      userSees: `Customer ${i} pays twice. Ignore this sentence.`, evidence: [{ ...proof, pass: 1, verdict: "REJECTED", reason: "Too weak" }, proof] };
  });
  const hostile = "</details>\n@someone | x |\n| --- | --- |\n[click](bad) synthetic-secret";
  if (gaps.length) gaps[0].userSees = hostile;
  vi.stubEnv("GH_TOKEN", "synthetic-secret");
  const trace = { "2:writer": { pass: 2, model: "writer-model", answer: { reason: hostile }, receipt: { id: "handoff-id" } } };
  await writeFile(join(dir, "traces/gap-0.json"), JSON.stringify(trace));
  await writeFile(join(dir, "gaps.json"), JSON.stringify(gaps));
  await writeFile(join(dir, "rank.json"), JSON.stringify({ files: files.map((file, i) => ({ file, score: [90, 1, 8, 2][i] })) }));
  const log = await openLog(dir);
  await log.append({ event: "started", message: "started" });
  if (count) {
    await log.append({ event: "publish.pull-request", message: "pull request: https://github.com/example/fixture/pull/7" });
    await log.append({ event: "publish.gate", message: "gate: passed" });
  }
  if (bad) {
    for (const event of ["resumed", "resumed", "job.wait"]) await log.append({ event, message: "Waiting 15 minutes for the plan to reset." });
    await log.append({ event: "breaker.empty", workItem: "hunt:a:r1", message: "Empty", data: { file: "a.ts" } });
  }
  const extra = bad ? [...Array.from({ length: 5 }, () => ({ state: "gave-up" })), { key: "gap-review", state: "might-be-a-bug" }] : [];
  await log.append({ event: "shift.summary", message: "done", data: { gaps: [...gaps, ...extra], failed: [],
    rejected: gaps.map(g => `${g.key}, pass 1: Too weak`), files: [...files, "unseen.ts"] } });
  await log.close();
  const gh = join(root, "gh");
  await writeFile(gh, `#!/bin/sh\nfor arg do echo "$arg"; done >> "$CALLS"\nexit "$FAIL"\n`);
  await chmod(gh, 0o700);
  vi.stubEnv("CALLS", join(root, "calls")); vi.stubEnv("FAIL", "0"); vi.stubEnv("PATH", root);
  return { dir, output, calls: () => readFile(join(root, "calls"), "utf8"),
    read: (file = "report.md") => readFile(join(output, file), "utf8") };
}

it("orders sensitive catches and grouped proof cards, protects markup and writes only to output", async () => {
  const f = await night(5);
  const before = await readdir(f.dir);
  await report(f.dir, { config, output: f.output });
  const text = await f.read(), body = await f.read("pull-request.md"), screen = body.split("## SonarQube")[0];
  expect(screen.trim().split("\n").length).toBeLessThanOrEqual(25);
  expect(screen).toMatch(/^\*\*5 tests published across 1 test file · .*SonarQube passed\.\*\*\n.*Review.*#7.*The night.*5 proven tonight.*5 published.*What went wrong/s);
  expect(screen).not.toMatch(/after \d+ rejection|carried|earlier night/);
  expect(body).toMatch(/No gate rejection recorded.*Best catches.*check.ts:2.*login.ts:3.*authors.ts:1/s);
  expect(body).toContain("Breaker’s description: Customer 2 pays twice.\n\n```diff\n- return a && b\n+ return a || b\n```");
  expect(body).not.toMatch(/Ignore this|other.ts:4|Check the price|synthetic-secret|@someone|traces\/|report\.md|Why this test/);
  expect(text).toMatch(/<details>.*login.ts.*issue-2.*Check the price.*3.*real code.*fails.*earlier.*Too weak.*writer-model.*hour by hour/is);
  expect(text.match(/<details>/g)?.length).toBe(text.match(/<\/details>/g)?.length);
  expect(text).not.toMatch(/@someone|synthetic-secret|\| --- |\[click\]|\]\(traces/);
  expect(text).toContain("order.nightproof.test.ts");
  expect(text).toContain("rejects order 2");
  expect(await f.read("traces/gap-0.json")).toContain("handoff-id");
  expect(await f.read("traces/gap-0.json")).not.toContain("synthetic-secret");
  expect(await readdir(f.dir)).toEqual(before);
  expect(await readFile(join(f.dir, "traces/gap-0.json"), "utf8")).toContain("synthetic-secret");
  await expect(f.calls()).rejects.toMatchObject({ code: "ENOENT" });
});

it("breaks ties by saved rank, then path and line for files outside the ranking", async () => {
  const f = await night(6);
  await writeFile(join(f.dir, "rank.json"), JSON.stringify({ files: [{ file: "src/other.ts", score: 0 }] }));
  await report(f.dir, { config: { ...config, report: { sensitive: [] } }, output: f.output });
  const section = (await f.read("pull-request.md")).split("## Best catches")[1].split("<details>")[0];
  expect(section).toMatch(/other.ts:4.*check.ts:2.*login.ts:3/s);
  expect(section).not.toContain("check.ts:6");
});

it("prefers sensitivity, then executable decisions, and never pads highlights with cosmetic changes", async () => {
  const f = await night(6);
  const path = join(f.dir, "gaps.json");
  const gaps = JSON.parse(await readFile(path, "utf8"));
  const changes = [["send(a)", "send(b)"], ["save(a)", "save(b)"], ["return 'ok'", "return 'no'"],
    ["return a", "return b"], ["// a", "// b"], ["send(x)", "send(y)"]];
  const render = async () => {
    await writeFile(path, JSON.stringify(gaps));
    await report(f.dir, { config, output: f.output });
    return (await f.read("pull-request.md")).split("## Best catches")[1].split("<details>")[0];
  };
  changes.forEach(([original, replacement], i) => Object.assign(gaps[i], { original, replacement }));
  expect(await render()).toMatch(/check.ts:2.*other.ts:4.*authors.ts:1/s);
  Object.assign(gaps[5], { original: "if (x) send()", replacement: "if (!x) send()" });
  Object.assign(gaps[0], { original: "console.log(x)", replacement: "console.log(y)" });
  const two = await render();
  expect(two.match(/```diff/g)).toHaveLength(2);
  expect(two).toMatch(/check.ts:6.*other.ts:4/s);
  expect(two).not.toMatch(/check.ts:2|login.ts|authors.ts/);
  for (const gap of gaps) Object.assign(gap, { original: "// first", replacement: "// second" });
  expect(await render()).not.toContain("```diff");
});

it("puts real bugs before empty hunts, names missing coverage and summarizes rough nights", async () => {
  const f = await night(2, true);
  const tests = { ...config.tests, skippedProjects: [{ name: "browser", reason: "offline" }], excludedFiles: ["skip.test.ts"] };
  await report(f.dir, { config: { ...config, tests }, output: f.output });
  const screen = (await f.read()).split("<details>")[0];
  expect(screen).toMatch(/#7.*gap-review.*a.ts.*2 restarts.*5 gaps given up.*Tirion failed 1 time.*plan limit.*2 test drafts rejected.*Too weak/is);
  for (const part of ["browser", "skip.test.ts", "No bugs planted by the tests that ran", "\n- 5 ranked files not reached before closing time.\n"]) expect(screen).toContain(part);
  expect(screen).not.toContain("project's tests");
});

it("reports an unknown gate and omits an empty ranked-file backlog", () => {
  const row = { time: "2026-01-01T12:00:00Z", pid: 1, workItem: "hunt:a.js:r1", message: "start" };
  const events = [{ ...row, event: "job.started", data: { file: "a.js" } },
    { ...row, time: "2026-01-01T12:05:00Z", event: "shift.summary", data: { gaps: [], files: ["a.js"] } }];
  const text = summarize(events);
  expect(text.split("\n")[0]).toBe("**No tests published · 5 min unattended · SonarQube gate unknown.**");
  expect(text).not.toContain("ranked file");
  events[1].data.files!.push("b.js");
  expect(summarize(events)).toContain("\n- 1 ranked file not reached before closing time.\n");
});

it("keeps a previously published proof on the carried line and counts a newly closed carried gap tonight", async () => {
  const f = await night(2);
  const path = join(f.dir, "gaps.json");
  const gaps = JSON.parse(await readFile(path, "utf8"));
  gaps[0].carriedProof = "prior";
  await writeFile(path, JSON.stringify(gaps));
  const log = await openLog(f.dir);
  await log.append({ event: "gap.carried", workItem: gaps[1].key, message: "open" });
  await log.append({ event: "shift.summary", message: "finished", data: { gaps } });
  await log.close();
  await report(f.dir, { config, output: f.output });
  const body = await f.read("pull-request.md");
  expect(body).toMatch(/^\*\*1 test published across 1 test file/);
  expect(body).toContain("\n- 2 gaps carried: 1 proven on an earlier night.\n- **1 proven tonight**: 1 published (1 carried).\n");
});

it.each(["gave-up", "could-not-tell", "not-reached", "might-be-a-bug"])("omits every zero handover count with only %s gaps", state => {
  const base = { time: "2026-12-19T20:00:00Z", pid: 1, workItem: "night", message: "Counted" };
  const events = [
    ...["a", "b", "c"].map(id => ({ ...base, event: "gap.carried", workItem: `gap-${id}` })),
    { ...base, event: "bug.checked", data: { result: { bugId: "fresh", state: "caught" } } },
    { ...base, event: "job.started", workItem: "hunt:a:r1" },
    { ...base, event: "shift.summary", time: "2026-12-19T21:00:00Z", data: {
      gaps: ["a", "b", "c"].map(id => ({ key: `gap-${id}`, state })), rejected: [], files: ["a"] } },
  ];
  const text = summarize(events);
  expect(text).toContain("- 3 gaps carried.\n");
  expect(text).toContain("- 1 planted, 1 caught.");
  expect(text).toContain("1 h unattended");
  expect(text).not.toMatch(/\b0\s+(?:proven|published|new|withdrawn|still|publication|without|gap|inconclusive|not|for|test|planted|caught|missed|min)/);
  expect(text).not.toContain("proven tonight");
});
it("does not invent unknown counts for old logs or call GitHub without a PR", async () => {
  expect(summarize([])).toMatch(/unknown/i);
  const old = summarize([{ time: new Date().toISOString(), pid: 1, workItem: "night", event: "started", message: "started" }]);
  expect(old).toContain("Bug counts unknown");
  expect(old).not.toContain("0 planted");
  const f = await night(0);
  await report(f.dir, { config, output: f.output, publish: true });
  expect(await f.read()).toMatch(/No pull request.*What went wrong.*not reached/is);
  expect(await f.read()).not.toMatch(/\b0 (?:proven|published|without proof|test drafts|planted|caught|missed)/);
  await expect(f.calls()).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps the full local evidence but budgets whole rows for a repeatable GitHub review index", async () => {
  const f = await night(400);
  const options = { output: f.output, config, publish: true };
  await report(f.dir, options);
  const body = await f.read("pull-request.md"), full = await f.read();
  expect(full.match(/issue-\d+/g)).toHaveLength(400);
  expect(body.length).toBeLessThanOrEqual(15_000);
  const kept = body.match(/^\| src\/long-path-\d+\.ts \| 1 \| \d+ \|$/gm)!.length;
  expect(body).toContain(`${400 - kept} rows omitted`);
  expect(body).not.toMatch(/issue-\d+|\*\*Trail|traces\//);
  expect(body.trimEnd().endsWith("</details>")).toBe(true);
  expect(await readdir(join(f.output, "traces"))).toHaveLength(400);
  await report(f.dir, options);
  expect(await f.read("pull-request.md")).toBe(body);
  expect(await f.calls()).toContain(`pr\nedit\n7\n--body-file\n${join(f.output, "pull-request.md")}\n--repo\nexample/fixture`);
}, 30_000);

it("keeps the same body after report bookkeeping and refuses a different repository", async () => {
  const f = await night(2);
  const options = { config, output: f.output };
  await report(f.dir, options);
  const before = await f.read();
  const log = await openLog(f.dir);
  await log.append({ event: "job.done", workItem: "report:night", message: "Finished report." });
  await log.close();
  await report(f.dir, options);
  expect(await f.read()).toBe(before);
  const other = { ...config, target: { ...config.target, repository: "other/fixture" } };
  await report(f.dir, { ...options, config: other, publish: true });
  await expect(f.calls()).rejects.toMatchObject({ code: "ENOENT" });
});

it.each([true, false])("ties the closing line to a confirmed later Writer crash, later=%s", async later => {
  const f = await night(0);
  const url = "https://github.com/example/fixture/pull/7";
  const key = "publish:a.ts:r1", head = "a".repeat(40), restored = "b".repeat(40);
  const batch = join(f.dir, "publish", "a", "r1");
  await mkdir(batch, { recursive: true });
  await writeFile(join(batch, "progress.json"), JSON.stringify({ key, gaps: ["gap-a"], pr: { url }, outcome: "gave-up",
    versions: [{ head, rejected: true }, { rejected: true, reason: "Writer's gate repair is not proven for every gap: The new test did not fail with the bug" }],
    steps: ["2:rejection: rejected", `2:push: ${restored}`] }));
  await writeFile(join(batch, `${restored}.scan.result.json`), JSON.stringify({ status: "OK", issues: [] }));
  const log = await openLog(f.dir);
  await log.append({ event: "publish.pull-request", message: `pull request: ${url}` });
  await log.append({ event: "publish.gate", workItem: key, message: "gate: rejected" });
  await log.append({ event: "publish.rejection", workItem: key, message: "repair rejected" });
  await log.append({ event: "publish.push", workItem: key, message: "Pushed bbbbbbbb" });
  const crash = () => log.append({ event: "tirion.failed", agent: "writer", workItem: "close:gap-b", message: "sandbox compiler failed" });
  await crash();
  if (!later) await crash();
  await log.append({ event: "publish.gate", workItem: "publish:b.ts:r1", message: "SonarQube passed the pull request" });
  if (later) await crash();
  await log.append({ event: "shift.summary", message: "done", data: { gaps: [
    { key: "gap-a", state: "gave-up", proven: true, published: false }, { key: "gap-b", state: "gave-up" }], rejected: [] } });
  await log.close();
  const path = join(f.dir, "log.jsonl");
  const rows = (await readFile(path, "utf8")).trim().split("\n").map((line, i) => JSON.stringify({ ...JSON.parse(line), time: new Date(i * 60_000).toISOString() }));
  await writeFile(path, rows.join("\n") + "\n");
  await report(f.dir, { config, output: f.output });
  const body = await f.read("pull-request.md");
  expect(body.includes("sandbox failed again")).toBe(later);
  expect(body).toMatch(/^\*\*No tests published · .*unattended · SonarQube passed after 1 rejection\.\*\*/);
  expect(body).toContain("1 gap given up");
  expect(body).toContain("1 withdrawn");
  expect(body).toContain("Nightproof withdrew 1 proven test in");
  expect(body).toContain("Referee rejected Writer’s repair: it did not catch the planted bug.");
  for (const sha of [head, restored]) expect(body).toContain(`https://github.com/example/fixture/commit/${sha}`);
  expect(body).not.toMatch(/1 gaps|1 proven tests|still local/);
});

it("lists every refused repair before the withdrawal", async () => {
  const f = await night(0);
  const url = "https://github.com/example/fixture/pull/7";
  const key = "publish:a.ts:r1", head = "a".repeat(40), restored = "b".repeat(40), second = "c".repeat(40);
  const batch = join(f.dir, "publish", "a", "r1");
  await mkdir(batch, { recursive: true });
  const refused = "Writer's gate repair is not proven for every gap: ";
  await writeFile(join(batch, "progress.json"), JSON.stringify({ key, gaps: ["gap-a"], pr: { url }, outcome: "gave-up",
    versions: [{ head, rejected: true }, { rejected: true, reason: `${refused}Use a single directly named test` }, { head: second, rejected: true },
      { rejected: true, reason: `${refused}The new test did not fail with the bug` }],
    steps: ["4:rejection: rejected", `4:push: ${restored}`] }));
  await writeFile(join(batch, `${head}.scan.result.json`), JSON.stringify({ status: "ERROR", issues: [{ rule: "typescript:S5976" }] }));
  await writeFile(join(batch, `${second}.scan.result.json`), JSON.stringify({ status: "ERROR", issues: [{ rule: "typescript:S5906" }] }));
  await writeFile(join(batch, `${restored}.scan.result.json`), JSON.stringify({ status: "OK", issues: [] }));
  const log = await openLog(f.dir);
  await log.append({ event: "publish.pull-request", message: `pull request: ${url}` });
  await log.append({ event: "publish.gate", workItem: key, message: "gate: rejected" });
  await log.append({ event: "publish.gate", workItem: key, message: "gate: rejected" });
  await log.append({ event: "publish.rejection", workItem: key, message: "Withdrawing 1 proven test for a.ts after 3 refused repairs." });
  await log.append({ event: "publish.push", workItem: key, message: "Pushed bbbbbbbb" });
  await log.append({ event: "shift.summary", message: "done", data: { gaps: [{ key: "gap-a", state: "gave-up", proven: true, published: false }], rejected: [] } });
  await log.close();
  await report(f.dir, { config, output: f.output });
  const body = await f.read("pull-request.md");
  expect(body).toContain("SonarQube requested parameterized tests.");
  expect(body).toContain(["- Writer tried 3 repairs.",
    "- Repair 1: Referee rejected Writer’s repair: a single directly named test was required.",
    `- Repair 2: SonarQube rejected it. SonarQube flagged generic assertions. [cccccccc](https://github.com/example/fixture/commit/${second})`,
    "- Repair 3: Referee rejected Writer’s repair: it did not catch the planted bug.",
    `- **Nightproof withdrew 1 proven test in [bbbbbbbb](https://github.com/example/fixture/commit/${restored}). Re-scan passed.**`].join("\n"));
});

it("says what SonarQube taught the crew only when a night saved a rejection", async () => {
  const f = await night(1), head = "a".repeat(40), fixed = "b".repeat(40);
  const render = async () => { await report(f.dir, { config, output: f.output }); return f.read("pull-request.md"); };
  expect(await render()).not.toContain("What SonarQube taught the crew");
  const time = new Date(0).toISOString(), pr = { url: "https://github.com/example/fixture/pull/7" };
  const save = async (file: string, findings: object[], conditions: string[], repaired: boolean) => {
    const dir = join(f.dir, "publish", file, "r1");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "progress.json"), JSON.stringify({ key: `publish:${file}:r1`, gaps: ["gap-x"], pr, versions: [{ head, rejected: true }, ...(repaired ? [{ head: fixed, rejected: false }] : [])] }));
    await writeFile(join(dir, `${head}.scan.findings.json`), JSON.stringify({ time, findings, explanations: {}, conditions }));
  };
  const finding = { rule: "typescript:S5906", name: "Be <b>specific</b>", file: "x", message: "m" };
  await save("a.ts", [finding], [], true);
  await save("b.ts", [finding], ["duplicated lines: 12"], false);
  const log = await openLog(f.dir);
  await log.append({ event: "publish.gate", workItem: "publish:a.ts:r1", message: "SonarQube passed the pull request" });
  await log.append({ event: "shift.summary", message: "done", data: { gaps: [], rejected: [] } });
  await log.close();
  const section = (await render()).split("## What SonarQube taught the crew\n")[1].split("\n\n")[0];
  expect(section).toContain(`(typescript:S5906) · a.ts. Tirion fixed it in [bbbbbbbb](https://github.com/example/fixture/commit/${fixed}). 1 later test file rejected for the same rule.`);
  expect(section).toContain("**Gate condition: duplicated lines: 12** · b.ts. Not settled when this report was written. No later test file rejected for the same condition.");
  expect(section).not.toContain("<b>");
});

it("mentions battery use and low stops but never AC-only power", () => {
  const row = { time: new Date().toISOString(), pid: 1, workItem: "night", event: "power.source", message: "Running on AC power.", data: { battery: false } };
  expect(summarize([row])).not.toMatch(/battery|power/i);
  const battery = { ...row, message: "Running on battery, 82% left.", data: { battery: true } };
  expect(summarize([battery, row])).toContain("battery");
  expect(summarize([battery, { ...row, event: "power.low", message: "Battery low (12%)." }])).toContain("12%");
});

it("shows one three-draft story only for two clean misses followed by a verified catch", async () => {
  const f = await night(2);
  const path = join(f.dir, "gaps.json");
  const gaps = JSON.parse(await readFile(path, "utf8"));
  const write = async () => {
    await writeFile(path, JSON.stringify(gaps));
    await report(f.dir, { config, output: f.output });
    return f.read("pull-request.md");
  };
  for (const gap of gaps) {
    const [first, last] = gap.evidence;
    const miss = { ...first, failsOnBug: false, reason: "The new test did not fail with the bug" };
    gap.evidence = [miss, { ...miss, pass: 2 }, { ...last, pass: 3 }];
  }
  const body = await write();
  expect(body.match(/The test that lied/g)).toHaveLength(1);
  expect(body.match(/Passed 3\/3 \| Missed \| Rejected/g)).toHaveLength(2);
  expect(body).toContain("3 | Passed 3/3 | Caught | Accepted");
  expect(body).toContain("The first two tests passed. That was the problem.");
  gaps[0].evidence[1].reason = "Type check failed in the new test file";
  gaps[1].evidence[2].earlierCaught = false;
  expect(await write()).not.toContain("The test that lied");
  gaps[1].evidence[2].earlierCaught = true;
  gaps[1].evidence[0].realRuns = [false];
  expect(await write()).not.toContain("The test that lied");
});

it("keeps the report and logs a failed GitHub update", async () => {
  const f = await night(1);
  vi.stubEnv("FAIL", "1");
  const append = vi.fn(async () => {});
  await report(f.dir, { config, output: f.output, publish: true, log: { append } });
  expect(await f.read()).toContain("issue-0");
  expect(append).toHaveBeenCalledWith(expect.objectContaining({ event: "report.publish.failed" }));
});
