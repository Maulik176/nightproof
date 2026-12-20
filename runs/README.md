# Night runs

Every file here is exactly what Nightproof wrote during the run. Nothing was edited afterwards.

## 2026-12-19: the first night, on a copy of hono

**Ran unattended for 8 h 41 min (the rule is 6 hours).** It started on Dec 19, 2026 at 23:54 and finished on Dec 20 at 08:36 (IST), in one process with no restart. [log.jsonl](2026-12-19/log.jsonl) has a heartbeat every minute, with none missing.

| | |
|---|---|
| Files hunted | 69 |
| Bugs planted | 1,030 (855 caught by hono's own tests, 175 missed) |
| New tests proven and published | 165, in [one pull request](https://github.com/Maulik176/nightproof-hono/pull/6) |

| File | What it holds |
|---|---|
| [night.log](2026-12-19/night.log) | One plain sentence per step, in local time |
| [log.jsonl](2026-12-19/log.jsonl) | The same night in full, in UTC, with a heartbeat every minute |
| [report.md](2026-12-19/report.md) | The morning report as it was written that morning |
| [gaps.json](2026-12-19/gaps.json) | Every gap, its state and its proof |
| [rank.json](2026-12-19/rank.json) | The file order, from SonarQube's measures |

### What went wrong

- The SonarQube scanner hung 16 times, 161 minutes in all. Each time the crew hit its time limit and carried on. The cause was how we started the scanner, and it is fixed in [pull request 9](https://github.com/Maulik176/nightproof/pull/9).
- report.md says "8.69 hours worked", but that is the whole time on shift. We also keep a stricter count of our own: 5.88 hours, which adds up only the jobs that finished. It leaves out failed tries, including the 161 minutes of scanner hangs. Nightproof itself ran, unattended, for the full 8 h 41 min.
- Five proven tests were not published before closing time.
- Breaker returned no bugs for two login-token files, `jwt.ts` and `jws.ts`. A person has to look at those.
