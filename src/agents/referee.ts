import { readFile, writeFile } from "node:fs/promises";
import type { AgentSpec, ModelProvider } from "@future-agi/omega-core";
import type { NightproofConfig } from "../config.ts";
import { createCopy, removeCopy } from "../copies.ts";
import { runTests } from "../tests/vitest.ts";
import { sourcePath, type Bug, type HuntLog } from "./breaker.ts";

export interface BugResult {
  bugId: string;
  state: "caught" | "gap" | "unusable";
  caughtBy?: "related" | "full";
  ms: number;
  reason?: string;
  output: string;
}
export interface HuntResult {
  file: string;
  bugs: Bug[];
  results: BugResult[];
  skipped: boolean;
  reason?: string;
  baseline: Awaited<ReturnType<typeof runTests>>;
}
export const refereeAgent: AgentSpec = {
  id: "referee", name: "Referee", model: "plain-code", tools: [],
  instructions: "Plain code alone checks the baseline and each planted bug under section 5.",
};

function usable(source: string, bug: Bug): boolean {
  if (!bug.original || bug.original === bug.replacement) return false;
  const first = source.indexOf(bug.original);
  return first >= 0 && source.indexOf(bug.original, first + 1) < 0;
}

export async function checkBugs(config: NightproofConfig, nightDir: string, file: string, bugs: Bug[], log: HuntLog): Promise<HuntResult> {
  const baselineCopy = await createCopy(config.target.folder, nightDir, "referee");
  let baseline: HuntResult["baseline"];
  try { baseline = await runTests(baselineCopy, config.tests, "full", file); }
  finally { await removeCopy(config.target.folder, nightDir, baselineCopy); }
  if (baseline.state === "failed") {
    await log.append({ event: "hunt.skipped", agent: "referee", workItem: file,
      message: "Skipping file: the project's tests already fail before planting a bug", data: { file, baseline } });
    return { file, bugs, results: [], skipped: true, reason: "The project's tests already fail", baseline };
  }
  const results: BugResult[] = [];
  const seen = new Set<string>();
  for (const bug of bugs) {
    const began = performance.now();
    const copy = await createCopy(config.target.folder, nightDir, "referee");
    let result: BugResult;
    try {
      const path = await sourcePath(copy, file);
      const source = await readFile(path, "utf8");
      if (bug.file !== file || seen.has(bug.id) || !usable(source, bug)) {
        result = { bugId: bug.id, state: "unusable", ms: performance.now() - began, output: "",
          reason: "original must appear exactly once, differ from replacement, and not repeat a bug" };
      } else {
        seen.add(bug.id);
        await writeFile(path, source.replace(bug.original, () => bug.replacement));
        const related = await runTests(copy, config.tests, "related", file);
        if (related.state === "failed") {
          result = { bugId: bug.id, state: "caught", caughtBy: "related", ms: performance.now() - began, output: related.output };
        } else {
          const full = await runTests(copy, config.tests, "full", file);
          result = { bugId: bug.id, state: full.state === "failed" ? "caught" : "gap",
            ...(full.state === "failed" ? { caughtBy: "full" as const } : {}), ms: performance.now() - began, output: full.output };
        }
      }
    } finally { await removeCopy(config.target.folder, nightDir, copy); }
    results.push(result);
    await log.append({ event: "bug.checked", agent: "referee", workItem: bug.id,
      message: `Bug ${bug.id}: ${result.state}`, data: { file, bug, result } });
  }
  return { file, bugs, results, skipped: false, baseline };
}

/** This provider never asks a model to interpret an answer or decide a result. */
export function createRefereeBrain(config: NightproofConfig, nightDir: string, file: string, log: HuntLog): ModelProvider {
  return { id: refereeAgent.model, supports: ["text"], async generate(request) {
    const message = request.messages.findLast(item => item.role === "user");
    if (typeof message?.content !== "string") throw new Error("Missing Breaker handoff");
    // Omega agent-step edge input is the predecessor's RunOutput JSON.
    const input = JSON.parse(message.content) as { content: string };
    const { bugs } = JSON.parse(input.content) as { bugs: Bug[] };
    return { content: JSON.stringify(await checkBugs(config, nightDir, file, bugs, log)) };
  } };
}
