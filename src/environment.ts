/** Keep orchestration credentials out of target tests and model subprocesses. */
export function cleanEnvironment(overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment = { ...process.env, ...overrides };
  delete environment.SONAR_TOKEN;
  delete environment.GH_TOKEN;
  delete environment.GITHUB_TOKEN;
  return environment;
}
