/**
 * Single CLI entry point, bundled by `npm run build:cli` into dist/cli.cjs for the Docker image
 * (no tsx or TypeScript sources needed at runtime). Dev: npx tsx --conditions=react-server scripts/cli.ts <cmd>
 */
import { runCli } from "../lib/server/commands/cli";

runCli(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
