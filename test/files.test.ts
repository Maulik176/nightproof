import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendJsonLine, safeWriteFile } from "../src/files.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nightproof-files-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("safeWriteFile", () => {
  it("creates a file and removes its temporary files", async () => {
    const path = join(directory, "state.json");
    await safeWriteFile(path, '{"state":"ready"}\n');
    expect(await readFile(path, "utf8")).toBe('{"state":"ready"}\n');
    expect(await readdir(directory)).toEqual(["state.json"]);
  });

  it("replaces the whole existing file", async () => {
    const path = join(directory, "state.json");
    await writeFile(path, "a longer old value");
    await safeWriteFile(path, "new");
    expect(await readFile(path, "utf8")).toBe("new");
    expect(await readdir(directory)).toEqual(["state.json"]);
  });

  it("writes empty content", async () => {
    const path = join(directory, "empty");
    await safeWriteFile(path, "");
    expect(await readFile(path, "utf8")).toBe("");
  });

  it("preserves UTF-8 content and accepts spaces in file names", async () => {
    const path = join(directory, "night report.json");
    await safeWriteFile(path, "Nightproof 🌙\n");
    expect(await readFile(path, "utf8")).toBe("Nightproof 🌙\n");
  });

  it("writes binary content unchanged", async () => {
    const path = join(directory, "bytes");
    const content = new Uint8Array([0, 128, 255]);
    await safeWriteFile(path, content);
    expect(await readFile(path)).toEqual(Buffer.from(content));
  });

  it("uses independent temporary names for concurrent writes", async () => {
    const path = join(directory, "state.json");
    const values = Array.from({ length: 8 }, (_, index) => String(index).repeat(4096));
    await Promise.all(values.map((value) => safeWriteFile(path, value)));
    expect(values).toContain(await readFile(path, "utf8"));
    expect(await readdir(directory)).toEqual(["state.json"]);
  });

  it("cleans up after a failed rename and preserves the destination", async () => {
    const path = join(directory, "state.json");
    await mkdir(path);
    await writeFile(join(path, "keep"), "original");
    await expect(safeWriteFile(path, "new")).rejects.toThrow();
    expect(await readFile(join(path, "keep"), "utf8")).toBe("original");
    expect(await readdir(directory)).toEqual(["state.json"]);
  });

  it("rejects a missing parent without creating directories", async () => {
    await expect(safeWriteFile(join(directory, "missing", "state.json"), "new"))
      .rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(directory)).toEqual([]);
  });
});

describe("appendJsonLine", () => {
  it("creates a log and appends without changing earlier lines", async () => {
    const path = join(directory, "log.jsonl");
    await appendJsonLine(path, { event: "start" });
    await appendJsonLine(path, { event: "stop", count: 2 });
    expect(await readFile(path, "utf8")).toBe(
      '{"event":"start"}\n{"event":"stop","count":2}\n',
    );
  });

  it("escapes embedded newlines so a record occupies one line", async () => {
    const path = join(directory, "log.jsonl");
    await appendJsonLine(path, { message: "first\nsecond 🌙" });
    const lines = (await readFile(path, "utf8")).split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toEqual({ message: "first\nsecond 🌙" });
    expect(lines[1]).toBe("");
  });

  it.each([null, false, 0, "text", [1, 2]])("accepts JSON value %j", async (value) => {
    const path = join(directory, "log.jsonl");
    await appendJsonLine(path, value);
    expect(await readFile(path, "utf8")).toBe(`${JSON.stringify(value)}\n`);
  });

  it.each([undefined, () => {}, Symbol("invalid"), 1n])(
    "rejects an unserializable value without changing the log (%#)",
    async (value) => {
      const path = join(directory, "log.jsonl");
      await writeFile(path, '{"keep":true}\n');
      await expect(appendJsonLine(path, value)).rejects.toBeInstanceOf(TypeError);
      expect(await readFile(path, "utf8")).toBe('{"keep":true}\n');
    },
  );

  it("rejects circular data without creating a log", async () => {
    const value: { self?: unknown } = {};
    value.self = value;
    await expect(appendJsonLine(join(directory, "log.jsonl"), value))
      .rejects.toBeInstanceOf(TypeError);
    expect(await readdir(directory)).toEqual([]);
  });

  it("propagates filesystem errors", async () => {
    await expect(appendJsonLine(directory, { event: "start" })).rejects.toThrow();
    await expect(appendJsonLine(join(directory, "missing", "log.jsonl"), {}))
      .rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(directory)).toEqual([]);
  });
});
