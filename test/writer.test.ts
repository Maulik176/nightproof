import { expect, it } from "vitest";
import { parseAnswer, testName } from "../src/agents/writer.ts";

it("derives one sibling test name for source files with or without JSX", () => {
  expect(testName("src/index.ts")).toBe("src/index.nightproof.test.ts");
  expect(testName("nested/a.b.tsx")).toBe("nested/a.b.nightproof.test.tsx");
});
it("accepts exactly the three answer shapes and no model verdict or test code", () => {
  for (const kind of ["test", "no-visible-difference", "looks-like-a-bug"]) {
    const a = { kind, reason: "why", ...(kind === "looks-like-a-bug" && { quote: "exact words" }) };
    expect(parseAnswer(JSON.stringify(a))).toEqual(a);
  }
  for (const a of [null, {}, { kind: "test", reason: " " }, { kind: "test", reason: "ok", test: "code" },
    { kind: "looks-like-a-bug", reason: "why" }, { kind: "CLOSED", reason: "yes" }]) {
    expect(() => parseAnswer(JSON.stringify(a))).toThrow();
  }
});
