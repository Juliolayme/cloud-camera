/**
 * Create a user: npm run user:create -- <username> [--admin]
 * The password is read from the CC_USER_PASSWORD env var or prompted on the TTY (never passed as an argv).
 */
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createUser } from "../lib/server/auth";
import { getDb } from "../lib/server/db";

async function main() {
  const args = process.argv.slice(2);
  const username = args.find((a) => !a.startsWith("--"));
  const admin = args.includes("--admin");
  if (!username) {
    console.error("usage: npm run user:create -- <username> [--admin]");
    process.exit(1);
  }
  let password = process.env.CC_USER_PASSWORD;
  if (!password) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    password = await rl.question(`Password for ${username}: `);
    rl.close();
  }
  if (!password || password.length < 10) {
    console.error("Password must be at least 10 characters");
    process.exit(1);
  }
  getDb();
  const user = createUser(username, password, admin ? "admin" : "user");
  console.log(`Created user ${user.username} (${user.role}) id=${user.id}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
