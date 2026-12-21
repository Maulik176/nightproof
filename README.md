# Nightproof

Nightproof is a night crew for teams shipping AI-written code.
It plants realistic bugs in a copy of a project to find gaps in its tests.
It writes missing tests and proves that they catch the bugs.
Plain code decides every verdict, count and status.
A person reviews and approves one pull request in the morning.

## Try it in 3 minutes

With Node 22.18 or newer and this repo's dependencies installed (`npm ci` once), run:

```sh
npm run demo
```

No account, token or network is needed for the demo itself. In about 2–3 minutes,
the real crew plants three bugs, catches two, proves a test for the missed one,
publishes to a local bare Git remote, and writes a morning report. The temporary
folder and live readable log are printed. Press Ctrl+C or kill it, then run the
same command to resume without repeating finished jobs. Use `npm run demo -- --fresh`
for a new night. The old reports stay in their printed temporary folders.

Demo mode: Tirion, SonarQube and GitHub are offline stand-ins that give fixed answers. Everything else is the real Nightproof code.

## Night results

Real unattended runs. The logs are public and exactly as Nightproof wrote them.

| | Night 1: Dec 19 to 20, 2026, on a copy of hono |
|---|---|
| Ran unattended | **8 h 41 min**, 23:54 to 08:36 IST, in one process with no restart |
| Files hunted | 69 |
| Realistic bugs planted | 1,030 |
| Caught by hono's own tests | 855 |
| **Missed by hono's own tests** | **175** |
| New tests proven to catch a missed bug | 170, of which 165 were published before closing time |
| Weak tests rejected by Referee | 27 |
| SonarQube's quality gate | Passed on the night's [pull request](https://github.com/Maulik176/nightproof-hono/pull/6): 60 files, 60 commits, only tests |
| Proof | [Readable log](runs/2026-12-19/night.log), [full log with a heartbeat every minute](runs/2026-12-19/log.jsonl), [every gap and its proof](runs/2026-12-19/gaps.json), [morning report](runs/2026-12-19/report.md) |

**What went wrong that night:** the SonarQube scanner hung 16 times and cost 161 minutes.
The crew timed out, carried on, and the cause is [fixed](https://github.com/Maulik176/nightproof/pull/9).
Five proven tests missed closing time. Breaker returned no bugs for two login-token files,
`jwt.ts` and `jws.ts`, so a person has to look at those. More detail is in [runs](runs/README.md).

## Run a night and read the morning report

```sh
node src/cli.ts start --night 2026-12-20
node src/cli.ts report --night 2026-12-20 --output /tmp/morning-preview
```

The shift updates the target pull request at closing. **Morning handover** separates
what this PR published from earlier proofs, withdrawals and unfinished work.
The SonarQube replay links rejected revisions and shows whether a repair or
withdrawal passed. Best catches pair Breaker’s description with the planted diff.
Set `report.sensitive` to relative source folders to put their catches first.
Expand the published test index on GitHub. The complete `report.md`, proof cards,
local-time timeline and JSON traces stay local even if the update fails.
The manual `report` command never contacts GitHub unless you add `--publish`.
Omit `--output` to regenerate in the night's own folder.

You can start on battery. Nightproof keeps the computer awake during a shift
when macOS or Linux allows it; no separate `caffeinate` command is needed.
A laptop runs only as long as its battery, and a closed lid still puts a Mac
to sleep. Tests interrupted by sleep are discarded and repeated. At 15% or
less on battery the shift pauses at a saved step and writes an interim report.
Plug in and run the same `start` command to continue without repeating finished jobs.

## Watch the crew in another window

From Nightproof's folder:

```sh
# Window 1
npm run demo
# Window 2
npm run watch -- --night demo
```

For a real night, use `node src/cli.ts watch --night 2026-12-21`
(or `npm run watch -- --night 2026-12-21`). Add the same `--config <file>`
as the shift for a selected project. Without `--night`, watch uses today's local
date. The demo command follows the demo's saved temporary folder, even after
`npm run demo -- --fresh`; an explicit config always selects that project's state.

The read-only screen refreshes every two seconds: local clock, elapsed time since
the first shift start (including downtime), time left, counters, current handoff/job,
last ten lines of `night.log`, heartbeat age, failures and latest recorded gate.
After a shift summary or finished report, elapsed time freezes at the recorded end,
using the morning report's log boundaries; a resumed shift starts counting again.
Proof/publication counters exclude proofs published on earlier nights; withdrawals
require a recorded revert push. Published is not merged. Unknown gates stay unknown.
It needs no account or network and never opens a logger, queue or shift lock.
A heartbeat older than three minutes is red and shows `shift not running`;
a restart is picked up automatically. A fresh heartbeat is not proof of process
liveness. Missing or temporarily unreadable files are retried, never repaired.
Long lines are clipped to the terminal width (including at 80 columns); terminal
control sequences are removed. Ctrl+C exits only the screen, restoring the cursor.

## Supported projects and limits

- JavaScript and TypeScript Git repositories hosted on GitHub, with a committed
  root `package.json` and dependencies already installed.
- A single package, or npm, pnpm and Yarn workspaces using **node_modules**.
  Yarn Plug'n'Play, Bun/Deno projects and non-GitHub publishing are unsupported.
  Hoisted, scoped and pnpm virtual-store workspace links stay inside each copy.
- Vitest and Jest run through one root configuration, which must include the
  workspace packages and generated Nightproof tests. Vitest keeps its existing
  `*.nightproof.test.ts`/`tsx` names and behavior. Jest uses `*.nightproof.test.mjs`
  for JavaScript (including CommonJS source) and `ts`/`tsx` for TypeScript, with
  explicit imports from `@jest/globals`. Jest's commands enable Node's VM modules;
  TypeScript Jest projects must already have a working transformer configured. Browser mode and external services are
  not provisioned by Nightproof; the installed test environment must work locally.
- Coverage must be LCOV at `coverage/lcov.info`. Type checking is optional.
  Init detects conventional root tsconfigs; complex build scripts and per-package
  compiler orchestration need command settings, not changes to Nightproof.
- Commands are argument lists, not shell programs: no pipelines, environment
  assignment or redirection. Use existing project scripts only when they forward
  runner arguments correctly, or set direct local runner commands.
- A failed or unsupported setup gets an actionable diagnostic, not a promise that
  Nightproof can adapt any build system. The smoke mutation is a readiness check,
  not a claim about the strength of the entire test suite.
- Nightproof's process-group and worker cleanup currently support macOS and Linux,
  not Windows. Source files and dependencies must not rely on links outside the
  checkout for first-party workspace code.

## Configuration

From Nightproof's folder, initialize each project into its own external settings file:

```sh
node src/cli.ts init --target ../my-project --config projects/my-project.json
node src/cli.ts check --config projects/my-project.json
```

Install and commit the target first. `init` detects npm/pnpm/Yarn, the test tool,
its configuration and named test projects, a root tsconfig, source folders,
GitHub origin and default branch (origin HEAD, then GitHub metadata). It reads
SonarQube names from `sonar-project.properties` when present. It asks only for
missing settings, never a token. It creates the file exclusively outside the
target, never overwrites it, then runs `check`; a failed check leaves the settings
available for correction. Missing metadata needs an interactive terminal.

Alternatively, copy `nightproof.config.example.json` to `nightproof.config.json`
and fill in the values for the target project. `loadConfig()` in `src/config.ts` reads that file
(or an explicit path) and reports all field problems in one error.
`tests.tool` is `vitest` or `jest` and defaults to Vitest for existing settings; detected `tests.config`
and `tests.projects` document the runner setup, while the four command settings
are the executable source of truth. A root runner config must include all desired
workspace projects. `target.packageManager` records detection; Nightproof uses
installed local executables, never an implicit package-manager install.

- `target.folder` must exist; relative paths start at the config file's folder.
  `target.repository` is the only allowed GitHub destination, in `owner/name` form.
  Optional `target.defaultBranch` selects the base for admission, publishing and
  SonarQube reads/scans; omitted means `main` for existing settings.
  Optional `target.sources` lists relative source folders.
- `tests.related`, `tests.full` and `tests.file` are commands for the target's
  test runner. The two file-specific commands must contain the `{file}` placeholder.
  `tests.coverage` runs the full suite and must produce `coverage/lcov.info` (LCOV).
  Optional `tests.types` checks the target including its tests, for example `node_modules/.bin/tsc -p tsconfig.spec.json --noEmit`. After the runtime proofs pass, a type error naming the new test rejects it; unrelated failures are logged. Loading configuration never runs these commands.
- `closingTime` is local wall-clock time in 24-hour `HH:mm` form.
  `bugsPerFile`, `maxRounds` and `tirionTimeoutSeconds` are positive whole numbers;
  the timeout is in seconds.
- `models.everyday`, `models.stronger` and `models.providerProfile` are Tirion ids.
  The example uses `gpt-6.1-terra`, `gpt-6.2-astra` and `chatgpt`.
- `sonarqube.projectKey`, `sonarqube.organisation` and `sonarqube.url` name the
  target's SonarQube project and HTTP(S) base address. Keep its token in
  `SONAR_TOKEN`, not in the config. Optional `sonarqube.tsconfigPath` points to
  the target's test-inclusive tsconfig, relative to its root; omit it for JavaScript.
  Nightproof never assumes a particular tsconfig filename.

### More than one project

Every command accepts `--config <file>`, before or after its other arguments.
Without it, Nightproof still reads `nightproof.config.json` and uses `runs/`.
With it, all nights, copies, scanner receipts, carried gaps and `memory.sqlite`
live beside that settings file under `.nightproof/<project-identity>/`.
The identity includes the settings path, checkout, GitHub destination and SonarQube
project, so changing projects cannot reuse another project's evidence or memory.
Keep each project's settings at a stable path and use `--config` consistently;
legacy `runs/` is not imported into a selected project's state.

```sh
node src/cli.ts hunt src/example.ts --config projects/example.json
node src/cli.ts status --config projects/example.json
node src/cli.ts report --night 2026-12-20 --config projects/example.json
```

### Check a project before a night

```sh
node src/cli.ts check --config projects/example.json
```

`check` makes a temporary standalone clone of the committed project, links its
installed dependencies through isolated containers, runs clean tests and fresh
LCOV coverage, then changes one covered arithmetic/comparison/boolean expression.
Plain code picks the expression; a test failure must catch it without a compile
error or timeout. A missed mutation is a failed check, not a model's opinion.
The clone, coverage, caches and mutation are removed afterwards; the target's
files and Git worktree registrations are left alone. Nothing is installed.

The same command reports Tirion installation (`--version`), GitHub login and
repository access, and SonarQube token/project read access. It does not spend a
model turn or prove the provider's quota, scanner availability or push permission.
Every failed check prints a plain sentence with a fix and exits nonzero.
Keep credentials in the environment or the tools' own login stores, never settings.

## Hunt one file

The committed `nightproof.config.json` targets `../nightproof-hono`. Install the
target's dependencies and commit its source first: each attempt uses a detached
copy of its current commit, not uncommitted changes. Run:

```sh
node src/cli.ts hunt src/path/to/file.ts --bugs 15
```

`--bugs` defaults to `bugsPerFile`. Breaker may return fewer usable suggestions;
extra suggestions are ignored and malformed rows are dropped with a log entry.
Referee runs both related tests and the full suite on the clean project first.
If either fails or cannot start, the file is skipped without inventing verdicts.
Each bug gets its own copy: failing related tests catch it first; otherwise the
whole suite decides whether it is caught or a gap. Invalid replacements and
changes that no longer compile are unusable. A test command that cannot start
after planting is an error, never a caught verdict.

Each first clean test command has a ten-minute startup deadline. Each planted
test command gets five times its own clean-run duration, with a 30-second minimum. A timeout counts as caught with the reason "the tests never
finished". Tests run in their own process groups; timeouts and shutdown send
SIGTERM, then SIGKILL after five seconds if needed. Tests and Tirion do not inherit
`SONAR_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`. Failure logs redact token values.

Test commands run without a shell. Quote words containing spaces in the config;
`{file}` must be one standalone argument and is substituted literally.

Logs go to `runs/<local-date>/`; `hunts/<file-hash>-r1/` holds agent answers, handoff
receipts, the latest Omega checkpoint and per-bug Referee progress. The workflow
API accepts that checkpoint to resume at the first unchecked bug without repeating
completed tests or memory writes. Run one hunt at a time per date.
Breaker recalls up to 50 previous records for the file from `runs/memory.sqlite`;
plain code writes each bug and Referee result with a restart-safe record key. Memory, project
copies and Tirion session storage stay local; night logs remain committable.
This command does not yet write tests, scan SonarQube or open a pull request.

## SonarQube work list

Set `SONAR_TOKEN` in the environment, then run:

```sh
node src/cli.ts rank --top 10
node src/cli.ts list
```

`rank` shows source files with at least 20 lines of code, excluding tests. Each
line explains the score: cognitive complexity + uncovered lines + 25 per security
hotspot. Files changed since the previous night's saved ranking come first.
`--top` defaults to 10; the full ranking and commit are saved in `rank.json`.

`hunt` gives Breaker the file's uncovered lines. Without `SONAR_TOKEN`, hunting
still works and the log explicitly records that those lines are unknown.

`list` carries the same earlier gaps as `start`, dropping only published proofs
whose exact test body is already on the default branch. It imports saved Referee
gaps, including checked results from interrupted hunts, and prints the open SonarQube work list in priority order. It refuses unless
the target checkout is on `main` and clean, including untracked files. It removes
stale LCOV, runs `tests.coverage`, and requires a fresh, nonempty report before
launching the pinned scanner. Coverage and `.scannerwork/` must be ignored in the
target. No shell is used. Processing is polled for up to ten minutes before issue
keys are saved in `runs/<night>/gaps.json`. A failed scan can be retried without
resetting gap keys, states or known issue keys.

The generic report uses Nightproof's `gap` rule and keeps terminal issues visible
on main. `nextGap()` selects the highest-priority open issue for Writer, skipping
`proven`, `might-be-a-bug`, `could-not-tell` and `gave-up` tags. This is the work-list
handoff. Run `node src/cli.ts close <gap key> [--night <name>]` to write and prove one test. The night defaults to today's local date.
Tests use saved answers and a fake scanner, never SonarQube or Tirion.

## Publish one file

```sh
node src/cli.ts publish src/path/to/file.ts --night <name>
```

Set `SONAR_TOKEN` and authenticate `gh` first. The command refuses missing tokens
or `target.repository` before changing anything. It uses `runs/<night>/worktree`
on `nightproof/<night>`, leaving the target checkout alone. Run one publish at a
time per night. Each version prints suite, guard, commit, push, pull request and
gate progress. Only Nightproof test paths may differ from `main` before a push.

The full suite produces fresh coverage. Git trailers, remote heads, PR lookup
and per-commit scanner receipts make restarts safe. SonarQube must finish that
exact commit's analysis; an older PR gate is never enough. A red gate or an open
issue in any Nightproof test goes to Writer as a verified rejection. Referee
re-proves the replacement against every proven gap in the file before a second
commit and scan. A second rejection restores this job's previous file in a new
revert commit and marks its gaps `gave-up`. Network, scanner, GitHub and API
errors remain retryable and never cause a revert or a `gave-up` verdict.

Accepted gaps keep their open issues, tagged `proven`, with a PR and commit
comment. Publishing never pushes to `main`, force-pushes, merges, or closes the
pull request. A person reviews and merges it.

## Run logs

`openLog(runDirectory, workItem = "night")` in `src/log.ts` opens one writer for a
run. `append({ event, message, agent?, workItem?, data? })` writes both `log.jsonl`
and `night.log`. Every record includes an ISO timestamp, process id and work item;
individual events can override the run's work item. The logger writes a heartbeat
on opening and every minute after that. Always await `close()` to stop its timer
and drain pending writes; `flush()`, `close()` and `error` expose write failures.

`readLog(runDirectory)` returns events and explicit warnings for a broken final
record. Reopening preserves the original bytes and appends a recovery marker,
so later records remain readable. Unexplained interior corruption is an error.
`findHeartbeatHoles(events)` returns `{ began, durationMs }` for each gap between
heartbeats: the hole begins when the next heartbeat was due, allowing 30 seconds
of scheduling jitter. Holes are also written as events in both logs, including
after a restart. Only one logger may own a run directory at a time.

## How this was built

Tirion writes the code. SonarQube checks every change. Claude helps with planning, review, documents and the video.
