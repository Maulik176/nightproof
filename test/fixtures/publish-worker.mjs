import './scanner-preload.mjs';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { publish } from '../../src/flows/publish.ts';
import { sonarClient } from '../../src/sonar/client.ts';
import { openMemory } from '../../src/memory.ts';
import { publishFetch } from './publish-api.mjs';

const options = JSON.parse(await readFile(process.argv[2], 'utf8'));
const log = { async append(event) {
  await appendFile(join(options.nightDir, 'worker-events.jsonl'), `${JSON.stringify(event)}\n`);
  // An optional fourth argument picks one occurrence by its message, such as a single repair attempt.
  if (event.event === process.argv[3] && (!process.argv[4] || event.message.includes(process.argv[4]))) process.kill(process.pid, 'SIGKILL');
} };
const memory = await openMemory(join(options.nightDir, 'memory.sqlite'), log);
try {
  await publish({ ...options, log, memory, client: sonarClient(options.config.sonarqube, { fetch: publishFetch(process.env.PUBLISH_PLAN) }) });
} finally { memory.close(); }
