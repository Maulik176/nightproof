import { createHash } from "node:crypto";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { identity, offlineShiftFixture } from "../test/offline-shift-fixture.ts";

console.log("Demo mode: Tirion, SonarQube and GitHub are offline stand-ins that give fixed answers. Everything else is the real Nightproof code.");
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--fresh")) throw Error("Use npm run demo [-- --fresh]");
const repo = await realpath(fileURLToPath(new URL("..", import.meta.url)));
const key = createHash("sha256").update(repo).digest("hex").slice(0, 16);
const pointer = process.env.NIGHTPROOF_DEMO_STATE ?? join(tmpdir(), `nightproof-demo-${process.getuid?.() ?? "user"}-${key}`, "current.json");
// Import production modules only after installing the same offline transport as the plug test.
const { safeWriteFile } = await import("../src/files.ts");
let saved: { directory: string } | undefined;
if (!args.length) {
  try { saved = JSON.parse(await readFile(pointer, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
if (!saved) {
  const f = await offlineShiftFixture("demo", 3, 180);
  saved = { directory: f.directory };
  await mkdir(dirname(pointer), { recursive: true });
  await safeWriteFile(pointer, JSON.stringify(saved));
}
const directory = saved.directory, night = join(directory, "runs", "demo");
console.log(`Demo folder: ${directory}`);
console.log("External stand-ins take about a minute per answer; the tests and proof run for real.");
Object.assign(process.env, identity, {
  PATH: `${join(directory, "bin")}:${process.env.PATH}`,
  SONAR_TOKEN: "offline-fixture", GH_TOKEN: "", GITHUB_TOKEN: "",
  TIRION_HOME: join(directory, "tirion-home"), NIGHTPROOF_FIXTURE_TIRION_HOME: join(directory, "tirion-home"), PUBLISH_PLAN: join(directory, "plan.json"),
  PLUG_DEMO: "yes", PLUG_BATTERY: "82", PLUG_TIRION_DELAY_MS: process.env.NIGHTPROOF_DEMO_DELAY_MS ?? "60000",
  PLUG_RECOVERY: "", PLUG_SCAN_PHASE: "", PLUG_PREVIOUS_PIDS: "[]",
});
await import(new URL("../test/fixtures/shift-preload.mjs", import.meta.url).href);
const { startShift } = await import("../src/shift.ts");
const config = JSON.parse(await readFile(join(directory, "nightproof.config.json"), "utf8"));
// Give an interrupted demo plenty of time to resume; the real scheduler ends when its work is done.
await startShift(config, night, "23:59", ["price.js"]);
for (const name of ["report.md", "night.log", "log.jsonl"]) console.log(`${name}: ${join(night, name)}`);
console.log("Kill it at any moment and run npm run demo again.");
