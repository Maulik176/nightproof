#!/usr/bin/env node
import { basename, dirname, join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { checkOutputSchema } from './schema.mjs';

const args = process.argv.slice(2);
if (basename(process.argv[1]) === 'pmset') {
  console.log(`Now drawing from 'Battery Power'\n ${process.env.PLUG_BATTERY}%; discharging`);
} else if (['caffeinate', 'systemd-inhibit'].includes(basename(process.argv[1]))) {
  process.stdin.resume();
} else if (basename(process.argv[1]) === 'gh' && args[0] === 'auth') {
  console.log('Signed in to the fixture');
} else if (basename(process.argv[1]) === 'tirion') {
  if (args[0] === '--version') { console.log('fixture'); process.exit(0); }
  checkOutputSchema(args);
  const prompt = await text(process.stdin);
  console.error('tirion: session sess_plug (headless)');
  // Same fields as the Dec 18 breaker.json and writer-1.json answer, for the price fixture.
  await new Promise(done => setTimeout(done, Number(process.env.PLUG_TIRION_DELAY_MS || 0)));
  let answer;
  if (prompt.includes('distinct bugs')) {
    const bugs = [{ original: 'amount - 1', replacement: 'amount - 2', userSees: 'The discount is too big' }];
    if (process.env.PLUG_DEMO) bugs.unshift(
      { original: 'amount + 1', replacement: 'amount + 2', userSees: 'A customer is overcharged' },
      { original: 'amount * 2', replacement: 'amount * 3', userSees: 'The total is too high' });
    answer = { bugs };
  } else {
    await writeFile('price.nightproof.test.ts', "import { it, expect } from 'vitest';\nimport { discount } from './price.js';\nit('discount', () => expect(discount(10)).toBe(9));\n");
    answer = { kind: 'test', reason: 'Check the price after the discount.', quote: '' };
  }
  console.log(JSON.stringify({ outcome: { status: 'completed' }, final_text: JSON.stringify(answer), usage: { turn: { input_tokens: 23, output_tokens: 7 } } }));
} else if (args.includes('-Dsonar.branch.name=main')) {
  const path = args.find(a => a.startsWith('-Dsonar.externalIssuesReportPaths=')).split('=')[1];
  await writeFile(join(dirname(process.env.PUBLISH_PLAN), 'imported.json'), await readFile(path));
  const work = args.find(a => a.startsWith('-Dsonar.working.directory='))?.split('=').slice(1).join('=') ?? '.scannerwork';
  const receipt = args.find(a => a.startsWith('-Dsonar.scanner.metadataFilePath='))?.split('=').slice(1).join('=') ?? join(work, 'report-task.txt');
  await mkdir(work, { recursive: true });
  await writeFile(receipt, 'ceTaskId=task-fixture\n');
} else await import('./publish-tools.mjs');
