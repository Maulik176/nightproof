import type { JsonObject } from "@future-agi/omega-core";

/** The JSON Schema keywords Breaker's and Writer's answers use. */
interface AnswerSchema {
  type?: string; enum?: unknown[]; items?: AnswerSchema;
  properties?: Record<string, AnswerSchema>; required?: string[]; additionalProperties?: boolean;
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

function mismatch(value: unknown, schema: AnswerSchema, at: string): string | undefined {
  const type = typeName(value);
  if (schema.type && type !== schema.type) return `${at} must be of type ${schema.type}, not ${type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${JSON.stringify(schema.enum)}`;
  if (Array.isArray(value)) return firstMismatch(value.map((item, index) => [item, schema.items, `${at}[${index}]`]));
  if (type !== "object") return undefined;
  const object = value as Record<string, unknown>, properties = schema.properties ?? {};
  const missing = schema.required?.find(key => !Object.hasOwn(object, key));
  if (missing) return `${at} has no "${missing}"`;
  const extra = Object.keys(object).find(key => !Object.hasOwn(properties, key));
  if (extra && schema.additionalProperties === false) return `${at} has an unexpected property ${JSON.stringify(extra)}`;
  return firstMismatch(Object.entries(object).map(([key, item]) => [item, Object.hasOwn(properties, key) ? properties[key] : undefined, `${at}.${key}`]));
}

function firstMismatch(parts: [unknown, AnswerSchema | undefined, string][]): string | undefined {
  for (const [value, schema, at] of parts) {
    const problem = schema && mismatch(value, schema, at);
    if (problem) return problem;
  }
  return undefined;
}

export type JsonAnswer = { json: string } | { fault: "was not valid JSON" | "did not match the schema"; detail: string };

/** Find the one JSON object in an answer. A code fence or text around it is fine; brackets are never guessed or repaired. */
export function readJsonAnswer(text: string, schema: JsonObject): JsonAnswer {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  const found = start >= 0 && end > start;
  const json = found ? text.slice(start, end + 1) : text;
  let value: unknown;
  try { value = JSON.parse(json); }
  catch (error) { return { fault: "was not valid JSON", detail: (error as Error).message }; }
  // A stray bracket just outside the object is still a broken answer.
  if (found && /[{}[\]]/.test(text.slice(0, start) + text.slice(end + 1))) {
    return { fault: "was not valid JSON", detail: "Unexpected bracket outside the JSON object" };
  }
  const detail = mismatch(value, schema as AnswerSchema, "answer");
  return detail ? { fault: "did not match the schema", detail } : { json };
}
