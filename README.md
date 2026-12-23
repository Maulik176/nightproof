<div align="center">

<img src="docs/images/banner.png" width="100%" alt="Nightproof: Green isn't proof. Nightproof is.">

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

**For JavaScript and TypeScript teams.** Nightproof plants realistic bugs in a throwaway copy of your code overnight, finds the ones your tests miss, and opens one pull request of tests that catch them.

It needs [Tirion](https://github.com/tirioncode/tirion) (Sonar's coding agent), SonarQube Cloud and GitHub. [Omega](https://github.com/future-agi/omega), Future AGI's agent framework, comes with it and keeps the four agents working all night.

Built for [**Night Shift**](https://www.wemakedevs.org/hackathons/nightshift), the [WeMakeDevs](https://www.wemakedevs.org) hackathon with [Sonar](https://www.sonarsource.com) and [Future AGI](https://github.com/future-agi/omega)

**On two real nights, 363 of 1,596 planted bugs got past hono's tests and Vue's unit tests.<br>The crew published 325 new tests, each proven to fail on the bug it was written for.<br>[On those same 1,596 bugs](runs/README.md#before-and-after), the tests caught 77.3% before and 96.7% after.** Vue's new tests are still in an open pull request.<br>We [planted all 325 bugs again](runs/README.md#replay-of-every-published-test) outside Nightproof: 325 of 325 were caught.

**When SonarQube says no, the crew fixes it.** On Dec 23 its gate [rejected a test file](https://github.com/Maulik176/nightproof-vue/runs/158436410267) at 14:12.<br>Tirion repaired it, all 20 tests in the file were proven again, and [the gate passed](https://github.com/Maulik176/nightproof-vue/runs/158446516986) at 14:28. [See the repair](#a-rejection-repaired-in-16-minutes).

**[Watch the demo video](https://www.youtube.com/watch?v=BlYrglqr800) (2:57)** · [Run the demo](docs/OPERATIONS.md#local-demo) (`npm run demo`, no account, about 3 minutes) · [The problem](#the-problem) · [How it uses Tirion, SonarQube and Omega](#built-on-tirion-sonarqube-and-omega) · [Two real nights](#two-unattended-nights) · [For the judges, by scorecard](#for-the-judges)

<img src="docs/images/live-screen-demo.gif" width="900" alt="Offline demo with the crew log on the left and npm run watch live screen on the right">

*Offline demo (no Tirion, SonarQube or GitHub account needed), sped up 8x: stand-ins for Tirion, SonarQube and GitHub; the live screen (npm run watch) on the right.*

</div>

Try the same demo yourself. It needs only Git and Node 22.18 or newer:

```sh
git clone https://github.com/Maulik176/nightproof && cd nightproof && npm ci && npm run demo
```

<h2 align="center">The problem</h2>

**Teams merge AI-written code faster than they can check it, and a green test run doesn't tell them what the tests would miss.**

- [In Sonar's latest survey](https://www.sonarsource.com/blog/state-of-code-developer-survey-report-2027/), 76% of developers and engineering managers say they generate AI code faster than they can verify it. The share who always check it before committing fell from 48% to 39%.
- Coverage shows which lines ran, not whether a test would notice if one broke. hono's code has [about 97% coverage](https://sonarcloud.io/component_measures?id=Maulik176_nightproof-hono&metric=coverage). In a throwaway copy, the crew changed its login check to accept [passwords with extra spaces around them](runs/2026-12-19/gaps.json#L63-L70). hono's own tests for that file still passed.
- Finding those gaps by hand means breaking the code one line at a time and rerunning the tests. It's useful, slow and dull, so it rarely gets done.

**Nightproof does that chore overnight.** In the morning you have one pull request with the missing tests, and a report that says what went wrong, not only what worked.

<h2 align="center">The idea in 15 seconds</h2>

1. **SonarQube points to risky files.** Nightproof ranks changed code, uncovered lines, complexity and security hotspots.
2. **Breaker plants plausible mistakes with Tirion.** For example, [use `slotScopeIds[0]` instead of `slotScopeIds[i]`](runs/2026-12-21-vue/pull-request.md#best-catches). Nested content can lose styles.
3. **Referee runs the project’s own tests.** For each miss, Writer uses Tirion to write a test. Referee makes it pass on the original code and fail with the bug. A model never decides the verdict.
4. **SonarQube gates one pull request.** Reporter turns the evidence into a [morning handover](runs/2026-12-21-vue/pull-request.md). You decide what to merge.

<h2 align="center">Built on Tirion, SonarQube and Omega</h2>

**Built to the Best level: every code change the crew makes at night comes from Tirion, and nothing merges until SonarQube's gate passes.** Each tool has its own job, and the crew stops working without any one of them.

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

<h3 align="center">SonarQube decides what to work on, and what gets through</h3>

<div align="center">

| What it does | Where in the code | Proof |
|---|---|---|
| SonarQube supplies the measures for file ranking. | [Scoring and sort](src/sonar/rank.ts#L10-L24) | [Saved risk order](runs/2026-12-19/rank.json) |
| SonarQube holds missed mutations as issues on the target’s `main`. | [Issue import](src/sonar/gap-report.ts) · [Selection](src/sonar/next-gap.ts) | [Main scan and work list](runs/2026-12-21-vue/night.log#L38-L44) |
| SonarQube checks each target PR revision and gates Nightproof’s own PRs. | [Publish guard](src/flows/publish.ts) · [CI](.github/workflows/check.yml#L22-L29) | [Vue replay][v-replay] · [Nightproof PR check](https://github.com/Maulik176/nightproof/pull/18#issuecomment-7904854552) |
| SonarQube's reasons become lessons. Nightproof saves each rejected rule with SonarQube's own explanation, and Writer gets up to five before every test, in any file, on any later night. | [Learning](src/flows/learn.ts#L70-L97) · [Rule explanations](src/sonar/findings.ts#L36-L47) | [17 rejected, then 17 passed](#two-days-later-all-17-passed) |
| SonarQube can send a test file back three times. Each repair must satisfy both Referee and the gate, or the tests are withdrawn. | [Repairs](src/flows/publish.ts#L189-L200) | [The plug test's code](scripts/plug-test.ts#L104-L118) kills it mid-repair and checks that it resumes. · [A real rejection, repaired and passed](#a-rejection-repaired-in-16-minutes) |
| It stopped our own code too. Seven of Nightproof's pull requests failed the gate, and Tirion fixed every one. | [Ranking](src/sonar/rank.ts) · [Scanner](src/sonar/scanner.ts) · [Findings](src/sonar/findings.ts) | [All seven](docs/BUILT-WITH-TIRION.md): #5, #7, #8, #10, #16, #17 and #29. For example, [PR #5](https://github.com/Maulik176/nightproof/pull/5): [failed](https://github.com/Maulik176/nightproof/runs/155075238658) → [fix](https://github.com/Maulik176/nightproof/commit/8fa4ec5759c4c2844176e52bbd561b742c6231e0). [PR #17](https://github.com/Maulik176/nightproof/pull/17): [failed](https://github.com/Maulik176/nightproof/runs/156545619499) → [fix](https://github.com/Maulik176/nightproof/commit/813b525c0d86c06d0de901f23e3ceac3c5b3f977). [PR #29](https://github.com/Maulik176/nightproof/pull/29): [failed](https://github.com/Maulik176/nightproof/runs/158286970165) → [fix](https://github.com/Maulik176/nightproof/commit/9a0bb9e). |

</div>

<div align="center">

<img src="docs/images/sonar-gaps.png" width="800" alt="SonarQube showing hono's 178 open gaps as issues on main">

*SonarQube holds hono's 178 open gaps as issues on main*

</div>

<h3 align="center">Tirion writes every code change</h3>

<div align="center">

| What it does | Where in the code | Proof |
|---|---|---|
| Tirion supplies Breaker’s mutations and Writer’s test edits. | [Provider](src/brains/tirion.ts) · [Breaker](src/agents/breaker.ts) · [Writer](src/agents/writer.ts) | [Breaker's Tirion session](runs/2026-12-21-vue/log.jsonl#L22) and [its bugs](runs/2026-12-21-vue/night.log#L19-L23) · [Writer's Tirion session](runs/2026-12-21-vue/log.jsonl#L72) and [its proven test](runs/2026-12-21-vue/night.log#L43-L46) |
| Tirion wrote Nightproof’s code. | [Source](src) · [Tests](test) | [Build history, with the pull requests that have no session record marked](docs/BUILT-WITH-TIRION.md) |

</div>

<h3 align="center">Omega runs the crew all night</h3>

<div align="center">

| What it does | Where in the code | Proof |
|---|---|---|
| Four named agents hand off written results: Breaker, Referee, Writer and Reporter. | [Hunt](src/flows/hunt.ts) · [Close](src/flows/close.ts) | [Breaker → Referee → Reporter](runs/2026-12-21-vue/night.log#L20-L36) · [Writer → Referee → Reporter](runs/2026-12-21-vue/night.log#L86-L89) |
| Saves queue progress and resumes interrupted work without repeating finished jobs. | [Saved queue](src/shift.ts#L60-L62) · [Choosing the next unfinished job](src/shift.ts#L128-L167) · [Recovery assertions](scripts/plug-test.ts#L102-L110) | [Real run, stopped mid-job and resumed](runs/2026-12-20-plug-pull/night.log#L203-L206) · [`--kills 100`: 108 interruptions, five jobs completed once each](runs/plug-test-100.log) |
| Breaker remembers past attempts. Writer remembers why Referee and SonarQube rejected its tests. | [Memory](src/memory.ts) · [Feedback](src/flows/close.ts#L51-L69) | [Reopen and recall tests](test/memory.test.ts#L34-L65) · [Writer recalls an earlier rejection](runs/2026-12-21-vue/log.jsonl#L162) |
| Nightproof records queue steps and handoffs in readable local time. | [Logger](src/log.ts) | [A complete test-to-PR sequence](runs/2026-12-21-vue/night.log#L43-L59) |

</div>

<details>
<summary>See a real handoff: Referee rejects a test, Writer fixes it (Vue night, 00:32 to 00:34)</summary>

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

[Archived night log, lines 84–91](runs/2026-12-21-vue/night.log#L84-L91)

</details>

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
| Planted bugs caught, [before → after](runs/README.md#before-and-after) | **83.0% → 98.7%** | **66.8% → 92.9%** |
| Morning pull request | [hono #6][h-pr] | [Vue #4][v-pr] |

</div>

<div align="center">

<img src="docs/images/morning-report.png" width="900" alt="The Vue night's morning handover in nightproof-vue PR 4">

*[The Vue night's handover, nightproof-vue PR 4][v-pr]. Rebuilt from that night's saved log at 13:08 the same day, after we improved the report. [The original from 08:31](runs/2026-12-21-vue/pull-request-0831.md) is here too.*

</div>

These are **planted mutations**, not defects found in either framework. Vue ran [unit tests, excluding browser, end-to-end and one spec file](runs/2026-12-21-vue/pull-request.md#what-went-wrong). Elapsed time includes failed attempts. The clocks above hide seconds.

[Five hono proofs stayed local][h-report]. Vue’s [177 proofs = 160 published + 17 withdrawn][v-report]. Published tests can close gaps carried over from earlier runs. [Recount the nights](runs/README.md#recount-both-nights). Inspect individual attempts for [hono](runs/2026-12-19/gaps.json). Inspect individual attempts for [Vue](runs/2026-12-21-vue/gaps.json).

<h2 align="center">The night we took back 17 tests</h2>

At [04:18](runs/2026-12-21-vue/night.log#L1007-L1014), SonarQube stopped publication. It [rejected a batch on the Vue PR](https://github.com/Maulik176/nightproof-vue/commit/5d6cbc1c8269142bfb32d89d195766c06e8d0580). It wanted parameterized tests: one shared test run with several sets of inputs. Referee needed a directly named test to prove each gap and refused Writer’s repair—the revised tests Writer drafted to satisfy SonarQube. Nightproof [withdrew 12 tests](https://github.com/Maulik176/nightproof-vue/commit/8c53ea0e57388f5f72969954701b72e66bac2693).

At [05:49](runs/2026-12-21-vue/night.log#L1375-L1382), SonarQube's gate [rejected another batch](https://github.com/Maulik176/nightproof-vue/commit/f3e0996ba287db5923216adc320e659da23e20c8). This time Writer’s repair **missed the very bug the test was meant to catch**. Referee refused it. The crew [withdrew five more](https://github.com/Maulik176/nightproof-vue/commit/13f3d9e5ca39779f919b3212db1331dc4b9c5364).

[Both re-scans passed](runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay). The gate stayed put. The tests came out.

<h3 align="center">Two days later, all 17 passed</h3>

The 17 gaps stayed on the work list. We then changed what a rejection does: Nightproof now saves the rule SonarQube applied and its explanation, and gives them to Writer before every test. On Dec 23 we ran the crew again on the files with unfinished gaps.

<div align="center">

| File | Dec 21: SonarQube's gate | Dec 23: SonarQube's gate |
|---|---|---|
| `babelUtils.ts` | **Rejected**, [12 tests withdrawn](https://github.com/Maulik176/nightproof-vue/commit/8c53ea0e57388f5f72969954701b72e66bac2693). It wanted one parameterized test (`S5976`). | [**Passed first time**](https://github.com/Maulik176/nightproof-vue/runs/158372788423): [13 tests](https://github.com/Maulik176/nightproof-vue/commit/6ce682be46c2fe6323844bb6b16a5146ebc2c129), covering the same 12 gaps and 1 new one |
| `rendererTemplateRef.ts` | **Rejected**, [5 tests withdrawn](https://github.com/Maulik176/nightproof-vue/commit/13f3d9e5ca39779f919b3212db1331dc4b9c5364). It wanted more specific assertions (`S5906`). | [**Passed first time**](https://github.com/Maulik176/nightproof-vue/runs/158380946870): [6 tests](https://github.com/Maulik176/nightproof-vue/commit/30e1cd1a6902cf6ce9e82c52db4546afdcdba3f0), covering the same 5 gaps and 1 new one |

</div>

**What this doesn't prove.** We can't say the lessons alone did it, because two other things changed. The crew's everyday model was different (GPT-6.1 Terra on Dec 21, Claude Sonnet 5.5 on Dec 23). And that morning we added [a rule to Writer's prompt](src/agents/writer.ts#L71-L79): move shared steps into a helper function. The new tests are still separate, not the parameterized test SonarQube asked for, because Referee needs one named test per bug. This was a daytime run on four files we picked with `--files`, not a third night. All of its tests are in [nightproof-vue PR 5](https://github.com/Maulik176/nightproof-vue/pull/5).

<h3 align="center">A rejection, repaired in 16 minutes</h3>

Later in the same Dec 23 run, SonarQube rejected `babelUtils.nightproof.test.ts` again, for the same rule. This time the crew repaired it, with nobody touching the agents.

<div align="center">

| Time (IST) | What happened |
|---|---|
| 14:12 | [The gate failed](https://github.com/Maulik176/nightproof-vue/runs/158436410267): "Replace these 3 tests with a single Parameterized one." |
| 14:12 | Writer got that finding and [started repair 1 of 3](runs/2026-12-23-vue/night.log#L783-L788) with Tirion. |
| 14:24 | Referee had proven all 20 tests in the file again. One run of Vue's whole test suite failed, so the crew scheduled another try. |
| 14:27 | The whole suite passed, and the crew [pushed the repair](https://github.com/Maulik176/nightproof-vue/compare/4fae305baff2eaf0ad6e09463c0207de4b830719...d33556d673a8219284313bb546b4ac639a38864a): the repeated steps moved into one helper function. No test was removed. |
| 14:28 | [The gate passed](https://github.com/Maulik176/nightproof-vue/runs/158446516986), and [the crew moved on](runs/2026-12-23-vue/night.log#L804-L805). |

</div>

So a lesson doesn't stop every repeat. The gate caught this one, and the repair fixed it.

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

<h2 align="center">Pull the plug</h2>

Close the window in the middle of a job, run the same command, and the crew carries on. No finished job was repeated: [here is the log](runs/2026-12-20-plug-pull/night.log#L203-L206).

A hard kill works too. On Dec 23 we stopped a run twice with `kill -9`. It [resumed with 20 jobs already finished](runs/2026-12-23-vue/night.log#L338-L339), and [none of its 86 finished jobs ran twice](runs/README.md#daytime-run-dec-23).

<div align="center">

<img src="docs/images/plug-pull-resume.gif" width="800" alt="Real hono run interrupted by closing the shift window at 19:51, then resumed with two jobs already finished">

<table align="center">
<tr><td><em><a href="runs/README.md#plug-pull-on-a-real-run">Real hono run, Dec 20</a>: the shift's window is closed mid-job at 19:51; the same command resumes it: 'Resumed with 2 jobs already finished.' · 108 automated interruptions, a mix of hard kills, closed windows and Ctrl+C: <a href="runs/plug-test-100.log">runs/plug-test-100.log</a></em></td></tr>
</table>

</div>

<h2 align="center">For the judges</h2>

<div align="center">

| What you score | Open this |
|---|---|
| **Tirion and SonarQube**, 25 | [Seven of our pull requests failed the gate, and Tirion fixed each one](docs/BUILT-WITH-TIRION.md) · [All 30 Tirion build sessions](docs/TIRION-SESSIONS.md) · [The unchanged gate passing on `main`](https://github.com/Maulik176/nightproof/runs/158337919732) · [CI waits for it](.github/workflows/check.yml#L24-L29) |
| **Omega**, 25 | [Agents handing off work](runs/2026-12-21-vue/night.log#L19-L46) · [Two unattended shifts of over 8 hours](runs/README.md) · [A real run killed twice with `kill -9`, no finished job repeated](runs/README.md#daytime-run-dec-23) · [108 automated interruptions](runs/plug-test-100.log) and [their code](scripts/plug-test.ts) |
| **The two together**, 20 | [A real rejection, repaired by Tirion and passed](#a-rejection-repaired-in-16-minutes) · [The night the crew took back 17 tests](#the-night-we-took-back-17-tests) · GitHub blocks a merge until SonarQube passes, on [hono](https://api.github.com/repos/Maulik176/nightproof-hono/rules/branches/main) and [Vue](https://api.github.com/repos/Maulik176/nightproof-vue/rules/branches/main) |
| **A team would leave it running**, 20 | [Before and after on the same bugs](runs/README.md#before-and-after) · [All 325 tests checked again](runs/README.md#replay-of-every-published-test) · [What it can and cannot touch](#what-it-can-and-cannot-touch) |
| **Demo video**, 10 | [Watch it on YouTube (2:57)](https://www.youtube.com/watch?v=BlYrglqr800) |
| **Morning report**, bonus | [Read the handover](runs/2026-12-21-vue/pull-request.md) · [The original from 08:31](runs/2026-12-21-vue/pull-request-0831.md) · [The full evidence](runs/2026-12-21-vue/report.md) |

</div>

**Which project is judged?** [**Nightproof**](https://sonarcloud.io/dashboard?id=Maulik176_nightproof) is the submission. It uses the unchanged built-in **Sonar way** gate. [nightproof-hono][h-pr] is a test-target copy. So is [nightproof-vue][v-pr]. Their [stricter gate](docs/DESIGN.md#10-sonarqube) also rejects new issues.

<div align="center">

<img src="docs/images/nightproof-gate.png" width="900" alt="Nightproof's own main analysis showing the Sonar way quality gate passed">

*Nightproof's own main: Sonar way gate passed*

</div>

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

<h2 align="center">What it can and cannot touch</h2>

Only generated test files can be published. Writer drafts them in a disposable copy; the publish guard refuses other file changes. The crew pushes one `nightproof/<night>` branch and opens or updates one PR for that night. It never merges the PR; you review and merge it.

Referee **does temporarily edit production source in disposable copies** to plant the bugs. Those mutations are not published, and Nightproof does not edit production files in your original checkout. A disposable copy is not a security boundary: Nightproof runs the target's own tests locally and links installed dependencies, so run it on a machine you trust with that repo.

**Know this before you point it at a shared project:**

- **It writes to SonarQube.** Each missed bug becomes an issue on the target project's `main`, where your whole team sees it until a later scan closes it. Use a separate SonarQube project if you don't want that.
- **Your tests see only basic environment variables.** The tests, type check and coverage that Nightproof runs get what Node and the package managers need (such as `PATH`, `HOME`, `TMPDIR`, `LANG`, `TZ`, `CI` and version-manager folders), plus the names you list in `tests.environment`. `SONAR_TOKEN`, `GH_TOKEN` and `GITHUB_TOKEN` are always refused. Tirion still gets your other variables, and tests that Writer runs through Tirion's shell can see them, so start it from a shell without other secrets.
- **Your Git hooks see your whole environment.** When Nightproof commits and pushes, `git` and `gh` keep every variable, `SONAR_TOKEN` included, so a hook in the target could read it. Check the target's hooks first.
- **There is no spending limit.** Only the closing time and your Tirion plan stop it. The two nights used 287 and 299 Tirion sessions.
- **A full night is a big review.** The two pull requests added 60 and 30 test files. For a shorter list, pick the files with `--files` or set an earlier `--until`.

<div align="center">

| Boundary | Code that enforces or implements it |
|---|---|
| Disposable copies and linked dependencies | [Copy lifecycle](src/copies.ts) |
| Writer's single-test-file draft check | [Draft collection](src/agents/writer.ts#L88-L110) |
| Test-only publication, one branch and one PR per night | [Publish guard and PR creation](src/flows/publish.ts) |
| Temporary source mutations and local tests | [Referee](src/agents/referee.ts) |
| Local execution of the target's commands | [Test runner](src/tests/vitest.ts) |

</div>

<h2 align="center">Run it every night</h2>

[Configure and check the target](docs/OPERATIONS.md#connect-a-project). Use the [launchd plist](docs/schedule/nightproof.plist) on a macOS team machine or self-hosted runner. Or use the [cron line](docs/schedule/nightproof.cron). [GitHub-hosted jobs stop at six hours](https://docs.github.com/en/actions/reference/limits).

```sh
node src/cli.ts start --until 06:30 --night "$(date +%Y-%m-%d)" --config ../settings/project.json
```
Watch a real night in a second window: `npm run watch -- --night "$(date +%Y-%m-%d)" --config ../settings/project.json`. Without `--config`, Nightproof uses the settings committed here, which point at our demo copy of hono.

[Scheduling and recovery](docs/schedule/README.md). [Configuration and individual commands](docs/OPERATIONS.md).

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

The hono night used 287 Tirion sessions and the Vue night 299. Tirion usage counts against your own model plan. There is no guessed price here; the archived runs do not establish what another project's night will cost.

<h2 align="center">We found a bug in Tirion</h2>

During Night 2, disposable workspaces accumulated on the Mac. Our [incident estimate](runs/README.md#sandbox-incident) was roughly 675 crew jobs across runs and a sandbox profile of about 400 KB. Every shell command in the affected Writer sessions aborted in `serialize.c`. The Vue shift itself had completed 276 queue jobs. Then came the [07:37 failure](runs/2026-12-21-vue/night.log#L1885-L1887), logged only as "Tirion did not complete"; we found the cause the next morning.

The [handover records 56 sandbox failures](runs/2026-12-21-vue/pull-request.md#what-went-wrong). [PR #17](https://github.com/Maulik176/nightproof/pull/17) changed Nightproof’s cleanup. The change was to [remove the disposable Tirion workspace after each job](src/brains/tirion.ts#L365-L367) and sweep leftovers at startup. We reported it to the Tirion team with the cause and steps to reproduce: [tirioncode/tirion#7](https://github.com/tirioncode/tirion/issues/7).

<h2 align="center">Honest limits</h2>

- JavaScript and TypeScript with Vitest or Jest. The root runner must discover tests beside the source. Layouts confined to a test subfolder, such as axios, aren’t supported yet. Browser and end-to-end suites aren’t run.
- Use an awake macOS or Linux machine. Keep the laptop lid open. At [15% battery](src/power.ts#L63-L65) the shift pauses; plug in and reuse the original night name.
- A passing test proves detection of a specific mutation, not complete coverage. [Timeouts and skipped work](docs/OPERATIONS.md#inspect-individual-stages) affect the results.

<h2 align="center">AI tools used</h2>

- **[Tirion](docs/BUILT-WITH-TIRION.md)** wrote Nightproof's code. That page lists the model it used for each pull request.
- **The overnight crew** used [GPT-6.1 Terra](nightproof.config.json#L24-L25) as its everyday model on both nights, and Claude Sonnet 5.5 in the Dec 23 run, always through Tirion.
- **Claude (Anthropic)**, outside Tirion, was used for planning, research, reviews, the demo video and this README's layout and banner, not for Nightproof's code.

<a id="demo-video"></a>
<div align="center">

<a href="https://www.youtube.com/watch?v=BlYrglqr800"><img src="docs/images/demo-video.png" width="640" alt="Watch the Nightproof demo video on YouTube, 2 minutes 57 seconds"></a>

**[Watch the demo video](https://www.youtube.com/watch?v=BlYrglqr800) (2:57).** The login bug at the start is a demonstration, planted in a copy of hono.

</div>

To try it yourself, [run the offline demo](docs/OPERATIONS.md#local-demo). After `npm ci`, it uses a local Git remote and stand-ins for Tirion, SonarQube and GitHub.

[hono]: runs/README.md#night-1-hono
[vue]: runs/README.md#night-2-vue
[h-report]: runs/2026-12-19/report.md
[v-report]: runs/2026-12-21-vue/pull-request.md#the-night
[v-replay]: runs/2026-12-21-vue/pull-request.md#sonarqube--the-replay
[h-pr]: https://github.com/Maulik176/nightproof-hono/pull/6
[v-pr]: https://github.com/Maulik176/nightproof-vue/pull/4
