import type {
  AdminLiveRecording,
  AdminOverview,
  AdminRecording,
  AdminUser,
  ApiError,
  AuditEntryDto,
  CompleteMultipartRequest,
  CompleteMultipartResponse,
  CreateRecordingRequest,
  CreateRecordingResponse,
  DeviceDto,
  ListPartsResponse,
  MultipartCreateResponse,
  PlaybackInfo,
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
  register: (username: string, password: string) => call<{ user: { id: string; username: string } }>("POST", "/api/auth/register", { username, password }),
  account: () => call<{ user: { id: string; username: string; role: string }; storage: { usedBytes: number; quotaBytes: number | null }; backup?: { manual: boolean; auto: boolean } }>("GET", "/api/v1/me"),
  deleteAccount: () => call<{ deleted: true }>("DELETE", "/api/v1/me", {}, 300_000),
  me: () => call<{ user: { id: string; username: string } | null }>("GET", "/api/auth/me"),
  listRecordings: () => call<{ recordings: RecordingSummary[] }>("GET", "/api/recordings"),
  createFile: (body: { name: string; contentType: string; size: number; lastModified?: string }) =>
    call<{ recording: RecordingSummary }>("POST", "/api/files", body),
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
  getRecording: (id: string) => call<{ recording: RecordingSummary }>("GET", `/api/recordings/${id}`),
  playback: (id: string) => call<PlaybackInfo>("GET", `/api/v1/recordings/${id}/playback`),
  deleteRecording: (id: string) => call<{ deleted: true; id: string }>("DELETE", `/api/recordings/${id}`, undefined, 60_000),
  admin: {
    overview: () => call<AdminOverview>("GET", "/api/admin/overview"),
    recordings: (q: { user?: string; status?: string; limit?: number; offset?: number } = {}) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
      const qs = p.toString();
      return call<{ recordings: AdminRecording[] }>("GET", `/api/admin/recordings${qs ? `?${qs}` : ""}`);
    },
    users: () => call<{ users: AdminUser[] }>("GET", "/api/admin/users"),
    patchUser: (id: string, body: { disabled?: boolean; role?: "user" | "admin" | "guest"; manualBackup?: boolean; autoBackup?: boolean; quotaMb?: number | null }) => call<{ user: AdminUser }>("PATCH", `/api/admin/users/${id}`, body),
    createUser: (body: { username: string; password: string; role: "guest" | "user" }) => call<{ user: AdminUser }>("POST", "/api/admin/users", body),
    setPassword: (id: string, password: string) => call<{ ok: true }>("POST", `/api/admin/users/${id}/password`, { password }),
    audit: () => call<{ entries: AuditEntryDto[] }>("GET", "/api/admin/audit"),
    live: () => call<{ recordings: AdminLiveRecording[]; devices: DeviceDto[] }>("GET", "/api/admin/live"),
    devices: () => call<{ devices: DeviceDto[] }>("GET", "/api/admin/devices"),
    patchDevice: (id: string, body: { revoked: boolean }) => call<{ device: DeviceDto }>("PATCH", `/api/admin/devices/${id}`, body),
  },
};
