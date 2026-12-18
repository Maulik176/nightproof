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
  const index = args.indexOf('--output-schema');
  if (index < 0) return;
  try { check(JSON.parse(args[index + 1])); }
  catch (error) { console.log(JSON.stringify({ error: error.message })); process.exit(2); }
}
