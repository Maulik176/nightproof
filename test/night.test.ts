import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { fixture, suggestions } from "./hunt-fixture.ts";
import { hasConnection, preflight, lockNight, nextClosing, prepareNight, requirePower, sweepTemps } from "../src/night.ts";
import { readGaps, saveGaps, type Gap } from "../src/sonar/gap-report.ts";
import { rankFiles } from "../src/sonar/rank.ts";
import { projectStateRoot } from "../src/config.ts";
import { openMemory } from "../src/memory.ts";
vi.mock("../src/sonar/rank.ts", () => ({ rankFiles: vi.fn() }));
let dir: string;
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("probes both services within ten seconds and accepts any HTTP answer", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  expect(await hasConnection("https://sonar.invalid")).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, options] of fetcher.mock.calls) expect(options?.signal).toBeInstanceOf(AbortSignal);
  fetcher.mockResolvedValueOnce(new Response("", { status: 503 }));
  expect(await hasConnection("https://sonar.invalid")).toBe(true);
});
it("stops hung connectivity probes after ten seconds", async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  vi.stubGlobal("fetch", vi.fn((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(Error("no route")), { once: true });
  })));
  try {
    let settled = false;
    const pending = hasConnection().then(result => { settled = true; return result; });
    await vi.advanceTimersByTimeAsync(9_999); expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1); expect(await pending).toBe(false);
    expect(timeout).toHaveBeenCalledWith(10_000);
  } finally { vi.useRealTimers(); }
});
it.each([401, 403, 503, "invalid JSON", "no route"])("normalizes SonarQube preflight failure %s", async failure => {
  const f = await fixture(); dir = f.directory; vi.stubEnv("SONAR_TOKEN", "synthetic-secret");
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (failure === "no route") throw Error("synthetic-secret");
    return new Response("invalid JSON", { status: typeof failure === "number" ? failure : 200 });
  }));
  await expect(preflight(f.config)).rejects.toThrow("SonarQube could not accept SONAR_TOKEN");
});
it.each(["token", "sonar", "auth", "tirion", "branch", "dirty"])("refuses a new night on bad %s without leaking credentials", async bad => {
  const f = await fixture(); dir = f.directory;
  vi.stubEnv("SONAR_TOKEN", bad === "token" ? "" : "synthetic-secret");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ valid: bad !== "sonar" }))));
  const check = vi.fn(async (command: string, args: readonly string[], options: { timeout?: number }) => {
    expect(options.timeout).toBe(120_000);
    if (command === "gh" && bad === "auth" || command === "tirion" && bad === "tirion") throw Error("synthetic-secret");
    return { stdout: command === "git" ? args.includes("status") ? bad === "dirty" ? "?? surprise" : "" : bad === "branch" ? "feature" : "main" : "ready" };
  });
  const message = { token: "SONAR_TOKEN", sonar: "SonarQube", auth: "gh", tirion: "Tirion", branch: "main", dirty: "clean" }[bad];
  await expect(preflight(f.config, check)).rejects.toThrow(message);
  await expect(preflight(f.config, check)).rejects.not.toThrow("synthetic-secret");
});
it("accepts a ready target without giving credentials to Tirion", async () => {
  const f = await fixture(); dir = f.directory; vi.stubEnv("SONAR_TOKEN", "synthetic-secret");
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"valid":true}')));
  const check = vi.fn(async (command: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv }) => {
    if (command === "tirion") expect(options.env).not.toHaveProperty("SONAR_TOKEN");
    return { stdout: command === "git" && args.includes("branch") ? "main" : "" };
  });
  await preflight(f.config, check);
});
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
it("uses tomorrow morning at night, and today's closing time before dawn", () => {
  for (const [hour, day] of [[23, 20], [4, 19]]) expect(new Date(nextClosing("08:30", new Date(2026, 11, 19, hour)))).toEqual(new Date(2026, 11, day, 8, 30));
  expect(() => nextClosing("24:00")).toThrow("HH:MM");
});
it("requires AC on macOS, never invokes pmset elsewhere", async () => {
  const batt = vi.fn(async () => ({ stdout: "Now drawing from 'Battery Power'", stderr: "" }));
  await requirePower("linux", batt); expect(batt).not.toHaveBeenCalled();
  await expect(requirePower("darwin", batt)).rejects.toThrow("AC power");
  await requirePower("darwin", async () => ({ stdout: "Now drawing from 'AC Power'", stderr: "" }));
});
it("excludes live writers, takes over a stale PID, and only removes abandoned temp directories", async () => {
  const f = await fixture(); dir = f.directory;
  const lock = join(f.nightDir, "shift.pid");
  await writeFile(lock, "2147483647");
  const owner = await lockNight(f.nightDir);
  expect(owner.stale).toBe(true); expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  await expect(lockNight(f.nightDir)).rejects.toThrow("Another shift"); await owner.release();
  await writeFile(lock, String(process.pid)); await expect(lockNight(f.nightDir)).rejects.toThrow("owns");
  for (const name of [".gaps.json-abc123", ".keep-ABC123", "keep"]) await mkdir(join(f.nightDir, "hunt", name), { recursive: true });
  await writeFile(join(f.nightDir, "hunt/.keep-ABC123/notes"), "keep");
  await sweepTemps(f.nightDir); expect(await readdir(join(f.nightDir, "hunt"))).toEqual([".keep-ABC123", "keep"]);
});
it("keeps memory and carried gaps apart even with identical file names, night names and gap keys", async () => {
  const f = await fixture(); dir = f.directory;
  const a = projectStateRoot(f.config, join(dir, "a.json")), b = projectStateRoot(f.config, join(dir, "b.json"));
  const memories = await Promise.all([a, b].map(root => openMemory(join(root, "memory.sqlite"), f.log)));
  try {
    await memories[0].rememberWriter("price.js", "same-key", "Project A rejection", "Project A evidence");
    expect(await memories[1].recallWriter("price.js")).toEqual([]);
    expect(await memories[0].recallWriter("price.js")).toHaveLength(1);
  } finally { memories.forEach(memory => memory.close()); }
  const previous = join(a, "older"); await mkdir(previous);
  await writeFile(join(previous, "shift.json"), JSON.stringify({ folder: f.target, projectKey: f.config.sonarqube.projectKey }));
  await saveGaps(previous, [{ ...suggestions[0], id: "same", key: "gap-same", file: "price.js", state: "not-reached", line: 1, round: 1, sonarIssue: null }]);
  vi.mocked(rankFiles).mockResolvedValue([]);
  for (const root of [a, b]) {
    const night = join(root, "tonight"); await mkdir(night);
    await prepareNight(f.config, night, "08:30", ["price.js"], f.log);
  }
  expect(await readGaps(join(a, "tonight"))).toHaveLength(1);
  expect(await readGaps(join(b, "tonight"))).toEqual([]);
});
it.each([undefined, "gave-up"])("re-closes a proof whose publish outcome was %s", async outcome => {
  const f = await fixture(); dir = f.directory; const old = join(dir, "older");
  await mkdir(join(old, "publish", "file", "r1"), { recursive: true });
  await writeFile(join(old, "shift.json"), JSON.stringify({ folder: f.target, projectKey: "fixture" }));
  await writeFile(join(old, "publish", "file", "r1", "progress.json"), JSON.stringify({ outcome, gaps: ["gap-open"] }));
  await saveGaps(old, [{ ...suggestions[2], id: "open", key: "gap-open", file: "price.js", state: outcome ?? "proven", line: 3, round: 1, sonarIssue: null,
    evidence: [{ verdict: "CLOSED", title: "discount" }] } as Gap]);
  vi.mocked(rankFiles).mockResolvedValue([]);
  await prepareNight(f.config, f.nightDir, "08:30", ["price.js"], f.log);
  const [gap] = await readGaps(f.nightDir);
  expect(gap).toMatchObject({ state: "not-reached", key: "gap-open" });
  expect(gap).not.toHaveProperty("carriedProof");
  expect(gap.evidence).toEqual([]);
});
it("carries unfinished and unmerged proofs, not terminal or merged tests, and pins the plan on restart", async () => {
  const f = await fixture(); dir = f.directory;
  const old = join(dir, "older"), file = "price.nightproof.test.ts";
  await mkdir(join(old, "tests"), { recursive: true });
  const source = "import {it} from 'vitest'; it('merged', () => {});";
  await writeFile(join(f.target, file), source); await f.git("add", file);
  await f.git("-c", "user.name=Test", "-c", "user.email=a@example.invalid", "commit", "-qm", "Merge one proof"); await f.git("branch", "-M", "main");
  await writeFile(join(old, "tests", file), source + "it('open',()=>{});");
  await writeFile(join(old, "rank.json"), JSON.stringify({ folder: f.target, projectKey: "fixture", files: [{ file: "price.js" }] }));
  const gaps = ["not-reached", "proven", "proven", "could-not-tell"].map((state, i) => ({ ...suggestions[2], id: `${i}`, key: `gap-${i}`, file: "price.js", state, line: 3, round: 1, sonarIssue: null,
    evidence: [{ gapKey: `gap-${i}`, verdict: "CLOSED", title: i === 1 ? "merged" : "open" }] })) as Gap[];
  await saveGaps(old, gaps);
  await mkdir(join(old, "publish", "file", "r1"), { recursive: true });
  await writeFile(join(old, "publish", "file", "r1", "progress.json"), JSON.stringify({ outcome: "proven", gaps: ["gap-1", "gap-2"] }));
  vi.mocked(rankFiles).mockRejectedValue(new Error("offline"));
  vi.mocked(rankFiles).mockClear();
  const plan = await prepareNight(f.config, f.nightDir, "08:30", undefined, f.log);
  expect(rankFiles).toHaveBeenCalledTimes(3);
  expect(plan).toMatchObject({ files: ["price.js"], carried: ["gap-0", "gap-2"] });
  expect((await readGaps(f.nightDir))[1]).toMatchObject({ state: "proven", carriedProof: "older" });
  expect(await prepareNight(f.config, f.nightDir, "11:59", ["other.js"], f.log)).toEqual(plan);
});
