import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import { writerFeedback } from "./errors.ts";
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
  let pendingWrite = Promise.resolve();

  async function rememberBreaker(
    file: string, bug: BreakerBug, result: BreakerResult, recordKey?: string,
  ): Promise<void> {
    // Omega's put generates its own id. Keep the replay marker in that same
    // committed row, not in a separate checkpoint or the fallible run log.
    // list is unbounded: a replay may be older than the 50 recalled records.
    if (recordKey !== undefined) {
      const records = await store.list("agent");
      if (records.some((record) => record.agentId === "breaker"
        && record.metadata?.recordKey === recordKey)) {
        await log.append({
          event: "memory.write", agent: "breaker",
          message: `Skipped an already remembered Breaker bug for ${file}`,
          data: { file, count: 0 },
        });
        return;
      }
    }
    const outcome = result.state === "gap" ? "missed (a gap)" : result.state;
    const caughtBy = result.state === "caught" && result.caughtBy
      ? ` by the ${result.caughtBy} tests` : "";
    await store.put({
      scope: "agent", agentId: "breaker",
      content: `Bug ${bug.id} in ${file} was ${outcome}${caughtBy}.\nOriginal:\n${bug.original}\nReplacement:\n${bug.replacement}\nWhat a user would see:\n${bug.userSees}`,
      tags: [`file:${file}`, result.state], importance: 0.5,
      metadata: {
        bugId: bug.id, result: result.state,
        ...(recordKey !== undefined ? { recordKey } : {}),
      },
    });
    await log.append({
      event: "memory.write", agent: "breaker",
      message: `Remembered 1 Breaker bug for ${file}: ${outcome}`,
      data: { file, count: 1 },
    });
  }

  return {
    async recallWriter(file: string): Promise<string[]> {
      const hits = await store.search({ text: "Rejected", scopes: ["agent"], agentId: "writer", tags: [`file:${file}`], limit: 10 });
      await log.append({ event: "memory.recall", agent: "writer", message: `Recalled ${hits.length} Writer records for ${file}`, data: { file, count: hits.length } });
      return hits.map(hit => writerFeedback(hit.record.content));
    },
    async rememberWriter(file: string, recordKey: string, reason: string, evidence: string) {
      const write = pendingWrite.then(async () => {
        const exists = (await store.list("agent")).some(r => r.agentId === "writer" && r.metadata?.recordKey === recordKey);
        if (!exists) await store.put({ scope: "agent", agentId: "writer", tags: [`file:${file}`, "rejected"], importance: 0.5,
          metadata: { recordKey }, content: `Rejected: ${writerFeedback(reason)}\nEvidence: ${writerFeedback(evidence).replace(/\s+/g, " ").slice(0, 360)}` });
        const count = exists ? 0 : 1;
        await log.append({ event: "memory.write", agent: "writer", message: `Remembered ${count} Writer rejections for ${file}`, data: { file, count } });
      });
      pendingWrite = write.catch(() => {});
      return write;
    },
    async recallBreaker(file: string): Promise<string[]> {
      const hits = await store.search({
        text: "Bug", scopes: ["agent"], agentId: "breaker",
        tags: [`file:${file}`], limit: 50,
      });
      await log.append({
        event: "memory.recall", agent: "breaker",
        message: `Recalled ${hits.length} Breaker memories for ${file}`,
        data: { file, count: hits.length },
      });
      return hits.map(({ record }) => record.content);
    },

    /** recordKey must identify the hunt and bug occurrence, not just the bug id. */
    async rememberBreaker(
      file: string, bug: BreakerBug, result: BreakerResult, recordKey?: string,
    ): Promise<void> {
      // Serialize lookup + put within this handle, including overlapping callers.
      // Other handles/processes must not write the same key concurrently.
      const write = pendingWrite.then(() => rememberBreaker(file, bug, result, recordKey));
      pendingWrite = write.catch(() => {});
      return write;
    },

    close(): void {
      store.close();
    },
  };
}
