/** Run ffprobe validation for one recording: npm run validate -- <recordingId> */
import { validateRecording } from "../lib/server/validation/run";

const id = process.argv[2];
if (!id) {
  console.error("usage: npm run validate -- <recordingId>");
  process.exit(1);
}
validateRecording(id)
  .then((r) => {
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.verdict === "VALIDATION_FAILED" ? 2 : 0);
  })
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
