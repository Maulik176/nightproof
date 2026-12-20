// Offline scanner substitute, only imported by disposable test workers.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
const spawn = childProcess.spawn;
childProcess.spawn = function(file, args, ...rest) {
  let interrupted = false;
  if (file === process.execPath && args[1] === '--scanner-child') {
    const phase = args.includes('-Dsonar.branch.name=main') ? 'list' : 'publish';
    interrupted = process.env.PLUG_SCAN_PHASE === phase;
    const fake = interrupted ? './sonar/plug-scanner.mjs' : process.env.FAKE_SCANNER === 'hang' ? './sonar/fake-scanner.mjs'
      : phase === 'list' ? './shift-tools.mjs' : './publish-tools.mjs';
    args = [...args];
    args[2] = fileURLToPath(new URL(fake, import.meta.url));
  }
  const child = spawn(file, args, ...rest);
  if (interrupted) createInterface({ input: child.stdout }).on('line', line => {
    if (line.startsWith('PLUG_SCANNER_READY ')) process.send({ event: 'plug.scan-ready', ...JSON.parse(line.slice('PLUG_SCANNER_READY '.length)) });
  });
  return child;
};
syncBuiltinESMExports();
