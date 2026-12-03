import { runCli } from "../lib/server/commands/cli";
runCli(["migrate"]).then((c) => process.exit(c)).catch((e: Error) => { console.error(e.message); process.exit(1); });
