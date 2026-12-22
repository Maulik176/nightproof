import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigError, loadConfig, projectStateRoot } from "../src/config.ts";

let directory: string;
let path: string;
let example: Record<string, any>;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "nightproof-config-"));
  path = join(directory, "nightproof.config.json");
  example = JSON.parse(await readFile(new URL("../nightproof.config.example.json", import.meta.url), "utf8"));
  example.target.folder = "target";
  await mkdir(join(directory, "target"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function save(value: unknown = example): Promise<void> {
  await writeFile(path, JSON.stringify(value));
}

function setField(field: string, value: unknown): void {
  const parts = field.split(".");
  let parent = example;
  for (const part of parts.slice(0, -1)) parent = parent[part];
  parent[parts.at(-1)!] = value;
}

it("never shares explicit project state when settings, checkout, repository or SonarQube project changes", async () => {
  await save();
  const config = await loadConfig(path), root = projectStateRoot(config, path);
  expect(projectStateRoot(config)).toBe(join(process.cwd(), "runs"));
  expect(projectStateRoot(config, path)).toBe(root);
  expect(projectStateRoot(config, join(directory, "other.json"))).not.toBe(root);
  for (const other of [
    { ...config, target: { ...config.target, folder: `${config.target.folder}-other` } },
    { ...config, target: { ...config.target, repository: "other/repo" } },
    { ...config, sonarqube: { ...config.sonarqube, projectKey: "other" } },
    { ...config, sonarqube: { ...config.sonarqube, url: "https://other.invalid" } },
  ]) expect(projectStateRoot(other, path)).not.toBe(root);
});

it.each(["nightproof.config.json", "nightproof.config.example.json"])("committed settings %s name their product source folders", async name => {
  const settings = JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), "utf8"));
  expect(settings.target.sources).toEqual(["src"]);
});

it("accepts relative sensitive folders and rejects paths outside the target", async () => {
  example.report = { sensitive: ["src/auth"] };
  await save();
  expect((await loadConfig(path)).report).toEqual(example.report);
  for (const sensitive of ["auth", ["../outside"], ["/absolute"]]) {
    await save({ ...example, report: { sensitive } });
    await expect(loadConfig(path)).rejects.toThrow("report.sensitive");
  }
});

