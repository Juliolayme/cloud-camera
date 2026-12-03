/** Bundle the operator CLI into a single CommonJS file that runs with plain `node` (used by the Docker image). */
import { build } from "esbuild";

await build({
  entryPoints: ["scripts/cli.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: "dist/cli.cjs",
  // "server-only" resolves to its empty react-server build; better-sqlite3 is a native module that
  // the Next standalone output already ships in node_modules.
  conditions: ["react-server"],
  external: ["better-sqlite3"],
  logLevel: "info",
  banner: { js: "#!/usr/bin/env node" },
});
