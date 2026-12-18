#!/usr/bin/env node
import { checkOutputSchema } from './schema.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';

const planPath = join(dirname(process.argv[1]), 'plan.json');
const plan = JSON.parse(await readFile(planPath, 'utf8'));
const step = plan.steps.shift();
if (!step) throw new Error('Unexpected repeat request');
const args = process.argv.slice(2);
checkOutputSchema(args);
plan.calls.push({ prompt: await text(process.stdin), model: args[args.indexOf('--build-base-model') + 1], copy: process.cwd() });
await writeFile(planPath, JSON.stringify(plan));
for (const [file, contents] of Object.entries(step.files ?? {})) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, contents); }
if (step.stop) process.exit(1);
console.log(JSON.stringify({ outcome: { status: 'completed' }, final_text: step.raw ?? JSON.stringify(step.answer ?? { kind: 'test', reason: 'Check the price a customer pays', quote: '' }) }));
