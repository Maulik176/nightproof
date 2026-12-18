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
