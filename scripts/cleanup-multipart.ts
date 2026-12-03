import { runCli } from "../lib/server/commands/cli";
runCli(["cleanup:multipart", ...process.argv.slice(2)]).then((c) => process.exit(c)).catch((e: Error) => { console.error(e.message); process.exit(1); });
