# Nightproof: design

Nightproof is a night crew for teams that merge AI-written code faster than they can check it. It plants realistic bugs in a copy of the project, finds the ones the tests miss, and gets a proven test for each gap. A person approves one pull request in the morning.

This file is the contract. Read it before changing anything in `src/`.

## Project settings and supported scope

Supported projects are committed JavaScript/TypeScript GitHub repositories with
an installed root package, either single-package or npm/pnpm/Yarn node_modules
workspaces. Vitest or Jest uses a root config spanning all packages. The small
`tests/tool.ts` adapter owns commands, result decoding, imports, accepted helpers,
discovery and generated extensions. Adding Jest changes no agents or shift code.
Jest uses explicit `@jest/globals` imports, `.mjs` tests for JavaScript/CommonJS and
`.ts`/`.tsx` for TypeScript, with VM modules enabled; a TypeScript transformer must
already be configured in the target. Yarn Plug'n'Play,
Bun/Deno, non-GitHub publishing and provisioning browsers/external services are
out of scope. Coverage, when its provider is installed, is LCOV at coverage/lcov.info. Without a provider, coverage is optional and Breaker receives unknown uncovered lines. Commands are argument lists,
not shell scripts. Init detects conventional root tsconfigs; complex builds and
per-package type-check orchestration are settings, not source-code extensions.
Generated test files must be included by the target runner config. Worker/process
cleanup supports macOS and Linux, not Windows; first-party workspace source must
live inside the checkout. Unsupported
shapes produce a plain sentence and a fix, never a stack trace.

A new project gets a settings file, not a Nightproof source change. `init --target
<folder> [--config <file>]` detects the installed package manager, runner/config,
runner project names in a throwaway clone, root tsconfig, GitHub origin, default
branch and source folders. SonarQube names come from project properties or a
person. Only undetected settings are asked for; tokens are never requested or
stored. The destination defaults to Nightproof's current folder, must be outside
the target even through symlinks, and is exclusively created, never overwritten.
`init` probes every discovered test project on clean code in a disposable copy, including browser and end-to-end projects. It retries a failed clean run once, keeps runnable projects in every command, and records an unavailable project's plain reason. Only individual test files seen failing on clean code, including coverage runs, are excluded; a failure on either attempt is retained even if the retry passes. More than 5% excluded test files stops init. Source defaults select product src/lib folders, not tooling, examples, benchmarks or private test packages, with 15 bugs per file and 3 rounds. `init` runs `check` after saving. If that final clean check finds another failing file, init adds only the clean-run file evidence, enforces the same 5% limit, and updates only the new settings file it owns before checking again. A failure without new clean-file evidence keeps the file for correction.

## 1. The crew

Four Omega agents. Each has one job and hands its work on in writing.

| Agent | Brain | Job | Reads from SonarQube | Hands to |
|---|---|---|---|---|
| **Breaker** | Tirion | Suggests realistic bugs for one file and says what a user would see | The file's complexity, uncovered lines and security hotspots | Referee |
| **Referee** | Plain code | Decides by running tests: is this a gap, and does this test close it? | The quality gate and any new issue in our test files | Writer or Reporter |
| **Writer** | Tirion, in a separate run from Breaker | Writes the one missing test. Fixes it when it is rejected | The open gap it is working on, and the finding that rejected its test | Referee |
| **Reporter** | Plain code | Writes the morning report from the log | The count of open gaps | A person |

No model ever sets a verdict, a count or a status. Referee and Reporter are Omega agents whose model provider is our own plain code.

Breaker and Writer also learn through Omega's memory: Breaker remembers what it already tried in each file, and Writer remembers why its tests were rejected (section 13).

## 2. One night

1. **Choose.** SonarQube's measures rank the files. Riskiest first. Files changed since the last night go to the front.
2. **Break.** Breaker suggests bugs for the next file.
3. **Check.** Referee applies each bug in a copy and runs the tests. If every test still passes, it is a gap.
4. **List.** The gaps are imported into SonarQube as open issues.
5. **Write.** Writer takes the next open gap from SonarQube and writes a test.
6. **Prove.** Referee runs the test. A rejected test goes back to Writer with the evidence.
7. **Gate.** The file's proven tests become one commit on the night's pull request. SonarQube scans it. A commit stays only if the gate passes and SonarQube reports no open issue in our test files.
8. **Repeat** until closing time. When every file has had a turn, start another round that asks for bugs not tried before.
9. **Report.** Reporter writes the morning report.

Every gap ends in one state: `proven`, `might-be-a-bug`, `could-not-tell`, `gave-up` or `not-reached`.

## 3. What Nightproof never does

1. It never changes the project's own code. The only files it may add or change match `*.nightproof.test.ts`/`tsx` or the JavaScript module variants `js`/`jsx`/`mjs`/`cjs`. Before every push, plain code checks the list of changed files and refuses anything else.
2. It never floods the reviewer. There is one Nightproof test file per source file, next to it, and each gap adds at most one test.
3. It never merges into the project's main branch. A person does.
4. It never writes a test for behaviour that looks wrong. That goes on the `might-be-a-bug` list with a quote from the comment or document it contradicts.
5. It never waits to fill time. It waits only for a plan limit, a lost connection, or a retryable failure, and the log says so.
6. It never opens a pull request anywhere except the one repository named in the config.

