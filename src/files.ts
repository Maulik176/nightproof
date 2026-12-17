import { appendFile, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export async function safeWriteFile(
  path: string,
  content: string | Uint8Array,
): Promise<void> {
  // Keep the temporary file on the same filesystem so rename is atomic.
  const temporaryDirectory = await mkdtemp(join(dirname(path), `.${basename(path)}-`));
  const temporaryPath = join(temporaryDirectory, "content");

  try {
    await writeFile(temporaryPath, content);
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function appendJsonLine(path: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  if (json === undefined) {
    throw new TypeError("The value must have a JSON representation.");
  }
  await appendFile(path, `${json}\n`, "utf8");
}
