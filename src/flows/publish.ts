import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, symlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createHandoffReceipt, makeVerifiedHandoff } from "@future-agi/omega-core";
import type { HuntLog, HuntMemory } from "../agents/breaker.ts";
import { sourcePath } from "../agents/breaker.ts";
import { prove } from "../agents/referee.ts";
import { readDraft, testName, writeDraft, writerAgent } from "../agents/writer.ts";
import { installTirionShutdown } from "../brains/tirion.ts";
import type { NightproofConfig } from "../config.ts";
import { errorDetails } from "../errors.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { sonarClient, SonarError, type SonarClient } from "../sonar/client.ts";
import { readGaps, saveGaps } from "../sonar/gap-report.ts";
import { scanPullRequest } from "../sonar/scan.ts";
import { runTests, stopRunningTests } from "../tests/vitest.ts";

const execute = promisify(execFile);
interface Version { head?: string; suite?: boolean; rejected?: boolean; proof?: boolean }
interface Progress { key: string; gaps: string[]; versions: Version[]; pr?: { number: number; url: string }; outcome?: "proven" | "gave-up"; steps?: string[] }
interface Options {
  config: NightproofConfig; nightDir: string; file: string; log: HuntLog; memory: HuntMemory;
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
  requirePublish(config);
  await sourcePath(config.target.folder, file);
  const night = basename(resolve(nightDir));
  if (!/^[a-z\d][\w.-]*$/i.test(night)) throw new Error("Invalid night name");
  const branch = `nightproof/${night}`, test = testName(file), client = o.client ?? sonarClient(config.sonarqube);
  const gaps = await readGaps(nightDir), proven = gaps.filter(g => g.file === file && g.state === "proven");
  const round = Math.max(...gaps.filter(g => g.file === file).map(g => g.round));
  const dir = join(nightDir, "publish", createHash("sha256").update(file).digest("hex").slice(0, 16), `r${round}`);
  const statePath = join(dir, "progress.json"), saved = await readOptional(statePath);
  if (!saved && !proven.length) throw new Error("No proven gaps in this file");
  const state: Progress = saved ? JSON.parse(saved) : { key: `publish:${file}:r${round}`, gaps: proven.map(g => g.key), versions: [{}] };
  const selected = state.gaps.map(key => gaps.find(g => g.key === key)!);
  if (selected.some(g => !g?.sonarIssue)) throw new Error("Every published gap needs its SonarQube issue key");
  if (state.outcome) return state.outcome;
  await mkdir(dir, { recursive: true });
  const save = () => safeWriteFile(statePath, JSON.stringify(state));
  await save();
  const folder = resolve(nightDir, "worktree");
  const gitAt = async (cwd: string, ...args: string[]) => {
    try {
      const { stdout } = await execute("git", ["-C", cwd, ...args], { maxBuffer: 16 * 1024 * 1024 });
      return args.includes("-z") ? stdout : stdout.trim();
    }
    catch { throw new Error("Publish Git operation failed; retry publishing"); }
  };
  const git = (...args: string[]) => gitAt(folder, ...args);
  if (await readOptional(join(folder, ".git")) === undefined) {
    const exists = await gitAt(config.target.folder, "branch", "--list", branch);
    await gitAt(config.target.folder, "worktree", "add", ...(exists ? [] : ["-b", branch]), folder, exists ? branch : "main");
  }
  try { await symlink(resolve(config.target.folder, "node_modules"), join(folder, "node_modules"), "dir"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const assertBranch = async () => {
    if (await git("branch", "--show-current") !== branch) throw new Error("Refusing to publish outside the night's branch");
  };
  await assertBranch();
  const step = async (name: string, detail: string) => {
    const message = errorDetails(`${name}: ${detail}`).message;
    const id = `${state.versions.length}:${message}`;
    if (state.steps?.includes(id)) return;
    (state.steps ??= []).push(id);
    await save();
    o.print?.(message);
    await log.append({ event: `publish.${name.replace(" ", "-")}`, workItem: state.key, message });
  };
  const guard = async () => {
    await assertBranch();
    const paths = new Set([
      ...(await git("diff", "--name-only", "--no-renames", "-z", "main")).split("\0"),
      ...(await git("ls-files", "--others", "--exclude-standard", "-z")).split("\0"),
    ].filter(Boolean));
    const forbidden = [...paths].filter(path => !/\.nightproof\.test\.tsx?$/.test(path));
    if (forbidden.length) {
      await step("guard", `refused forbidden files: ${forbidden.join(", ")}`);
      throw new Error("Publish guard refused files outside the Nightproof test patterns");
    }
  };
  const findCommit = async (key: string) => {
    const commits = (await git("log", "--format=%H", "main..HEAD")).split("\n").filter(Boolean);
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
    try { return (await execute("gh", [...args, "--repo", config.target.repository], { cwd: folder, maxBuffer: 8 * 1024 * 1024 })).stdout.trim(); }
    catch { throw new Error("GitHub command failed; retry publishing"); }
  };
  const shutdown = new AbortController();
  const dispose = installTirionShutdown([], log, async () => { shutdown.abort(); await stopRunningTests(); });
  try {
    for (;;) {
      const index = state.versions.length - 1, version = state.versions[index];
      const commitKey = index ? `${state.key}:repair` : state.key;
      version.head ??= await findCommit(commitKey);
      if (!version.head) {
        if (index && !version.proof) {
          const rejected = state.versions[index - 1];
          const finding = JSON.parse((await readOptional(join(dir, `${rejected.head}.scan.result.json`)))!);
          const reason = errorDetails(`SonarQube gate ${finding.status}; ${finding.issues.map((i: { message: string }) => i.message).join("; ")}`).message;
          const rejection = makeVerifiedHandoff({ verified: false, refutation: { role: "Referee", reason, evidence: errorDetails(JSON.stringify(finding)).message } });
          const draftPath = join(dir, "repair.json");
          if (await readOptional(draftPath) === undefined) {
            await writeDraft({ ...o, gap: selected[0], pass: 2, path: draftPath, records: await o.memory.recallWriter(file), rejection, revision: true },
              { agent: writerAgent, messages: [{ role: "user", content: state.key }], modalities: ["text"], tools: [], signal: shutdown.signal });
          }
          const draft = await readDraft(draftPath);
          for (const gap of selected) {
            const path = join(dir, `${gap.key}.proof.json`);
            const old = await readOptional(path);
            const evidence = old ? JSON.parse(old) : await prove(config, nightDir, gap, 2, draft, [], log, shutdown.signal, true);
            if (!old) await safeWriteFile(path, JSON.stringify(evidence));
            if (evidence.verdict !== "CLOSED") throw new Error("Writer's gate repair is not proven for every gap; retry publishing");
          }
          await safeWriteFile(join(nightDir, "tests", test), draft.test!);
          version.proof = true;
          await save();
        }
        await mkdir(dirname(join(folder, test)), { recursive: true });
        await safeWriteFile(join(folder, test), await readFile(join(nightDir, "tests", test), "utf8"));
        if (!version.suite) {
          await rm(join(folder, "coverage", "lcov.info"), { force: true });
          const run = await runTests(folder, { ...config.tests, full: config.tests.coverage }, "full", "", { signal: shutdown.signal });
          if (run.state !== "passed") { await step("suite", "failed"); throw new Error("Publish whole suite failed"); }
          const coverage = await readOptional(join(folder, "coverage", "lcov.info"));
          if (!coverage || !/^SF:.+/m.test(coverage) || !/^DA:\d+,\d+/m.test(coverage) || !/^end_of_record$/m.test(coverage)) throw new Error("Publish suite did not produce fresh coverage");
          version.suite = true;
          await save();
          await step("suite", "passed");
        }
        await guard();
        await step("guard", "passed");
        await git("add", "--", test);
        await git("commit", "--only", "-m", `Prove ${selected.map(g => g.key).join(", ")}\n\nNightproof-Job: ${commitKey}`, "--", test);
        version.head = await git("rev-parse", "HEAD");
        await save();
        await step("commit", version.head);
      }
      if (version.rejected === undefined) {
        if (await git("rev-parse", "HEAD") !== version.head) throw new Error("Night branch changed since this job's commit; refusing to push or scan");
        await push();
        if (!state.pr) {
          const lookup = async () => JSON.parse(await gh("pr", "list", "--head", branch, "--base", "main", "--state", "open", "--json", "number,url"));
          let prs = await lookup();
          if (!prs.length) {
            await gh("pr", "create", "--head", branch, "--base", "main", "--title", `Nightproof ${night}`, "--body", "Proven regression tests. A person reviews and merges this pull request.");
            prs = await lookup();
          }
          if (prs.length !== 1 || !Number.isSafeInteger(prs[0].number) || typeof prs[0].url !== "string") throw new Error("Cannot identify the night's pull request");
          state.pr = prs[0];
          await save();
        }
        await step("pull request", state.pr!.url);
        const finding = await scanPullRequest(config, folder, String(state.pr!.number), branch, version.head,
          join(dir, `${version.head}.scan`), client);
        version.rejected = finding.status !== "OK" || finding.issues.length > 0;
        await save();
        await step("gate", version.rejected ? "rejected" : "passed");
      }
      if (version.rejected && index === 0) {
        const receipt = createHandoffReceipt({ from: { id: "referee" }, to: { id: "writer" }, workItem: state.key,
          stateSummary: "A finished SonarQube scan rejected the proven tests" });
        state.versions.push({});
        await save();
        await o.memory.rememberWriter(file, `${state.key}:gate`, "SonarQube rejected the test file", errorDetails((await readOptional(join(dir, `${version.head}.scan.result.json`)))!).message);
        await log.append({ event: "handoff", agent: "referee", workItem: state.key, message: receipt.stateSummary, data: receipt });
        continue;
      }
      const outcome = version.rejected ? "gave-up" : "proven";
      if (version.rejected) {
        const key = `${state.key}:revert`;
        if (!await findCommit(key)) {
          // Restore only this job's file to its pre-job tree, retaining other published files.
          await git("restore", `--source=${state.versions[0].head}^`, "--staged", "--worktree", "--", test);
          await git("commit", "--only", "-m", `Revert tests for ${selected.map(g => g.key).join(", ")}\n\nNightproof-Job: ${key}`, "--", test);
        }
        await push();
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
