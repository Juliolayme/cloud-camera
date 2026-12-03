import type { UploadedPart } from "../shared/types";

/**
 * Small, bounded persistence of the multipart *bookkeeping* (never video bytes) so a
 * reloaded page can offer to finalize or abort an interrupted upload.
 * Video chunks still in RAM when Safari dies are gone; we do not pretend otherwise.
 */
export interface PersistedSession {
  version: 1;
  recordingId: string;
  uploadId: string;
  objectKey: string;
  mimeType: string;
  startedAt: string;
  updatedAt: string;
  nextPartNumber: number;
  parts: UploadedPart[];
  /** Whether the recorder had already stopped when we last saved (then only completion is pending). */
  recorderStopped: boolean;
}

const KEY = "cloud-camera:active-session:v1";

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadPersistedSession(): PersistedSession | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (parsed.version !== 1 || !parsed.recordingId || !parsed.uploadId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePersistedSession(session: PersistedSession): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify({ ...session, updatedAt: new Date().toISOString() }));
  } catch {
    /* quota or private mode: recovery simply becomes unavailable */
  }
}

export function clearPersistedSession(): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
