# Night runs

The night folders preserve the supplied artifacts byte for byte. The readable logs use IST (UTC+05:30); the JSON journals use UTC. Reports can be regenerated from saved evidence. The [interruption test](plug-test-100.log) is a separate offline run.

The clock tables below show **IST (UTC+05:30), including dates**. External UTC timestamps were converted without rounding seconds. Each external row shows the earliest and latest available record inside that shift’s exact journal interval, not a claim that another service observed its start and end. SonarQube times are the target’s default-branch (`main`) analysis `date` from `api/project_analyses/search`, not PR gate completion times. Git commit dates are supplied by Git clients; they are not independent server clocks. GitHub `PushEvent.created_at` is a separate server record. Records were checked on December 21, 2026; event retention can change.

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

### Checked by other clocks

| Clock | Earliest available time (IST) | Latest available time (IST) |
|---|---|---|
| `night.log` boundary lines | [Dec 19, 23:54 · `Started the night shift.`](2026-12-19/night.log#L1) | [Dec 20, 08:36 · `Finished report.`](2026-12-19/night.log#L3071) |
| SonarQube target analyses (`date`) | [Dec 20, 00:10:31](https://sonarcloud.io/api/project_analyses/search?project=Maulik176_nightproof-hono&from=2026-12-19&to=2026-12-20&ps=100) | [Dec 20, 08:20:51](https://sonarcloud.io/api/project_analyses/search?project=Maulik176_nightproof-hono&from=2026-12-19&to=2026-12-20&ps=100) |
| Git commits on [PR #6](https://github.com/Maulik176/nightproof-hono/pull/6) (`committer.date`) | [Dec 20, 00:13:20 · `7b2914a`](https://api.github.com/repos/Maulik176/nightproof-hono/commits/7b2914ae8560f890462021e2f2f7b38f3618e10a) | [Dec 20, 08:23:19 · `2de9555`](https://api.github.com/repos/Maulik176/nightproof-hono/commits/2de95554c810d29099f502f991aa09f759bb932d) |
| Retained GitHub pushes to `nightproof/2026-12-19` (`created_at`) | [Dec 20, 00:37:26 · event `30801334970`](https://api.github.com/repos/Maulik176/nightproof-hono/events?per_page=100&page=1) | [Dec 20, 08:23:23 · event `30843298313`](https://api.github.com/repos/Maulik176/nightproof-hono/events?per_page=100&page=1) |

GitHub returned `pushedDate: null` for every PR commit. Its retained event pages contain pushes for this branch, but no push record for the opening commit `7b2914a`; 00:37:26 is the earliest **available** push, not an estimated initial push. The SonarQube endpoint also returns analyses outside the shift; those are excluded here. For the rows above, look for analysis keys `6eeb3516-664a-46e1-aa93-ceadbdb3cd0d` and `42284d0d-7127-4c18-8e17-cfdfe68b6133`.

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
| [pull-request.md](2026-12-21-vue/pull-request.md) | Short handover with links to the rejected changes, reverts and tests. Rebuilt from the saved log at 13:08 on Dec 21, after the report was improved |
| [pull-request-0831.md](2026-12-21-vue/pull-request-0831.md) | The original handover, written by the crew at 08:31 and recovered from the pull request's edit history. It says 180 proven and 163 published because it wrongly counted 3 tests from an earlier night; 177 and 160 are right |
| [gaps.json](2026-12-21-vue/gaps.json) | Mutations, attempts, proof results and SonarQube issue keys |

### Checked by other clocks

| Clock | Earliest available time (IST) | Latest available time (IST) |
|---|---|---|
| `night.log` boundary lines | [Dec 21, 00:16 · `Started the night shift.`](2026-12-21-vue/night.log#L1) | [Dec 21, 08:31 · `Finished report.`](2026-12-21-vue/night.log#L2163) |
| SonarQube target analyses (`date`) | [Dec 21, 00:22:14](https://sonarcloud.io/api/project_analyses/search?project=Maulik176_nightproof-vue&from=2026-12-20&to=2026-12-21&ps=100) | [Dec 21, 08:25:02](https://sonarcloud.io/api/project_analyses/search?project=Maulik176_nightproof-vue&from=2026-12-20&to=2026-12-21&ps=100) |
| Git commits on [PR #4](https://github.com/Maulik176/nightproof-vue/pull/4) (`committer.date`) | [Dec 21, 00:25:32 · `ecc752b`](https://api.github.com/repos/Maulik176/nightproof-vue/commits/ecc752b927da2fd742a13a2f3e0b7cf61cfdbefd) | [Dec 21, 08:23:57 · `7eca33e`](https://api.github.com/repos/Maulik176/nightproof-vue/commits/7eca33e0c956fcbbd129bf9660d4ccbbe96ea9f9) |
| GitHub push time for `nightproof/2026-12-21-vue` | [Not available in retained events](https://api.github.com/repos/Maulik176/nightproof-vue/events?per_page=100) | [Not available in retained events](https://api.github.com/repos/Maulik176/nightproof-vue/events?per_page=100) |

GitHub returned `pushedDate: null` for every PR commit and no matching `PushEvent` in the retained repository events. Commit times are **not** substituted for the missing push times. The SonarQube endpoint includes pre-shift analyses; those are excluded here. The analysis keys for the two times shown are `8ca44842-3241-4def-8aa0-0a8d7032b192` and `2fa0be38-5311-400c-a1f2-8af1ad2368dd`.

### What went wrong

- At [04:18](2026-12-21-vue/night.log#L1007-L1014) and [05:49](2026-12-21-vue/night.log#L1375-L1382), SonarQube rejected the PR. Referee refused both repairs. The crew withdrew 12 tests, then 5. [Both re-scans passed](2026-12-21-vue/pull-request.md#sonarqube--the-replay).
- [Sandbox failures started at 07:37](2026-12-21-vue/pull-request.md#what-went-wrong). The shift ended with 14 gaps given up without proof, 1 inconclusive and 8 not reached. Browser and end-to-end suites and `computed.spec.ts` did not run.

### Sandbox incident

At `2026-12-21T02:07:49.548Z` (07:37 IST) the Writer hit a macOS sandbox compiler failure. The operator estimated roughly 675 accumulated crew jobs and a profile around 400 KB. The public journals measure jobs, not profile bytes or registered workspaces. Up to that instant the [hono journal](2026-12-19/log.jsonl) records 407 `job.started` and 372 `job.done` events; [Vue](2026-12-21-vue/log.jsonl) adds 279 starts and 276 completions. That is 686 attempts across the two shifts, including retries, not 675 completed jobs on Vue.

The [public report](2026-12-21-vue/pull-request.md#what-went-wrong) identifies 56 sandbox failures. A local check of the affected Writer session records found 56 `job_finished` events of kind `shell`, all failed with `serialize.c` in stderr. Other tools, including file reads, still worked. The private session transcripts aren’t part of this archive. [How the report matches diagnostics](../src/agents/handover.ts#L40-L68) · [Workspace cleanup](../src/brains/workspaces.ts) · [Recovery change](https://github.com/Maulik176/nightproof/pull/17)

### Recount both nights

Count distinct source paths in `bug.checked` events. Count `caught` and `gap` verdicts as planted, excluding `unusable` candidates. To check file counts directly, run `grep -c 'Finished hunt for' runs/*/night.log` from the repo root for the published nights. Durations use the timestamps down to milliseconds, rounded down to whole minutes; the readable clock hides seconds.

New misses and carried work are different. Vue tracked 188 new gaps and 15 carried: 3 already had proof, 177 earned proof this shift and 23 remained unproven. Of the 160 published, 148 cover new gaps and 12 cover carried gaps. A withdrawn proof still counts as proven, not published. See [the accounting code](../src/agents/handover.ts).

## Daytime run, Dec 23

**This is not a third unattended night.** It ran for 2 h 46 min in the daytime, 12:05 to 14:51 IST, on four Vue files we picked with `--files` because they had unfinished gaps. We killed it twice on purpose at the start. After the second restart it ran for 2 h 19 min with nobody touching the agents, and ended by itself when the four files were done.

| Measure | Result |
|---|---|
| Bugs planted | [147: 121 caught by the tests, 26 missed](2026-12-23-vue/pull-request.md) |
| Tests published | 44 in 4 files, for 22 new gaps and 22 from earlier runs: [Vue PR #5](https://github.com/Maulik176/nightproof-vue/pull/5) |
| SonarQube's gate | Passed 10 batches first time. [Rejected 1 at 14:12](2026-12-23-vue/night.log#L783), and [passed its repair at 14:28](2026-12-23-vue/night.log#L804-L805) |
| Hard kills (`kill -9`) | 2: [resumed with 0 finished jobs at 12:08](2026-12-23-vue/night.log#L200-L201), and [with 20 at 12:32](2026-12-23-vue/night.log#L338-L339) |
| Finished jobs | 86, none twice |
| Models, through Tirion | Claude Sonnet 5.5 as the everyday model |

Files: [night.log](2026-12-23-vue/night.log) · [log.jsonl](2026-12-23-vue/log.jsonl) · [pull-request.md](2026-12-23-vue/pull-request.md), the handover as the crew wrote it · [report.md](2026-12-23-vue/report.md) · [gaps.json](2026-12-23-vue/gaps.json)

To check that no job finished twice, run this from the repository root. It prints nothing:

```sh
grep '"event":"job.done"' runs/2026-12-23-vue/log.jsonl | grep -o '"workItem":"[^"]*"' | sort | uniq -d
```

**What went wrong:** in the third round the crew skipped two of the four files, because Vue's own tests failed or didn't finish on the clean code. The same files had passed that check in the first two rounds, so a busy Mac is the likely cause. The handover doesn't mention those two skips; the log does. The whole test suite also failed once during the repair and passed on the next try, and one Tirion job stopped to ask for a permission and was repeated. 2 gaps were given up and 5 were inconclusive.

These bugs aren't part of the 1,596 or the before and after below.

## Plug pull on a real run

Dec 20, 2026, on the hono copy, with the real Tirion. This is a short run made to stop the crew on purpose, not one of the two unattended nights.

| Time (IST) | What the log shows |
|---|---|
| 19:51 | [Two jobs finished, a third just started, then the window is closed](2026-12-20-plug-pull/night.log#L202-L204) (`stopped by SIGHUP`) |
| 19:52 | [The same command takes over: `Resumed with 2 jobs already finished.`](2026-12-20-plug-pull/night.log#L205-L206) |
| 20:13 | [The last of 8 finished jobs](2026-12-20-plug-pull/night.log#L261). The run is stopped by hand at 20:15 |

[log.jsonl](2026-12-20-plug-pull/log.jsonl) has two process IDs, one before the stop and one after, and 8 `job.done` events with 8 different `workItem` names. To check that nothing finished twice, run this from the repository root. It prints nothing:

```sh
grep '"event":"job.done"' runs/2026-12-20-plug-pull/log.jsonl | grep -o '"workItem":"[^"]*"' | sort | uniq -d
```

**What went wrong:** every SonarQube scan failed in this run, so no gaps were listed. The cause was slow downloads of the scanner's cache, fixed the same day in [pull request 14](https://github.com/Maulik176/nightproof/pull/14).

## Before and after

How many of the same planted bugs the tests catch, before the crew's tests and with them:

| Target | Planted | Caught before | Missed before | Closed by a published test | Still missed | Caught after |
|---|---:|---:|---:|---:|---:|---:|
| hono | 1,030 | 855 (83.0%) | 175 | 162 | 13 | **1,017 (98.7%)** |
| Vue | 566 | 378 (66.8%) | 188 | 148 | 40 | **526 (92.9%)** |
| Both | 1,596 | 1,233 (77.3%) | 363 | 310 | 53 | **1,543 (96.7%)** |

"Closed" means a published test failed with that bug planted in the [replay below](#replay-of-every-published-test). The other 15 of the 325 published tests close gaps from earlier runs, so they aren't counted here. The crew only adds tests, so we count every bug caught before as still caught; we didn't plant those 1,233 again.

This measures the bugs the crew planted, not every bug these projects could have. hono's tests are merged into our copy. Vue's are in a pull request that is still open.

## Replay of every published test

Nightproof's own records say that each published test fails on its bug. On Dec 22, 2026 we checked that without Nightproof: a separate script took the published test files, planted each bug again in a throwaway copy and ran that test file with the project's own Vitest.

| Target | Tests that pass on the clean code | Tests that fail with their bug planted | Results |
|---|---:|---:|---|
| hono, `main` at `46fee888` | 165 of 165 | 165 of 165 | [hono.json](2026-12-22-replay/hono.json) |
| Vue, [PR #4](https://github.com/Maulik176/nightproof-vue/pull/4) at `7eca33e` | 160 of 160 | 160 of 160 | [vue.json](2026-12-22-replay/vue.json) |

To repeat one by hand, take a gap from the results, find its `original` and `replacement` in that night's `gaps.json`, make that single change in the source file, and run the `.nightproof.test` file beside it. The named test must fail. Claude wrote and ran the replay script; it isn't part of Nightproof.

This shows that each test catches its planted bug. It doesn't show that the tests catch other bugs.
