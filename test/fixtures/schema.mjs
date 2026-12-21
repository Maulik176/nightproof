import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// Fixture maintenance never reads the real Tirion home.
export function fixtureWorkspaces(args) {
  const home = process.env.NIGHTPROOF_FIXTURE_TIRION_HOME || join(dirname(process.argv[1]), 'tirion-home');
  const root = join(home, 'workspaces'), registry = join(home, 'registry.json');
  mkdirSync(root, { recursive: true });
  let rows = existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) : [];
  if (args[0] === 'workspaces') {
    if (args[1] === 'forget') {
      rows = rows.filter(row => row.id !== args[2]);
      writeFileSync(registry, JSON.stringify(rows));
    }
    console.log(JSON.stringify({ command: `workspaces.${args[1]}`, data: args[1] === 'list' ? rows : {} }));
    process.exit(0);
  }
  if (args[0] === 'storage') {
    console.log(JSON.stringify({ command: 'storage.paths', data: { tirion_home: home } }));
    process.exit(0);
  }
  if (args[0] === 'sessions') process.exit(0);
  const index = args.indexOf('--cd');
  if (index >= 0 && process.env.NIGHTPROOF_FIXTURE_TIRION_HOME) {
    const copy = args[index + 1], label = basename(copy), id = createHash('sha256').update(copy).digest('hex').slice(0, 32);
    const state_path = join(root, `${label.toLowerCase()}-${id}`);
    mkdirSync(state_path, { recursive: true });
    if (!rows.some(row => row.id === id)) rows.push({ id, label, paths: [copy], state_path });
    writeFileSync(registry, JSON.stringify(rows));
  }
}

// Property names and enum values are data. Only schema nodes have keywords.
function check(schema) {
  for (const key of Object.keys(schema)) {
    if (!['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf'].includes(key)) throw Error(`Unsupported schema keyword: ${key}`);
  }
  for (const child of Object.values(schema.properties ?? {})) check(child);
  for (const child of schema.anyOf ?? []) check(child);
  if (schema.items) check(schema.items);
  if (typeof schema.additionalProperties === 'object') check(schema.additionalProperties);
}
export function checkOutputSchema(args) {
  if (args[0] !== 'sessions') fixtureWorkspaces(args);
  const index = args.indexOf('--output-schema');
  if (index < 0) return;
  try { check(JSON.parse(args[index + 1])); }
  catch (error) { console.log(JSON.stringify({ error: error.message })); process.exit(2); }
}
