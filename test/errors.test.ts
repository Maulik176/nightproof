import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { errorDetails, writerFeedback } from "../src/errors.ts";

beforeEach(() => {
  for (const key of ["SONAR_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]) vi.stubEnv(key, "");
});
afterEach(() => { vi.unstubAllEnvs(); });

it.each(["/tmp/night/copies/referee-1-2-abc/", "/Users/a project/night/copies/referee-1-2-abc/", "file:///tmp/night/copies/referee-1-2-abc/", "C:\\night\\copies\\referee-1-2-abc\\"])("removes the Referee root but keeps useful test diagnostics: %s", root => {
  expect(writerFeedback(`AssertionError: expected 2 to be 1\n at ${root}src/test.ts:8:4\nJSON report written to ${root}report.json`))
    .toBe("AssertionError: expected 2 to be 1\n at src/test.ts:8:4");
});
it("keeps unrelated diagnostics between multiple Referee paths on one line", () => {
  const first = "/tmp/night/copies/referee-1-2-abc/", second = "/tmp/night/copies/referee-3-4-def/";
  expect(writerFeedback(`See /tmp/unrelated first. Assertion at ${first}src/a.ts:4, then at ${second}src/b.ts:8.`))
    .toBe("See /tmp/unrelated first. Assertion at src/a.ts:4, then at src/b.ts:8.");
});
it.each(["", " \n", "\u001b[32mJSON report written to /tmp/report.json\u001b[0m\n"])("explains an empty rejection instead of sending reporter chatter: %j", output => {
  expect(writerFeedback(output)).toBe("All tests passed with the bug in place, so the new test does not detect it.");
});
it("leaves long slash-heavy diagnostics unchanged when they contain no Referee path", () => {
  const diagnostic = "Assertion failed: /" + "segment/".repeat(50_000) + "end";
  expect(writerFeedback(diagnostic)).toBe(diagnostic);
  expect(writerFeedback("at /copies/referee-1-2-abc/src/test.ts:2")).toBe("at src/test.ts:2");
});
it("retains useful error diagnostics but never stack or cause", () => {
  const error = new TypeError("Could not read the checkpoint", { cause: new Error("private cause") });
  expect(errorDetails(error)).toEqual({ name: "TypeError", message: "Could not read the checkpoint" });
});
it("redacts every exact configured credential in names and messages, including repeats and overlapping values", () => {
  vi.stubEnv("SONAR_TOKEN", "fake.sonar+/value");
  vi.stubEnv("GH_TOKEN", "fake-prefix");
  vi.stubEnv("GITHUB_TOKEN", "fake-prefix-longer");
  const error = new Error("fake.sonar+/value fake-prefix-longer fake-prefix fake.sonar+/value");
  error.name = "Failure:fake.sonar+/value:fake-prefix-longer:fake-prefix";
  expect(errorDetails(error)).toEqual({ name: "Failure:[REDACTED]:[REDACTED]:[REDACTED]",
    message: "[REDACTED] [REDACTED] [REDACTED] [REDACTED]" });
});
it.each(["ghp_fakePersonal", "gho_fakeOAuth", "ghu_fakeUser", "ghs_fakeServer", "ghr_fakeRefresh",
  "github_pat_fakeFineGrained", "sqp_fakeSonar", "sqa_fakeAnalysis", "squ_fakeUser"])("redacts recognizable embedded token forms: %s", token => {
  expect(errorDetails({ name: token, message: `Rejected ${token}` })).toEqual({ name: "[REDACTED]", message: "Rejected [REDACTED]" });
});
it("redacts bearer credentials and token parameters even without environment values", () => {
  expect(errorDetails("Authorization: Bearer fake.access-token==; /api?access_token=private-value&other=ok"))
    .toEqual({ name: "Error", message: "Authorization: Bearer [REDACTED]; /api?access_token=[REDACTED]&other=ok" });
  expect(errorDetails("SONAR_TOKEN='private-value', GH_TOKEN=another-value GITHUB_TOKEN: \"last-value\""))
    .toEqual({ name: "Error", message: "SONAR_TOKEN='[REDACTED]', GH_TOKEN=[REDACTED] GITHUB_TOKEN: \"[REDACTED]\"" });
});
it.each([null, undefined, 42, false, "plain failure", {}, { message: 42 }])("handles non-Error throws: %j", value => {
  expect(errorDetails(value)).toEqual({ name: "Error", message: String(value) });
});
it("keeps plain-object messages and survives hostile diagnostic getters or string conversion", () => {
  expect(errorDetails({ message: "checkpoint missing" })).toEqual({ name: "Error", message: "checkpoint missing" });
  for (const value of [{ get message() { throw new Error("private"); } }, { toString() { throw new Error("private"); } }]) {
    expect(errorDetails(value)).toEqual({ name: "Error", message: "Unknown error (diagnostic unavailable)" });
  }
});
