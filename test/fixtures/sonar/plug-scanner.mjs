import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const child = spawn(process.execPath, [fileURLToPath(new URL('./scanner-sleeper.mjs', import.meta.url))], {
  stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
});
process.on('SIGTERM', () => {});
await once(child, 'message');
const phase = process.argv.includes('-Dsonar.branch.name=main') ? 'list' : 'publish';
console.log('PLUG_SCANNER_READY ' + JSON.stringify({ phase, pids: [process.pid, child.pid] }));
// Stop before producing any task receipt: only the interrupted scan is redone.
setTimeout(() => {}, 30_000);