## 4. Data

All commands accept `--config <file>`. Without it, settings and `runs/<night>/` retain their legacy behavior. With it, the state root is `.nightproof/<identity>/` beside the settings file, where identity hashes the absolute settings path, checkout, GitHub repository and SonarQube URL/project. Nights, memory, carried gaps and scanner/session receipts all use that root; no legacy state is imported. All records are JSON lines or JSON files under the selected state root's `<night>/`. A file that matters for a restart is written to a temporary name first, then renamed.

- **Bug:** `id` (short hash of file, original and replacement), `file`, `line`, `original`, `replacement`, `userSees`, `round`
- **Bug result:** `bugId`, `state` (`caught`, `gap`, `unusable`), `caughtBy` (`related`, `full`), `ms`
- **Gap:** the bug, plus `key` (`gap-<hash>`), `sonarIssue`, `state`
- **Writer's answer:** one flat object with `kind`, `reason` and `quote` (empty unless `looks-like-a-bug`):
  - `test`: a reason, in one or two lines. The test itself isn't in the answer: Tirion writes it into the source file's Nightproof test file, in its own copy
  - `no-visible-difference`: a reason
  - `looks-like-a-bug`: a reason and an exact quote
- **Evidence:** `gapKey`, `pass`, `verdict` (`CLOSED`, `REJECTED`), `reason`, `realRuns` (three booleans), `failsOnBug`, `testFile`

## 5. Referee's rules

**Is it a gap?**
1. Before anything is planted, both the related tests and the whole suite must pass in a clean copy. If either fails or can't start, skip the file and say so. Otherwise a broken test command would make every bug look caught.
2. `original` must appear exactly once in the file and differ from `replacement`. Otherwise the bug is `unusable`.
3. Run the tests related to the file. If one fails, the bug is caught.
4. If they all pass, run the whole suite. Only if that passes too is it a gap.
5. Every test run has a time limit: five times its own clean run, and at least 30 seconds. A planted bug can cause an endless loop. Tests that never finish count as caught (a developer would notice), with that reason in the log, and the whole process group is stopped.
6. If the changed file no longer compiles, the bug is `unusable`, not caught. If the test command itself can't start, that's an error of ours, never a verdict.

**Does the test close it?**
1. Only this source file's Nightproof test file was added or changed. Tirion edits it in Writer's copy, plain code compares that copy with how it looked before Tirion started, and takes this one file, only if no other tracked or non-ignored file changed. Ignore Git-ignored test artifacts. The test must exercise exported behaviour, not read source text. Our code never writes or repairs a test.
2. It passes on the real code three times in a row.
3. It fails when the bug is put in.
4. Every gap already closed in this file is still caught. Adding a test must not weaken an earlier one.
5. If `tests.types` is configured, run it once in a fresh real-code copy with the new test. Reject a failure that names the test file and keep its diagnostic. Log failures that don't name it and keep the runtime proof.

If any rule fails, the verdict is `REJECTED`, with the reason and the output that shows it. The feedback given to Writer and saved in its memory removes Referee checkout roots and JSON-report notices, but keeps useful test diagnostics. If nothing remains, it says: “All tests passed with the bug in place, so the new test does not detect it.” Writer stays inside its folder, never copies the project or runs inline code, and leaves bug simulation to Referee.

## 6. Handoffs

Every handoff is an Omega handoff receipt (`createHandoffReceipt`) and one line in the log: who, to whom, which work item, and what was handed over in plain words.

A rejection goes back to Writer through Omega's verified handoff: `makeVerifiedHandoff({ verified: false, refutation: { role, reason, evidence } })`, turned into the next prompt by `buildReconciliationPrompt`.

Writer gets three passes. The first two use the everyday model, the last one the stronger model. After that the gap is `gave-up`.

## 7. Jobs and restarts

Jobs live in Omega's work queue (`createWorkQueue` with a `filePath`). Each job has a fixed key, so it can never be queued twice.

| Kind | Key | Does |
|---|---|---|
| `hunt` | `hunt:<file>:r<round>` | Breaker, then Referee's bug check |
| `list` | `list:<file>:r<round>` | Scans main with the gap report, stores SonarQube's issue keys |
| `close` | `close:<gapKey>` | Writer (Tirion edits the test file in its copy) and Referee (proves it in fresh copies), up to three passes |
| `publish` | `publish:<file>:r<round>` (later batches append a hash of their new gap keys) | Commit, push, scan, gate |
| `report` | `report:<night>` | Morning report |

