import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createHandoffReceipt, makeVerifiedHandoff } from "@future-agi/omega-core";
import type { HuntLog, HuntMemory } from "../agents/breaker.ts";
import { sourcePath } from "../agents/breaker.ts";
import { prove } from "../agents/referee.ts";
import { readDraft, testName, writeDraft, writerAgent } from "../agents/writer.ts";
import { installTirionShutdown } from "../brains/tirion.ts";
import type { NightproofConfig } from "../config.ts";
import { linkDependencies } from "../copies.ts";
import { errorDetails, writerFeedback } from "../errors.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { sonarClient, SonarError, type SonarClient } from "../sonar/client.ts";
import { saveRejection, type Scan } from "../sonar/findings.ts";
import { readGaps, saveGaps } from "../sonar/gap-report.ts";
import { scanPullRequest } from "../sonar/scan.ts";
import { stopRunningTests } from "../tests/vitest.ts";
import { coverageSuite } from "../tests/coverage.ts";
import { handLessons, learnBatch, suffix } from "./learn.ts";

const execute = promisify(execFile);
/** Writer gets this many repairs of a test file SonarQube rejected; then the file's tests are withdrawn. */
export const REPAIR_ATTEMPTS = 3;
const refereeRefused = "Writer's gate repair is not proven for every gap: ";
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
/** What SonarQube asked for, in its own words; plain code never judges the findings. */
function sonarAsked(scan: Scan, test: string) {
  const messages = [...new Set(scan.issues.map(issue => issue.message))];
  return errorDetails(messages.length ? `SonarQube asked for changes in ${test}: ${messages.join("; ")}`
    : `SonarQube's gate failed without naming an issue in ${test}`).message;
}
interface Version { head?: string; scanHead?: string; suite?: boolean; failures?: number; rejected?: boolean; reason?: string; proof?: boolean }
export interface Progress { key: string; gaps: string[]; versions: Version[]; pr?: { number: number; url: string; display?: string }; outcome?: "proven" | "gave-up"; steps?: string[] }
interface Options {
  config: NightproofConfig; nightDir: string; file: string; log: HuntLog; memory: HuntMemory;
  batch?: { key: string; round: number; gaps: string[] };
  print?: (line: string) => void; client?: SonarClient; command?: string;
}
export function requirePublish(config: NightproofConfig) {
  if (!process.env.SONAR_TOKEN) throw new SonarError("Set SONAR_TOKEN before publishing.");
  if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]+$/i.test(config.target.repository)
    || [".", ".."].includes(config.target.repository.split("/")[1])) throw new SonarError("Set target.repository to owner/name before publishing.");
}

