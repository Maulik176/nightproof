import { expect, it } from "vitest";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureReceived, parseAnswer, readDraft, testName, writeDraft, writerAgent } from "../src/agents/writer.ts";
import { testTool } from "../src/tests/tool.ts";
import { fixture, suggestions } from "./hunt-fixture.ts";

it("derives one sibling test name for source files with or without JSX", () => {
  expect(testName("src/index.ts")).toBe("src/index.nightproof.test.ts");
  expect(testName("nested/a.b.tsx")).toBe("nested/a.b.nightproof.test.tsx");
});
it.each(["vitest", "jest"] as const)("gives Writer only the configured %s file command and lets it finish when the environment blocks it", async tool => {
  const f = await fixture();
  try {
    const source = "price with spaces.js", file = testName(source, tool), path = join(f.directory, "draft.json");
    await f.git("mv", "price.js", source);
    await f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Rename source");
    f.config.target.packageManager = "pnpm";
    f.config.tests.tool = tool;
    f.config.tests.file = testTool(tool).commands({ config: "test config.js", projects: ["unit tests"] }).file;
    const command = join(f.directory, "writer.mjs"), reason = "The configured check could not run because the sandbox is offline.";
    await copyFile(new URL("./fixtures/schema.mjs", import.meta.url), join(f.directory, "schema.mjs"));
    await copyFile(new URL("./fixtures/writer.mjs", import.meta.url), command);
    await chmod(command, 0o700);
    await writeFile(join(f.directory, "plan.json"), JSON.stringify({ calls: [], steps: [{
      files: { [file]: "// authored test" }, answer: { kind: "test", reason, quote: "" },
    }] }));
    await writeDraft({ ...f, gap: { ...suggestions[2], file: source, id: "discount", key: "gap-discount", round: 1, line: 3, sonarIssue: null, state: "not-reached" },
      pass: 1, path, records: [], command }, { agent: writerAgent, messages: [{ role: "user", content: "close:gap-discount" }], modalities: ["text"], tools: [] });
    const { calls } = JSON.parse(await readFile(join(f.directory, "plan.json"), "utf8"));
    expect(calls).toHaveLength(1);
    const [{ prompt, copy }] = calls;
    expect(prompt).toContain(`Run only this command from the root of your copy (${copy}) to check your test:\n${f.config.tests.file.replace("{file}", JSON.stringify(file))}`);
    expect(prompt).not.toContain("{file}");
    expect(prompt).toContain("Never use pnpm, npm, npx or yarn, and never install anything.");
    expect(prompt).toContain("If this command cannot run because of the environment, explain why in your answer's reason and finish; do not try another command. Referee still decides.");
    expect(await readDraft(path)).toMatchObject({ answer: { kind: "test", reason }, test: "// authored test" });
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
it("recovers invalid answers as rejections and quarantines an unreadable receipt during sweep", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightproof-sweep-"));
  try {
    const copy = join(dir, "writer"), receipt = `${copy}.received.json`, path = join(dir, "draft.json");
    await mkdir(copy);
    await writeFile(receipt, "broken");
    await captureReceived(dir, copy);
    expect(await readFile(`${receipt}.invalid`, "utf8")).toBe("broken");
    await writeFile(receipt, JSON.stringify({ raw: "no json", path, file: "test.ts", model: "fake", baseline: [] }));
    await captureReceived(dir, copy);
    await captureReceived(dir, copy);
    expect((await readDraft(path)).problem).toContain("not JSON");
    await writeFile(path, "{");
    expect((await readDraft(path)).problem).toMatch(/Invalid saved/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
it("accepts exactly the three answer shapes and no model verdict or test code", () => {
  for (const kind of ["test", "no-visible-difference", "looks-like-a-bug"]) {
    const a = { kind, reason: "why", quote: kind === "looks-like-a-bug" ? "exact words" : "" };
    expect(parseAnswer(JSON.stringify(a))).toEqual(a);
  }
  for (const kind of ["test", "no-visible-difference"]) expect(parseAnswer(JSON.stringify({ kind, reason: "why", quote: "irrelevant" }))).toEqual({ kind, reason: "why", quote: "" });
  for (const a of [null, {}, { kind: "test", reason: " " }, { kind: "test", reason: "ok", quote: "", test: "code" }, { kind: "test", reason: "ok" },
    { kind: "looks-like-a-bug", reason: "why" }, { kind: "CLOSED", reason: "yes" }]) {
    expect(() => parseAnswer(JSON.stringify(a))).toThrow();
  }
});