- When a gap closes, the file's new Nightproof test is saved under `runs/<night>/tests/`. The next gap in the same source file starts from it.
- `hunt` and `close` are Omega workflows whose steps are agents. A checkpoint is saved after every step.
- Referee's bug check is one long step, so it also saves each bug's result as soon as it's known. After a restart it continues with the first bug that has no saved result.
- A job that was running when the crew died is picked up again when its hold runs out. It resumes from its checkpoint.
- Every outside effect checks first whether it already happened. A commit carries the trailer `Nightproof-Job: <key>`. The pull request is looked up by its branch before one is created.
- A publish batch owns only its new gaps; earlier published gaps keep their state. A retry scans the current branch head when only newer Nightproof commits are on top. When SonarQube rejects the batch, Writer gets up to three repairs of the test file. Each repair gets SonarQube's findings and, from the second, the exact reason the last one was refused, and starts from the last version Referee proved. Writer is told the rules Referee applies to a repair: keep every directly named test and its literal title, no `test.each` or `it.each`; for a parameterized-test finding, move shared steps into a helper so the bodies no longer duplicate; for a generic assertion, assert the exact value that differs between the original and the bug. Referee still proves every gap in the file against its own bug, and the gate is never changed or a finding suppressed. A repair is used up when Referee refuses it, the whole suite rejects it, or SonarQube rejects it again. After the third, the batch is reverted in its own test file, pushed and scanned again; that final scan is informational and the gaps end as `gave-up`. Each repair keeps its own draft, proofs, commit (`Nightproof-Job: <key>:repair`, then `:repair-2`, `:repair-3`) and scan, so a restart resumes the same repair and repeats none that finished. A night saved when only one repair was allowed resumes the same way; one that had started withdrawing finishes the withdrawal. Tool failures retry. A whole-suite failure is repeated once before rejection, with the reason saved. Interrupted test edits are removed from the night's checkout before publishing another file.
- Before creating a new night's folder, check SONAR_TOKEN with SonarQube, gh authentication, Tirion, and a clean target checkout on main. Started nights resume without these admission checks. Ranking tries three times before using saved/local order.
- Git and gh calls in planning and publishing have a two-minute limit. On failure, probe SonarQube and GitHub for any HTTP answer within ten seconds. If neither answers, defer without spending a try and pause the crew, waiting one minute, doubling up to five. Online Tirion disconnects also defer without a try and pause the crew, doubling from one minute up to ten. Connection waits stop at closing time for the report.
- At start, under the night lock and before any new tests or scans, recover saved scanner identities first. Stop a scanner group only when its saved PID and OS start time still match the live group leader. A reused PID is not a scanner to stop; unreadable or invalid identity state stops startup rather than starting overlapping work. Then stop leftover workers by cwd in both the copies folder and the publish worktree. When any were stopped, log one plain line with the number ("Stopped 1 leftover worker from the stopped shift."). Remove project copies but retain the publish checkout.
- Carry a proof as `carriedProof` only with a completed `proven` publish receipt (including its original night's receipt for inherited proofs). Unpublished proofs, including rejected publishes, return as `not-reached` with fresh proof attempts, so they can be closed and published again.

### Power and sleep

A shift may start on battery. Record the power source at startup and on changes, not every percentage point. Check every minute (`pmset -g batt` on macOS; system battery status and capacity in Linux sysfs). An unknown level never stops work. The report mentions power only for battery use or a low stop.

Hold off idle sleep with `caffeinate -i -w <shift pid>` on macOS or `systemd-inhibit` on Linux. The Linux inhibitor owns a command reading a private pipe, so parent death closes it. Release the guard at shift end. Warn once and continue if the guard fails. A laptop runs only as long as its battery, and a closed lid still puts a Mac to sleep. A test spanning a heartbeat hole or sleep overrun is discarded and repeated before a verdict.

At 15% or less on battery, wake any retry wait and start no new job. Pause an active workflow after a durable checkpoint, bug result or publish step, or let a job finish and record its completion. Defer unfinished work without charging a retry. Write an interim summary and local report outside the report job, without publishing or declaring pending gaps abandoned. Running the same command after plugging in reopens the queue and skips completed jobs.

## 8. Project copies

Every attempt by Breaker, Writer or Referee works in its own git worktree, made from the target's current commit, with `node_modules` linked in. It is removed afterwards. The publish checkout uses the same dependency linker. In a workspace, each tracked package's installed dependencies are linked through a small directory overlay (including scopes and pnpm virtual-store containers). Workspace links resolve to packages inside the copy, never the original checkout; external packages remain shared and read-only by convention. A mutation in one package must therefore be visible to another package's tests. So a Tirion that outlives its crew can't touch current work.

**Leftover workers** (measured Dec 18 with Tirion 0.4.0.980, headless):
- Killed with SIGKILL, Tirion dies but the shell command it was running keeps going: the command runs in its own process group, its parent becomes process 1, and its command line doesn't contain the copy's path. In the test it wrote a file into the copy 25 seconds after Tirion died.
- So leftovers are found by **working directory**, not by command line: any process of ours whose working directory is inside this night's copies folder (`lsof -a -d cwd` on macOS, `/proc/<pid>/cwd` on Linux). That catches Tirion itself and the commands it started.
- Stop each one by process group: SIGTERM, then SIGKILL after 5 seconds if it's still there. Only then remove the copy. Never signal a process whose working directory is outside the copies folder.
- Stopped with SIGTERM, Tirion cancels cleanly: it stops its own commands, exits with 143, and still writes its result with `outcome.status` `cancelled`. So the crew stops its own Tirion with SIGTERM, never SIGKILL first.
- **Closing the terminal window** (SIGHUP, the event's own example of pulling the plug) kills Tirion at once, like SIGKILL: no result, and its shell command lives on (measured Dec 18). So each Tirion starts in its own process group, out of reach of the window's hangup, and Nightproof catches SIGHUP, SIGINT (Ctrl+C) and SIGTERM: it logs the stop, sends SIGTERM to its running Tirion, and exits. If Nightproof itself is killed outright, the leftover sweep at the next start still finds everything by working directory.

### Project admission smoke check

`check` uses a standalone temporary clone, not a registered worktree, so neither
source nor Git metadata is written inside the target. All installed dependency
containers and writable runner caches are overlaid in the clone. It runs the
clean full suite and, when a coverage provider is installed, demands fresh
`coverage/lcov.info`, then uses a syntax walk to choose a covered arithmetic/comparison/boolean
expression in `target.sources`. Without coverage it tries product-code expressions
without claiming their uncovered lines are known. A failed clean run is retried once;
check uses the same limited test environment as a shift, and its clean-failure
message says a missing variable can be the cause and names `tests.environment`;
a clean failure never proves a planted bug, and restored clean code must pass before
a mutation is accepted as caught.
Before coverage or mutation work, check creates one tiny passing test in each configured source folder at `testName()` for a real source file, runs `tests.file`, and requires a nonempty passing JSON report for that exact file. The probe and report are removed afterwards; an existing Nightproof test is restored. A runner that ignores this colocated test is not supported yet: check says it only runs tests from other folders and includes the runner's printed include pattern when available. No alternative test location is used.
Check tries at most five planted bugs. Each planted-bug run has a fixed deadline of twice the initial clean full-suite run's time plus 30 seconds, never the coverage run's time or a previous mutation's time. The planted change must fail tests without a compiler error or timeout; a timeout never counts as caught. If none of the attempts proves detection, check gives a plain sentence and stops. There is
no model call, install or attempt to declare all mutations detectable. Failure
means an actionable sentence, not a stack trace. The clone is always removed.
Tirion executable, GitHub login/repository read access and SonarQube project read
access are checked independently; model quota, scanner and push readiness remain
unproven. `init` invokes this same check after writing its settings.

## 9. Tirion

Called through Omega's `CommandSubagentRunner`, with the prompt on standard input:

```text
tirion --cd <copy> --prompt - --access workspace --prompt-permission-mode fail-on-ask
  --shell-sandbox required --no-subagents --no-memory-auto-save
  --session-storage-dir runs/<night>/tirion-sessions
  --timeout <seconds> --format result-json
  --build-provider-profile <profile> --build-base-model <model> --reasoning-effort low
  [--output-schema <json>]
```

- The answer is in `final_text`, the outcome in `outcome.status`, tokens in `usage.turn`.
- A headless run is its own process (checked Dec 18): it doesn't start or use Tirion's background service, its command line holds the copy's path, and `--build-provider-profile chatgpt --build-base-model gpt-6.1-terra` works headless (a one-word answer took 5 seconds, 8,260 input tokens).
- Tirion and the target's tests never get our tokens: `SONAR_TOKEN`, `GH_TOKEN` and `GITHUB_TOKEN` are removed from their environment.
- Tirion, git, gh and the scanner get the rest of the person's environment (`cleanEnvironment`), because Tirion needs its own provider login. The target's own commands that Nightproof runs (related, full, file, coverage and `tests.types`, in hunts, proofs, publishing, `init` and `check`) get only an allowlist (`testEnvironment`): what Node, npm, pnpm, Yarn, Vitest and Jest need on macOS and Linux (`PATH`, `HOME`, `TMPDIR`, `USER`, `SHELL`, `LANG`, `LC_*`, `TZ`, `TERM`, `CI`, version-manager folders and similar), plus the names in optional `tests.environment`. That setting holds names, never values; an invalid name or one of the three tokens is rejected, and no value is ever printed.
- Known gap: tests that Writer runs through Tirion's own shell inherit Tirion's environment, not the allowlist. Nightproof does not control Tirion's shell, so those runs can still see the person's other variables.
- Exit code 143 means the run was cancelled, by SIGTERM or by `--timeout`; `outcome.status` is then `cancelled`.
- No `--ephemeral` at night: every headless run lands in Tirion's global session list anyway, and an ephemeral one can't be removed afterwards. Runs keep their sessions in `runs/<night>/tirion-sessions` (`--session-storage-dir`), the log records each session id (stderr's first line names it, even for a killed run), and the crew deletes its own sessions with `TIRION_SESSION_STORAGE_DIR` set, so a person's own Tirion list stays clean. The sessions are local, not GitHub links. On error, keep the last 4,000 redacted stderr characters in `tirion-failures/` and name that file in `tirion.failed`. Never save stdin, result JSON or the environment as diagnostics.
- After each run's result and failure diagnostics are collected, forget only that disposable copy's Tirion workspace aliases and remove its matching storage folder. Never run a global workspace clean: unrelated missing checkouts belong to the person. Startup sweeps only copy identities under this project's state root, including earlier nights. A `serialize.c` error says plainly that Tirion's sandbox has too many old workspaces and triggers this scoped cleanup before retrying. Per-night sessions and Nightproof traces stay outside the removed workspace.
- Three matching Tirion failures on different jobs pause fixes without spending further retries. Model-free hunts (saved Breaker answers), lists and publishes carry on, including already-proven tests in a file whose other fixes are paused. Try one close every ten minutes, stopping at closing time. A successful close reopens fixes. The log persists the failure streak, pause and probe time across restarts; Reporter measures pause duration and names its reason under What went wrong.
- Exit code 75 means the connection dropped. Try again.
- Tirion refuses `--output-schema` for the `claude_code` provider before the turn starts. Then Nightproof runs again without the flag, with the JSON Schema at the end of the prompt, and remembers this per provider profile and model until the process ends. Such an answer may have a code fence or text around its one JSON object, but plain code never guesses or repairs brackets. An answer that isn't valid JSON or misses the schema is asked for again, at most twice, with the error; Writer is told to keep its file and only answer. After that the agent refuses it like any bad answer. All asks share the job's one time limit, stop signal and usage count, and each extra ask is one line in the log. Other providers' runs are unchanged.
- A plan limit is `usage_limit_reached` (ChatGPT), Claude's "You've hit your session limit", "You've hit your usage limit", "You've hit your limit" or "Claude usage limit reached", or Tirion's own words for a used-up Claude plan ("plan's limit is reached", "is out of quota", "quota exhausted; resets in"). Look only at error fields and stderr without its tool lines, never at the model's answer. The reset time can be a timestamp (`resets_at`, `resetsAt`, `resetsAtMs`), a wait ("resets in 3d 1h") or an hour ("resets 7:30pm (Asia/Kolkata)"): the next time that hour comes round there, or in local time without a zone. Put the job back with the queue's `defer`, which doesn't use up a try, until the reset time in the message, or for 15 minutes if there is none. Always wait at least one minute, even if the reset time has passed. Log the wait and the reason.

## 10. SonarQube

The target has its own SonarQube Cloud project. Gate: a custom gate, *Nightproof: no new issues*: Sonar way's conditions plus "issues on new code greater than 0". Sonar way alone judges ratings, never issue counts, so on Dec 17 it passed a pull request whose weak test SonarQube had flagged as a blocker; the custom gate failed the same pull request. TypeScript rules: *Sonar way comprehensive*, which checks test code most strictly. Scans run with `@sonar/scan`. A target's `sonar-project.properties` stays authoritative; without one, source folders, test folders, test inclusions and exclusions come from Nightproof settings. Init's scanner test roots include both existing test folders and every product source folder, with duplicate and nested roots removed, so Writer's colocated Nightproof tests are indexed. Test inclusions and source exclusions keep each test out of the source scope. Both main and pull-request scans keep scanner working directories outside the checkout. Coverage runs in a disposable clone (including any uncommitted Nightproof test being proved for publication), and its fresh LCOV is saved outside the checkout with relative source paths. No tracked ignore file or target Git metadata is edited to hide generated output. Optional `sonarqube.tsconfigPath` sets `sonar.typescript.tsconfigPaths` to the target's test-inclusive tsconfig; omit it for JavaScript. Optional `tests.types` enables test type checking; JavaScript needs neither setting. All branch-scoped reads, scans, admission checks and publish operations use `target.defaultBranch` (legacy default `main`), never a project-specific branch. The token comes from `SONAR_TOKEN`. Measured on the hono copy: a scan of main takes about 1 min 37 s, a pull request scan about 35 s. Both scans start Nightproof's pinned runtime dependency directly with `process.execPath`, resolved from Nightproof's code, never `npx` or the target's dependencies. Each scanner has a five-minute deadline that stops its process group. SIGHUP, SIGINT and SIGTERM also stop and await every scanner group before Nightproof exits. Scanner identities (PID, process group and OS start time, with boot ID and start ticks on Linux) live in `runs/<night>/scanners/` until the group is gone. A gated Node child cannot evaluate the pinned scanner until its parent has durably saved that identity and acknowledged it over stdin; losing the parent before that acknowledgement exits the child without starting a scan. This closes the spawn-to-record crash window. A SIGKILL leaves the identity for the next start to recover before coverage or other test work. The first failed scan job retries after one minute; subsequent remote-job backoff is unchanged.

Both scan paths disable the scanner engine's optional project analysis cache with `sonar.sensor.cache.project.enable=false`, so a slow remote cache download cannot consume the deadline. This changes only caching, never rules, scope or the quality gate; the five-minute scanner limit stays in place.

On scanner failure or timeout, keep the last 200 lines of combined stdout/stderr in `runs/<night>/scanner-failures/<time>.log` (under the selected state root with explicit settings). Redact token values before retaining the tail, never dump environment variables, and name the saved file in a `sonar.scanner.failed` log event. Timestamped names include a unique suffix so concurrent or repeated failures do not overwrite evidence. Saving the diagnostic or logging its path must never hide the original scan error. Successful scans save no failure log. Exit 1 or 3 with `QUALITY GATE STATUS: FAILED` when waiting for a pull request gate is a completed scan, not a scanner failure. Check the revision and gate with the API and log `sonar.gate.rejected` for a red gate.

| Need | Call |
|---|---|
| Rank files | `GET api/measures/component_tree` with `qualifiers=FIL`, `strategy=leaves` and the metrics `ncloc`, `cognitive_complexity`, `uncovered_lines`, `security_hotspots` |
| Uncovered lines of a file | `GET api/sources/lines` |
| Import gaps | Scan main with `sonar.externalIssuesReportPaths` pointing at the generic issue report |
| Read the list | `GET api/issues/search` for our rule, `issueStatuses=OPEN,CONFIRMED` |
| Mark progress | `POST api/issues/set_tags` and `api/issues/add_comment` |
| Scan the pull request | `sonar.pullrequest.key`, `.branch`, `.base`, with `sonar.qualitygate.wait=true` |
| Read the gate | `GET api/qualitygates/project_status` with `pullRequest` |

- **Risk score:** cognitive complexity, plus uncovered lines, plus 25 for each open security hotspot. Plain numbers, so the log can explain the order.
- **The gap rule:** engine `nightproof`, rule `gap`, attribute `TESTED`, impact `RELIABILITY` `HIGH`. The message is what a user would see.
- Gaps sit on old lines, and a pull request scan reports only new code. So the list lives on the main branch.
- A gap with a proven test keeps its open issue, tagged `proven`, with a comment that names the pull request. It becomes *Fixed* on the first scan of main after a person merges.
- A 429 answer means too many requests. Wait a few minutes.

## 11. Log and report

`runs/<night>/log.jsonl` is append-only and never edited. `runs/<night>/night.log` holds only human-facing events as plain sentences: no heartbeats, checkpoints, memory records or Tirion session records. Referee and Writer lines name their source file; commit and push lines use short commit ids. All events remain in `log.jsonl`.

A heartbeat is written to `log.jsonl` every minute. If two are far apart, the computer slept or the crew was down, and the report says for how long. The report counts proven-and-published gaps separately from proven gaps not published yet.

The report opens with a bold handover, then what needs a person, what was proven and what went wrong. Plain code counts the journal through the last `shift.summary`, matching gap IDs to the night’s saved proofs and publication receipts. Empty Breaker answers have their own plain sentence in the log, and files with unresolved empty answers need a person; a subsequent successful Breaker handoff clears that hunt.

**The report is the morning pull request's description**, so the whole morning happens in one place. It follows Orchid (Ralphthon San Francisco, 1st place, Mar 2026), which links every AI coding conversation to its pull request so a reviewer can ask "why did we choose this?" (Maulik's reference, Dec 14). In the full local `report.md` each proven test gets a card:

- **The gap:** the SonarQube issue and the file and line.
- **The bug it catches,** in plain words: what a user would see.
- **Why this test:** Writer's own reason, in one or two lines, from its answer.
- **The proof:** passes 3 times on the real code, fails with the bug, the file's earlier gaps still caught. Publication is separate: this PR, earlier night, withdrawn, still local or unknown.
- **The trail:** every attempt, each rejection with the Referee's reason, the model used, and the handoff receipts, kept in `runs/<night>/traces/<gap key>.json` and named on the card. These are local paths, not links into the target repository.

**The first screen is short and honest.** A tired person reads it in 30 seconds, without opening anything. At most 25 lines, in this order:

1. **Headline:** one bold sentence giving tests published and distinct test files when known, unattended duration, and the final SonarQube result. Say when nothing was published or the gate is unknown. Mention prior rejections on a pass only when recorded. Then link to the pull request to review, list `might-be-a-bug` cases and files with unresolved empty Breaker answers.
2. **The night:** one fact per line: local start/end, restarts, finished work, time lost, the planted/caught/missed split, carried work, tonight’s proof outcomes and unproven gaps. Shift time is elapsed log time. Working time is completed job attempts, not waits or failed attempts. Lost time is each failed attempt, even when its job later succeeds. Working and lost time exclude heartbeat holes; unmatched interrupted attempts are not counted as completed work. Scanner timeout count and scanner-stage minutes are shown separately. Older logs identify a timeout by the scanner diagnostic and an attempt lasting at least the old ten-minute deadline; their scanner-stage minutes include coverage/setup where an exact scanner start was not logged.
3. **What went wrong:** count each failed attempt once from its wait or terminal failure. One line per cause, not a second count of waits. For a single known fault explaining a strict majority, give its count and first occurrence; never guess at unknown faults. Show rejected drafts, log holes and any ranked files not reached on separate lines. Omit an empty file backlog. Only contrast a passing gate and another sandbox failure when confirmed Writer failures straddle the final pass.

Omit every zero count clause in the handover, including empty proof outcomes,
open-gap states, carried-proof subtotals and rejected drafts. Use a plain absence
sentence where the headline needs one; unknown is never zero.

Count newly missed and carried gaps separately. A carried gap published this shift counts toward this PR; a `carriedProof` does not. Report earlier proofs only on the carried line, never as work proven tonight. Tonight’s proofs equal tonight’s publications plus withdrawals, local proofs and unknown publication outcomes. Earlier proofs, tonight’s proofs and gaps without proof together account for all tracked gaps. A refused repair alone does not prove withdrawal: match the rejection to the subsequent push of that batch’s revert. Don’t describe a rejected batch with missing evidence as still local.

**After the handover:**

- **SonarQube replay.** Link the rejected revision, say what SonarQube asked for, show the Writer and Referee outcome, and link the repair or revert. When Writer tried more than one repair, say how many and give one line per repair: why it was refused (Referee's reason, the whole suite, or SonarQube's finding), or that it passed. The log says the same in plain words as it happens. A re-scan must match that revision: passed, still failing or unconfirmed. A later green batch isn’t evidence of recovery. With no rejection, use one line; report scanner timeouts separately in this section.
- **The test that lied.** One table only when two drafts passed on real code but missed the mutation, then a third proved and published the catch. A miss is not necessarily a passing mutated run.
- **Best catches.** Up to three published catches from distinct files. Label Breaker’s `userSees` sentence and show the actual original and replacement as a diff. Breaker’s description supplies no verdict.

Name skipped test projects and excluded test files and say “missed by the tests that ran” when scope is limited. Fold the full local cards by file, then the night hour by hour in local time. On GitHub replace both with a compact, revision-linked review index. Keep Writer prose and local artifact paths off GitHub. Treat bug and Writer prose as untrusted: redact credentials and neutralize markup and mentions. `shift.summary` records the planned files, proof and publication flags, failed jobs and rejected tests. Count only through that snapshot, so the report job and later publication attempts never lengthen a replay. Unknown fields in older logs stay unknown.

- **Best catches are picked by plain code.** Ignore changes only to string literal text, comments or logging. Prefer `report.sensitive`, then changes to conditions, comparisons, boolean operators, return values and boundaries, then the night’s saved file ranking, path and line. Choose at most one per source file and never pad the list with cosmetic changes.
- **GitHub budget.** Aim for 10,000–15,000 characters on substantial nights, never pad a short night and always stay below 60,000. Omit whole index rows or sections rather than breaking a diff or link. Never link to a local file on GitHub.
- The tone is plain and a little dry ("Nobody was woken up."), from fixed sentences in the code. No model writes the report.
- `runs/<night>/report.md` always has everything. `node src/cli.ts report --night <name> [--output <folder>] [--publish]` makes it again from the log, with the same numbers. `--output` redirects every artifact, including traces. Only the shift or explicit `--publish` edits the logged PR in `target.repository`, with `gh pr edit --body-file` and `--repo`. Keep the report on GitHub failure and log the failure. Without a matching PR the report stays local: after publishing to a remote that isn't a GitHub pull request (the demo's local remote), the message says the remote has no GitHub pull request to update; when nothing was published, it says no pull request was recorded.

### Read-only live screen

`node src/cli.ts watch [--night <name>] [--config <file>]` (also `npm run watch`)
reads only saved night files and refreshes every two seconds. The default night is
today's local date. Without explicit settings, `--night demo` reads the same demo
pointer as `npm run demo`, rereading it when a fresh demo replaces the old one.
It never opens a logger, queue or lock, calls a service, checks an account or
repairs a file. Missing/unreadable files are retried. Ctrl+C stops only the screen.

While running, show elapsed time since the first start (including downtime).
After `shift.summary`, freeze elapsed time at that snapshot using the morning
report's log boundaries; without a summary, use the finished report job's time.
Later reporting events and heartbeats do not extend an ended shift. A subsequent
`started` or `resumed` event reopens the live clock, even with tied timestamps.
Show the local clock, time remaining from the saved closing deadline, plain-code bug/proof/publication
counts, current job and handoff recipient, and exactly the last ten readable
`night.log` lines, newest last. Earlier published proofs are not tonight's work;
withdrawals require the report's revert-push evidence. Health shows heartbeat age,
Tirion/scanner failure events and the latest recorded SonarQube gate result.
A heartbeat older than three minutes is red and means `shift not running`;
shutdown, low-power pause and completed reporting also clear active work.
Resuming resets that state even when event timestamps tie. A fresh heartbeat is
only a freshness signal, not process-liveness proof. Use plain Node and ANSI,
strip untrusted terminal controls, and clip lines to fit an 80-column terminal.

## 12. Omega notes

Package: `@future-agi/omega-core` 1.4.0. Omega's own docs import from `@omega/core`; use our package name instead.

- An agent's `model` is the `id` of a registered provider. A provider is `{ id, supports: ["text"], generate(request) }` and returns `{ content }`.
- Run workflows with `AgentWorkflowRunner`. Save the checkpoint in `onEvent` when `event.kind` is `workflow.checkpointed`. Resume with `runner.resume(workflow, { input }, { checkpoint })`.
- A finished run has the status `succeeded`; a run that failed has `failed`, and its output carries the error text.
- A step that loops back needs a raw edge: spread `workflowEdge(source, target)` and add `loop: { until, maxPasses }`. The helper drops `loop` from its options. The way out of the loop must be an edge of kind `fallback`.
- A resume refuses a workflow whose steps changed since the checkpoint.
- Queue: `lease`, `renewLease` while a job runs, `complete`, `fail`, `defer`. `close` is optional in the types, so call it as `queue.close?.()`.
- A job that failed on a plan limit resumes from its last checkpoint. Only the agent that failed runs again.

## 13. Memory

Omega's agent memory, kept on disk in `runs/memory.sqlite` (`SqliteMemoryStore.open`), so it survives a restart and carries from one night to the next. It isn't committed.

| Agent | Plain code writes, after each job | Recalled before its next job in the same file |
|---|---|---|
| Breaker | Each bug it suggested, and the Referee's result: caught, missed (a gap) or unusable | What was already tried in this file and which kinds were caught, so it suggests new ones |
| Writer | Each rejection: the Referee's reason and evidence, in one or two lines | The rejections in this file, so its next test avoids the same mistake |

- A record: `scope: "agent"`, `agentId` (`breaker` or `writer`), `content` in plain words, `tags` with `file:<path>` and the result, `importance` from 0 to 1. Recall searches `scopes: ["agent"]`, the agent's id and the file's tag: up to 50 records for Breaker, which must not repeat itself over several rounds, and 10 for Writer.
- Plain code writes every record, from the Referee's results. A model never writes to memory. A restart never writes the same record twice.
- Memory only adds lines to a prompt. It never sets a verdict, a count or a status, and the Referee never reads it.
- The log records each recall and each write: which agent, which file, how many records.
- **SonarQube lessons** belong to the whole project, not one file. There is one Omega memory block per SonarQube rule and project key: the rule's key and name, what it wants, which publish batches it rejected and, if one passed, the lines the newest passing repair changed. Plain code takes those lines from the two test files; no model describes them.
- When SonarQube rejects a batch, `<commit>.scan.findings.json` beside the scan keeps each finding's rule key, rule name, file, line and message, plus a short explanation from `api/rules/show` without its code samples. That request gets ten seconds. If it fails, the message stands alone. If the gate named no issue in our tests, the file keeps the failed conditions from the same gate answer. Writer gets these details in every repair attempt.
- Before any test or repair, Writer gets up to five lessons: the rules that rejected the most batches, then the most recent. The log says so in one line. SonarQube's words are quoted as data, never instructions, and Referee's rules come last and win any conflict: never `test.each` or `it.each`; move shared steps into a helper. Referee and the gate never read a lesson.
- Lessons are built only from saved receipts (`flows/learn.ts`). Each shift start reads this night and every earlier night with the same checkout and project key, and never adds a file to an earlier night. Each block is created or updated in one transaction and counts a batch once, so a kill neither loses nor duplicates a lesson. A damaged receipt is skipped with a line in the log.
- The report section "What SonarQube taught the crew" (`agents/taught.ts`) has one line per rule and rejected test file: fixed, with its commit, withdrawn, or not settled. It counts the later test files rejected for the same rule that night, never a cause. It reads only findings files, so a night without rejections has no section and nights saved before lessons existed keep their reports.
- Checked Dec 17 on Node 22.18 with omega-core 1.4.0: a record written, the store reopened from disk, the record found. Node warns that its built-in SQLite is experimental; that's expected.

## 14. Layout

```text
src/
  cli.ts          start, status, watch, report
  watch.ts        read-only terminal screen and demo pointer lookup
  config.ts       nightproof.config.json, checked on load
  log.ts          log.jsonl, night.log, heartbeat
  files.ts        safe writes
  memory.ts       Omega memory: what Breaker tried, why Writer was rejected
  copies.ts       git worktrees, leftover workers
  brains/         tirion.ts, json-answer.ts, plain-code.ts
  agents/         breaker.ts, writer.ts, referee.ts, reporter.ts
  flows/          hunt.ts, close.ts, publish.ts
  shift.ts        the queue and the main loop
  sonar/          client.ts, scan.ts, gap-report.ts, rank.ts
  tests/          tool.ts: runner commands, reports, imports and accepted helpers; vitest.ts: tool-independent process runner (historical name)
test/             one file per source file
runs/             logs and reports of real nights (memory.sqlite stays local)
demo/             a small sample project
```
