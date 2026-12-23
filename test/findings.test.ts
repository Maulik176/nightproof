import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeRejection, explainRule, saveRejection, short, type Scan } from "../src/sonar/findings.ts";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "nightproof-findings-")); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });
const issue = (rule: string | undefined, line?: number) => ({ rule, line, message: "Use toBe", component: "owner_project:src/a.nightproof.test.ts" });
const scan: Scan = { status: "ERROR", issues: [issue("typescript:S5906", 24), issue("typescript:S5906", 28), issue(undefined)] };

it("saves rule, name, file, line and message once, with a short explanation", async () => {
  const path = join(dir, "findings.json");
  const rule = vi.fn(async () => ({ name: "Be specific", htmlDesc: "<h2>Why?</h2><p>Dedicated <code>matchers</code> read &lt;better&gt;.</p><pre>test.each([1])</pre><p>Use them.</p>" }));
  const saved = await saveRejection(path, scan, { rule });
  const finding = { rule: "typescript:S5906", name: "Be specific", file: "src/a.nightproof.test.ts", message: "Use toBe" };
  expect(saved.findings).toEqual([{ ...finding, line: 24 }, { ...finding, line: 28 }, { file: finding.file, message: "Use toBe" }]);
  expect(saved.explanations).toEqual({ "typescript:S5906": "Dedicated matchers read <better>. Use them." });
  expect(await saveRejection(path, scan, { rule })).toEqual(saved);
  expect(rule).toHaveBeenCalledTimes(1);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(saved);
});
it("carries on with the message alone when the rule cannot be read", async () => {
  const rule = vi.fn(async () => { throw new Error("HTTP 500"); });
  const saved = await saveRejection(join(dir, "findings.json"), scan, { rule });
  expect(saved.explanations).toEqual({});
  expect(describeRejection(saved)[1]).toBe('- src/a.nightproof.test.ts:24, typescript:S5906: "Use toBe"');
});
it("reads newer rule sections and leaves out a rule without any text", async () => {
  const descriptionSections = [{ key: "resources", content: "<p>Links</p>" }, { key: "root_cause", content: "<p>The cause.</p>" }];
  expect(await explainRule({ rule: async () => ({ descriptionSections }) }, "x")).toEqual({ text: "The cause." });
  expect(await explainRule({ rule: async () => ({}) }, "x")).toEqual({});
});
it("names failed gate conditions when no issue was named", async () => {
  const conditions = [{ status: "ERROR", metricKey: "new_duplicated_lines_density", comparator: "GT", errorThreshold: "3", actualValue: "12.5" },
    { status: "ERROR", metricKey: "new_coverage", comparator: "LT", errorThreshold: "80", actualValue: "41" }, { status: "ERROR", metricKey: "new_odd_metric" }];
  const saved = await saveRejection(join(dir, "findings.json"), { status: "ERROR", issues: [], conditions }, { rule: vi.fn() });
  expect(saved.conditions).toEqual(["duplicated lines on new code (%): 12.5; the gate allows at most 3",
    "coverage on new code (%): 41; the gate allows at least 80", "new odd metric: unknown"]);
  expect(describeRejection(saved)).toContain('- Failed gate condition: "duplicated lines on new code (%): 12.5; the gate allows at most 3"');
  expect(describeRejection({ ...saved, conditions: [] })).toEqual([]);
});
it("keeps SonarQube's words quoted, short, redacted and on one line", () => {
  vi.stubEnv("SONAR_TOKEN", "synthetic-secret");
  expect(short("one\n\u0007two synthetic-secret", 100)).toBe("one two [REDACTED]");
  expect(short("alpha beta gamma", 12)).toBe("alpha beta…");
  const findings = Array.from({ length: 22 }, () => ({ file: "a.ts", message: 'Say "hi"' }));
  const lines = describeRejection({ time: "", findings, explanations: {}, conditions: [] });
  expect(lines).toHaveLength(22);
  expect(lines[1]).toBe('- a.ts, unnamed rule: "Say \\"hi\\""');
  expect(lines.at(-1)).toBe("- 2 more findings are not shown.");
});
