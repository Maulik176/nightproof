import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import type { RunLog } from "./log.ts";

interface BreakerBug {
  id: string;
  original: string;
  replacement: string;
  userSees: string;
}

interface BreakerResult {
  state: "caught" | "gap" | "unusable";
  caughtBy?: "related" | "full";
}

/** Memory is prompt context only; Referee's plain-code results are its input. */
export async function openMemory(
  path: string | undefined,
  log: Pick<RunLog, "append">,
) {
  const databasePath = path ?? "runs/memory.sqlite";
  await mkdir(dirname(databasePath), { recursive: true });
  const store = await SqliteMemoryStore.open(databasePath);

  return {
    async recallBreaker(file: string): Promise<string[]> {
      const hits = await store.search({
        text: "Bug", scopes: ["agent"], agentId: "breaker",
        tags: [`file:${file}`], limit: 10,
      });
      await log.append({
        event: "memory.recall", agent: "breaker",
        message: `Recalled ${hits.length} Breaker memories for ${file}`,
        data: { file, count: hits.length },
      });
      return hits.map(({ record }) => record.content);
    },

    async rememberBreaker(file: string, bug: BreakerBug, result: BreakerResult): Promise<void> {
      const outcome = result.state === "gap" ? "missed (a gap)" : result.state;
      const caughtBy = result.state === "caught" && result.caughtBy
        ? ` by the ${result.caughtBy} tests` : "";
      // Keep each attempt: this API has no job identity with which to distinguish
      // a restart retry from the same bug suggested again in a later hunt.
      await store.put({
        scope: "agent", agentId: "breaker",
        content: `Bug ${bug.id} in ${file} was ${outcome}${caughtBy}.\nOriginal:\n${bug.original}\nReplacement:\n${bug.replacement}\nWhat a user would see:\n${bug.userSees}`,
        tags: [`file:${file}`, result.state], importance: 0.5,
        metadata: { bugId: bug.id, result: result.state },
      });
      await log.append({
        event: "memory.write", agent: "breaker",
        message: `Remembered 1 Breaker bug for ${file}: ${outcome}`,
        data: { file, count: 1 },
      });
    },

    close(): void {
      store.close();
    },
  };
}
