import { resolve } from "node:path";
import { loadConfig } from "../../src/config.ts";
import { startShift } from "../../src/shift.ts";

// Exercise the same worker as `start`, with only the sample project and fake tools.
// Host power is an admission check for the real CLI, not for this disposable night.
const config = await loadConfig();
await startShift(config, resolve("runs/plug"), config.closingTime, ["price.js"]);
