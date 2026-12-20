# Nightproof

Nightproof is a night crew for teams shipping AI-written code.
It plants realistic bugs in a copy of a project to find gaps in its tests.
It writes missing tests and proves that they catch the bugs.
Plain code decides every verdict, count and status.
A person reviews and approves one pull request in the morning.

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

## Configuration

Copy `nightproof.config.example.json` to `nightproof.config.json` and fill in the
values for the target project. `loadConfig()` in `src/config.ts` reads that file
(or an explicit path) and reports all field problems in one error.

- `target.folder` must exist; relative paths start at the config file's folder.
  `target.repository` is the only allowed GitHub destination, in `owner/name` form.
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
  `SONAR_TOKEN`, not in the config.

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

`list` imports the saved Referee gaps, including checked results from interrupted
hunts, and prints the open SonarQube work list in priority order. It refuses unless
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
