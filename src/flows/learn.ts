import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { createHandoffReceipt } from "@future-agi/omega-core";
import type { HuntLog, HuntMemory } from "../agents/breaker.ts";
import type { NightproofConfig } from "../config.ts";
import { errorDetails } from "../errors.ts";
import { readOptional } from "../files.ts";
import type { Lesson, Rejected } from "../memory.ts";
import { projectNights } from "../night.ts";
import type { SonarClient } from "../sonar/client.ts";
import { explainRule, readFindings, short, type Explanation, type Rejection, type Scan } from "../sonar/findings.ts";
import type { Progress } from "./publish.ts";

// Repair 1 keeps the receipt names that nights saved before several repairs already use.
export const suffix = (attempt: number) => attempt === 1 ? "" : `-${attempt}`;

async function readJson<T>(path: string): Promise<T | undefined> {
  const text = await readOptional(path);
  return text === undefined ? undefined : JSON.parse(text);
}

/** Nights saved before lessons existed have only the scan result. Read it as it is; never add files to them. */
async function readRejection(dir: string, version: Progress["versions"][number]): Promise<Omit<Rejection, "conditions"> | undefined> {
  const head = version.scanHead ?? version.head;
  if (!version.rejected || !head) return;
  const saved = await readJson<Rejection>(join(dir, `${head}.scan.findings.json`));
  if (saved) return saved;
  const path = join(dir, `${head}.scan.result.json`), scan = await readJson<Scan>(path);
  return scan && { time: (await stat(path)).mtime.toISOString(), findings: readFindings(scan), explanations: {} };
}

/** The lines a passing repair changed, straight from the two test files; no model describes them. */
export function changedLines(before: string, after: string): string {
  const lines = (text: string) => text.split("\n").map(line => short(line, 160)).filter(Boolean);
  const only = (from: string[], other: string[], sign: string) => from.filter(line => !other.includes(line)).slice(0, 6).map(line => `${sign} ${line}`);
  const old = lines(before), next = lines(after);
  return [...only(old, next, "-"), ...only(next, old, "+")].join("\n");
}

async function passedRepair(dir: string, file: string, state: Progress, rejected: number): Promise<Rejected["repair"]> {
  const last = state.versions.length - 1, passed = state.versions[last];
  if (passed.rejected !== false || last <= rejected) return;
  const first = await readJson<{ before?: string }>(join(dir, `repair${suffix(rejected + 1)}.json`));
  const final = await readJson<{ test?: string }>(join(dir, `repair${suffix(last)}.json`));
  const change = changedLines(first?.before ?? "", final?.test ?? ""), head = passed.scanHead ?? passed.head;
  if (!change || !head) return;
  return { file, change, time: (await stat(join(dir, `${head}.scan.result.json`))).mtime.toISOString() };
}

interface Batch { dir: string; night: string; project: string; state: Progress; memory: HuntMemory; explain?: (rule: string) => Promise<Explanation> }
/** Lessons come only from saved receipts, so a restart rebuilds a lost one and never counts one twice. */
export async function learnBatch({ dir, night, project, state, memory, explain }: Batch): Promise<void> {
  const file = state.key.slice("publish:".length, state.key.lastIndexOf(":")), seen = new Map<string, { index: number; lesson: Rejected }>();
  for (const [index, version] of state.versions.entries()) {
    const rejection = await readRejection(dir, version);
    for (const { rule, name, message } of rejection?.findings ?? []) {
      if (rule) seen.set(rule, { index, lesson: { rule, name, message, explanation: rejection!.explanations[rule], key: `${night}:${state.key}`, time: rejection!.time } });
    }
  }
  for (const [rule, { index, lesson }] of seen) {
    await memory.rememberLesson(project, { ...lesson, repair: await passedRepair(dir, file, state, index) }, explain && (() => explain(rule)));
  }
}

async function folders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  return entries.filter(e => e.isDirectory()).map(e => join(dir, e.name));
}

/** At start, learn from every saved night of this project and from this night's own receipts. */
export async function learnNights(config: NightproofConfig, nightDir: string, memory: HuntMemory, client: Pick<SonarClient, "rule">, log: HuntLog): Promise<void> {
  const asked = new Map<string, Promise<Explanation>>();
  const explain = (rule: string) => {
    if (!asked.has(rule)) asked.set(rule, explainRule(client, rule));
    return asked.get(rule)!;
  };
  const nights = [...(await projectNights(config, nightDir)).map(n => n.other).reverse(), nightDir];
  for (const night of nights) for (const file of await folders(join(night, "publish"))) for (const dir of await folders(file)) {
    try {
      const state = await readJson<Progress>(join(dir, "progress.json"));
      if (state) await learnBatch({ dir, night: basename(night), project: config.sonarqube.projectKey, state, memory, explain });
    } catch (error) {
      await log.append({ event: "lesson.skipped", message: `Could not learn from a saved rejection of ${basename(night)}; carrying on without it: ${errorDetails(error).message}` });
    }
  }
}

/** Hand Writer the project's lessons. They only shape its prompt; nothing here reaches Referee or the gate. */
export async function handLessons(memory: HuntMemory, project: string, file: string, workItem: string, log: HuntLog): Promise<Lesson[]> {
  const lessons = await memory.recallLessons(project, file);
  if (!lessons.length) return lessons;
  const receipt = createHandoffReceipt({ from: { id: "memory" }, to: { id: "writer" }, workItem, stateSummary: `SonarQube lessons: ${lessons.map(l => l.rule).join(", ")}` });
  await log.append({ event: "handoff", workItem, data: receipt,
    message: `Gave Writer ${lessons.length} lesson${lessons.length === 1 ? "" : "s"} from earlier SonarQube rejections before it writes the test for ${file}.` });
  return lessons;
}
