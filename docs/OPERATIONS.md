# Nightproof operations

[Schedule a shift](schedule/README.md) · [Example configuration](../nightproof.config.example.json) · [Design and recovery details](DESIGN.md)

## Local demo

Use Node.js 22.18 or newer. Run `npm ci` once from the repository root, then `npm run demo`. The demo itself runs offline. It uses a small project, fixed Tirion, SonarQube and GitHub responses, and a local bare Git remote. The crew, queue, checkpoints, test execution, commits and reporting are real. Three planted bugs should yield two catches and one new regression test. The console prints the temporary folder and live log.

Interrupt it and rerun the same command to resume; a restart says how many leftover workers it stopped. The demo publishes to a local remote, so its report stays local because there is no GitHub pull request to update. `npm run demo -- --fresh` starts another night and keeps the previous reports in their printed folders. [Demo implementation](../scripts/demo.ts) · [Recovery assertions](../test/demo.test.ts)

## Connect a project

From Nightproof, with a clean, committed target checkout and installed target dependencies:

```sh
node src/cli.ts init --target ../my-project --config ../settings/project.json
node src/cli.ts check --config ../settings/project.json
```

`init` detects the GitHub origin, default branch, test tool, projects, sources and conventional TypeScript configs. It reads `sonar-project.properties` when present, asks for missing settings and creates a new file outside the target without overwriting another. It also runs the check; if that fails, edit the saved settings and rerun `check`.

`check` makes a temporary copy, runs clean tests and fresh LCOV coverage with the same limited environment as a shift, and tries a deterministic mutation. A real test failure must catch it; a compiler error or timeout won’t pass this check. It checks Tirion installation, GitHub login and target access, and SonarQube read access. It doesn’t verify model quota, a future scanner run or push permission. It installs nothing in the target. [Setup](../src/init.ts) · [Smoke check](../src/check.ts)

### Settings that matter

- `target.folder` resolves relative to the settings file. Check `target.repository` (`owner/name`), `target.defaultBranch` (defaults to `main`) and `target.sources`. Use a trusted GitHub repository where the team may push a branch and open a PR.
- Use a root `package.json` and installed `node_modules`. npm, pnpm and Yarn workspaces are supported with one root test setup. Yarn Plug’n’Play, Bun/Deno, Windows process cleanup and external services are outside the supported setup.
- `tests.tool` selects Vitest or Jest. The root configuration must discover tests next to product code. Vitest uses `.nightproof.test.ts` or `.tsx`. Jest uses `.mjs` for JavaScript or `.ts`/`.tsx` for TypeScript, with VM modules and a working transformer when needed. Verify which test projects and files are excluded.
- Set `tests.related`, `tests.full`, `tests.file` and `tests.coverage` to local executable commands. The two file-specific commands need a standalone `{file}` argument. Quote arguments containing spaces. No shell pipelines, redirections or assignment prefixes. Coverage must write fresh `coverage/lcov.info`. Optional `tests.types` should include generated tests. A type error naming a new test rejects it.
- The target's tests, type check and coverage get only basic runtime variables (`PATH`, `HOME`, `TMPDIR`, `USER`, `SHELL`, `LANG`, `LC_*`, `TZ`, `TERM`, `CI`, version-manager folders and similar). If they need more, list the variable names, never values, in optional `tests.environment`, for example `["DATABASE_HOST"]`. `SONAR_TOKEN`, `GH_TOKEN` and `GITHUB_TOKEN` are refused. When clean tests fail, `check` names this setting as a possible fix. [Allowlist](../src/environment.ts)
- `models.everyday`, `models.stronger` and `models.providerProfile` select Tirion routes. `bugsPerFile`, `maxRounds` and `tirionTimeoutSeconds` are positive integers. `closingTime` uses local `HH:MM`. `report.sensitive` lists source folders to prioritize in the handover.
- `models.providerProfile` can name a ChatGPT or a Claude plan profile. Tirion can't enforce an answer format on a Claude plan, so Nightproof puts it in the prompt and asks again, at most twice, when an answer isn't valid. `night.log` then says “Writer's answer was not valid JSON; asking again (1 of 2).” Each extra ask uses some of the plan. When either plan's limit is reached, the shift waits for the reset time, or 15 minutes if none is given, without using up a try.
- `sonarqube.projectKey`, `sonarqube.organisation` and `sonarqube.url` identify the target. `sonarqube.tsconfigPath` may point to a test-inclusive config. Keep `SONAR_TOKEN` in the environment. Use the tools’ own login stores for other credentials. [Validation](../src/config.ts)

