const REDACTED = "[REDACTED]";

function redact(value: string): string {
  const tokens = [process.env.SONAR_TOKEN, process.env.GH_TOKEN, process.env.GITHUB_TOKEN]
    .filter((token): token is string => typeof token === "string" && token.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const token of tokens) value = value.split(token).join(REDACTED);
  return value
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sq[pau]_[A-Za-z0-9_-]+)\b/g, REDACTED)
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, `$1${REDACTED}`)
    .replace(/\b((?:SONAR_TOKEN|GH_TOKEN|GITHUB_TOKEN|access_token|token)\s*[:=]\s*["']?)[^"'&\s,;}]+/gi, `$1${REDACTED}`);
}

/** Writer can use test diagnostics, but never a deleted Referee checkout or its report. */
export function writerFeedback(text: string): string {
  const cleaned = redact(text).replace(/\x1b\[[0-9;]*m/g, "")
    .split(/\r?\n/).filter(line => !line.includes("JSON report written to"))
    .join("\n")
    .replace(/(?:file:\/\/)?(?:[A-Za-z]:)?[\\/][^\r\n\"'<>]*?[\\/]copies[\\/]referee-[\w-]+[\\/]?/g, "")
    .trim();
  return cleaned || "All tests passed with the bug in place, so the new test does not detect it.";
}

/** Safe diagnostics for logs, never the raw thrown value, stack or cause. */
export function errorDetails(error: unknown): { name: string; message: string } {
  let name = "Error";
  let message: string;
  try {
    if (error !== null && typeof error === "object" && "message" in error && typeof error.message === "string") {
      message = error.message;
      if ("name" in error && typeof error.name === "string") name = error.name;
    } else {
      message = String(error);
    }
  } catch {
    message = "Unknown error (diagnostic unavailable)";
  }
  return { name: redact(name), message: redact(message) };
}
