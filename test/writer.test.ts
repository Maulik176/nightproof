import { expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureReceived, parseAnswer, readDraft, testName } from "../src/agents/writer.ts";

it("derives one sibling test name for source files with or without JSX", () => {
  expect(testName("src/index.ts")).toBe("src/index.nightproof.test.ts");
  expect(testName("nested/a.b.tsx")).toBe("nested/a.b.nightproof.test.tsx");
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
