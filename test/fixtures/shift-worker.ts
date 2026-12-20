import { runCli } from "../../src/cli.ts";

// Every interruption and low-battery pause resumes through exactly the same command.
await runCli(["start", "--night", "plug", "--files", "price.js"]);
