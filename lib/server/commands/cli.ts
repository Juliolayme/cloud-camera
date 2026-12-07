import { createUserCommand, listUsersCommand, setPasswordCommand } from "./create-user";
import { cleanupMultipartCommand } from "./cleanup-multipart";
import { cleanupRecordingsCommand } from "./cleanup-recordings";
import { validateCommand } from "./validate";
import { migrateCommand } from "./migrate";

export const USAGE = `cloud-camera <command> [args]

  user:create <username> [--admin|--guest]  create a login (guest: password min 3) (password: CC_USER_PASSWORD env, piped stdin, or hidden TTY prompt)
  user:password <username>                   reset a login's password (same password sources)
  user:list                                  list logins
  cleanup:multipart [--older-than-hours N] [--dry-run]
                                             abort stale multipart uploads (default 24 h)
  cleanup:recordings [--stale-hours N] [--dry-run]
                                             fail segment recordings without heartbeat, assemble stuck ones (default 6 h)
  validate <recordingId>                     run ffprobe validation for a completed recording
  migrate                                    apply the database schema
`;

/** Dispatch a CLI invocation; returns the process exit code. */
export async function runCli(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case "user:create":
      await createUserCommand(args);
      return 0;
    case "user:password":
      await setPasswordCommand(args);
      return 0;
    case "user:list":
      await listUsersCommand();
      return 0;
    case "cleanup:multipart":
      await cleanupMultipartCommand(args);
      return 0;
    case "cleanup:recordings":
      await cleanupRecordingsCommand(args);
      return 0;
    case "validate":
      return validateCommand(args);
    case "migrate":
      await migrateCommand();
      return 0;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(USAGE);
      return cmd ? 0 : 1;
    default:
      console.error(`Unknown command: ${cmd}\n\n${USAGE}`);
      return 1;
  }
}
