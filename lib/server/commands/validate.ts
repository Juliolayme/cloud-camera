import { validateRecording } from "../validation/run";

/** validate <recordingId> — run ffprobe validation and print the report. */
export async function validateCommand(args: string[]): Promise<number> {
  const id = args[0];
  if (!id) throw new Error("usage: validate <recordingId>");
  const report = await validateRecording(id);
  console.log(JSON.stringify(report, null, 2));
  return report.verdict === "VALIDATION_FAILED" ? 2 : 0;
}
