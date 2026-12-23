import { chmod, copyFile, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface ClaudeStep { answer?: string; error?: unknown; stderr?: string; failed?: boolean; delay?: number; hang?: boolean; file?: string; content?: string }
export interface ClaudeCall { args: string[]; prompt: string; schema: boolean }

/** Turn `command` into a fake Tirion on a Claude plan. Returns the calls it received. */
export async function claudeTirion(command: string, steps: ClaudeStep[], refuseOn = "result"): Promise<() => Promise<ClaudeCall[]>> {
  const plan = join(dirname(command), "claude.json");
  await copyFile(new URL("./fixtures/claude-tirion.mjs", import.meta.url), command);
  await copyFile(new URL("./fixtures/schema.mjs", import.meta.url), join(dirname(command), "schema.mjs"));
  await chmod(command, 0o700);
  await writeFile(plan, JSON.stringify({ steps, calls: [], refuseOn }));
  return async () => JSON.parse(await readFile(plan, "utf8")).calls;
}
