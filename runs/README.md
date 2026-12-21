# Night runs

The night folders preserve the supplied artifacts byte for byte. The readable logs use IST (UTC+05:30); the JSON journals use UTC. Reports can be regenerated from saved evidence. The [interruption test](plug-test-100.log) is a separate offline run.

## Night 1: hono

**Ran unattended for 8 h 41 min (the rule is 6 hours).** It started on Dec 19, 2026 at 23:54 and finished on Dec 20 at 08:36 (IST), in one process with no restart. [log.jsonl](2026-12-19/log.jsonl) has a heartbeat every minute, with none missing.

| | |
|---|---|
| Files with completed hunts | [69](2026-12-19/night.log#L3065) |
| Bugs planted | [1,030: 855 caught by hono's own tests, 175 missed](2026-12-19/report.md) |
| Tests proven this shift | [170](2026-12-19/report.md): 165 in [one pull request](https://github.com/Maulik176/nightproof-hono/pull/6), 5 still local |

| File | What it holds |
|---|---|
| [night.log](2026-12-19/night.log) | One plain sentence per step, in local time |
| [log.jsonl](2026-12-19/log.jsonl) | The same night in full, in UTC, with a heartbeat every minute |
| [report.md](2026-12-19/report.md) | The morning report as it was written that morning |
| [gaps.json](2026-12-19/gaps.json) | Every gap, its state and its proof |
| [rank.json](2026-12-19/rank.json) | The file order, from SonarQube's measures |

### What went wrong

- The SonarQube scanner hung 16 times, 161 minutes in all. Each time the crew hit its time limit and carried on. The cause was how we started the scanner, and it is fixed in [pull request 9](https://github.com/Maulik176/nightproof/pull/9).
- report.md says "8.69 hours worked", but that is the whole time on shift. We also keep a stricter count of our own: 5.88 hours, which adds up the jobs that finished. It leaves out failed tries, including the 161 minutes of scanner hangs. Nightproof itself ran, unattended, for the full 8 h 41 min.
- Five proven tests were not published before closing time.
- Breaker returned no bugs for two login-token files, `jwt.ts` and `jws.ts`. A person has to look at those.

## Night 2: Vue

**Ran unattended for 8 h 14 min** on a copy of Vue, Dec 21, 2026. The log runs from [00:16](2026-12-21-vue/night.log#L1) to [08:31](2026-12-21-vue/night.log#L2163) IST. The journal has 495 heartbeats, one process ID and no heartbeat gap.

| Measure | Result |
|---|---|
| Files with completed hunts | [38](2026-12-21-vue/night.log#L2160) |
| Bugs planted | [566: 378 caught by the unit tests, 188 missed](2026-12-21-vue/pull-request.md#the-night) |
| Tests proven this shift | [177](2026-12-21-vue/report.md#the-night): 160 in [Vue PR #4](https://github.com/Maulik176/nightproof-vue/pull/4), 17 withdrawn |

| File | What it holds |
|---|---|
| [night.log](2026-12-21-vue/night.log) | Local times, handoffs, decisions and pushes |
| [log.jsonl](2026-12-21-vue/log.jsonl) | UTC events, heartbeats and recorded test outcomes; download the raw file if GitHub truncates it |
| [report.md](2026-12-21-vue/report.md) | Full proof cards and timeline; trace paths refer to the run machine |
| [pull-request.md](2026-12-21-vue/pull-request.md) | Short handover with links to the rejected changes, reverts and tests |
| [gaps.json](2026-12-21-vue/gaps.json) | Mutations, attempts, proof results and SonarQube issue keys |

### What went wrong

- At [04:18](2026-12-21-vue/night.log#L1007-L1014) and [05:49](2026-12-21-vue/night.log#L1375-L1382), SonarQube rejected the PR. Referee refused both repairs. The crew withdrew 12 tests, then 5. [Both re-scans passed](2026-12-21-vue/pull-request.md#sonarqube--the-replay).
- [Sandbox failures started at 07:37](2026-12-21-vue/pull-request.md#what-went-wrong). The shift ended with 14 gaps given up without proof, 1 inconclusive and 8 not reached. Browser and end-to-end suites and `computed.spec.ts` did not run.

### Sandbox incident

At `2026-12-21T02:07:49.548Z` (07:37 IST) the Writer hit a macOS sandbox compiler failure. The operator estimated roughly 675 accumulated crew jobs and a profile around 400 KB. The public journals measure jobs, not profile bytes or registered workspaces. Up to that instant the [hono journal](2026-12-19/log.jsonl) records 407 `job.started` and 372 `job.done` events; [Vue](2026-12-21-vue/log.jsonl) adds 279 starts and 276 completions. That is 686 attempts across the two shifts, including retries, not 675 completed jobs on Vue.

The [public report](2026-12-21-vue/pull-request.md#what-went-wrong) identifies 56 sandbox failures. A local check of the affected Writer session records found 56 `job_finished` events of kind `shell`, all failed with `serialize.c` in stderr. Other tools, including file reads, still worked. The private session transcripts aren’t part of this archive. [How the report matches diagnostics](../src/agents/handover.ts#L40-L68) · [Workspace cleanup](../src/brains/workspaces.ts) · [Recovery change](https://github.com/Maulik176/nightproof/pull/17)

### Recount both nights

Count distinct source paths in `bug.checked` events. Count `caught` and `gap` verdicts as planted, excluding `unusable` candidates. To check file counts directly, run `grep -c 'Finished hunt for' runs/*/night.log` from the repo root for the published nights. Durations use the timestamps down to milliseconds, rounded down to whole minutes; the readable clock hides seconds.

New misses and carried work are different. Vue tracked 188 new gaps and 15 carried: 3 already had proof, 177 earned proof this shift and 23 remained unproven. Of the 160 published, 148 cover new gaps and 12 cover carried gaps. A withdrawn proof still counts as proven, not published. See [the accounting code](../src/agents/handover.ts).
