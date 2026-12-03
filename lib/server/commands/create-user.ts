import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createUser } from "../auth";
import { getDb } from "../db";

/**
 * user:create <username> [--admin]
 * Password comes from CC_USER_PASSWORD or an interactive TTY prompt (never from argv).
 */
export async function createUserCommand(args: string[]): Promise<void> {
  const username = args.find((a) => !a.startsWith("--"));
  const admin = args.includes("--admin");
  if (!username) throw new Error("usage: user:create <username> [--admin]");
  let password = process.env.CC_USER_PASSWORD;
  if (!password) {
    if (!stdin.isTTY) throw new Error("No TTY: set CC_USER_PASSWORD or run with an interactive terminal (docker compose exec -it)");
    const rl = readline.createInterface({ input: stdin, output: stdout });
    password = await rl.question(`Password for ${username}: `);
    rl.close();
  }
  if (!password || password.length < 10) throw new Error("Password must be at least 10 characters");
  getDb();
  const user = createUser(username, password, admin ? "admin" : "user");
  console.log(`Created user ${user.username} (${user.role}) id=${user.id}`);
}
