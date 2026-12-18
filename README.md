# Nightproof

Nightproof is a night crew for teams shipping AI-written code.
It plants realistic bugs in a copy of a project to find gaps in its tests.
It writes missing tests and proves that they catch the bugs.
Plain code decides every verdict, count and status.
A person reviews and approves one pull request in the morning.

## Configuration

Copy `nightproof.config.example.json` to `nightproof.config.json` and fill in the
values for the target project. `loadConfig()` in `src/config.ts` reads that file
(or an explicit path) and reports all field problems in one error.

- `target.folder` must exist; relative paths start at the config file's folder.
  `target.repository` is the only allowed GitHub destination, in `owner/name` form.
- `tests.related`, `tests.full` and `tests.file` are commands for the target's
  test runner. The two file-specific commands must contain the `{file}` placeholder.
  Loading configuration never runs these commands.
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

`--bugs` defaults to `bugsPerFile`. This first flow asks Breaker for realistic bugs,
then Referee checks the unchanged project's full suite before planting anything.
Each bug gets its own copy: failing related tests catch it first; otherwise the
whole suite decides whether it is caught or a gap. Invalid replacements are
unusable. A failing baseline skips the file without inventing results.

Test commands run without a shell. Quote words containing spaces in the config;
`{file}` must be one standalone argument and is substituted literally.

Logs go to `runs/<UTC-date>/`; `hunts/<file-hash>-r1/` holds agent answers, handoff
receipts and the latest Omega checkpoint. The workflow API accepts that checkpoint
to resume without repeating completed steps. Run one hunt at a time per date.
Breaker recalls up to ten previous records for the file from `runs/memory.sqlite`;
plain code writes its bugs and Referee's results back afterwards. Memory, project
copies and Tirion session storage stay local; night logs remain committable.
This command does not yet write tests, scan SonarQube or open a pull request.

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
