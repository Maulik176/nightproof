<div align="center">

<img src="docs/images/banner.png" width="100%" alt="Nightproof: it works the night shift, you sleep">

<a id="nightproof"></a>
<h1>Nightproof</h1>

<p>
<a href="https://sonarcloud.io/dashboard?id=Maulik176_nightproof"><img src="https://sonarcloud.io/api/project_badges/measure?project=Maulik176_nightproof&amp;metric=alert_status" alt="SonarCloud quality gate"></a>
<a href="https://sonarcloud.io/dashboard?id=Maulik176_nightproof"><img src="https://sonarcloud.io/api/project_badges/measure?project=Maulik176_nightproof&amp;metric=coverage" alt="SonarCloud coverage"></a>
<img src="https://img.shields.io/badge/Night_Shift-Best_level-1d4ed8?style=flat-square" alt="Night Shift | Best level">
<img src="https://img.shields.io/badge/built_with-Tirion-7e22ce?style=flat-square" alt="built with | Tirion">
<img src="https://img.shields.io/badge/agents-Omega-15803d?style=flat-square" alt="agents | Omega">
<a href="runs/README.md"><img src="https://img.shields.io/badge/unattended-8h_41m_%2B_8h_14m-4b5563?style=flat-square" alt="unattended | 8h 41m + 8h 14m"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4b5563?style=flat-square" alt="license | MIT"></a>
</p>

