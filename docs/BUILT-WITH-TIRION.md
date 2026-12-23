# Built with Tirion

[Back to Nightproof](../README.md) · [Merged pull requests](https://github.com/Maulik176/nightproof/pulls?q=is%3Apr+is%3Amerged) · [SonarQube on main](https://sonarcloud.io/dashboard?id=Maulik176_nightproof)

Tirion wrote Nightproof’s code. Claude helped with planning, research and reviews. This is the build history through #30. [Tirion's own list of all 30 build sessions](TIRION-SESSIONS.md) is on a separate page.

**How to read it.** The PR title links to the change. Each “Pass” links to `sonarqubecloud`’s final comment. All 30 reported zero new issues at the end. **Seven failed the gate first (#5, #7, #8, #10, #16, #17 and #29), and Tirion fixed each one in the code.** Earlier findings come from the **SonarCloud Code Analysis** check annotations on each PR’s commits, read with `gh`. A finding need not fail a gate. The failed checks below required an A on new code; each fix links to the patch, not a change to the gate.

**Attribution.** Model and time come from `tirion sessions list --include-archived --json` in this checkout. We matched the repository and number in `opened_pull_requests`, using the session’s recorded model and its PR-open event (`opened_at`, UTC, December 2026). This is not an estimate of coding time, nor a claim that one session made every edit. Two records refer to #1. No matching open event means **not recorded**. The table contains no private session transcripts.

| PR and title | What changed | SonarQube finding, fix and final result | Tirion model · December day, UTC |
|---|---|---|---|
| [#1 Set up the project][p1] | Set up TypeScript, tests, CI and safe writes. | [Pass][s1] · no new issues | GPT-6.1 Sol · 17 16:23:23 and 17 17:08:19 |
| [#2 Add configuration validation and recoverable run logs][p2] | Validated settings and made the event journal recoverable. | [Pass][s2] · no new issues | GPT-6.1 Sol · 18 04:42:08 |
| [#3 Isolate nightly worktrees and run Tirion as an Omega provider][p3] | Gave each attempt its own checkout and cancellable provider. | [Two backtracking regexes](https://github.com/Maulik176/nightproof/runs/154923130065) in process and quota parsing; [fixed](https://github.com/Maulik176/nightproof/commit/d0970fc8e270a435d031f9afac140a3d678e1706). [Pass][s3] | GPT-6.1 Sol · 18 05:16:38 |
| [#4 Add the first hunt flow with persistent Breaker memory][p4] | Checkpointed each bug check and saved its outcome. | [Pass][s4] · no new issues | GPT-6.1 Sol · 18 09:47:06 |
| [#5 Connect the crew to SonarQube][p5] | Ranked sources and imported missed mutations as issues. | [Failed: reliability D](https://github.com/Maulik176/nightproof/runs/155075238658). [8fa4ec5](https://github.com/Maulik176/nightproof/commit/8fa4ec5759c4c2844176e52bbd561b742c6231e0) supplied a comparator and `Number.NaN`. [Pass][s5] | GPT-6.1 Sol · 18 10:34:40 |
| [#6 Close a gap with one proven regression test][p6] | Made Writer’s draft face clean code and the mutation. | [Prefer `Number.NaN` in Referee](https://github.com/Maulik176/nightproof/runs/155284122976). [Pass][s6] | GPT-6.2 Astra · 18 16:26:41 |
| [#7 Publish proven tests through the night’s pull request gate][p7] | Tied each publication decision to the scanned commit. | [Failed: reliability D](https://github.com/Maulik176/nightproof/runs/155675183963). [d8ce7f8](https://github.com/Maulik176/nightproof/commit/d8ce7f83f2d37cd3a2c81a849c089297516e2804) sorted batch keys with a comparator. [Pass][s7] | GPT-6.1 Sol · 19 05:40:49 |
| [#8 Run and recover a single-worker night shift][p8] | Added resumable scheduling, carryover and interruption tests. | [Failed: reliability D](https://github.com/Maulik176/nightproof/runs/155748256597). [57c153c](https://github.com/Maulik176/nightproof/commit/57c153c181679d22724adb6a32d6ef72d7f6b63b) fixed regex grouping, ordering and a mutable export. [Pass][s8] | GPT-6.2 Astra · 19 10:24:08 |
| [#9 Fix first-night scanner, Writer and reporting failures][p9] | Bounded scanner processes and separated work time from failed attempts. | [Backtracking in error sanitization](https://github.com/Maulik176/nightproof/runs/156071805214); [fixed](https://github.com/Maulik176/nightproof/commit/2de43542c0d7aa2ab2f5a94d321cfc980c1d2a77). [Pass][s9] | GPT-6.1 Sol · 20 04:17:32 |
| [#10 Support project-specific settings and workspace test tools][p10] | Added project setup, isolated state, clean checks and Jest. | [Failed: reliability D](https://github.com/Maulik176/nightproof/runs/156097561527) → [7992fe0](https://github.com/Maulik176/nightproof/commit/7992fe00aa61a61ba2fd38940e96512ad8718c86) fixed sorting and property parsing. [Failed again: D](https://github.com/Maulik176/nightproof/runs/156179242225) → [f6b32e0](https://github.com/Maulik176/nightproof/commit/f6b32e0cd59a9d342116013e2cf0e56068281920) sorted failure paths explicitly. [Later regex finding](https://github.com/Maulik176/nightproof/runs/156213877265) → [eee835d](https://github.com/Maulik176/nightproof/commit/eee835dabeef63854cee19aeaaf255f794e3814d). [Pass][s10] | GPT-6.1 Sol · 20 05:54:49 |
| [#11 Publish the first night's log, unedited][p11] | Preserved the hono run for inspection. | [Pass][s11] · no new issues | not recorded |
| [#12 Say clearly that the first night meets the 6-hour rule][p12] | Linked the unattended interval to the run log. | [Pass][s12] · no new issues | not recorded |
| [#13 Show the first night's results in the main README][p13] | Put measured results and caveats beside the demo. | [Pass][s13] · no new issues | not recorded |
| [#14 Fix scanner cache timeouts and keep failure diagnostics][p14] | Disabled the optional cache and saved redacted errors. | [Pass][s14] · no new issues | GPT-6.1 Sol · 20 15:23:08 |
| [#15 Give Writer the configured test command][p15] | Passed the target’s actual test invocation to Writer. | [Pass][s15] · no new issues | not recorded |
| [#16 Give reviewers a morning report and let shifts run on battery][p16] | Added PR handovers, offline previews and low-power checkpoints. | [Failed: reliability C](https://github.com/Maulik176/nightproof/runs/156308016963). [9b1c557](https://github.com/Maulik176/nightproof/commit/9b1c5571e5e25ab081375b76ee824500c07f2e19) separated the ambiguous regex alternatives in diagnostic redaction. [Pass][s16] | GPT-6.3 Astra · 20 17:14:53 |
| [#17 Add an offline demo and resilient Tirion recovery][p17] | Made the demo resumable and reclaimed disposable workspaces. | [Failed: security B](https://github.com/Maulik176/nightproof/runs/156545619499). [813b525](https://github.com/Maulik176/nightproof/commit/813b525c0d86c06d0de901f23e3ceac3c5b3f977) stopped resolving the scanner’s process inventory tool through `PATH`. [Pass][s17] | GPT-6.1 Sol · 21 04:45:22 |
| [#18 Show what the night crew published, withdrew and left unfinished][p18] | Separated older proofs, replayed rejections and linked published tests. | [Pass][s18] · no new issues | GPT-6.3 Astra · 21 06:34:46 |
| [#19 Give judges a one-minute guide to both Nightproof runs][p19] | Published the Vue evidence, build history and schedule guide. | [Pass][s19] · no new issues | GPT-6.1 Sol · 21 10:24:59 |
| [#20 Preserve carried gaps and add a read-only live screen][p20] | Kept older gaps open on SonarQube and added `npm run watch`. | [Pass][s20] · no new issues | GPT-6.1 Sol · 21 11:43:20 |
| [#21 Add real README visuals and project quick start][p21] | Added screenshots, recordings and setup steps. | [Pass][s21] · no new issues | GPT-6.1 Sol · 21 17:14:50 |
| [#22 Polish README header and centre project evidence][p22] | Reworked the README layout. Claude made the last commit. | [Pass][s22] · no new issues | GPT-6.1 Sol · 21 18:07:37 |
| [#23 Open the README with the problem, the tools and the plug-pull proof][p23] | Docs only, written by Claude. Published the filmed plug pull's log. | [Pass][s23] · no new issues | no Tirion session |
| [#24 Fix what an outside review found in the docs][p24] | Docs only, written by Claude. Published the original Vue handover and the replay of all 325 tests. | [Pass][s24] · no new issues | no Tirion session |
| [#25 Keep secrets out of the target's tests and fix two misleading log lines][p25] | Gave the target's own commands only an allowlist of environment variables. | [Pass][s25] · no new issues | Claude Opus 5.5, run by Tirion · 22 14:40:23 |
| [#26 Add the demo video and finish the build history][p26] | Docs only, written by Claude. | [Pass][s26] · no new issues | no Tirion session |
| [#27 Show the before and after, and publish Tirion's session records][p27] | Docs only, written by Claude. | [Pass][s27] · no new issues | no Tirion session |
| [#28 Repair a rejected test file up to three times before withdrawing it][p28] | Gave Writer three repairs, each with SonarQube's findings and Referee's last reason. | [Pass][s28] · no new issues | Claude Opus 5.5, run by Tirion · 23 03:03:33 |
| [#29 Teach the crew what SonarQube rejected, across files and nights][p29] | Turned each rejected rule into a lesson that Writer gets before later tests. | [Failed: reliability C](https://github.com/Maulik176/nightproof/runs/158286970165). [9a0bb9e](https://github.com/Maulik176/nightproof/commit/9a0bb9e) fixed both issues (`S3516`, `S7727`) in the code. [Pass][s29] | Claude Opus 5.6, run by Tirion · 23 03:55:37 |
| [#30 Run Breaker and Writer on a Claude plan and wait out its limits][p30] | Made the crew work on a Claude plan, and wait when it reaches a limit. | [Pass][s30] · no new issues | Claude Opus 5.6, run by Tirion · 23 05:21:30 |

[p1]: https://github.com/Maulik176/nightproof/pull/1
[p2]: https://github.com/Maulik176/nightproof/pull/2
[p3]: https://github.com/Maulik176/nightproof/pull/3
[p4]: https://github.com/Maulik176/nightproof/pull/4
[p5]: https://github.com/Maulik176/nightproof/pull/5
[p6]: https://github.com/Maulik176/nightproof/pull/6
[p7]: https://github.com/Maulik176/nightproof/pull/7
[p8]: https://github.com/Maulik176/nightproof/pull/8
[p9]: https://github.com/Maulik176/nightproof/pull/9
[p10]: https://github.com/Maulik176/nightproof/pull/10
[p11]: https://github.com/Maulik176/nightproof/pull/11
[p12]: https://github.com/Maulik176/nightproof/pull/12
[p13]: https://github.com/Maulik176/nightproof/pull/13
[p14]: https://github.com/Maulik176/nightproof/pull/14
[p15]: https://github.com/Maulik176/nightproof/pull/15
[p16]: https://github.com/Maulik176/nightproof/pull/16
[p17]: https://github.com/Maulik176/nightproof/pull/17
[p18]: https://github.com/Maulik176/nightproof/pull/18
[p19]: https://github.com/Maulik176/nightproof/pull/19
[p20]: https://github.com/Maulik176/nightproof/pull/20
[p21]: https://github.com/Maulik176/nightproof/pull/21
[p22]: https://github.com/Maulik176/nightproof/pull/22
[p23]: https://github.com/Maulik176/nightproof/pull/23
[p24]: https://github.com/Maulik176/nightproof/pull/24
[p25]: https://github.com/Maulik176/nightproof/pull/25
[p26]: https://github.com/Maulik176/nightproof/pull/26
[p27]: https://github.com/Maulik176/nightproof/pull/27
[p28]: https://github.com/Maulik176/nightproof/pull/28
[p29]: https://github.com/Maulik176/nightproof/pull/29
[p30]: https://github.com/Maulik176/nightproof/pull/30
[s1]: https://github.com/Maulik176/nightproof/pull/1#issuecomment-7812654359
[s2]: https://github.com/Maulik176/nightproof/pull/2#issuecomment-7830441864
[s3]: https://github.com/Maulik176/nightproof/pull/3#issuecomment-7831264314
[s4]: https://github.com/Maulik176/nightproof/pull/4#issuecomment-7837215685
[s5]: https://github.com/Maulik176/nightproof/pull/5#issuecomment-7837943438
[s6]: https://github.com/Maulik176/nightproof/pull/6#issuecomment-7847183562
[s7]: https://github.com/Maulik176/nightproof/pull/7#issuecomment-7862474747
[s8]: https://github.com/Maulik176/nightproof/pull/8#issuecomment-7865739534
[s9]: https://github.com/Maulik176/nightproof/pull/9#issuecomment-7880952653
[s10]: https://github.com/Maulik176/nightproof/pull/10#issuecomment-7887245405
[s11]: https://github.com/Maulik176/nightproof/pull/11#issuecomment-7882775246
[s12]: https://github.com/Maulik176/nightproof/pull/12#issuecomment-7883024779
[s13]: https://github.com/Maulik176/nightproof/pull/13#issuecomment-7887655827
[s14]: https://github.com/Maulik176/nightproof/pull/14#issuecomment-7889816894
[s15]: https://github.com/Maulik176/nightproof/pull/15#issuecomment-7890969375
[s16]: https://github.com/Maulik176/nightproof/pull/16#issuecomment-7891563912
[s17]: https://github.com/Maulik176/nightproof/pull/17#issuecomment-7902648647
[s18]: https://github.com/Maulik176/nightproof/pull/18#issuecomment-7904854552
[s19]: https://github.com/Maulik176/nightproof/pull/19#issuecomment-7909356621
[s20]: https://github.com/Maulik176/nightproof/pull/20#issuecomment-7912199736
[s21]: https://github.com/Maulik176/nightproof/pull/21#issuecomment-7921111670
[s22]: https://github.com/Maulik176/nightproof/pull/22#issuecomment-7922352814
[s23]: https://github.com/Maulik176/nightproof/pull/23#issuecomment-7937820984
[s24]: https://github.com/Maulik176/nightproof/pull/24#issuecomment-7939511815
[s25]: https://github.com/Maulik176/nightproof/pull/25#issuecomment-7955348440
[s26]: https://github.com/Maulik176/nightproof/pull/26#issuecomment-7975413590
[s27]: https://github.com/Maulik176/nightproof/pull/27#issuecomment-7976342306
[s28]: https://github.com/Maulik176/nightproof/pull/28#issuecomment-7977557505
[s29]: https://github.com/Maulik176/nightproof/pull/29#issuecomment-7979370462
[s30]: https://github.com/Maulik176/nightproof/pull/30#issuecomment-7980890401
