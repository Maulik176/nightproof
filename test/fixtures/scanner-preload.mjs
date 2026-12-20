// Offline scanner substitute, only imported by disposable test workers.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
const spawn = childProcess.spawn;
childProcess.spawn = function(file, args, ...rest) {
  if (file === process.execPath && args[0].endsWith('/@sonar/scan/bin/sonar-scanner.js')) {
    const fake = args.includes('-Dsonar.branch.name=main') ? './shift-tools.mjs' : './publish-tools.mjs';
    args = [fileURLToPath(new URL(fake, import.meta.url)), ...args.slice(1)];
  }
  return spawn(file, args, ...rest);
};
syncBuiltinESMExports();
