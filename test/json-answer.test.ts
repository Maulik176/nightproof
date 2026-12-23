import { expect, it } from "vitest";
import { bugAnswerSchema } from "../src/agents/breaker.ts";
import { writerSchema } from "../src/agents/writer.ts";
import { readJsonAnswer } from "../src/brains/json-answer.ts";

const bugs = '{"bugs":[{"original":"a[0] > 1","replacement":"a[0] >= 1","userSees":"A } in a string"}]}';

it.each([
  ["plain", bugs], ["fenced", "```json\n" + bugs + "\n```"], ["surrounded", `Here are the bugs:\n${bugs}\nDone.`],
])("reads one %s object without changing it", (_name, text) => {
  expect(readJsonAnswer(text, bugAnswerSchema)).toEqual({ json: bugs });
});

it.each([
  ["an extra closing brace", bugs + "}"], ["an extra closing bracket", bugs + "]"], ["an extra bracket inside", bugs.replace("]}", "]]}")],
  ["an extra opening brace", "{" + bugs], ["a wrapping array", `[${bugs}]`], ["a missing brace", bugs.slice(0, -1)],
  ["two objects", `${bugs}\n${bugs}`], ["no object", "I found nothing."], ["nothing", ""],
])("refuses %s instead of repairing it", (_name, text) => {
  expect(readJsonAnswer(text, bugAnswerSchema)).toMatchObject({ fault: "was not valid JSON", detail: expect.stringMatching(/\S/) });
});

it.each([
  ["null", "answer must be of type object, not null"],
  ["{}", 'answer has no "bugs"'],
  ['{"bugs":{}}', "answer.bugs must be of type array, not object"],
  ['{"bugs":[],"note":"x"}', 'answer has an unexpected property "note"'],
  ['{"bugs":[{"original":"a","replacement":"b","userSees":3}]}', "answer.bugs[0].userSees must be of type string, not number"],
])("says how %s misses the schema", (text, detail) => {
  expect(readJsonAnswer(text, bugAnswerSchema)).toEqual({ fault: "did not match the schema", detail });
});

it("checks Writer's kinds and leaves undeclared parts of a loose schema alone", () => {
  expect(readJsonAnswer('{"kind":"maybe","reason":"r","quote":""}', writerSchema))
    .toEqual({ fault: "did not match the schema", detail: 'answer.kind must be one of ["test","no-visible-difference","looks-like-a-bug"]' });
  expect(readJsonAnswer('{"toString":1}', { type: "object" })).toEqual({ json: '{"toString":1}' });
});
