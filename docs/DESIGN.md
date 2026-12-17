# Nightproof: design

Nightproof is a night crew for teams that merge AI-written code faster than they can check it. It plants realistic bugs in a copy of the project, finds the ones the tests miss, and gets a proven test for each gap. A person approves one pull request in the morning.

This file is the contract. Read it before changing anything in `src/`.

## 1. The crew

Four Omega agents. Each has one job and hands its work on in writing.

| Agent | Brain | Job | Reads from SonarQube | Hands to |
|---|---|---|---|---|
| **Breaker** | Tirion | Suggests realistic bugs for one file and says what a user would see | The file's complexity, uncovered lines and security hotspots | Referee |
| **Referee** | Plain code | Decides by running tests: is this a gap, and does this test close it? | The quality gate and any new issue in our test files | Writer or Reporter |
| **Writer** | Tirion, in a separate run from Breaker | Writes the one missing test. Fixes it when it is rejected | The open gap it is working on, and the finding that rejected its test | Referee |
| **Reporter** | Plain code | Writes the morning report from the log | The count of open gaps | A person |

No model ever sets a verdict, a count or a status. Referee and Reporter are Omega agents whose model provider is our own plain code.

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

1. It never changes the project's own code. The only files it may add or change match `*.nightproof.test.ts` or `*.nightproof.test.tsx`. Before every push, plain code checks the list of changed files and refuses anything else.
2. It never floods the reviewer. There is one Nightproof test file per source file, next to it, and each gap adds at most one test.
3. It never merges into the project's main branch. A person does.
4. It never writes a test for behaviour that looks wrong. That goes on the `might-be-a-bug` list with a quote from the comment or document it contradicts.
5. It never waits to fill time. It waits only for a plan limit, and the log says so.
6. It never opens a pull request anywhere except the one repository named in the config.

## 4. Data

All records are JSON lines or JSON files under `runs/<night>/`. A file that matters for a restart is written to a temporary name first, then renamed.

- **Bug:** `id` (short hash of file, original and replacement), `file`, `line`, `original`, `replacement`, `userSees`, `round`
- **Bug result:** `bugId`, `state` (`caught`, `gap`, `unusable`), `caughtBy` (`related`, `full`), `ms`
- **Gap:** the bug, plus `key` (`gap-<hash>`), `sonarIssue`, `state`
- **Writer's answer, one of:**
  - `test`: the full new content of the source file's Nightproof test file
  - `no-visible-difference`: a reason
  - `looks-like-a-bug`: a reason and an exact quote
- **Evidence:** `gapKey`, `pass`, `verdict` (`CLOSED`, `REJECTED`), `reason`, `realRuns` (three booleans), `failsOnBug`, `testFile`

## 5. Referee's rules

**Is it a gap?**
1. The project's tests must pass before anything is planted. If they don't, skip the file and say so.
2. `original` must appear exactly once in the file and differ from `replacement`. Otherwise the bug is `unusable`.
3. Run the tests related to the file. If one fails, the bug is caught.
4. If they all pass, run the whole suite. Only if that passes too is it a gap.

**Does the test close it?**
1. Only this source file's Nightproof test file was added or changed.
2. It passes on the real code three times in a row.
3. It fails when the bug is put in.
4. Every gap already closed in this file is still caught. Adding a test must not weaken an earlier one.

If any rule fails, the verdict is `REJECTED`, with the reason and the output that shows it.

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
| `close` | `close:<gapKey>` | Writer and Referee, up to three passes |
| `publish` | `publish:<file>:r<round>` | Commit, push, scan, gate |
| `report` | `report:<night>` | Morning report |

- When a gap closes, the file's new Nightproof test is saved under `runs/<night>/tests/`. The next gap in the same source file starts from it.
- `hunt` and `close` are Omega workflows whose steps are agents. A checkpoint is saved after every step.
- A job that was running when the crew died is picked up again when its hold runs out. It resumes from its checkpoint.
- Every outside effect checks first whether it already happened. A commit carries the trailer `Nightproof-Job: <key>`. The pull request is looked up by its branch before one is created.
- At start, stop any Tirion process left over from a dead crew and remove its project copy.

## 8. Project copies

Every attempt by Breaker, Writer or Referee works in its own git worktree, made from the target's current commit, with `node_modules` linked in. It is removed afterwards. So a Tirion that outlives its crew can't touch current work.

## 9. Tirion

Called through Omega's `CommandSubagentRunner`, with the prompt on standard input:

```text
tirion --cd <copy> --prompt - --access workspace --prompt-permission-mode fail-on-ask
  --shell-sandbox required --no-subagents --no-memory-auto-save --ephemeral
  --timeout <seconds> --format result-json
  --build-provider-profile <profile> --build-base-model <model> --reasoning-effort low
  [--output-schema <json>]
```

- The answer is in `final_text`, the outcome in `outcome.status`, tokens in `usage.turn`.
- Exit code 75 means the connection dropped. Try again.
- `usage_limit_reached` means the plan's limit. Put the job back with the queue's `defer`, which doesn't use up a try, until the reset time in the message, or for 15 minutes if there is none. Log the wait and the reason.

## 10. SonarQube

The target has its own SonarQube Cloud project. Gate: *Sonar way for agentic AI*. TypeScript rules: *Sonar way comprehensive*, which checks test code most strictly. Scans run with `@sonar/scan`. The token comes from `SONAR_TOKEN`.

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

`runs/<night>/log.jsonl` is append-only and never edited. `runs/<night>/night.log` holds the same events as readable lines.

A heartbeat is written every minute. If two are far apart, the computer slept or the crew was down, and both the log and the report say for how long.

The report opens with what needs a person, then what was proven, then what went wrong. Every number is counted from the log.

## 12. Omega notes

Package: `@future-agi/omega-core` 1.4.0. Omega's own docs import from `@omega/core`; use our package name instead.

- An agent's `model` is the `id` of a registered provider. A provider is `{ id, supports: ["text"], generate(request) }` and returns `{ content }`.
- Run workflows with `AgentWorkflowRunner`. Save the checkpoint in `onEvent` when `event.kind` is `workflow.checkpointed`. Resume with `runner.resume(workflow, { input }, { checkpoint })`.
- A finished run has the status `succeeded`; a run that failed has `failed`, and its output carries the error text.
- A step that loops back needs a raw edge: spread `workflowEdge(source, target)` and add `loop: { until, maxPasses }`. The helper drops `loop` from its options. The way out of the loop must be an edge of kind `fallback`.
- A resume refuses a workflow whose steps changed since the checkpoint.
- Queue: `lease`, `renewLease` while a job runs, `complete`, `fail`, `defer`. `close` is optional in the types, so call it as `queue.close?.()`.
- A job that failed on a plan limit resumes from its last checkpoint. Only the agent that failed runs again.

## 13. Layout

```text
src/
  cli.ts          start, status, report, demo
  config.ts       nightproof.config.json, checked on load
  log.ts          log.jsonl, night.log, heartbeat
  files.ts        safe writes
  copies.ts       git worktrees, leftover workers
  brains/         tirion.ts, plain-code.ts
  agents/         breaker.ts, writer.ts, referee.ts, reporter.ts
  flows/          hunt.ts, close.ts, publish.ts
  shift.ts        the queue and the main loop
  sonar/          client.ts, scan.ts, gap-report.ts, rank.ts
  tests/          vitest runner for the target
test/             one file per source file
runs/             logs and reports of real nights
demo/             a small sample project
```