With `--config`, state lives beside the settings under `.nightproof/<project-identity>/`. Moving the file or changing the target can select a different history. Without the flag Nightproof reads `nightproof.config.json` and uses `runs/`. Do not switch modes to resume an existing run.

## Start and inspect

```sh
node src/cli.ts start --night team-night --until 06:30 --config ../settings/project.json
node src/cli.ts status --config ../settings/project.json
node src/cli.ts report --night team-night --output /tmp/morning-preview --config ../settings/project.json
```

The shift updates the target PR at closing. The manual report command leaves GitHub alone unless `--publish` is specified. Omitting `--output` writes into the night’s directory. The long report, proof cards, local timeline and JSON traces remain available if updating GitHub fails. The journal uses UTC; the readable log uses local time. An interrupted final journal record can be recovered without rewriting earlier entries. [Report generation](../src/agents/reporter.ts) · [Log recovery](../src/log.ts)

On macOS and Linux the shift requests sleep prevention, but closing a laptop lid can still suspend it. Sleep-interrupted tests are discarded and repeated. On battery at 15% or less it pauses at a checkpoint and writes an interim report. Plug in and repeat the original command, with the same night name and settings.

## Inspect individual stages

Use a consistent settings path. File commands below illustrate a target with `src/example.ts`. Run one operation at a time; `close` needs a real key from the work list. `publish` writes to the remote.

```sh
node src/cli.ts rank --top 10 --config ../settings/project.json
node src/cli.ts hunt src/example.ts --bugs 15 --config ../settings/project.json
node src/cli.ts list --config ../settings/project.json
node src/cli.ts close <gap-key> --night <night> --config ../settings/project.json
node src/cli.ts publish src/example.ts --night <night> --config ../settings/project.json
```

1. **Rank:** changed sources lead the queue. For eligible sources with at least 20 lines of code, risk is cognitive complexity + uncovered lines + 25 per security hotspot. The full ranking and commit go in `rank.json`.
2. **Hunt:** clean related and full suites establish the baseline. Without SonarQube access, uncovered lines are unknown. Referee checks each usable mutation separately. A failure to launch tests is an error; invalid or uncompilable mutations are unusable. A planted run exceeding five times the clean duration (30-second minimum) counts as caught by timeout. This is distinct from the setup smoke check. Breaker can recall up to 50 previous records per file.
3. **List and close:** the main scan imports missed mutations as issues with stable keys. The work list selects open issues; Writer must supply a regression test whose behavior Referee can reproduce. Rejected drafts return with reasons. Scanner processing failures are retryable.
4. **Publish:** the worktree is on `nightproof/<night>`. The guard rejects non-test changes. The full suite and fresh coverage run before publication. SonarQube must analyze the exact pushed revision. An open issue on a generated test can reject the batch even if the gate is green. Writer gets up to three repair attempts, each with SonarQube’s findings and the reason the last one was refused; Referee rechecks every proof in the file each time. An attempt is used up when Referee refuses it, the whole suite fails or SonarQube rejects it again. After the third, a new commit restores that batch’s prior file. The log and report say what SonarQube asked for and why each repair was refused. The crew never merges the PR.

### What SonarQube teaches the crew

When SonarQube rejects a test, Nightproof saves the findings beside the scan and one lesson per rule in the state root's `memory.sqlite`. Writer gets up to five lessons before each test, in any file of the project; `night.log` shows a line such as “Gave Writer 2 lessons from earlier SonarQube rejections before it writes the test for src/example.ts.” Lessons change only Writer’s prompt. Referee and the quality gate stay as strict.

Each start also learns from the project’s earlier nights, so there is nothing to import. If SonarQube can’t explain a rule, the crew carries on with its message and asks again at the next start. The morning report lists each rule, the file, the fix or withdrawal, and how many later test files were rejected for the same rule. It is a count, not proof that a lesson helped. [Lessons](../src/flows/learn.ts) · [Report section](../src/agents/taught.ts)

[Hunt](../src/flows/hunt.ts) · [Close](../src/flows/close.ts) · [Publish](../src/flows/publish.ts) · [Checkpoint queue](../src/shift.ts)
