import type {
  ApiError,
  CompleteMultipartRequest,
  CompleteMultipartResponse,
  CreateRecordingRequest,
  CreateRecordingResponse,
  ListPartsResponse,
  MultipartCreateResponse,
  RecordingSummary,
  SignPartRequest,
  SignPartResponse,
  UploadedPart,
} from "../shared/types";

/** Thrown for non-2xx API responses; carries the server's error code for state decisions. */
export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500 || this.status === 408;
  }
}

async function call<T>(method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: ctrl.signal,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : null;
    if (!res.ok) {
      const err = (data ?? {}) as Partial<ApiError>;
      throw new ApiRequestError(res.status, err.code ?? "HTTP_ERROR", err.error ?? `HTTP ${res.status}`, err.details);
    }
    return data as T;
  } finally {
    clearTimeout(t);
  }
}

export const api = {
  login: (username: string, password: string) => call<{ user: { id: string; username: string } }>("POST", "/api/auth/login", { username, password }),
  logout: () => call<{ ok: true }>("POST", "/api/auth/logout", {}),
  me: () => call<{ user: { id: string; username: string } | null }>("GET", "/api/auth/me"),
  listRecordings: () => call<{ recordings: RecordingSummary[] }>("GET", "/api/recordings"),
  createRecording: (body: CreateRecordingRequest) => call<CreateRecordingResponse>("POST", "/api/recordings/create", body),
  multipartCreate: (id: string) => call<MultipartCreateResponse>("POST", `/api/recordings/${id}/multipart/create`, {}),
  signPart: (id: string, body: SignPartRequest & { ack?: UploadedPart[] }) =>
    call<SignPartResponse>("POST", `/api/recordings/${id}/multipart/sign-part`, body),
  listParts: (id: string) => call<ListPartsResponse>("GET", `/api/recordings/${id}/multipart/list-parts`, undefined, 30_000),
  complete: (id: string, body: CompleteMultipartRequest) =>
    call<CompleteMultipartResponse>("POST", `/api/recordings/${id}/multipart/complete`, body, 60_000),
  abort: (id: string) => call<{ recording: RecordingSummary }>("POST", `/api/recordings/${id}/multipart/abort`, {}),
  status: (id: string) => call<{ recording: RecordingSummary }>("GET", `/api/recordings/${id}/status`),
  download: (id: string) => call<{ url: string; expiresAt: string }>("GET", `/api/recordings/${id}/download`),
  validate: (id: string) => call<{ queued: boolean }>("POST", `/api/recordings/${id}/validate`, {}),
  storage: () => call<{ backend: "local" | "s3"; freeBytes: number | null; totalBytes: number | null }>("GET", "/api/storage"),
};
