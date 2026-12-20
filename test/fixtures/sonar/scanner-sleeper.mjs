// A stubborn Java-like child, in the scanner's process group, with a safety cap.
process.on('SIGTERM', () => {});
process.send('ready');
setTimeout(() => {}, 30_000);
