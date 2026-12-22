import { afterEach, expect, it, vi } from "vitest";
import { cleanEnvironment, testEnvironment } from "../src/environment.ts";

afterEach(() => vi.unstubAllEnvs());

it("removes orchestration tokens without mutating the inherited environment", () => {
  vi.stubEnv("SONAR_TOKEN", "synthetic-sonar");
  vi.stubEnv("GH_TOKEN", "synthetic-gh");
  vi.stubEnv("GITHUB_TOKEN", "synthetic-github");
  vi.stubEnv("NIGHTPROOF_ENV_TEST", "inherited");
  const clean = cleanEnvironment();
  for (const name of ["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) expect(Object.hasOwn(clean, name)).toBe(false);
  expect(clean.NIGHTPROOF_ENV_TEST).toBe("inherited");
  expect(process.env.SONAR_TOKEN === "synthetic-sonar").toBe(true);
});

it("merges overrides before removing tokens, and returns a fresh environment", () => {
  vi.stubEnv("NIGHTPROOF_ENV_TEST", "inherited");
  const overrides = { NIGHTPROOF_ENV_TEST: "overridden", NIGHTPROOF_EXTRA: "added",
    SONAR_TOKEN: "synthetic-sonar", GH_TOKEN: "synthetic-gh", GITHUB_TOKEN: "synthetic-github" };
  const clean = cleanEnvironment(overrides);
  expect(clean.NIGHTPROOF_ENV_TEST).toBe("overridden");
  expect(clean.NIGHTPROOF_EXTRA).toBe("added");
  for (const name of ["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) expect(Object.hasOwn(clean, name)).toBe(false);
  expect(Object.hasOwn(overrides, "SONAR_TOKEN")).toBe(true);
  clean.NIGHTPROOF_ENV_TEST = "changed";
  expect(process.env.NIGHTPROOF_ENV_TEST).toBe("inherited");
  expect(overrides.NIGHTPROOF_ENV_TEST).toBe("overridden");
});

it("gives target commands only the runtime allowlist and named settings, never secrets", () => {
  const runtime = { PATH: "/bin", HOME: "/home/me", TMPDIR: "/tmp/me", USER: "me", SHELL: "/bin/zsh", LANG: "en_US.UTF-8",
    LC_ALL: "C", LC_CTYPE: "UTF-8", TZ: "UTC", TERM: "xterm", CI: "1", NVM_DIR: "/home/me/.nvm", VOLTA_HOME: "/home/me/.volta",
    PNPM_HOME: "/home/me/pnpm", COREPACK_HOME: "/home/me/corepack", XDG_CACHE_HOME: "/home/me/.cache" };
  for (const [name, value] of Object.entries(runtime)) vi.stubEnv(name, value);
  const secrets = ["AWS_SECRET_ACCESS_KEY", "DATABASE_URL", "OPENAI_API_KEY", "NPM_TOKEN", "npm_config__authToken", "YARN_NPM_AUTH_TOKEN",
    "SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "NIGHTPROOF_PROJECT_SETTING"];
  for (const name of secrets) vi.stubEnv(name, "synthetic-secret");
  const clean = testEnvironment();
  expect(clean).toMatchObject(runtime);
  for (const name of secrets) expect(Object.hasOwn(clean, name)).toBe(false);
  const named = testEnvironment(["NIGHTPROOF_PROJECT_SETTING", "NIGHTPROOF_UNSET"]);
  expect(named).toMatchObject({ ...runtime, NIGHTPROOF_PROJECT_SETTING: "synthetic-secret" });
  expect(Object.hasOwn(named, "NIGHTPROOF_UNSET")).toBe(false);
  expect(Object.keys(named).filter(name => !Object.hasOwn(clean, name))).toEqual(["NIGHTPROOF_PROJECT_SETTING"]);
  clean.PATH = "changed";
  expect(process.env.PATH).toBe("/bin");
});

it.each(["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "1BAD", "BAD-NAME", "A=B", "", "PATH ", 3])("refuses %j as a named test variable without printing a value", name => {
  vi.stubEnv("SONAR_TOKEN", "synthetic-secret");
  expect(() => testEnvironment([name as string])).toThrow(/^tests\.environment: /);
  try { testEnvironment([name as string]); } catch (error) { expect((error as Error).message).not.toContain("synthetic-secret"); }
});