**[76% of developers and engineering managers in Sonar’s survey](https://www.sonarsource.com/blog/state-of-code-developer-survey-report-2027/) say they generate AI code faster than they can verify it.**

A green suite still leaves a question: if someone broke this line tomorrow, would a test notice?

[Demo video (coming Dec 23)](#demo-video) · [Run the demo](docs/OPERATIONS.md#local-demo) (`npm run demo`, no account, about 3 minutes) · [How it works](#the-idea-in-15-seconds) · [Two real nights](#two-unattended-nights) · [For the judges](#for-the-judges)

<img src="docs/images/live-screen-demo.gif" width="900" alt="Offline demo with the crew log on the left and npm run watch live screen on the right">

*Offline demo, sped up 8x: stand-ins for Tirion, SonarQube and GitHub; the live screen (npm run watch) on the right.*

**Built to the Best level: every code change comes from Tirion, and nothing merges until SonarQube's gate passes.**

</div>

<a id="the-idea-in-15-seconds"></a>
<h2 align="center">The idea in 15 seconds</h2>

1. **SonarQube points to risky files.** Nightproof ranks changed code, uncovered lines, complexity and security hotspots.
2. **Breaker plants plausible mistakes with Tirion.** For example, [use `slotScopeIds[0]` instead of `slotScopeIds[i]`](runs/2026-12-21-vue/pull-request.md#best-catches). Nested content can lose styles.
3. **Referee runs the project’s own tests.** For each miss, Writer uses Tirion to write a test. Referee makes it pass on the original code and fail with the bug. A model never decides the verdict.
4. **SonarQube gates one pull request.** Reporter turns the evidence into a [morning handover](runs/2026-12-21-vue/pull-request.md). You decide what to merge.

<a id="try-it-on-your-project"></a>
<h2 align="center">Try it on your project</h2>

**Requirements:** Node >=22.18, macOS or Linux, Tirion installed and signed in, a SonarQube Cloud project with `SONAR_TOKEN` in the environment, `gh` signed in, and a target using Vitest or Jest. Start with a clean, committed target checkout and its dependencies already installed.

From the Nightproof repository, run these four commands:

```sh
npm ci
node src/cli.ts init --target ../my-project --config ../settings/project.json
node src/cli.ts check --config ../settings/project.json
node src/cli.ts start --night team-night --until 06:30 --config ../settings/project.json
```

`init` writes the settings and runs the check. Adjust the generated file if needed, then rerun `check` before `start`. This is a settings excerpt, not a replacement for the complete generated file; keep its other required fields:

```json
{
  "target": {
    "folder": "../my-project",
    "repository": "your-owner/your-repository",
    "defaultBranch": "main",
    "sources": ["src"]
  },
  "tests": {
    "tool": "vitest",
    "related": "npx vitest related {file} --run",
    "full": "npx vitest run",
    "file": "npx vitest run {file}",
    "coverage": "npx vitest run --coverage"
  },
  "closingTime": "07:00",
  "sonarqube": {
    "projectKey": "your-project-key",
    "organisation": "your-organisation",
    "url": "https://sonarcloud.io"
  }
}
```

`target.folder` is relative to the settings file, so replace it with the path from `../settings/project.json` to your checkout. Keep the token in the environment, not in the JSON.

<div align="center">

| Setup reference | Source |
|---|---|
| Commands and supported settings | [Operations](docs/OPERATIONS.md#connect-a-project) |
| Settings shape and validation | [Configuration](src/config.ts) |

</div>

<a id="what-it-can-and-cannot-touch"></a>
<h2 align="center">What it can and cannot touch</h2>

Only generated test files can be published. Writer drafts them in a disposable copy; the publish guard refuses other file changes. The crew pushes one `nightproof/<night>` branch and opens or updates one PR for that night. It never merges the PR; you review and merge it.

Referee **does temporarily edit production source in disposable copies** to plant the bugs. Those mutations are not published, and Nightproof does not edit production files in your original checkout. A disposable copy is not a security boundary: Nightproof runs the target's own tests locally and links installed dependencies, so run it on a machine you trust with that repo.

<div align="center">

| Boundary | Code that enforces or implements it |
|---|---|
| Disposable copies and linked dependencies | [Copy lifecycle](src/copies.ts) |
| Writer's single-test-file draft check | [Draft collection](src/agents/writer.ts#L69-L89) |
| Test-only publication, one branch and one PR per night | [Publish guard and PR creation](src/flows/publish.ts) |
| Temporary source mutations and local tests | [Referee](src/agents/referee.ts) |
| Local execution of the target's commands | [Test runner](src/tests/vitest.ts) |

</div>

<a id="the-night-we-took-back-17-tests"></a>
<h2 align="center">The night we took back 17 tests</h2>

At [04:18](runs/2026-12-21-vue/night.log#L1007-L1014), SonarQube stopped publication. It [rejected a batch on the Vue PR](https://github.com/Maulik176/nightproof-vue/commit/5d6cbc1c8269142bfb32d89d195766c06e8d0580). It wanted parameterized tests: one shared test run with several sets of inputs. Referee needed a directly named test to prove each gap and refused Writer’s repair—the revised tests Writer drafted to satisfy SonarQube. Nightproof [withdrew 12 tests](https://github.com/Maulik176/nightproof-vue/commit/8c53ea0e57388f5f72969954701b72e66bac2693).

At [05:49](runs/2026-12-21-vue/night.log#L1375-L1382), SonarQube's gate [rejected another batch](https://github.com/Maulik176/nightproof-vue/commit/f3e0996ba287db5923216adc320e659da23e20c8). This time Writer’s repair **missed the very bug the test was meant to catch**. Referee refused it. The crew [withdrew five more](https://github.com/Maulik176/nightproof-vue/commit/13f3d9e5ca39779f919b3212db1331dc4b9c5364).

[Both re-scans passed](runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay). The gate stayed put. The tests came out.

<div align="center">

<table align="center">
<tr>
<td valign="top" width="50%">
<img src="docs/images/gate-rejected.png" width="440" alt="Vue PR evidence showing SonarQube rejecting the batch at 04:18">
<br><em>04:18, SonarQube's gate rejects a batch</em>
</td>
<td valign="top" width="50%">
<img src="docs/images/test-that-lied.png" width="440" alt="Writer drafts that passed on the original code but missed the planted bug and were rejected by Referee">
<br><em>Writer's drafts that missed the planted bug, rejected by Referee</em>
</td>
</tr>
</table>

</div>

<a id="two-unattended-nights"></a>
<h2 align="center">Two unattended nights</h2>

<div align="center">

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

</div>

<div align="center">

<img src="docs/images/morning-report.png" width="900" alt="The real Vue night's morning handover in nightproof-vue PR 4">

*[The real Vue night's handover, nightproof-vue PR 4][v-pr]*

</div>

These are **planted mutations**, not defects found in either framework. Vue ran [unit tests, excluding browser, end-to-end and one spec file](runs/2026-12-21-vue/pull-request.md#what-went-wrong). Elapsed time includes failed attempts. The clocks above hide seconds.

[Five hono proofs stayed local][h-report]. Vue’s [177 proofs = 160 published + 17 withdrawn][v-report]. Published tests can close gaps carried over from earlier runs. [Recount the nights](runs/README.md#recount-both-nights). Inspect individual attempts for [hono](runs/2026-12-19/gaps.json). Inspect individual attempts for [Vue](runs/2026-12-21-vue/gaps.json).

<a id="cost-and-time"></a>
<h2 align="center">Cost and time</h2>

These are measured run totals, not estimates for your project. Job starts include retries; completed jobs count `job.done` events, not tests or model calls. Elapsed shift time includes failed attempts.

<div align="center">

| Recorded run | Files hunted | Elapsed shift | Job starts | Completed jobs |
|---|---:|---:|---:|---:|
| hono, Dec 19–20 | 69 | 8 h 41 min | 407 | 372 |
| Vue, Dec 21 | 38 | 8 h 14 min | 344 | 286 |

</div>

<div align="center">

| Evidence | Source |
|---|---|
| Files and elapsed shifts | [Run accounting](runs/README.md) |
| hono job events | [Full journal](runs/2026-12-19/log.jsonl) |
| Vue job events | [Full journal](runs/2026-12-21-vue/log.jsonl) |

</div>

Tirion usage counts against your own model plan. There is no guessed price here; the archived runs do not establish what another project's night will cost.

<a id="architecture"></a>
<h2 align="center">Architecture</h2>

```mermaid
flowchart LR
  S[SonarQube measures] --> R[Ranked files] --> Q[Omega shift]
  Q --> B["Breaker (Omega)"] & F["Referee (Omega)"] & W["Writer (Omega)"] & H["Reporter (Omega)"]
  B --> T[Tirion]
  W --> T
  T --> C[Disposable copy]
  F -->|runs tests| C
  C -->|proven tests| P[One pull request]
  P --> G{SonarQube gate}
  G -->|rejection| W
  G -->|result| H
  F -->|proofs| H
  H --> M[Morning report]
  classDef sonar fill:#dbeafe,stroke:#1d4ed8,color:#172554
  classDef tirion fill:#f3e8ff,stroke:#7e22ce,color:#3b0764
  classDef omega fill:#dcfce7,stroke:#15803d,color:#14532d
  classDef neutral fill:#f3f4f6,stroke:#4b5563,color:#111827
  class S,G sonar
  class T tirion
  class Q,B,F,W,H omega
  class R,C,P,M neutral
```

*Blue: SonarQube · Purple: Tirion · Green: Omega shift and agents · Grey: outputs and disposable copy.*

<a id="how-tirion-and-sonarqube-are-used"></a>
<h2 align="center">How Tirion and SonarQube are used</h2>

<div align="center">

| What it does | Where in the code | Proof |
|---|---|---|
| Tirion supplies Breaker’s mutations and Writer’s test edits. | [Provider](src/brains/tirion.ts) · [Breaker](src/agents/breaker.ts) · [Writer](src/agents/writer.ts) | [Mutation handoff](runs/2026-12-21-vue/night.log#L19-L23) · [Draft and proof](runs/2026-12-21-vue/night.log#L43-L46) |
| Tirion wrote all of Nightproof’s code. | [Source](src) · [Tests](test) | [Build history, models and recorded times](docs/BUILT-WITH-TIRION.md) |
| SonarQube supplies the measures for file ranking. | [Scoring and sort](src/sonar/rank.ts#L10-L24) | [Saved risk order](runs/2026-12-19/rank.json) |
| SonarQube holds missed mutations as issues on the target’s `main`. | [Issue import](src/sonar/gap-report.ts) · [Selection](src/sonar/next-gap.ts) | [Main scan and work list](runs/2026-12-21-vue/night.log#L38-L44) |
| SonarQube checks each target PR revision and gates Nightproof’s own PRs. | [Publish guard](src/flows/publish.ts) · [CI](.github/workflows/check.yml#L22-L29) | [Vue replay][v-replay] · [Nightproof PR check](https://github.com/Maulik176/nightproof/pull/18#issuecomment-7904854552) |
| Findings changed our code: unreliable sorting and process lookup through `PATH`. | [Ranking](src/sonar/rank.ts) · [Scanner](src/sonar/scanner.ts) | [PR #5](https://github.com/Maulik176/nightproof/pull/5): [failed](https://github.com/Maulik176/nightproof/runs/155075238658) → [fix](https://github.com/Maulik176/nightproof/commit/8fa4ec5759c4c2844176e52bbd561b742c6231e0). [PR #17](https://github.com/Maulik176/nightproof/pull/17): [failed](https://github.com/Maulik176/nightproof/runs/156545619499) → [fix](https://github.com/Maulik176/nightproof/commit/813b525c0d86c06d0de901f23e3ceac3c5b3f977). |

</div>

<div align="center">

<img src="docs/images/sonar-gaps.png" width="800" alt="SonarQube showing hono's 178 open gaps as issues on main">

*SonarQube holds hono's 178 open gaps as issues on main*

</div>

<a id="how-omega-is-used"></a>
<h2 align="center">How Omega is used</h2>

<div align="center">

| What it does | Where in the code | Proof |
|---|---|---|
| Four named agents hand off written results: Breaker, Referee, Writer and Reporter. | [Hunt](src/flows/hunt.ts) · [Close](src/flows/close.ts) | [Breaker → Referee → Reporter](runs/2026-12-21-vue/night.log#L20-L36) · [Writer → Referee → Reporter](runs/2026-12-21-vue/night.log#L86-L89) |
| Saves queue progress and resumes interrupted work without repeating finished jobs. | [Queue](src/shift.ts#L57-L72) · [Recovery assertions](scripts/plug-test.ts#L95-L118) | [`--kills 100`: 108 interruptions, five jobs completed once each](runs/plug-test-100.log) |
| Breaker remembers past attempts. Writer remembers why drafts were rejected. | [Memory](src/memory.ts) · [Feedback](src/flows/close.ts#L51-L67) | [Reopen and recall tests](test/memory.test.ts#L34-L65) · [Rejected draft and retry](runs/2026-12-21-vue/night.log#L86-L89) |
| Nightproof records queue steps and handoffs in readable local time. | [Logger](src/log.ts) | [A complete test-to-PR sequence](runs/2026-12-21-vue/night.log#L43-L59) |

</div>

The table links Breaker’s earlier handoff. This consecutive excerpt shows Writer → Referee → Writer → Referee → Reporter, including a rejected draft and retry:

```text
00:32  system  Finished list for packages/compiler-sfc/src/compileScript.ts.
00:32  system  Starting close for packages/compiler-sfc/src/compileScript.ts.
00:33  writer  writer to referee for packages/compiler-sfc/src/compileScript.ts: test: Added one test comparing generated CSS variable names for a prefixed scope ID. The requested Vitest command passed.
00:33  referee  referee to writer for packages/compiler-sfc/src/compileScript.ts: REJECTED: Type check failed in the new test file
00:34  writer  writer to referee for packages/compiler-sfc/src/compileScript.ts: test: Added a test comparing generated script and style CSS variable names for a prefixed scope ID. The specified Vitest command passed. The earlier refutation is addressed: the compileStyle options include the required filename, though the permitted check does not separately type-check the test.
00:34  referee  referee to reporter for packages/compiler-sfc/src/compileScript.ts: CLOSED: Added a test comparing generated script and style CSS variable names for a prefixed scope ID. The specified Vitest command passed. The earlier refutation is addressed: the compileStyle options include the required filename, though the permitted check does not separately type-check the test.
00:34  system  Finished close for packages/compiler-sfc/src/compileScript.ts.
00:34  system  Starting close for packages/compiler-sfc/src/compileScript.ts.
```

<div align="center">

| Verbatim excerpt | Source |
|---|---|
| Vue handoffs, lines 84–91 | [Archived night log](runs/2026-12-21-vue/night.log#L84-L91) |

</div>

<a id="for-the-judges"></a>
<h2 align="center">For the judges</h2>

<div align="center">

| Requirement | Check it |
|---|---|
| 6+ hours unattended | [Two shifts, timestamps and heartbeat journals](runs/README.md) |
| Pull the plug | [Interruption harness](scripts/plug-test.ts) · [Result](runs/plug-test-100.log) |
| Tirion as the main development tool | [Merged PRs and session records](docs/BUILT-WITH-TIRION.md) |
| Unchanged SonarQube gate passing on `main` | [Passing main scan](https://github.com/Maulik176/nightproof/runs/156617519590) · [CI waits for the gate](.github/workflows/check.yml#L24-L29) |
| Omega agents | [Handoffs](runs/2026-12-21-vue/night.log#L19-L46) |
| Morning report | [Read the handover](runs/2026-12-21-vue/pull-request.md) · [Inspect the full evidence](runs/2026-12-21-vue/report.md) |

</div>

<div align="center">

<img src="docs/images/plug-pull-resume.gif" width="800" alt="Real hono run interrupted by closing the shift window at 19:51, then resumed with two jobs already finished">

<table align="center">
<tr><td><em><a href="runs/README.md">Real hono run, Dec 20</a>: the shift's window is closed mid-job at 19:51; the same command resumes it: 'Resumed with 2 jobs already finished.' · 100 hard kills: <a href="runs/plug-test-100.log">runs/plug-test-100.log</a></em></td></tr>
</table>

</div>

<a id="we-found-a-bug-in-tirion"></a>
<h2 align="center">We found a bug in Tirion</h2>

During Night 2, disposable workspaces accumulated on the Mac. Our [incident estimate](runs/README.md#sandbox-incident) was roughly 675 crew jobs across runs and a sandbox profile of about 400 KB. Every shell command in the affected Writer sessions aborted in `serialize.c`. The Vue shift itself had completed 276 queue jobs. Then came the [07:37 failure](runs/2026-12-21-vue/night.log#L1885-L1887).

The [handover records 56 sandbox failures](runs/2026-12-21-vue/pull-request.md#what-went-wrong). [PR #17](https://github.com/Maulik176/nightproof/pull/17) changed Nightproof’s cleanup. The change was to [remove the disposable Tirion workspace after each job](src/brains/tirion.ts#L252-L260) and sweep leftovers at startup.

<a id="run-it-every-night"></a>
<h2 align="center">Run it every night</h2>

[Configure and check the target](docs/OPERATIONS.md#connect-a-project). Use the [launchd plist](docs/schedule/nightproof.plist) on a macOS team machine or self-hosted runner. Or use the [cron line](docs/schedule/nightproof.cron). [GitHub-hosted jobs stop at six hours](https://docs.github.com/en/actions/reference/limits).

```sh
node src/cli.ts start --until 06:30 --night "$(date +%Y-%m-%d)"
```
Watch a real night in a second window: `npm run watch -- --night "$(date +%Y-%m-%d)"`.

[Scheduling and recovery](docs/schedule/README.md). [Configuration and individual commands](docs/OPERATIONS.md).

<a id="honest-limits"></a>
<h2 align="center">Honest limits</h2>

- JavaScript and TypeScript with Vitest or Jest. The root runner must discover tests beside the source. Layouts confined to a test subfolder, such as axios, aren’t supported yet. Browser and end-to-end suites aren’t run.
- Use an awake macOS or Linux machine. Keep the laptop lid open. At [15% battery](src/power.ts#L63-L65) the shift pauses; plug in and reuse the original night name.
- A passing test proves detection of a specific mutation, not complete coverage. [Timeouts and skipped work](docs/OPERATIONS.md#inspect-individual-stages) affect the results.

<a id="which-project-is-judged"></a>
<h2 align="center">Which project is judged?</h2>

[**Nightproof**](https://sonarcloud.io/dashboard?id=Maulik176_nightproof) is the submission. It uses the unchanged built-in **Sonar way** gate. [nightproof-hono][h-pr] is a test-target copy. So is [nightproof-vue][v-pr]. Their [stricter gate](docs/DESIGN.md#10-sonarqube) also rejects new issues.

<div align="center">

<img src="docs/images/nightproof-gate.png" width="900" alt="Nightproof's own main analysis showing the Sonar way quality gate passed">

*Nightproof's own main: Sonar way gate passed*

</div>

<a id="ai-tools-used"></a>
<h2 align="center">AI tools used</h2>

[Tirion](docs/BUILT-WITH-TIRION.md) wrote all the code with GPT-6.1 Sol, GPT-6.2 Astra and GPT-6.3 Astra. The overnight crew used [GPT-6.1 Terra](nightproof.config.json#L24-L25) as its everyday model. Claude (Anthropic) helped with planning, research and reviews. Claude designed the README banner from the real run numbers.

<a id="demo-video"></a>
**Demo video: coming Dec 23.** Until then, [run the offline demo](docs/OPERATIONS.md#local-demo). After `npm ci`, it uses a local Git remote and stand-ins for Tirion, SonarQube and GitHub.

[hono]: runs/README.md#night-1-hono
[vue]: runs/README.md#night-2-vue
[h-report]: runs/2026-12-19/report.md
[v-report]: runs/2026-12-21-vue/pull-request.md#the-night
[v-replay]: runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay
[h-pr]: https://github.com/Maulik176/nightproof-hono/pull/6
[v-pr]: https://github.com/Maulik176/nightproof-vue/pull/4
