# Nightproof

**It works the night shift. You sleep.**

[76% of developers and engineering managers in Sonar’s survey](https://www.sonarsource.com/blog/state-of-code-developer-survey-report-2027/) say they generate AI code faster than they can verify it.<br>
A green suite still leaves a question: if someone broke this line tomorrow, would a test notice?<br>
Nightproof breaks it in a disposable copy tonight. In the morning you review a pull request of regression tests, not changes to production code.

[Demo video: coming Dec 23](#demo-video) · [`npm run demo`](docs/OPERATIONS.md#local-demo) (no account, about 3 minutes) · [SonarQube on main](https://sonarcloud.io/dashboard?id=Maulik176_nightproof)
Watch the crew work live in a second window: `npm run watch -- --night demo`.

## The idea in 15 seconds

1. **SonarQube points to risky files.** Nightproof ranks changed code, uncovered lines, complexity and security hotspots.
2. **Breaker plants plausible mistakes with Tirion.** For example, [use `slotScopeIds[0]` instead of `slotScopeIds[i]`](runs/2026-12-21-vue/pull-request.md#best-catches). Nested content can lose styles.
3. **Referee runs the project’s own tests.** For each miss, Writer uses Tirion to write a test. Referee makes it pass on the original code and fail with the bug. A model never decides the verdict.
4. **SonarQube gates one pull request.** Reporter turns the evidence into a [morning handover](runs/2026-12-21-vue/pull-request.md). You decide what to merge.

## The night we took back 17 tests

At [04:18](runs/2026-12-21-vue/night.log#L1007-L1014), SonarQube [rejected a batch on the Vue PR](https://github.com/Maulik176/nightproof-vue/commit/5d6cbc1c8269142bfb32d89d195766c06e8d0580). It wanted parameterized tests. Referee needed a directly named test to prove each gap and refused Writer’s repair. Nightproof [withdrew 12 tests](https://github.com/Maulik176/nightproof-vue/commit/8c53ea0e57388f5f72969954701b72e66bac2693).

At [05:49](runs/2026-12-21-vue/night.log#L1375-L1382), [another batch failed](https://github.com/Maulik176/nightproof-vue/commit/f3e0996ba287db5923216adc320e659da23e20c8). This time Writer’s repair **missed the very bug the test was meant to catch**. Referee refused it. The crew [withdrew five more](https://github.com/Maulik176/nightproof-vue/commit/13f3d9e5ca39779f919b3212db1331dc4b9c5364).

[Both re-scans passed](runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay). The gate stayed put. The tests came out.

## Two unattended nights

| Result | [Night 1: hono][hono] | [Night 2: Vue][vue] |
|---|---:|---:|
| Local dates (IST) | [Dec 19–20, 2026][hono] | [Dec 21, 2026][vue] |
| Unattended | [8 h 41 min](runs/2026-12-19/log.jsonl) | [8 h 14 min](runs/2026-12-21-vue/log.jsonl) |
| Log start → end | [23:54](runs/2026-12-19/night.log#L1) → [08:36](runs/2026-12-19/night.log#L3071) | [00:16](runs/2026-12-21-vue/night.log#L1) → [08:31](runs/2026-12-21-vue/night.log#L2163) |
| Source files hunted | [69][hono] | [38][vue] |
| Bugs planted | [1,030][h-report] | [566][v-report] |
| Caught by existing tests | [855][h-report] | [378][v-report] |
| Missed by existing tests | [175][h-report] | [188][v-report] |
| Tests proven that night | [170][h-report] | [177][v-report] |
| Tests published | [165 in 60 files][h-pr] | [160 in 30 files][v-pr] |
| Morning pull request | [hono #6][h-pr] | [Vue #4][v-pr] |

These are **planted mutations**, not defects found in either framework. Vue ran [unit tests, excluding browser, end-to-end and one spec file](runs/2026-12-21-vue/pull-request.md#what-went-wrong). Elapsed time includes failed attempts. The clocks above hide seconds.

[Five hono proofs stayed local][h-report]. Vue’s [177 proofs = 160 published + 17 withdrawn][v-report]. Published tests can close gaps carried over from earlier runs. [Recount the nights](runs/README.md#recount-both-nights) or inspect individual attempts for [hono](runs/2026-12-19/gaps.json) and [Vue](runs/2026-12-21-vue/gaps.json).

## Architecture

```mermaid
flowchart LR
  S[SonarQube measures] --> R[Ranked files] --> Q[Omega shift]
  Q --> B[Breaker] & F[Referee] & W[Writer] & H[Reporter]
  B --> T[Tirion]
  W --> T
  T --> C[Disposable target copy]
  F -->|runs tests| C
  C -->|proven tests| P[One pull request]
  P --> G{SonarQube gate}
  G -->|rejection| W
  G -->|result| H
  F -->|proofs| H
  H --> M[Morning report in PR]
```

## How Tirion and SonarQube are used

| What it does | Where in the code | Proof |
|---|---|---|
| Tirion supplies Breaker’s mutations and Writer’s test edits. | [Provider](src/brains/tirion.ts) · [Breaker](src/agents/breaker.ts) · [Writer](src/agents/writer.ts) | [Mutation handoff](runs/2026-12-21-vue/night.log#L19-L23) · [Draft and proof](runs/2026-12-21-vue/night.log#L43-L46) |
| Tirion wrote all of Nightproof’s code. | [Source](src) · [Tests](test) | [Build history, models and recorded times](docs/BUILT-WITH-TIRION.md) |
| SonarQube supplies the measures for file ranking. | [Scoring and sort](src/sonar/rank.ts#L10-L24) | [Saved risk order](runs/2026-12-19/rank.json) |
| SonarQube holds missed mutations as issues on the target’s `main`. | [Issue import](src/sonar/gap-report.ts) · [Selection](src/sonar/next-gap.ts) | [Main scan and work list](runs/2026-12-21-vue/night.log#L38-L44) |
| SonarQube checks each target PR revision and gates Nightproof’s own PRs. | [Publish guard](src/flows/publish.ts) · [CI](.github/workflows/check.yml#L22-L29) | [Vue replay][v-replay] · [Nightproof PR check](https://github.com/Maulik176/nightproof/pull/18#issuecomment-7904854552) |
| Findings changed our code: unreliable sorting and process lookup through `PATH`. | [Ranking](src/sonar/rank.ts) · [Scanner](src/sonar/scanner.ts) | [PR #5](https://github.com/Maulik176/nightproof/pull/5): [failed](https://github.com/Maulik176/nightproof/runs/155075238658) → [fix](https://github.com/Maulik176/nightproof/commit/8fa4ec5759c4c2844176e52bbd561b742c6231e0). [PR #17](https://github.com/Maulik176/nightproof/pull/17): [failed](https://github.com/Maulik176/nightproof/runs/156545619499) → [fix](https://github.com/Maulik176/nightproof/commit/813b525c0d86c06d0de901f23e3ceac3c5b3f977). |

## How Omega is used

| What it does | Where in the code | Proof |
|---|---|---|
| Four named agents hand off written results: Breaker, Referee, Writer and Reporter. | [Hunt](src/flows/hunt.ts) · [Close](src/flows/close.ts) | [Breaker → Referee → Reporter](runs/2026-12-21-vue/night.log#L20-L36) · [Writer → Referee → Reporter](runs/2026-12-21-vue/night.log#L86-L89) |
| Saves queue progress and resumes interrupted work without repeating finished jobs. | [Queue](src/shift.ts#L57-L72) · [Recovery assertions](scripts/plug-test.ts#L95-L118) | [`--kills 100`: 108 interruptions, five jobs completed once each](runs/plug-test-100.log) |
| Breaker remembers past attempts. Writer remembers why drafts were rejected. | [Memory](src/memory.ts) · [Feedback](src/flows/close.ts#L51-L67) | [Reopen and recall tests](test/memory.test.ts#L34-L65) · [Rejected draft and retry](runs/2026-12-21-vue/night.log#L86-L89) |
| Nightproof records queue steps and handoffs in readable local time. | [Logger](src/log.ts) | [A complete test-to-PR sequence](runs/2026-12-21-vue/night.log#L43-L59) |

## For the judges

| Requirement | Check it |
|---|---|
| 6+ hours unattended | [Two shifts, timestamps and heartbeat journals](runs/README.md) |
| Pull the plug | [Interruption harness](scripts/plug-test.ts) · [Result](runs/plug-test-100.log) |
| Tirion as the main development tool | [Merged PRs and session records](docs/BUILT-WITH-TIRION.md) |
| Unchanged SonarQube gate passing on `main` | [Passing main scan](https://github.com/Maulik176/nightproof/runs/156617519590) · [CI waits for the gate](.github/workflows/check.yml#L24-L29) |
| Omega agents | [Handoffs](runs/2026-12-21-vue/night.log#L19-L46) |
| Morning report | [Read the handover](runs/2026-12-21-vue/pull-request.md) · [Inspect the full evidence](runs/2026-12-21-vue/report.md) |

## We found a bug in Tirion

During Night 2, disposable workspaces accumulated on the Mac. Our [incident estimate](runs/README.md#sandbox-incident) was roughly 675 crew jobs across runs and a sandbox profile of about 400 KB. Every shell command in the affected Writer sessions aborted in `serialize.c`. The Vue shift itself had completed 276 queue jobs before the [07:37 failure](runs/2026-12-21-vue/night.log#L1885-L1887).

The [handover records 56 sandbox failures](runs/2026-12-21-vue/pull-request.md#what-went-wrong). [PR #17](https://github.com/Maulik176/nightproof/pull/17) changed Nightproof to [remove the disposable Tirion workspace after each job](src/brains/tirion.ts#L252-L260) and sweep leftovers at startup.

## Run it every night

[Configure and check the target](docs/OPERATIONS.md#connect-a-project), then use the [launchd plist](docs/schedule/nightproof.plist) or [cron line](docs/schedule/nightproof.cron) on a team machine or self-hosted runner. [GitHub-hosted jobs stop at six hours](https://docs.github.com/en/actions/reference/limits).

```sh
node src/cli.ts start --until 06:30 --night "$(date +%Y-%m-%d)"
```
Watch a real night in a second window: `npm run watch -- --night "$(date +%Y-%m-%d)"`.

[Scheduling and recovery](docs/schedule/README.md) · [Configuration and individual commands](docs/OPERATIONS.md)

## Honest limits

- JavaScript and TypeScript with Vitest or Jest. The root runner must discover tests beside the source. Layouts confined to a test subfolder, such as axios, aren’t supported yet. Browser and end-to-end suites aren’t run.
- Use an awake macOS or Linux machine. Keep the laptop lid open. At [15% battery](src/power.ts#L63-L65) the shift pauses; plug in and reuse the original night name.
- A passing test proves detection of a specific mutation, not complete coverage. [Timeouts and skipped work](docs/OPERATIONS.md#inspect-individual-stages) affect the results.

## Which project is judged?

[**Nightproof**](https://sonarcloud.io/dashboard?id=Maulik176_nightproof) is the submission. It uses the unchanged built-in **Sonar way** gate. [nightproof-hono][h-pr] and [nightproof-vue][v-pr] are test-target copies. Their [stricter gate](docs/DESIGN.md#10-sonarqube) also rejects new issues.

## AI tools used

[Tirion](docs/BUILT-WITH-TIRION.md) wrote all the code with GPT-6.1 Sol, GPT-6.2 Astra and GPT-6.3 Astra. The overnight crew used [GPT-6.1 Terra](nightproof.config.json#L24-L25) as its everyday model. Claude (Anthropic) helped with planning, research and reviews.

<a id="demo-video"></a>
**Demo video: coming Dec 23.** Until then, [run the offline demo](docs/OPERATIONS.md#local-demo). After `npm ci`, it uses a local Git remote and stand-ins for Tirion, SonarQube and GitHub.

[hono]: runs/README.md#night-1-hono
[vue]: runs/README.md#night-2-vue
[h-report]: runs/2026-12-19/report.md
[v-report]: runs/2026-12-21-vue/pull-request.md#the-night
[v-replay]: runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay
[h-pr]: https://github.com/Maulik176/nightproof-hono/pull/6
[v-pr]: https://github.com/Maulik176/nightproof-vue/pull/4
