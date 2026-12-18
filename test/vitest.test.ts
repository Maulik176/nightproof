import { access, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { NightproofConfig } from "../src/config.ts";
import { runTests } from "../src/tests/vitest.ts";

let copy: string, base: string;
const commands = (command: string): NightproofConfig["tests"] => ({ related: command, full: command, file: command });

beforeEach(async () => {
  copy = await realpath(await mkdtemp(join(tmpdir(), "nightproof tests-")));
  const script = join(copy, "fake tests.mjs");
  await writeFile(script, `import { writeFileSync, writeSync } from 'node:fs';
    writeFileSync('invoked', 'yes');
    const [mode, ...args] = process.argv.slice(2);
    if (mode === 'args') console.log(JSON.stringify({ cwd: process.cwd(), args }));
    if (mode === 'fail') { console.log('assertion failed'); console.error('failure detail'); process.exitCode = 7; }
    if (mode === 'emptyfail') process.exitCode = 3;
    if (mode === 'signal') process.kill(process.pid, 'SIGTERM');
    if (mode === 'lines') {
      for (let index = 0; index < 250; index++) writeSync(1, 'line-' + index + '\\n');
    }
    if (mode === 'partial') {
      writeSync(1, Array.from({ length: 250 }, (_, index) => 'line-' + index).join('\\n'));
    }
    if (mode === 'huge') { writeSync(1, 'x'.repeat(100_000)); writeSync(2, 'THE END'); }
  `);
  base = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`;
});
afterEach(() => rm(copy, { recursive: true, force: true }));

it.each(["related", "file"] as const)("runs %s in the copy and substitutes a file as exactly one literal argument", async kind => {
  const file = "src/a b;$(touch sentinel){file}.ts";
  const config = { related: `${base} args --related {file}`, full: "missing", file: `${base} args --file '{file}'` };
  const result = await runTests(copy, config, kind, file);
  expect(result.state).toBe("passed");
  expect(result.ms).toBeGreaterThanOrEqual(0);
  expect(JSON.parse(result.output)).toEqual({ cwd: copy, args: [`--${kind}`, file] });
  await expect(access(join(copy, "sentinel"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("runs the full command without requiring a file and waits for a zero exit", async () => {
  const result = await runTests(copy, { related: "missing", file: "missing", full: `${base} args` }, "full", "");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output)).toEqual({ cwd: copy, args: [] });
});

it("supports quoted words, concatenated quotes, escaped spaces and empty arguments without expansion", async () => {
  const command = `${base} args "double spaces" 'single spaces' joined" quoted" escaped\\ space "" quote\\\"word 'literal\\slash' '$HOME;|&' "{file}"`;
  const result = await runTests(copy, commands(command), "file", "a.ts");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output).args).toEqual([
    "double spaces", "single spaces", "joined quoted", "escaped space", "", 'quote"word', "literal\\slash", "$HOME;|&", "a.ts",
  ]);
});

it("accepts a standalone file placeholder in a full command too", async () => {
  const result = await runTests(copy, commands(`${base} args {file}`), "full", "a.ts");
  expect(result.state).toBe("passed");
  expect(JSON.parse(result.output).args).toEqual(["a.ts"]);
});

it("returns failed with both output streams for nonzero exits, not the text's claimed verdict", async () => {
  const result = await runTests(copy, commands(`${base} fail`), "full", "");
  expect(result.state).toBe("failed");
  expect(result.output).toContain("assertion failed");
  expect(result.output).toContain("failure detail");
});

it.each(["emptyfail", "signal"])("returns failed with evidence when a command ends by %s", async mode => {
  const result = await runTests(copy, commands(`${base} ${mode}`), "full", "");
  expect(result.state).toBe("failed");
  expect(result.output).toContain(mode === "signal" ? "SIGTERM" : "code 3");
});

it.each(["lines", "partial"])("keeps only the final 100 lines (%s)", async mode => {
  const result = await runTests(copy, commands(`${base} ${mode}`), "full", "");
  expect(result.state).toBe("passed");
  expect(result.output.trimEnd().split("\n")).toEqual(Array.from({ length: 100 }, (_, index) => `line-${index + 150}`));
});

it("bounds output even when a single line is huge", async () => {
  const result = await runTests(copy, commands(`${base} huge`), "full", "");
  expect(result.state).toBe("passed");
  expect(result.output.length).toBeLessThanOrEqual(32_768);
  expect(result.output).toMatch(/x+THE END$/);
});

it.each([
  "", "  \t", "'' arg", "node 'unfinished", 'node "unfinished', "node trailing\\",
  "node {file}\n", "node \0 {file}", "node {file} && echo passed", "node {file}; echo passed",
  "node {file} | echo passed", "node {file} > result", "node $(echo passed) {file}", "node `echo passed` {file}",
  "node args", "node {file} {file}", "node --file={file}", "node {unknown}", "{file} args",
])("rejects invalid command %j without executing it", async command => {
  const result = await runTests(copy, commands(command), "related", "a.ts");
  expect(result.state).toBe("failed");
  expect(result.output).not.toBe("");
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
});

it.each(["", "bad\0file"])("rejects an invalid file %j before running a valid command", async file => {
  expect((await runTests(copy, commands(`${base} args {file}`), "file", file)).state).toBe("failed");
  await expect(access(join(copy, "invoked"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("rejects an invalid kind or non-string command safely", async () => {
  expect((await runTests(copy, commands(base), "bad" as "full", "")).state).toBe("failed");
  expect((await runTests(copy, commands(undefined as unknown as string), "full", "")).state).toBe("failed");
});

it("returns failed rather than rejecting on missing executables, bad cwd or synchronous spawn errors", async () => {
  for (const [cwd, command] of [[copy, '"./missing executable"'], [join(copy, "missing"), `${base} args`], ["bad\0cwd", `${base} args`]]) {
    const result = await runTests(cwd, commands(command), "full", "");
    expect(result.state).toBe("failed");
    expect(result.output).toContain("Unable to execute test command");
  }
});
