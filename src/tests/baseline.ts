import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { ProjectError } from "../project.ts";
import { testTool, type TestTool, type ToolOptions } from "./tool.ts";
import { runTests } from "./vitest.ts";

export interface BaselineSelection {
  projects: string[];
  excludedFiles: string[];
  skippedProjects: { name: string; reason: string }[];
}

/** Only clean-code evidence may remove projects or files; never call this on a mutation. */
export async function selectBaseline(copy: string, tool: TestTool, options: ToolOptions, projects: string[]): Promise<BaselineSelection> {
  const adapter = testTool(tool), selected: BaselineSelection = { projects: [], excludedFiles: [], skippedProjects: [] };
  const files = new Set<string>(), excluded = new Set<string>();
  for (const name of projects.length ? projects : [undefined]) {
    const commands = { tool, ...adapter.commands({ ...options, projects: name === undefined ? [] : [name] }) };
    const report = ".nightproof-baseline.json";
    let passed = false;
    const passing = new Set<string>(), failing = new Set<string>();
    for (let attempt = 0; attempt < 2; attempt++) {
      await rm(join(copy, report), { force: true });
      const run = await runTests(copy, { ...commands, full: adapter.reportCommand(commands.full, report) }, "full", "");
      const rows = adapter.readRunReport(await readFile(join(copy, report), "utf8").catch(() => undefined), copy);
      for (const file of rows?.passed ?? []) passing.add(file);
      for (const file of rows?.failed ?? []) failing.add(file);
      passed ||= run.state === "passed";
      if (run.state === "passed") break;
    }
    if (!passed && !passing.size) {
      if (name === undefined) throw new ProjectError("Clean test files could not run; fix the test configuration and dependencies before running init.");
      selected.skippedProjects.push({ name, reason: `Project ${name} could not run on clean code after one retry; its runtime, build or service is unavailable here.` });
      continue;
    }
    if (name !== undefined) selected.projects.push(name);
    for (const file of [...passing, ...failing]) files.add(file);
    for (const file of failing) excluded.add(file);
  }
  if (projects.length && !selected.projects.length) throw new ProjectError("No test project passed on clean code; make at least one local test project runnable before running init.");
  if (options.coverageAvailable) {
    const commands = { tool, excludedFiles: [...excluded], ...adapter.commands({ ...options, projects: selected.projects, excludedFiles: [...excluded] }) };
    for (let attempt = 0; attempt < 2; attempt++) {
      const report = ".nightproof-baseline.json";
      await rm(join(copy, report), { force: true });
      const run = await runTests(copy, { ...commands, full: adapter.reportCommand(commands.coverage, report) }, "full", "");
      const rows = adapter.readRunReport(await readFile(join(copy, report), "utf8").catch(() => undefined), copy);
      for (const file of rows?.failed ?? []) excluded.add(file);
      if (run.state === "passed") break;
      if (!rows?.failed.length) throw new ProjectError("Clean coverage could not run; fix the installed coverage provider or test configuration before running init.");
    }
  }
  if (excluded.size > files.size * 0.05) throw new ProjectError(`Stopping: ${excluded.size} of ${files.size} test files would be left out, more than 5%; fix the clean test failures before running init.`);
  selected.excludedFiles = [...excluded].sort();
  return selected;
}
