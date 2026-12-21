import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadConfig, projectStateRoot } from "./config.ts";
import { report } from "./agents/reporter.ts";
import { checkProject, type CheckResult } from "./check.ts";
import { ProjectError } from "./project.ts";
import { initProject } from "./init.ts";
import { sweepCopies } from "./copies.ts";
import { captureReceived } from "./agents/writer.ts";
import { close } from "./flows/close.ts";
import { hunt } from "./flows/hunt.ts";
import { publish, requirePublish } from "./flows/publish.ts";
import { errorDetails } from "./errors.ts";
import { openLog } from "./log.ts";
import { openMemory } from "./memory.ts";
import { sonarClient, SonarError } from "./sonar/client.ts";
import { rankFiles } from "./sonar/rank.ts";
import { scanMain } from "./sonar/scan.ts";
import { openIssues } from "./sonar/next-gap.ts";

import { startShift, status } from "./shift.ts";
import { carryGaps, ShiftError } from "./night.ts";
import { watchDirectory, watchNight } from "./watch.ts";

const usage = "Usage: node src/cli.ts start --night <name> [--until HH:MM] [--files a,b] | status | watch [--night <name>] | hunt <file> [--bugs <positive integer>] | close <gap key> [--night <name>] | publish <file> [--night <name>] | rank [--top 10] | list | report --night <name> [--output <folder>] [--publish] | check | init --target <folder> (all commands accept --config <file>)";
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

async function runSonarCommand(args: string[], settings?: string): Promise<void> {
  const [command, flag, value] = args;
  if (command === "list" ? args.length !== 1 : !(args.length === 1 || (args.length === 3 && flag === "--top" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))))) {
    throw new Error(usage);
  }
  const config = await loadConfig(settings);
  const nightDir = resolve(projectStateRoot(config, settings), localDateName());
  const log = await openLog(nightDir, command);
  const client = sonarClient(config.sonarqube, { branch: config.target.defaultBranch });
  try {
    if (command === "rank") {
      const ranked = await rankFiles(config, nightDir, client);
      for (const [index, row] of ranked.slice(0, Number(value ?? 10)).entries()) {
        const message = `${index + 1}. ${row.file} — ${row.score} = ${row.complexity} complexity + ${row.uncovered} uncovered + 25 × ${row.hotspots} hotspots${row.changed ? " (changed first)" : ""}`;
        console.log(message);
        await log.append({ event: "sonar.ranked", workItem: row.file, message, data: row });
      }
      if (!ranked.length) console.log("No source files with at least 20 lines of code.");
    } else {
      console.log(`Listing gaps: checking ${config.target.defaultBranch ?? "main"}, coverage, then SonarQube.`);
      await carryGaps(config, nightDir);
      await scanMain(config, nightDir, log, client);
      const issues = await openIssues(client);
      for (const issue of issues) {
        const file = issue.component.replace(`${config.sonarqube.projectKey}:`, "");
        console.log(`${issue.severity} ${file}:${issue.line ?? 1} — ${issue.message}`);
      }
      if (!issues.length) console.log("No open gaps waiting for Writer.");
    }
  } catch (error) {
    const details = errorDetails(error);
    await log.append({ event: "cli.failed", message: `${command} failed: ${details.message}`, data: details });
    throw error;
  } finally { await log.close(); }
}

export function printCheck(result: CheckResult): void {
  const state = (ready: boolean) => ready ? "ready" : "not ready";
  console.log(`Clean tests: ${state(result.proof.tests)}; coverage: ${result.coverageUnavailable ? "unavailable (optional)" : state(result.proof.coverage)}; planted bug caught: ${state(result.proof.mutation)}.`);
  console.log(`Tirion: ${state(result.ready.tirion)}; GitHub: ${state(result.ready.github)}; SonarQube: ${state(result.ready.sonarqube)}.`);
  for (const sentence of result.notes ?? []) console.log(sentence);
  for (const sentence of result.problems) console.log(sentence);
  if (!result.ok) process.exitCode = 1;
}

