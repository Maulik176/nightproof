import { afterEach, expect, it, vi } from "vitest";
import { cleanEnvironment } from "../src/environment.ts";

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