describe("loadConfig", () => {
  it("loads the documented example, resolving the folder relative to the config", async () => {
    await save();
    expect(await loadConfig(path)).toEqual({
      ...example,
      target: { ...example.target, folder: join(directory, "target") },
    });
    expect(example.models).toEqual({
      everyday: "gpt-6.1-terra", stronger: "gpt-6.2-astra", providerProfile: "chatgpt",
    });
  });

  it("uses nightproof.config.json by default and accepts absolute paths and boundary values", async () => {
    example.target.folder = join(directory, "target");
    example.closingTime = "00:00";
    example.bugsPerFile = 1;
    example.maxRounds = Number.MAX_SAFE_INTEGER;
    example.sonarqube.url = "http://localhost:9000/sonar";
    example.models.everyday = "  another-model  ";
    await save();
    vi.spyOn(process, "cwd").mockReturnValue(directory);
    expect(await loadConfig()).toMatchObject({
      closingTime: "00:00", models: { everyday: "another-model" },
      maxRounds: Number.MAX_SAFE_INTEGER, sonarqube: { url: "http://localhost:9000/sonar" },
    });
    example.closingTime = "23:59";
    await save();
    expect((await loadConfig()).closingTime).toBe("23:59");
  });

  it("accepts a JavaScript project without a type check or scanner tsconfig and preserves project settings", async () => {
    delete example.tests.types;
    example.target.defaultBranch = "develop";
    example.target.sources = ["lib", "packages"];
    example.sonarqube.tsconfigPath = "configs/tests.json";
    await save();
    const config = await loadConfig(path);
    expect(config.tests.types).toBeUndefined();
    expect(config.target).toMatchObject({ defaultBranch: "develop", sources: ["lib", "packages"] });
    expect(config.sonarqube.tsconfigPath).toBe("configs/tests.json");
    delete example.sonarqube.tsconfigPath;
    await save();
    expect((await loadConfig(path)).sonarqube.tsconfigPath).toBeUndefined();
  });

  it("preserves scanner scope, clean exclusions and optional coverage settings", async () => {
    Object.assign(example.tests, { coverageAvailable: false, excludedFiles: ["tests/flaky.test.js"], skippedProjects: [{ name: "browser", reason: "Its browser is not installed." }] });
    Object.assign(example.sonarqube, { tests: ["tests"], testInclusions: ["tests/**/*.test.js"], exclusions: ["lib/generated/**"] });
    await save();
    const config = await loadConfig(path);
    expect(config.tests).toEqual(example.tests);
    expect(config.sonarqube).toEqual(example.sonarqube);
  });

  it("keeps tests.environment names and never echoes a rejected entry", async () => {
    example.tests.environment = ["DATABASE_HOST", "FEATURE_FLAGS"];
    await save();
    expect((await loadConfig(path)).tests.environment).toEqual(["DATABASE_HOST", "FEATURE_FLAGS"]);
    for (const value of [["GITHUB_TOKEN"], ["db-user:synthetic-secret.invalid"], "DATABASE_HOST", [3]]) {
      example.tests.environment = value;
      await save();
      const error = await loadConfig(path).then(() => new Error("accepted"), (error: unknown) => error as Error);
      expect(error.message).toContain("tests.environment: ");
      expect(error.message).not.toMatch(/synthetic-secret|db-/);
    }
  });

  it("reports every missing leaf field together, with a fix for each", async () => {
    await save({});
    const error = await loadConfig(path).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ConfigError);
    const problems = (error as ConfigError).problems;
    const fields = [
      "target.folder", "target.repository", "tests.related", "tests.full", "tests.file", "tests.coverage",
      "closingTime", "bugsPerFile", "maxRounds", "models.everyday", "models.stronger",
      "models.providerProfile", "tirionTimeoutSeconds", "sonarqube.projectKey",
      "sonarqube.organisation", "sonarqube.url",
    ];
    expect(problems).toHaveLength(fields.length);
    for (const field of fields) {
      expect(problems).toContainEqual(expect.stringMatching(new RegExp(`^${field.replaceAll(".", "\\.")}: .+`)));
    }
    expect((error as Error).message.split("\n")).toHaveLength(fields.length + 1);
  });

  it.each([
    ["sonarqube.tests", []], ["sonarqube.testInclusions", ["../outside"]], ["sonarqube.exclusions", "**/tests/**"],
    ["tests.coverageAvailable", "yes"], ["tests.excludedFiles", ["../outside.test.ts"]], ["tests.skippedProjects", [3]],
    ["tests.tool", "mocha"], ["tests.config", "../outside"], ["tests.environment", ["SONAR_TOKEN"]], ["tests.environment", ["BAD NAME"]], ["tests.projects", "unit"], ["tests.projects", [3]],
    ["target.packageManager", "bun"],
    ["target.defaultBranch", "--bad"], ["target.defaultBranch", "a..b"], ["target.defaultBranch", 3],
    ["target.sources", []], ["target.sources", ["../outside"]], ["sonarqube.tsconfigPath", "/outside"],
    ["sonarqube.tsconfigPath", false], ["sonarqube.tsconfigPath", ""],
    ["target.repository", "https://github.com/owner/repo"], ["target.repository", "../repo"],
    ["target.repository", "owner/.."], ["target.repository", "owner/repo/extra"],
    ["closingTime", "24:00"], ["closingTime", "12:60"], ["closingTime", "7:00"],
    ["tests.types", 2], ["tests.types", "  "], ["tests.related", "npm test"], ["tests.file", "npm test"], ["tests.full", "  "], ["tests.coverage", "  "],
    ["models.everyday", 4], ["models.stronger", null], ["models.providerProfile", []],
    ["sonarqube.projectKey", {}], ["sonarqube.organisation", false],
    ["sonarqube.url", "not a url"], ["sonarqube.url", "ftp://host"],
    ["sonarqube.url", "https://user:secret@host"], ["sonarqube.url", "https://host?token=secret"],
    ["sonarqube.url", "https://host#fragment"], ["target.folder", false],
  ])("rejects invalid %s (%j) with a field-specific fix", async (field, value) => {
    setField(field, value);
    await save();
    await expect(loadConfig(path)).rejects.toThrow(`${field}:`);
  });

  it.each(["bugsPerFile", "maxRounds", "tirionTimeoutSeconds"])("checks numeric classes for %s", async (field) => {
    for (const value of [0, -1, 1.5, "3", null, Number.MAX_SAFE_INTEGER + 1]) {
      setField(field, value);
      await save();
      await expect(loadConfig(path)).rejects.toThrow(`${field}: set a positive whole number`);
    }
  });

  it.each([null, [], "text", 42])("rejects non-object roots (%j)", async (value) => {
    await save(value);
    await expect(loadConfig(path)).rejects.toThrow("nightproof.config.json: use a JSON object");
  });

  it.each([null, [], "wrong", 3])("reports all leaf fields in a wrong-shaped group (%j)", async (value) => {
    example.models = value;
    await save();
    const result = loadConfig(path);
    await expect(result).rejects.toThrow("models.everyday:");
    await expect(result).rejects.toThrow("models.stronger:");
    await expect(result).rejects.toThrow("models.providerProfile:");
  });

  it("aggregates unrelated invalid fields with a missing folder", async () => {
    example.target.folder = "missing";
    example.closingTime = "wrong";
    example.maxRounds = 0;
    await save();
    const result = loadConfig(path);
    await expect(result).rejects.toThrow("target.folder: create the target folder");
    await expect(result).rejects.toThrow("closingTime:");
    await expect(result).rejects.toThrow("maxRounds:");
  });

  it("rejects a target that is a file", async () => {
    example.target.folder = path;
    await save();
    await expect(loadConfig(path)).rejects.toThrow("target.folder: point to a directory");
  });

  it("explains missing or unreadable config files", async () => {
    await expect(loadConfig(path)).rejects.toThrow("nightproof.config.json: create a readable JSON file");
    await expect(loadConfig(directory)).rejects.toThrow("nightproof.config.json: create a readable JSON file");
  });

  it.each(["", "{", '{"x":1,}', '{"token":"do-not-print-this" trailing}'])(
    "explains malformed JSON without echoing values (%#)", async (text) => {
      await writeFile(path, text);
      const result = loadConfig(path);
      await expect(result).rejects.toThrow("nightproof.config.json: fix the JSON syntax");
      await expect(result).rejects.not.toThrow("do-not-print-this");
    },
  );
});