export async function runCli(args: string[]): Promise<void> {
  let settings: string | undefined;
  const selected: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--config") { selected.push(args[i]); continue; }
    const value = args[++i];
    if (settings !== undefined || !value || value.startsWith("--")) throw new Error(usage);
    settings = value;
  }
  args = selected;
  if (args[0] === "init") {
    if (args.length !== 3 || args[1] !== "--target" || !args[2] || args[2].startsWith("--")) throw new Error(usage);
    const initialized = await initProject(args[2], settings);
    console.log(`Wrote ${initialized.path}.`);
    printCheck(initialized.check); return;
  }
  if (args[0] === "check") {
    if (args.length !== 1) throw new Error(usage);
    printCheck(await checkProject(await loadConfig(settings))); return;
  }
  if (args[0] === "status" && args.length === 1) {
    const root = settings === undefined ? resolve("runs") : projectStateRoot(await loadConfig(settings), settings);
    console.log(await status(root)); return;
  }
  if (args[0] === "watch") {
    if (!(args.length === 1 || args.length === 3 && args[1] === "--night" && /^[a-z\d][\w.-]*$/i.test(args[2]))) throw new Error(usage);
    const night = args[2] ?? localDateName();
    const root = settings === undefined ? resolve("runs") : projectStateRoot(await loadConfig(settings), settings);
    await watchNight(() => watchDirectory(root, night, settings === undefined && night === "demo"), night);
    return;
  }
  if (args[0] === "report") {
    const flags = args.slice(1), publish = flags.includes("--publish");
    if (publish) flags.splice(flags.indexOf("--publish"), 1);
    const [name, night, option, folder] = flags;
    if (name !== "--night" || !night || !/^[a-z\d][\w.-]*$/i.test(night) ||
        !(flags.length === 2 || (flags.length === 4 && option === "--output" && folder && !folder.startsWith("--")))) throw new Error(usage);
    const config = await loadConfig(settings);
    const dir = resolve(projectStateRoot(config, settings), night);
    console.log(await report(dir, { config, publish, output: folder && resolve(folder) })); return;
  }
  if (args[0] === "start") {
    const flags = new Map<string, string>();
    for (let i = 1; i < args.length; i += 2) {
      const flag = args[i], value = args[i + 1];
      if (!["--night", "--until", "--files"].includes(flag) || !value || value.startsWith("--") || flags.has(flag)) throw new Error(usage);
      flags.set(flag, value);
    }
    const night = flags.get("--night"), files = flags.get("--files")?.split(",");
    if (!night || !/^[a-z\d][\w.-]*$/i.test(night) || files?.some(f => !f.trim() || f.startsWith("/") || f.split(/[\\/]/).includes(".."))) throw new Error(usage);
    const config = await loadConfig(settings);
    await startShift(config, resolve(projectStateRoot(config, settings), night), flags.get("--until") ?? config.closingTime, files);
    return;
  }
  if (["rank", "list"].includes(args[0])) return runSonarCommand(args, settings);
  const closing = args[0] === "close", publishing = args[0] === "publish";
  const namedNight = args.length === 4 && args[2] === "--night" && /^[a-z\d][\w.-]*$/i.test(args[3]);
  if (closing && (!/^gap-[\w-]+$/.test(args[1]) || (args.length !== 2 && !namedNight))) throw new Error(usage);
  if (publishing && (!args[1] || args[1].startsWith("-") || (args.length !== 2 && !namedNight))) throw new Error(usage);
  const { file, count } = closing || publishing ? { file: args[1], count: undefined } : parseHuntArgs(args);
  const config = await loadConfig(settings);
  if (publishing) requirePublish(config);
  const root = projectStateRoot(config, settings);
  const nightDir = resolve(root, (closing || publishing) && namedNight ? args[3] : localDateName());
  const log = await openLog(nightDir, publishing ? `publish:${file}:r1` : closing ? `close:${file}` : `hunt:${file}:r1`);
  let memory: Awaited<ReturnType<typeof openMemory>> | undefined;
  try {
    const stopped = await sweepCopies(config.target.folder, nightDir, captureReceived);
    await log.append({ event: "copies.swept", message: `Stopped ${stopped} leftover workers before ${args[0]}`, data: { count: stopped } });
    memory = await openMemory(settings === undefined ? undefined : resolve(root, "memory.sqlite"), log);
    if (publishing) { await publish({ config, nightDir, file, memory, log, print: console.log }); return; }
    if (closing) { await close({ config, nightDir, key: file, memory, log, print: console.log }); return; }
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
      message: `${args[0]} command failed: ${details.name}: ${details.message}`, data: details });
    throw error;
  } finally {
    try { memory?.close(); }
    finally { await log.close(); }
  }
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  try { await runCli(args); }
  catch (error) {
    // Only our fixed SonarQube diagnostics are safe to show; dependency output stays private.
    console.error(error instanceof SonarError || error instanceof ShiftError || error instanceof ConfigError || error instanceof ProjectError ? errorDetails(error).message
      : "Command could not finish. Check the configuration and the night log. " + usage);
    process.exitCode = 1;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
