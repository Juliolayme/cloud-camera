import { createUserCommand } from "./create-user";
import { cleanupMultipartCommand } from "./cleanup-multipart";
import { validateCommand } from "./validate";
import { migrateCommand } from "./migrate";

export const USAGE = `cloud-camera <command> [args]

  user:create <username> [--admin]           create a login (password: CC_USER_PASSWORD env or TTY prompt)
  cleanup:multipart [--older-than-hours N] [--dry-run]
                                             abort stale multipart uploads (default 24 h)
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
    case "cleanup:multipart":
      await cleanupMultipartCommand(args);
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
