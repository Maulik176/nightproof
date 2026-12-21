# Schedule a night shift

[launchd example](nightproof.plist) · [cron example](nightproof.cron) · [CLI argument checks](../../src/cli.ts#L116-L126)

Both examples start at **22:00 local time** and request a **06:30** close. Use one scheduler, one service account and a persistent working directory. No job is installed by this repository. A GitHub-hosted [Actions job has a six-hour limit](https://docs.github.com/en/actions/reference/limits). For longer runs use a team machine or self-hosted runner with enough time and persistent storage.

## Before scheduling

1. On macOS or Linux, install Node.js 22.18+ and run `npm ci` in Nightproof. Make a separate, clean GitHub checkout of a trusted target and install its dependencies. Commit its source. Nightproof runs the target’s own code and scripts.
2. Give the scheduler account a working Tirion login and provider, Git push access and `gh` authentication for the intended target. Configure the target’s SonarQube project and quality gate. Supply `SONAR_TOKEN` through a secret manager in the job environment; never put a credential in the plist, crontab or repository. Neither scheduler inherits your interactive terminal session. Configure the account’s secret injection before enabling a job.
3. From Nightproof’s root, point `nightproof.config.json` at the intended target. The checked-in settings point to a demo target; do not schedule them by accident. Start from the [example](../../nightproof.config.example.json) or use a separate file as described in [Operations](../OPERATIONS.md). Run `node src/cli.ts check` as the scheduler account. Check the destination, test scope and write permissions before a live run.
4. Keep the machine awake with the lid open and power connected. Replace paths in the examples, including `PATH` for Node.js, Git, `gh`, Tirion and the target’s tools. Use writable log locations. On macOS the plist is a per-user LaunchAgent; adapt the working directory and both log paths. On Linux the cron line is for the user’s crontab, not `/etc/crontab`.

## Run and resume

```sh
node src/cli.ts start --until 06:30 --night "$(date +%Y-%m-%d)"
```

The [CLI requires a night name](../../src/cli.ts#L123-L126). The shell expands the launch date. In crontab, `%` must be escaped; leave it unescaped in the plist and interactive shell. The planned [closing time](../../src/night.ts#L67-L73) and progress are saved. If a run stops, reuse the **original launch date**, even after midnight. A new name creates a different shift. Keep the same settings path for every command.

If using external settings, append `--config /absolute/path/to/team.json` to the command in the chosen example and to the check and reporting commands. This keeps state out of the Nightproof checkout. Do not schedule two workers against the same project. The crew opens a test PR and updates its description; a person decides whether to merge.
