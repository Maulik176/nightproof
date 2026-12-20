import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LogInput } from "../src/log.ts";
import { watchPower } from "../src/power.ts";
import { runTests, testClock } from "../src/tests/vitest.ts";

let root: string;
const events: LogInput[] = [];
const log = { async append(e: LogInput) { events.push(e); } };
const supply = (text: string) => writeFile(join(root, "supply"), text);
const fake = (name: string, script: string) => writeFile(join(root, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
const battery = (percent: number) => supply(`Now drawing from 'Battery Power'\n -InternalBattery-0  ${percent}%; discharging`);
const ac = "Now drawing from 'AC Power'\n -InternalBattery-0  10%; charging";
const tick = async () => {
  await vi.advanceTimersByTimeAsync(60_000);
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "power-"));
  events.length = 0;
  vi.stubEnv("PATH", root);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await fake("pmset", `test "$*" = '-g batt' || exit 2\n/bin/cat '${root}/supply'`);
  await fake("caffeinate", `echo "$$ $*" > '${root}/awake'\nexec /bin/cat`);
});
afterEach(async () => {
  vi.useRealTimers(); vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("holds a Mac awake only for the shift and logs changes of source, not fluctuations", async () => {
  await battery(82);
  const power = await watchPower(log, "darwin");
  let pid = 0;
  try {
    const args = await vi.waitFor(() => readFile(join(root, "awake"), "utf8"));
    pid = Number(args.split(" ")[0]);
    expect(args).toContain(`-i -w ${process.pid}`);
    expect(process.kill(pid, 0)).toBe(true);
    await battery(70); await tick();
    await supply(ac); await tick();
    await vi.waitFor(() => expect(events).toHaveLength(2));
    await battery(16); await tick();
    await vi.waitFor(() => expect(events).toHaveLength(3));
    expect(events.map(e => e.message)).toEqual(["Running on battery, 82% left.", "Running on AC power.", "Running on battery, 16% left."]);
    expect(power.signal.aborted).toBe(false);
    await battery(15);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(power.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(power.signal.aborted).toBe(true));
    expect(power.signal.reason.message).toContain("Battery low (15%)");
  } finally { await power.stop(); }
  expect(() => process.kill(pid, 0)).toThrow();
});

it("continues with unknown levels and warns once if the wake guard is unavailable", async () => {
  await rm(join(root, "caffeinate"));
  await supply("Now drawing from 'Battery Power'\nunknown");
  const power = await watchPower(log, "darwin");
  try {
    await rm(join(root, "supply")); await tick();
    expect(power.signal.aborted).toBe(false);
    expect(events.filter(e => e.event === "power.warning")).toHaveLength(1);
    expect(events.some(e => e.message === "Running on battery, level unknown.")).toBe(true);
  } finally { await power.stop(); }
});

it("records unknown power once and detects a later switch to AC without treating a charging battery as low", async () => {
  const power = await watchPower(log, "darwin");
  try {
    expect(events.map(e => e.message)).toEqual(["Power source unknown."]);
    await tick();
    await supply(ac); await tick();
    await vi.waitFor(() => expect(events.map(e => e.message)).toEqual(["Power source unknown.", "Running on AC power."]));
    expect(power.signal.aborted).toBe(false);
  } finally { await power.stop(); }
});

it("uses a pipe-bound Linux inhibitor and reads a discharging battery from sysfs", async () => {
  await fake("systemd-inhibit", `echo "$*" > '${root}/args'\nexec /bin/cat`);
  const bat = join(root, "BAT0");
  await mkdir(bat);
  await writeFile(join(bat, "type"), "Battery");
  await writeFile(join(bat, "status"), "Discharging");
  await writeFile(join(bat, "capacity"), "9\n");
  const power = await watchPower(log, "linux", root);
  try {
    expect(await vi.waitFor(() => readFile(join(root, "args"), "utf8"))).toContain("--what=sleep");
    expect(power.signal.reason.message).toContain("9%");
  } finally { await power.stop(); }
});

it("never counts a sleeping test's failure on battery; repeats it once", async () => {
  await battery(82);
  const power = await watchPower(log, "darwin");
  try {
    await fake("suite", "if [ ! -f ran ]; then echo first > ran; exit 1; fi\necho repeated");
    const clock = { beat: Date.now(), holes: 0, discard: vi.fn(async () => {}) };
    const command = join(root, "suite");
    const result = testClock.run(clock, () => runTests(root, { full: command, file: command, related: command, types: command }, "full", ""));
    clock.holes++;
    expect(await result).toMatchObject({ state: "passed", output: expect.stringContaining("repeated") });
    expect(clock.discard).toHaveBeenCalledOnce();
    expect(events[0].message).toContain("battery");
  } finally { await power.stop(); }
});
