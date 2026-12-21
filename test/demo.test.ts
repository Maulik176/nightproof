import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkQueue } from "@future-agi/omega-core";
import { expect, it } from "vitest";

it.each(["64", "none"])("uses the machine power reader (%s), publishes locally, and resumes without repeating jobs", async power => {
  const state = await mkdtemp(join(tmpdir(), "nightproof-demo-test-")), pointer = join(state, "current.json");
  // Model the machine outside the demo's own bin directory, on both macOS and Linux.
  const host = join(state, "host-bin");
  await mkdir(host);
  for (const file of ["shift-tools.mjs", "schema.mjs"]) await copyFile(new URL(`./fixtures/${file}`, import.meta.url), join(host, file));
  await chmod(join(host, "shift-tools.mjs"), 0o700);
  await symlink("shift-tools.mjs", join(host, "pmset"));
  let directory: string | undefined;
  const launch = (fresh = false, kill = false) => new Promise<{ code: number | null; signal: string | null; output: string }>((done, reject) => {
    const child = spawn(process.execPath, ["--import", new URL("./fixtures/power-preload.mjs", import.meta.url).href, "scripts/demo.ts", ...(fresh ? ["--fresh"] : [])], {
      env: { ...process.env, PATH: `${host}:${process.env.PATH}`, PLUG_BATTERY: power, NIGHTPROOF_DEMO_STATE: pointer, NIGHTPROOF_DEMO_DELAY_MS: "100" }, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "", cut = false;
    const watchdog = setTimeout(() => { child.kill("SIGKILL"); reject(Error(output)); }, 60_000);
    child.stdout.on("data", chunk => {
      output += chunk;
      // Hunt and list are durably finished; kill while Writer is running.
      if (kill && !cut && output.includes("Starting close")) { cut = true; child.kill("SIGKILL"); }
    });
    child.stderr.on("data", chunk => { output += chunk; });
    child.once("error", reject);
    child.once("close", (code, signal) => { clearTimeout(watchdog); done({ code, signal, output }); });
  });
  try {
    const killed = await launch(true, true);
    directory = JSON.parse(await readFile(pointer, "utf8")).directory;
    expect(killed.signal, killed.output).toBe("SIGKILL");
    expect(killed.output).not.toContain("82% left");
    if (power === "none") expect(killed.output).not.toContain("Running on battery");
    else expect(killed.output).toContain("Running on battery, 64% left.");
    await expect(readFile(join(directory!, "bin", "pmset"))).rejects.toMatchObject({ code: "ENOENT" });
    // The normal fixed-answer stand-in takes 60 seconds, unlike this accelerated test.
    const config = JSON.parse(await readFile(join(directory!, "nightproof.config.json"), "utf8"));
    expect(config.tirionTimeoutSeconds).toBeGreaterThan(60);
    expect(killed.output.split("\n")[0]).toBe("Demo mode: Tirion, SonarQube and GitHub are offline stand-ins that give fixed answers. Everything else is the real Nightproof code.");
    const resumed = await launch();
    expect(resumed.code, resumed.output).toBe(0);
    expect(resumed.output).toContain("Resumed with 2 jobs already finished");
    expect(resumed.output).toContain("Kill it at any moment and run npm run demo again.");
    expect(resumed.output).toContain(`published to the local demo remote ${join(directory!, "origin.git")} (stand-in for a GitHub pull request); branch nightproof/demo`);
    expect(resumed.output).not.toContain("https://github.com/example/fixture/pull/7");
    const night = join(directory!, "runs", "demo");
    const queue = createWorkQueue({ filePath: join(night, "queue.jsonl") });
    try {
      expect(queue.list()).toHaveLength(5);
      for (const job of queue.list()) {
        expect(job.state).toBe("done");
        expect(queue.listEvents().filter(e => e.type === "completed" && e.item.id === job.id)).toHaveLength(1);
      }
    } finally { queue.close?.(); }
    const report = await readFile(join(night, "report.md"), "utf8");
    expect(report).toContain("3 planted, 2 caught, 1 missed");
    expect(report).toContain("1 proven tonight**: 1 published");
    expect(report).not.toContain("github.com/example/fixture/pull/7");
    expect(report).toContain("published to the local demo remote");
    expect(report).toContain("origin.git");
    expect(report).toContain("nightproof/demo");
    if (power === "none") expect(report).not.toContain("Ran on battery");
    expect(await readFile(join(night, "night.log"), "utf8")).toContain("Resumed");
    const plan = JSON.parse(await readFile(join(directory!, "plan.json"), "utf8"));
    expect(plan.scans).toHaveLength(1);
    expect(plan.gh.filter((args: string[]) => args[1] === "create")).toHaveLength(1);
    const finished = await launch();
    expect(finished.code, finished.output).toBe(0);
    expect(finished.output).toContain("Resumed with 5 jobs already finished");
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
    await rm(state, { recursive: true, force: true });
  }
}, 120_000);
