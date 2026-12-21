import { expect, it } from "vitest";
import { mutationKind } from "../src/agents/catches.ts";

it.each([
  ["return 'one'", "return 'two'"],
  ["if (name === 'x') save()", "if (name === 'y') save()"],
  ["const x = `one ${value}`", "const x = `two ${value}`"],
  ["run() // first", "run() // second"],
  ["/* old */ return value", "/* new */ return value"],
  ["console.warn('x', value)", "console.warn('y', other)"],
  ["service.logger.info(a)", "service.logger.info(b)"],
  ["log(x); run()", "run()"],
  ["// one", "// two"],
])("ignores cosmetic changes to %s", (original, replacement) => {
  expect(mutationKind({ file: "module.js", original, replacement })).toBe("cosmetic");
});

it.each([
  ["if (enabled) run()", "if (disabled) run()"],
  ["while (active) {}", "while (waiting) {}"],
  ["for (; ok;) {}", "for (; done;) {}"],
  ["a && b", "a || b"],
  ["x < end", "x <= end"],
  ["return current", "return previous"],
  ["const f = () => x", "const f = () => y"],
  ["items[index]", "items[index + 1]"],
  ["ready ? x : y", "done ? x : y"],
  ["return `value ${a}`", "return `value ${b}`"],
])("prioritizes executable changes to %s", (original, replacement) => {
  expect(mutationKind({ file: "module.ts", original, replacement })).toBe("behavior");
});

it.each([
  ["if (x > 0) save(a)", "if (x > 0) save(b)"],
  ["Math.log(x)", "Math.log(y)"],
  ["logger.warn(a); save(a)", "logger.warn(b); save(b)"],
])("retains other changes without rewarding unchanged context in %s", (original, replacement) => {
  expect(mutationKind({ file: "module.tsx", original, replacement })).toBe("other");
});
