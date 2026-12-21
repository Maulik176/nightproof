// Loaded only in the disposable CLI child, never in production or the target suite.
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
import './scanner-preload.mjs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { publishFetch } from './publish-api.mjs';
const plan = process.env.PUBLISH_PLAN, publish = publishFetch(plan);
const fixture = async file => JSON.parse(await fs.readFile(new URL(`./sonar/${file}`, import.meta.url), 'utf8'));
globalThis.fetch = async (url, options) => {
  url = new URL(url);
  if (url.pathname === '/api/authentication/validate') return Response.json({ valid: true });
  if (url.pathname === '/api/measures/component_tree') {
    const page = await fixture('measures-1.json');
    return Response.json({ ...page, paging: { ...page.paging, total: page.components.length } });
  }
  if (url.pathname === '/api/sources/lines') return Response.json(await fixture('lines.json'));
  if (url.pathname === '/api/issues/search' && url.searchParams.has('rules')) {
    const imported = JSON.parse(await fs.readFile(join(dirname(plan), 'imported.json'), 'utf8'));
    const example = (await fixture('issues-1.json')).issues[0];
    const issues = imported.issues.map(({primaryLocation: p}, i) => ({ ...example, key: `issue-${i}`, component: `fixture:${p.filePath}`, line: p.textRange.startLine, message: p.message }));
    return Response.json({ issues, total: issues.length });
  }
  return publish(url, options);
};
// Never inspect a Linux host's own battery.
const sys = '/sys/class/power_supply';
const list = fs.readdir, read = fs.readFile;
fs.readdir = async (path, ...rest) => path === sys ? ['BAT0'] : list(path, ...rest);
fs.readFile = async (path, ...rest) => {
  if (!String(path).startsWith(`${sys}/`)) return read(path, ...rest);
  return { type: 'Battery', status: 'Discharging', capacity: process.env.PLUG_BATTERY }[path.split('/').at(-1)];
};
const append = fs.appendFile;
fs.appendFile = async function(path, data, ...rest) {
  if (String(path).endsWith('/log.jsonl') && data.trim()) {
    const e = JSON.parse(data);
    if (e.event === 'job.started') {
      for (const pid of JSON.parse(process.env.PLUG_PREVIOUS_PIDS || '[]')) {
        const { stdout } = await execute('ps', ['-o', 'stat=', '-p', String(pid)]).catch(error => {
          if (error.code === 1) return { stdout: '' };
          throw error;
        });
        if (stdout.trim() && !stdout.trim().startsWith('Z')) throw Error('New work began before the leftover scanner stopped');
      }
    }
    if (process.env.PLUG_RECOVERY && e.event === 'log.recovery') {
      await append(path, data.slice(0, 1 + Math.floor(Math.random() * (data.length - 3))));
      process.send?.('recovering');
      await new Promise(() => setInterval(() => {}, 1000));
    }
    if (e.event === 'job.started' && e.workItem?.startsWith(`${process.env.PLUG_HOLD_JOB}:`)) {
      // Keep a very fast publish retry from finishing before its scheduled kill.
      // The first publish is still cut at its commit, and scanner cuts run freely.
      await append(path, data, ...rest);
      const stopped = new Promise(done => {
        for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.once(signal, done);
      });
      process.send?.({ event: e.event, workItem: e.workItem });
      await stopped;
      return;
    }
    process.send?.({ event: e.event, workItem: e.workItem });
  }
  return append(path, data, ...rest);
};
syncBuiltinESMExports();
