import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { installTirionShutdown } from "../../../src/brains/tirion.ts";
import { scanPullRequest } from "../../../src/sonar/scan.ts";
import type { SonarClient } from "../../../src/sonar/client.ts";

const [configPath, nightDir] = process.argv.slice(2);
const config = JSON.parse(await readFile(configPath, "utf8"));
installTirionShutdown([], { async append() {} });
await scanPullRequest(config, config.target.folder, "7", "nightproof/night", "head",
  join(nightDir, "head.scan"), {} as SonarClient, nightDir).catch(() => {});