/** One durable job per file/round; Git, gh and scanner receipts reconcile outside effects. */
export async function publish(o: Options) {
  const { config, nightDir, file, log } = o;
  const base = config.target.defaultBranch ?? "main";
  requirePublish(config);
  await sourcePath(config.target.folder, file);
  const night = basename(resolve(nightDir));
  if (!/^[a-z\d][\w.-]*$/i.test(night)) throw new Error("Invalid night name");
  const branch = `nightproof/${night}`, test = testName(file, config.tests.tool), client = o.client ?? sonarClient(config.sonarqube, { branch: config.target.defaultBranch });
  const gaps = await readGaps(nightDir), proven = gaps.filter(g => g.file === file && g.state === "proven" && !g.carriedProof);
  const round = o.batch?.round ?? Math.max(...gaps.filter(g => g.file === file).map(g => g.round));
  const root = join(nightDir, "publish", createHash("sha256").update(file).digest("hex").slice(0, 16));
  await mkdir(root, { recursive: true });
  const jobs: { name: string; state: Progress }[] = [];
  for (const name of await readdir(root)) {
    const saved = await readOptional(join(root, name, "progress.json"));
    if (saved) jobs.push({ name, state: JSON.parse(saved) });
  }
  const owned = new Set(jobs.flatMap(job => job.state.gaps));
  const fresh = proven.filter(g => !owned.has(g.key) && (!o.batch || o.batch.gaps.includes(g.key)));
  const pending = o.batch ? jobs.find(j => j.state.key === o.batch!.key) : jobs.find(job => !job.state.outcome) ?? (!fresh.length ? jobs.at(-1) : undefined);
  if (!pending && !fresh.length) throw new Error("No proven gaps in this file");
  const batch = o.batch ? o.batch.key.slice(`publish:${file}:`.length) : jobs.some(job => job.name === `r${round}`)
    ? `r${round}-${createHash("sha256").update(fresh.map(g => g.key).sort((a, b) => a.localeCompare(b, "en")).join("\n")).digest("hex").slice(0, 16)}` : `r${round}`;
  const dir = join(root, pending?.name ?? batch), statePath = join(dir, "progress.json");
  const state: Progress = pending?.state ?? { key: `publish:${file}:${batch}`, gaps: fresh.map(g => g.key), versions: [{}] };
  const selected = state.gaps.map(key => gaps.find(g => g.key === key)!);
  if (selected.some(g => !g?.sonarIssue)) throw new Error("Every published gap needs its SonarQube issue key");
  await mkdir(dir, { recursive: true });
  const save = () => safeWriteFile(statePath, JSON.stringify(state));
  await save();
  const folder = resolve(nightDir, "worktree");
  const gitAt = async (cwd: string, ...args: string[]) => {
    try {
      const { stdout } = await execute("git", ["-C", cwd, ...args], { maxBuffer: 16 * 1024 * 1024, timeout: 120_000, killSignal: "SIGKILL" });
      return args.includes("-z") ? stdout : stdout.trim();
    }
    catch { throw new Error("Publish Git operation failed; retry publishing"); }
  };
  const git = (...args: string[]) => gitAt(folder, ...args);
  if (await readOptional(join(folder, ".git")) === undefined) {
    const exists = await gitAt(config.target.folder, "branch", "--list", branch);
    await gitAt(config.target.folder, "worktree", "add", ...(exists ? [] : ["-b", branch]), folder, exists ? branch : base);
  }
  await linkDependencies(config.target.folder, folder);
  const assertBranch = async () => {
    if (await git("branch", "--show-current") !== branch) throw new Error("Refusing to publish outside the night's branch");
  };
  await assertBranch();
  // Only discard our own interrupted test edits, never unrelated checkout contents.
  const cleanTests = async () => {
    const tracked = new Set([
      ...(await git("ls-tree", "-r", "--name-only", "-z", "HEAD")).split("\0"),
      ...(await git("ls-files", "-z")).split("\0"),
    ]);
    for (const path of new Set(gaps.map(g => testName(g.file, config.tests.tool)))) {
      if (tracked.has(path)) await git("restore", "--source=HEAD", "--staged", "--worktree", "--", path);
      else await rm(join(folder, path), { force: true });
    }
  };
  await cleanTests();
  if (state.outcome) {
    o.print?.(`Nothing new to publish for ${file}.`);
    return state.outcome;
  }
  const step = async (name: string, detail: string, display?: string) => {
    const id = `${state.versions.length}:${errorDetails(`${name}: ${detail}`).message}`;
    const plain: Record<string, string> = { guard: "Only test files changed, as allowed", suite: "The whole test suite passed", gate: "SonarQube passed the pull request" };
    const message = errorDetails(display ?? (name === "commit" ? `Committed ${detail.slice(0, 8)}` : name === "push" ? `Pushed ${detail.slice(0, 8)}`
      : detail === "passed" && plain[name] ? plain[name] : `${name}: ${detail}`)).message;
    if (state.steps?.includes(id)) return;
    (state.steps ??= []).push(id);
    await save();
    o.print?.(message);
    await log.append({ event: `publish.${name.replace(" ", "-")}`, workItem: state.key, message,
      ...(display === undefined ? {} : { data: { display: message } }) });
  };
  const guard = async () => {
    await assertBranch();
    const paths = new Set([
      ...(await git("diff", "--name-only", "--no-renames", "-z", base)).split("\0"),
      ...(await git("ls-files", "--others", "--exclude-standard", "-z")).split("\0"),
    ].filter(Boolean));
    const forbidden = [...paths].filter(path => !/\.nightproof\.test\.[cm]?[jt]sx?$/.test(path));
    if (forbidden.length) {
      await step("guard", `refused forbidden files: ${forbidden.join(", ")}`);
      throw new Error("Publish guard refused files outside the Nightproof test patterns");
    }
  };
  const findCommit = async (key: string) => {
    const commits = (await git("log", "--format=%H", `${base}..HEAD`)).split("\n").filter(Boolean);
    for (const head of commits) if ((await git("show", "-s", "--format=%B", head)).split("\n").includes(`Nightproof-Job: ${key}`)) return head;
  };
  const push = async () => {
    await guard();
    if (await git("status", "--porcelain", "--untracked-files=all")) throw new Error("Refusing to push an uncommitted checkout");
    const head = await git("rev-parse", "HEAD");
    const remote = await git("ls-remote", "--heads", "origin", `refs/heads/${branch}`);
    if (remote.split(/\s/)[0] !== head) await git("push", "origin", `HEAD:refs/heads/${branch}`);
    await step("push", head);
  };
  const gh = async (...args: string[]) => {
    try { return (await execute("gh", [...args, "--repo", config.target.repository], { cwd: folder, maxBuffer: 8 * 1024 * 1024, timeout: 120_000, killSignal: "SIGKILL" })).stdout.trim(); }
    catch { throw new Error("GitHub command failed; retry publishing"); }
  };
  const shutdown = new AbortController();
  const suite = () => coverageSuite(config, folder, join(nightDir, "coverage", "lcov.info"), { files: [test], signal: shutdown.signal });
  const scan = async () => {
    const head = await git("rev-parse", "HEAD");
    return scanPullRequest(config, folder, String(state.pr!.number), branch, head, join(dir, `${head}.scan`), client, nightDir, log);
  };
  const scanned = async (version: Version) => {
    const head = version.scanHead ?? version.head, text = head ? await readOptional(join(dir, `${head}.scan.result.json`)) : undefined;
    return text ? JSON.parse(text) as Scan : undefined;
  };
  const findings = (version: Version, scan: Scan) => saveRejection(join(dir, `${version.scanHead ?? version.head}.scan.findings.json`), scan, client);
  const learn = () => learnBatch({ dir, night, project: config.sonarqube.projectKey, state, memory: o.memory });
  // The newest SonarQube result that rejected this batch: the original tests or a committed repair.
  const rejectingScan = async (attempt: number) => {
    for (let i = attempt - 1; i >= 0; i--) {
      const scan = state.versions[i].rejected ? await scanned(state.versions[i]) : undefined;
      if (scan) return { scan, sonar: await findings(state.versions[i], scan) };
    }
    throw new Error("Missing the SonarQube result that rejected the tests");
  };
  // Why a repair was refused, read back from its own saved receipts.
  const refusal = async (attempt: number) => {
    const version = state.versions[attempt], of = `repair ${attempt} of ${REPAIR_ATTEMPTS} for ${file}`;
    if (version.head && await scanned(version)) return { line: `SonarQube rejected ${of}.`, writer: `SonarQube also rejected repair ${attempt}.`, output: "" };
    if (version.reason?.startsWith("Publish whole suite failed")) {
      return { line: `The whole test suite rejected ${of}.`, writer: `The whole test suite refused repair ${attempt}. ${version.reason}`, output: "" };
    }
    let reason = version.reason?.replace(refereeRefused, "") ?? "Unknown reason", output = "";
    for (const gap of proven) {
      const saved = await readOptional(join(dir, `${gap.key}.proof${suffix(attempt)}.json`));
      const evidence = saved ? JSON.parse(saved) : undefined;
      if (evidence && evidence.verdict !== "CLOSED") { reason = evidence.reason; output = evidence.output; break; }
    }
    return { line: `Referee refused ${of}: ${reason}`, writer: `Referee refused repair ${attempt}: ${writerFeedback(reason)}`, output };
  };
  // Each attempt owns its draft, proofs, commit and scan, so a restart repeats none that finished.
  const repair = async (attempt: number, version: Version) => {
    await step("repair", String(attempt), `Repair ${attempt} of ${REPAIR_ATTEMPTS} for ${file}: Writer is fixing what SonarQube asked for.`);
    const { scan: rejected, sonar } = await rejectingScan(attempt), last = attempt > 1 ? await refusal(attempt - 1) : undefined;
    const reason = errorDetails([`SonarQube gate ${rejected.status}; ${rejected.issues.map(i => i.message).join("; ")}`, last?.writer].filter(Boolean).join("\n")).message;
    const evidence = errorDetails([JSON.stringify(rejected), last?.output && writerFeedback(last.output)].filter(Boolean).join("\n")).message;
    const rejection = makeVerifiedHandoff({ verified: false, refutation: { role: "Referee", reason, evidence } });
    const draftPath = join(dir, `repair${suffix(attempt)}.json`);
    // Writer starts from the night's saved test file: the last version Referee proved.
    if (await readOptional(draftPath) === undefined) {
      const lessons = await handLessons(o.memory, config.sonarqube.projectKey, file, state.key, log);
      await writeDraft({ ...o, gap: selected[0], pass: 2, path: draftPath, records: await o.memory.recallWriter(file), lessons, sonar, rejection, revision: true },
        { agent: writerAgent, messages: [{ role: "user", content: state.key }], modalities: ["text"], tools: [], signal: shutdown.signal });
    }
    const draft = await readDraft(draftPath);
    for (const gap of proven) {
      const path = join(dir, `${gap.key}.proof${suffix(attempt)}.json`);
      const old = await readOptional(path);
      const proof = old ? JSON.parse(old) : await prove(config, nightDir, gap, 2, draft, [], log, shutdown.signal, true);
      if (!old) await safeWriteFile(path, JSON.stringify(proof));
      if (proof.verdict !== "CLOSED") {
        version.rejected = true;
        version.reason = `${refereeRefused}${proof.reason}`;
        await save();
        return;
      }
    }
    await safeWriteFile(join(nightDir, "tests", test), draft.test!);
    version.proof = true;
    await save();
  };
  // A started withdrawal finishes, also for nights saved when only one repair was allowed.
  const withdrawing = () => !!state.steps?.some(id => /^\d+:rejection: /.test(id));
  const dispose = installTirionShutdown([], log, async () => { shutdown.abort(); await stopRunningTests(); });
  try {
    for (;;) {
      const index = state.versions.length - 1, version = state.versions[index];
      const commitKey = index ? `${state.key}:repair${suffix(index)}` : state.key;
      version.head ??= await findCommit(commitKey);
      if (!version.head && !version.rejected) {
        if (index && !version.proof) await repair(index, version);
        if (!version.rejected) {
          try {
            await mkdir(dirname(join(folder, test)), { recursive: true });
            await safeWriteFile(join(folder, test), await readFile(join(nightDir, "tests", test), "utf8"));
            if (!version.suite) {
              const run = await suite();
              if (run.state !== "passed") {
                version.failures = (version.failures ?? 0) + 1;
                version.reason = errorDetails(`Publish whole suite failed: ${run.reason ?? ""}\n${run.output}`).message;
                version.rejected = version.failures >= 2 ? true : undefined;
                await save();
                await step("suite", version.reason);
                if (!version.rejected) throw new Error("Publish whole suite failed; repeat once before rejecting");
              } else {
                version.suite = true;
                await save();
                await step("suite", "passed");
              }
            }
            if (!version.rejected) {
              await guard();
              await step("guard", "passed");
              await git("add", "--", test);
              await git("commit", "--only", "-m", `Prove ${selected.map(g => g.key).join(", ")}\n\nNightproof-Job: ${commitKey}`, "--", test);
              version.head = await git("rev-parse", "HEAD");
              await save();
              await step("commit", version.head);
            }
          } finally { await cleanTests(); }
        }
      }
      if (version.rejected === undefined) {
        const head = await git("rev-parse", "HEAD");
        if (head !== version.head) {
          if (await git("merge-base", version.head!, head) !== version.head) throw new Error("Night branch changed outside Nightproof");
          for (const newer of (await git("rev-list", `${version.head}..HEAD`)).split("\n")) {
            if (!/^Nightproof-Job: publish:/m.test(await git("show", "-s", "--format=%B", newer))) throw new Error("Night branch changed outside Nightproof");
          }
          if ((await suite()).state !== "passed") throw new Error("Publish whole suite failed on the current branch");
        }
        version.scanHead = head;
        await save();
        await push();
        if (!state.pr) {
          const lookup = async () => JSON.parse(await gh("pr", "list", "--head", branch, "--base", base, "--state", "open", "--json", "number,url"));
          let prs = await lookup();
          if (!prs.length) {
            await gh("pr", "create", "--head", branch, "--base", base, "--title", `Nightproof ${night}`, "--body", "Proven regression tests. A person reviews and merges this pull request.");
            prs = await lookup();
          }
          if (prs.length !== 1 || !Number.isSafeInteger(prs[0].number) || typeof prs[0].url !== "string") throw new Error("Cannot identify the night's pull request");
          state.pr = prs[0];
          await save();
        }
        await step("pull request", state.pr!.url, state.pr!.display);
        const finding = await scan();
        version.rejected = finding.status !== "OK" || finding.issues.length > 0;
        await save();
        await step("gate", version.rejected ? "rejected" : "passed");
      }
      if (version.rejected && !withdrawing()) {
        const asked = version.head ? await scanned(version) : undefined;
        if (asked) {
          await step("sonar-asked", version.scanHead ?? version.head!, sonarAsked(asked, test));
          await findings(version, asked);
          await learn();
        }
        if (index) await step("repair-refused", String(index), (await refusal(index)).line);
      }
      // A rejected original goes to Writer only after SonarQube judged it; a refused repair spends one attempt.
      if (version.rejected && !withdrawing() && (index ? index < REPAIR_ATTEMPTS : !!version.head)) {
        const receipt = createHandoffReceipt({ from: { id: "referee" }, to: { id: "writer" }, workItem: state.key,
          stateSummary: index ? `Repair ${index} of ${REPAIR_ATTEMPTS} was refused, so Writer gets repair ${index + 1}` : "A finished SonarQube scan rejected the proven tests" });
        state.versions.push({});
        await save();
        if (!index) await o.memory.rememberWriter(file, `${state.key}:gate`, "SonarQube rejected the test file", errorDetails((await readOptional(join(dir, `${version.scanHead ?? version.head}.scan.result.json`)))!).message);
        await log.append({ event: "handoff", agent: "referee", workItem: state.key, message: `${receipt.stateSummary} for ${file}`, data: receipt });
        continue;
      }
      if (!version.rejected && index) {
        await step("repair-passed", String(index), `Repair ${index} of ${REPAIR_ATTEMPTS} for ${file} passed SonarQube.`);
        await learn();
      }
      const outcome = version.rejected ? "gave-up" : "proven";
      if (version.rejected) {
        await step("rejection", `rejected: ${version.reason ?? "SonarQube gate or test issues"}`,
          index ? `Withdrawing ${plural(selected.length, "proven test")} for ${file} after ${plural(index, "refused repair")}.` : undefined);
        const key = `${state.key}:revert`;
        if (state.versions[0].head && !await findCommit(key)) {
          // Restore only this job's file to its pre-job tree, retaining other published files.
          await git("restore", `--source=${state.versions[0].head}^`, "--staged", "--worktree", "--", test);
          await git("commit", "--only", "-m", `Revert tests for ${selected.map(g => g.key).join(", ")}\n\nNightproof-Job: ${key}`, "--", test);
        }
        if (state.versions[0].head) {
          await push();
          // The revert is a new PR head too. Its gate is informational, never another rejection.
          if ((await suite()).state !== "passed") throw new Error("Publish whole suite failed after revert");
          await scan();
        }
        const kept = await readOptional(join(folder, test));
        if (kept === undefined) await rm(join(nightDir, "tests", test), { force: true });
        else await safeWriteFile(join(nightDir, "tests", test), kept);
      }
      for (const gap of selected) {
        const issue = (await client.comments(gap.sonarIssue!)).issue;
        if (!Array.isArray(issue?.tags) || !Array.isArray(issue.comments)) throw new SonarError("SonarQube returned invalid issue details; retry publishing.");
        if (!issue.tags.includes(outcome)) await client.setTags(gap.sonarIssue!, [...issue.tags.filter(tag => tag !== "proven" && tag !== "gave-up"), outcome]);
        if (outcome === "proven") {
          const text = errorDetails(`Proven in ${state.pr!.url} at commit ${version.head}.`).message;
          if (!issue.comments.some(comment => comment.markdown === text)) await client.addComment(gap.sonarIssue!, text);
        }
        gap.state = outcome;
      }
      await saveGaps(nightDir, gaps);
      state.outcome = outcome;
      await save();
      return outcome;
    }
  } finally { dispose(); }
}
