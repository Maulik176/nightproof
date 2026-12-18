import { createHash } from "node:crypto";
import { lstat, readFile, readdir, readlink, rm } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { buildReconciliationPrompt, type AgentSpec, type JsonObject, type ModelRequest, type VerifiedHandoff } from "@future-agi/omega-core";
import { createTirionBrain, type PreparedTirionRun } from "../brains/tirion.ts";
import type { NightproofConfig } from "../config.ts";
import { createCopy, removeCopy } from "../copies.ts";
import { readOptional, safeWriteFile } from "../files.ts";
import { sourcePath, type HuntLog } from "./breaker.ts";
import type { Gap } from "../sonar/gap-report.ts";

export const writerAgent: AgentSpec = { id: "writer", name: "Writer", model: "writer-brain", tools: [],
  instructions: "Write one missing behaviour test in your checkout. Do not decide the verdict." };
type Answer = { kind: "test" | "no-visible-difference"; reason: string } | { kind: "looks-like-a-bug"; reason: string; quote: string };
const text = { type: "string", minLength: 1 };
const schema: JsonObject = { type: "object", oneOf: [["test", "no-visible-difference"], ["looks-like-a-bug"]].map((kinds, i) => ({
  type: "object", additionalProperties: false, properties: { kind: { enum: kinds }, reason: text, ...(i ? { quote: text } : {}) },
  required: i ? ["kind", "reason", "quote"] : ["kind", "reason"],
})) };
export interface Draft { answer: Answer; before?: string; test?: string; problem?: string; model: string }
export function testName(file: string): string {
  const ext = extname(file);
  return file.slice(0, file.length - ext.length) + ".nightproof.test." + (ext.endsWith("x") ? "tsx" : "ts");
}

// Snapshot actual checkout contents, not git status codes: an already-untracked file can change too.
async function inventory(root: string, dir = "", entries = new Map<string, string>()) {
  for (const name of await readdir(join(root, dir))) {
    const file = join(dir, name), path = join(root, file);
    const stat = await lstat(path);
    const value = stat.isFile() ? createHash("sha256").update(await readFile(path)).digest("hex")
      : stat.isSymbolicLink() ? await readlink(path) : "";
    entries.set(file, `${stat.mode}:${value}`);
    if (stat.isDirectory()) await inventory(root, file, entries);
  }
  return entries;
}

export function parseAnswer(raw: string): Answer {
  const a = JSON.parse(raw);
  if (!a || !["test", "no-visible-difference", "looks-like-a-bug"].includes(a.kind) || typeof a.reason !== "string" || !a.reason.trim()
    || (a.kind === "looks-like-a-bug" && (typeof a.quote !== "string" || !a.quote.trim()))
    || Object.keys(a).some(k => !["kind", "reason", ...(a.kind === "looks-like-a-bug" ? ["quote"] : [])].includes(k))) throw new Error("Invalid Writer answer");
  return a;
}

interface WriteOptions {
  config: NightproofConfig; nightDir: string; gap: Gap; log: HuntLog; pass: number; path: string;
  records: string[]; rejection?: VerifiedHandoff; command?: string;
}
interface Received { raw: string; model: string; file: string; original?: string; baseline: [string,string][]; path: string }
const receiptPath = (night: string, copy: string) => join(night, `${basename(copy)}.received.json`);

/** Finish collecting an answered run even if the crew died before its post-run comparison. */
export async function captureReceived(night: string, copy: string) {
  const receipt = receiptPath(night, copy), saved = await readOptional(receipt);
  if (!saved) return;
  const r: Received = JSON.parse(saved);
  const draft: Draft = { answer: parseAnswer(r.raw), model: r.model };
  if (draft.answer.kind === "test") {
    const baseline = new Map(r.baseline), after = await inventory(copy);
    const other = [...new Set([...baseline.keys(), ...after.keys()])].find(k => k !== r.file && baseline.get(k) !== after.get(k));
    const path = join(copy, r.file);
    if (other) draft.problem = `Changed another file: ${other}`;
    else if (baseline.get(r.file) === after.get(r.file)) draft.problem = "The test file did not change";
    else if (!after.has(r.file) || !(await lstat(path)).isFile()) draft.problem = "Expected a regular test file";
    else { draft.before = r.original; draft.test = await readFile(path, "utf8"); }
  }
  await safeWriteFile(r.path, JSON.stringify(draft));
  await rm(receipt);
}

export async function writeDraft(o: WriteOptions, request: ModelRequest): Promise<void> {
  const copy = await createCopy(o.config.target.folder, o.nightDir, "writer");
  const file = testName(o.gap.file), path = join(copy, file);
  const model = o.pass === 3 ? o.config.models.stronger : o.config.models.everyday;
  let received = false;
  try {
    await sourcePath(copy, o.gap.file);
    const saved = await readOptional(join(o.nightDir, "tests", file));
    if (saved !== undefined) await safeWriteFile(path, saved);
    const baseline = await inventory(copy);
    if (baseline.has(file) && !(await lstat(path)).isFile()) throw new Error("Expected a regular Nightproof test file");
    const original = await readOptional(path);
    const context = [writerAgent.instructions, `Edit only ${file}. Preserve earlier tests. Add one uniquely named it/test with a literal title.`,
      "Follow nearby test style. Test visible behaviour through exports. Explicitly import every Vitest helper you use from 'vitest', even if nearby tests use globals.",
      "Return kind and a short reason only. If no-visible-difference, explain why. If looks-like-a-bug, include an exact quote from the source or project documents. Do not put code in the answer.",
      `Gap in ${o.gap.file}: ${o.gap.userSees}\nOriginal: ${o.gap.original}\nBug: ${o.gap.replacement}`,
      "Writer memory (past rejections for this file):", ...o.records].join("\n");
    const plan: PreparedTirionRun = { copy, model, prompt: o.rejection ? buildReconciliationPrompt(o.rejection, context) : context,
      outputSchema: schema, providerProfile: o.config.models.providerProfile, timeoutSeconds: o.config.tirionTimeoutSeconds, log: o.log };
    const brain = createTirionBrain(writerAgent.model, () => plan, o.command);
    try {
      const raw = String((await brain.generate(request)).content);
      await safeWriteFile(receiptPath(o.nightDir, copy), JSON.stringify({ raw, model, file, original, baseline: [...baseline], path: o.path } satisfies Received));
      received = true;
    } finally { await brain.stop(); }
    await captureReceived(o.nightDir, copy);
    received = false;
  } finally { if (!received) await removeCopy(o.config.target.folder, o.nightDir, copy); }
}
