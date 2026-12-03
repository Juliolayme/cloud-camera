import "server-only";
import { validateRecording } from "./run";

/**
 * Minimal in-process serial queue so completing an upload returns immediately
 * while ffprobe runs in the background. One validation at a time keeps disk and
 * CPU bounded. For multi-instance deployments replace with a job queue
 * (BullMQ, Cloudflare Queues, etc.) and run `npm run validate <id>` in a worker.
 */
const pending: string[] = [];
const queued = new Set<string>();
let running = false;

export function enqueueValidation(recordingId: string): void {
  if (queued.has(recordingId)) return;
  queued.add(recordingId);
  pending.push(recordingId);
  void drain();
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (pending.length > 0) {
      const id = pending.shift()!;
      queued.delete(id);
      try {
        const report = await validateRecording(id);
        console.info(`[validate] ${id}: ${report.verdict}`);
      } catch (e) {
        console.error(`[validate] ${id} crashed: ${(e as Error).message.slice(0, 200)}`);
      }
    }
  } finally {
    running = false;
  }
}

export function validationQueueLength(): number {
  return pending.length + (running ? 1 : 0);
}
