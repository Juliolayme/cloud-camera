import { stdin, stdout } from "node:process";
import { createUser, setUserPassword, listUsers } from "../auth";
import { getDb } from "../db";
import { minPasswordLength, passwordPolicyError, USERNAME_RE, type AccountRole } from "../../shared/password-policy";

function checkUsername(username: string | undefined, usage: string): string {
  if (!username) throw new Error(usage);
  if (!USERNAME_RE.test(username)) {
    throw new Error(
      `Invalid username "${username}": 3–64 characters, letters/digits/._- only, must start with a letter or digit\n` +
        `(Tên đăng nhập không hợp lệ: 3–64 ký tự, chỉ chữ/số/._-, bắt đầu bằng chữ hoặc số.)`,
    );
  }
  return username;
}

/** Read one line from a TTY without echoing it (password style). */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let buf = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          return resolve(buf);
        }
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          return reject(new Error("Cancelled"));
        }
        if (ch === "\u007f" || ch === "\b") {
          buf = buf.slice(0, -1);
          continue;
        }
        buf += ch;
      }
    };
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode?.(wasRaw ?? false);
      stdin.pause();
    };
    stdin.on("data", onData);
  });
}

/** Read all of a non-TTY stdin (e.g. `echo pass | ... exec -T ...`), first line only. */
async function readPipedLine(): Promise<string> {
  let data = "";
  stdin.setEncoding("utf8");
  for await (const chunk of stdin) data += chunk;
  return data.split(/\r?\n/)[0] ?? "";
}

async function obtainPassword(username: string, role: AccountRole = "user"): Promise<string> {
  let password = process.env.CC_USER_PASSWORD;
  if (!password) {
    if (stdin.isTTY) {
      password = await readHidden(`Password for ${username} (min ${minPasswordLength(role)} chars, not echoed): `);
      const again = await readHidden("Repeat password: ");
      if (password !== again) throw new Error("Passwords do not match (hai lần nhập không khớp)");
    } else {
      password = await readPipedLine();
      if (!password) {
        throw new Error(
          "No password: set CC_USER_PASSWORD, pipe it on stdin (docker compose exec -T ...), or run in an interactive terminal (docker compose exec -it ...)",
        );
      }
    }
  }
  const policyError = passwordPolicyError(password, role);
  if (policyError) throw new Error(policyError);
  return password;
}

/**
 * user:create <username> [--admin]
 * Password comes from CC_USER_PASSWORD, a piped stdin line, or a hidden TTY prompt (never from argv).
 */
export async function createUserCommand(args: string[]): Promise<void> {
  const username = checkUsername(
    args.find((a) => !a.startsWith("--")),
    "usage: user:create <username> [--admin|--guest]",
  );
  const role: AccountRole = args.includes("--admin") ? "admin" : args.includes("--guest") ? "guest" : "user";
  getDb();
  if (listUsers().some((u) => u.username === username)) {
    throw new Error(`User "${username}" already exists (đã tồn tại). Use user:password ${username} to reset the password.`);
  }
  const password = await obtainPassword(username, role);
  const user = createUser(username, password, role);
  console.log(`Created user ${user.username} (${user.role}) id=${user.id}`);
}

/** user:password <username> — reset a password (same password sources as user:create). */
export async function setPasswordCommand(args: string[]): Promise<void> {
  const username = checkUsername(args.find((a) => !a.startsWith("--")), "usage: user:password <username>");
  getDb();
  const existing = listUsers().find((u) => u.username === username);
  if (!existing) throw new Error(`User "${username}" not found`);
  const password = await obtainPassword(username, existing.role === "guest" ? "guest" : "user");
  setUserPassword(username, password);
  console.log(`Password updated for ${username}`);
}

/** user:list — print users (never prints hashes). */
export async function listUsersCommand(): Promise<void> {
  getDb();
  const users = listUsers();
  if (users.length === 0) {
    console.log("(no users yet — run: cloud-camera user:create <username>)");
    return;
  }
  for (const u of users) console.log(`${u.username}\t${u.role}\t${u.disabled ? "disabled" : "active"}\t${u.createdAt}`);
}
