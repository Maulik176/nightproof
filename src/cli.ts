import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import { sweepCopies } from "./copies.ts";
import { hunt } from "./flows/hunt.ts";
import { errorDetails } from "./errors.ts";
import { openLog } from "./log.ts";
import { openMemory } from "./memory.ts";

const usage = "Usage: node src/cli.ts hunt <file> [--bugs <positive integer>]";
export function parseHuntArgs(args: string[]): { file: string; count?: number } {
  const [command, file, flag, value] = args;
  if (command !== "hunt" || !file || file.startsWith("-") || ![2, 4].includes(args.length)
      || (args.length === 4 && (flag !== "--bugs" || !/^[1-9]\d*$/.test(value)))) throw new Error(usage);
  const count = value === undefined ? undefined : Number(value);
  if (count !== undefined && !Number.isSafeInteger(count)) throw new Error(usage);
  return { file, count };
}

export function localDateName(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export async function runCli(args: string[]): Promise<void> {
  const { file, count } = parseHuntArgs(args);
  const config = await loadConfig();
  const nightDir = resolve("runs", localDateName());
  const log = await openLog(nightDir, `hunt:${file}:r1`);
  let memory: Awaited<ReturnType<typeof openMemory>> | undefined;
  try {
    const stopped = await sweepCopies(config.target.folder, nightDir);
    await log.append({ event: "copies.swept", message: `Stopped ${stopped} leftover workers before the hunt`, data: { count: stopped } });
    memory = await openMemory(undefined, log);
    const result = await hunt({ config, nightDir, file, count: count ?? config.bugsPerFile, round: 1, memory, log });
    const counts = { caught: 0, gap: 0, unusable: 0 };
    for (const bug of result.results) counts[bug.state]++;
    const summary = result.skipped ? `Skipped ${file}: ${result.reason}`
      : `${file}: ${counts.caught} caught, ${counts.gap} gaps, ${counts.unusable} unusable`;
    await log.append({ event: "hunt.finished", workItem: file, message: summary, data: { counts, skipped: result.skipped } });
    console.log(`${summary}\nLog: ${nightDir}`);
  } catch (error) {
    const details = errorDetails(error);
    await log.append({ event: "cli.failed", workItem: file,
      message: `Hunt command failed: ${details.name}: ${details.message}`, data: details });
    throw error;
  } finally {
    try { memory?.close(); }
    finally { await log.close(); }
  }
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  try { await runCli(args); }
  catch {
    // A dependency's error may contain a credential: details stay out of terminal output.
    console.error("Hunt could not finish. Check the configuration and the night log. " + usage);
    process.exitCode = 1;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
