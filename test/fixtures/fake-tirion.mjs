#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { checkOutputSchema } from './schema.mjs';
const args = process.argv.slice(2);
checkOutputSchema(args);
if (args[0] === "sessions") {
  writeFileSync(join(process.env.TIRION_SESSION_STORAGE_DIR, "deletion.json"), JSON.stringify(args));
} else {
  const prompt = await text(process.stdin);
  writeFileSync("invocation.json", JSON.stringify({ args, prompt, pid: process.pid }));
  function finish(status, code, fields = {}) {
    process.exitCode = code;
    console.log(JSON.stringify({ outcome: { status }, ...fields }));
  }
  if (prompt === "hang") {
    const hold = setInterval(() => {}, 60_000);
    process.once("SIGTERM", () => {
      writeFileSync("signal", "SIGTERM");
      clearInterval(hold);
      finish("cancelled", 143);
    });
  }
  process.stderr.write("tirion: session sess_");
  await new Promise(done => setTimeout(done, 10));
  console.error("fake (headless)");
  if (prompt === "stubborn") {
    process.on("SIGTERM", () => writeFileSync("signal", "SIGTERM"));
    setInterval(() => {}, 60_000);
  } else if (prompt === "hang") { /* wait for SIGTERM */ }
  else if (prompt.startsWith("limit")) finish("failed", 1, { error: prompt.replace("limit", "usage_limit_reached") });
  else if (prompt === "sandbox") {
    console.error('old output'.repeat(1000) + '\nAssertion failed: push_jne_instr, file serialize.c, line 240; terminated by signal 6');
    finish('failed', 1);
  }
  else if (prompt === "disconnect") finish("failed", 75);
  else if (prompt === "bad-json") console.log("not json");
  else if (prompt === "killed") process.kill(process.pid, "SIGKILL");
  else if (prompt === "partial") finish("incomplete", 0, { final_text: "not done" });
  else if (prompt === "cancel") finish("cancelled", 143);
  else finish("completed", 0, { final_text: prompt, usage: {
    turn: { input_tokens: 23, output_tokens: 7, reasoning_output_tokens: 2, cached_input_tokens: 8 },
    session: { input_tokens: 1000, output_tokens: 28 },
  } });
}
