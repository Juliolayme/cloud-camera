import "server-only";
import { assembleRecording } from "./assemble";

/** Serial in-process queue (one ffmpeg at a time keeps CPU/disk bounded on a small VPS). */
const pending: { id: string; allowPartial: boolean }[] = [];
const queued = new Set<string>();
let running = false;

export function enqueueAssembly(recordingId: string, allowPartial = false): void {
  if (queued.has(recordingId)) return;
  queued.add(recordingId);
  pending.push({ id: recordingId, allowPartial });
  void drain();
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (pending.length > 0) {
      const job = pending.shift()!;
      queued.delete(job.id);
      try {
        await assembleRecording(job.id, { allowPartial: job.allowPartial });
      } catch (e) {
        console.error(`[assemble] ${job.id} failed: ${(e as Error).message.slice(0, 200)}`);
      }
    }
  } finally {
    running = false;
  }
}

export function assemblyQueueLength(): number {
  return pending.length + (running ? 1 : 0);
}
