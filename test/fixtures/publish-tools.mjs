#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';

const path = process.env.PUBLISH_PLAN;
const plan = JSON.parse(await readFile(path, 'utf8'));
const args = process.argv.slice(2);
if (basename(process.argv[1]) === 'gh') {
  if (args.at(-2) !== '--repo' || args.at(-1) !== 'example/fixture') process.exit(7);
  plan.gh.push(args);
  await writeFile(path, JSON.stringify(plan));
  if (plan.fail === 'gh') {
    console.error('synthetic-sonar-secret synthetic-gh-secret');
    process.exit(1);
  }
  if (args[1] === 'edit') {
    if (args[2] !== String(plan.pr.number) || args[3] !== '--body-file' || !(await readFile(args[4], 'utf8')).includes('Needs you')) process.exit(8);
  } else if (args[1] === 'list') console.log(JSON.stringify(plan.pr ? [plan.pr] : []));
  else {
    if (plan.pr) process.exit(8);
    if (process.env.PLUG_DEMO) {
      const { stdout } = await promisify(execFile)('git', ['remote', 'get-url', 'origin']);
      const remote = stdout.trim(), branch = args[args.indexOf('--head') + 1];
      plan.pr = { number: 7, url: remote,
        display: `published to the local demo remote ${remote} (stand-in for a GitHub pull request); branch ${branch}` };
    } else plan.pr = { number: 7, url: 'https://github.com/example/fixture/pull/7' };
    await writeFile(path, JSON.stringify(plan));
    console.log(plan.pr.url);
  }
} else {
  const arg = name => args.find(a => a.startsWith(`-D${name}=`))?.split('=').slice(1).join('=');
  if (!arg('sonar.scm.revision') || !arg('sonar.pullrequest.key') || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) process.exit(9);
  plan.scans.push({ args, head: arg('sonar.scm.revision') });
  await writeFile(path, JSON.stringify(plan));
  if (plan.fail === 'scanner') {
    console.error('synthetic-sonar-secret');
    process.exit(2);
  }
  if (plan.fail === 'no-task') process.exit(0);
  await writeFile(arg('sonar.scanner.metadataFilePath'), `ceTaskId=task-${plan.scans.length}\n`);
  if (plan.killScan) {
    plan.killScan = false;
    await writeFile(path, JSON.stringify(plan));
    process.kill(process.ppid, 'SIGKILL');
  }
  if ((plan.verdicts[plan.scans.length - 1] ?? plan.verdicts.at(-1)) === 'ERROR') {
    console.error('QUALITY GATE STATUS: FAILED');
    process.exit(1);
  }
}
