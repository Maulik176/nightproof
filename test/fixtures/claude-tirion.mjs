#!/usr/bin/env node
// A Tirion on a Claude plan: it refuses --output-schema before the turn, then plays the steps in claude.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fixtureWorkspaces } from './schema.mjs';

const args = process.argv.slice(2);
fixtureWorkspaces(args);
const path = join(dirname(process.argv[1]), 'claude.json');
const plan = JSON.parse(readFileSync(path, 'utf8'));
const prompt = await text(process.stdin);
const schema = args.includes('--output-schema');
plan.calls.push({ args, prompt, schema });
const step = schema ? undefined : plan.steps.shift();
writeFileSync(path, JSON.stringify(plan));

function finish(status, code, fields) {
  process.exitCode = code;
  console.log(JSON.stringify({ outcome: { status }, ...fields }));
}
const model = args[args.indexOf('--build-base-model') + 1];
const refusal = `--output-schema is not supported for provider \`claude_code\` model \`${model}\` (provider drops structured output or the model lacks json_mode)`;
if (schema && plan.refuseOn === 'stderr') {
  console.error(`error: ${refusal}`);
  process.exitCode = 2;
} else if (schema) finish('failed', 2, { error: refusal });
else {
  if (step.file) writeFileSync(step.file, step.content ?? 'written once');
  if (step.stderr) console.error(step.stderr);
  if (step.delay) await new Promise(done => setTimeout(done, step.delay));
  if (step.hang) {
    const hold = setInterval(() => {}, 60_000);
    process.once('SIGTERM', () => {
      writeFileSync('signal', 'SIGTERM');
      clearInterval(hold);
      finish('cancelled', 143);
    });
    writeFileSync('hanging', String(process.pid));
  } else finish(step.failed ? 'failed' : 'completed', step.failed ? 1 : 0, {
    error: step.error, final_text: step.answer, usage: { turn: { input_tokens: 10, output_tokens: 4, reasoning_output_tokens: 1 } },
  });
}
