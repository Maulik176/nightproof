import { spawn } from "node:child_process";
import type { NightproofConfig } from "../config.ts";

type Kind = "related" | "full" | "file";
type Result = { state: "passed" | "failed"; ms: number; output: string };
const maxCharacters = 32_768;
const maxLines = 100;

// This is word splitting, not a shell: no expansion, pipelines or redirection.
function words(command: string): string[] {
  if (typeof command !== "string" || /[\0\r\n]/.test(command)) throw new Error("Invalid test command.");
  const result: string[] = [];
  let word = "", quote = "", started = false;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === "\\" && quote !== "'") {
      if (++index === command.length) throw new Error("Incomplete escape in test command.");
      word += command[index];
      started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) result.push(word);
      word = "";
      started = false;
    } else {
      if ("|&;<>()`$".includes(char)) throw new Error("Shell syntax is not supported in test commands.");
      word += char;
      started = true;
    }
  }
  if (quote) throw new Error("Unclosed quote in test command.");
  if (started) result.push(word);
  if (!result[0]) throw new Error("Missing test executable.");
  return result;
}

function invocation(command: string, kind: Kind, file: string): string[] {
  const args = words(command);
  let placeholders = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "{file}" && index > 0) {
      if (typeof file !== "string" || !file || file.includes("\0")) throw new Error("Invalid test file.");
      placeholders++;
      args[index] = file;
    } else if (/[{}]/.test(arg)) {
      throw new Error("Use {file} only as a standalone test argument.");
    }
  }
  if (placeholders > 1 || (kind !== "full" && placeholders !== 1)) {
    throw new Error("File test commands need exactly one standalone {file} argument.");
  }
  return args;
}

function tail(text: string): string {
  const lines = text.slice(-maxCharacters).split("\n");
  // A trailing newline terminates the last line; it is not an extra line.
  const count = lines.at(-1) === "" ? maxLines + 1 : maxLines;
  return lines.slice(-count).join("\n");
}

/** Run the target's configured command in its copy; only a zero exit passes. */
export async function runTests(copy: string, commands: NightproofConfig["tests"], kind: Kind, file: string): Promise<Result> {
  const started = performance.now();
  let output = "";
  const append = (text: string) => { output = tail(output + text); };
  const result = (state: Result["state"]): Result => ({ state, ms: performance.now() - started, output });
  let args: string[];
  try {
    if (!["related", "full", "file"].includes(kind)) throw new Error("Invalid test command kind.");
    args = invocation(commands[kind], kind, file);
  } catch (error) {
    append(error instanceof Error ? error.message : "Invalid test command.");
    return result("failed");
  }
  try {
    const child = spawn(args[0], args.slice(1), { cwd: copy, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8").on("data", append);
    child.stderr.setEncoding("utf8").on("data", append);
    const state = await new Promise<Result["state"]>((done) => {
      child.once("error", () => {
        append("\nUnable to execute test command.");
        done("failed");
      });
      child.once("close", (code, signal) => {
        if (!output && code !== 0) append(signal ? `Test command stopped by ${signal}.` : `Test command exited with code ${code}.`);
        done(code === 0 && signal === null ? "passed" : "failed");
      });
    });
    return result(state);
  } catch {
    append("\nUnable to execute test command.");
    return result("failed");
  }
}
