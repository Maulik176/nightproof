/** Keep orchestration credentials out of Tirion, git, gh, scanner and other orchestration subprocesses. */
export function cleanEnvironment(overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment = { ...process.env, ...overrides };
  delete environment.SONAR_TOKEN;
  delete environment.GH_TOKEN;
  delete environment.GITHUB_TOKEN;
  return environment;
}

const tokens = new Set(["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]);
// What Node, npm, pnpm, Yarn, Vitest and Jest need to start on macOS and Linux. No credentials, no service addresses.
const runtime = new Set([
  "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM",
  "NO_COLOR", "FORCE_COLOR", "CI", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "__CF_USER_TEXT_ENCODING",
  "NVM_DIR", "NVM_BIN", "NVM_INC", "VOLTA_HOME", "FNM_DIR", "FNM_MULTISHELL_PATH", "N_PREFIX", "NODENV_ROOT", "NODENV_VERSION",
  "ASDF_DIR", "ASDF_DATA_DIR", "MISE_DATA_DIR", "PNPM_HOME", "COREPACK_HOME",
]);

/** Name-only validation for tests.environment: a shell-style variable name, never one of our tokens. */
export function testVariableProblem(name: unknown): string | undefined {
  if (typeof name !== "string" || !/^[A-Za-z_]\w*$/.test(name)) return "tests.environment: use a list of variable names (letters, digits and underscores), never values.";
  if (tokens.has(name.toUpperCase())) return "tests.environment: SONAR_TOKEN, GH_TOKEN and GITHUB_TOKEN never reach the target's tests; remove them.";
}

/** For the target's own commands (tests, type check, coverage): only the runtime allowlist plus the named settings. */
export function testEnvironment(names: readonly string[] = []): NodeJS.ProcessEnv {
  for (const name of names) {
    const problem = testVariableProblem(name);
    if (problem) throw new Error(problem);
  }
  const allowed = new Set(names);
  const environment: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !tokens.has(name.toUpperCase()) && (runtime.has(name) || name.startsWith("LC_") || allowed.has(name))) environment[name] = value;
  }
  return environment;
}
