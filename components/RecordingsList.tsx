"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/api-client";
import type { RecordingSummary } from "@/lib/shared/types";
import { formatBytes, formatDuration } from "@/lib/client/format";
import { isUploadable, uploadFile } from "@/lib/client/file-upload";
import AccountCard from "./AccountCard";

type Filter = "all" | "recorded" | "manual" | "auto";
const FINISHED = ["completed", "validating", "validated"];

interface QueueItem {
  key: string;
  file: File;
  state: "waiting" | "uploading" | "done" | "failed" | "cancelled";
  sent: number;
  error?: string;
  ctrl?: AbortController;
}

export default function RecordingsList({ isAdmin = false }: { isAdmin?: boolean }) {
  const [items, setItems] = useState<RecordingSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  /** The upload loop reads this live list (same objects as `queue`), so files added mid-upload are picked up. */
  const queueRef = useRef<QueueItem[]>([]);

  const load = useCallback(async () => {
    try {
      const { recordings } = await api.listRecordings();
      setItems(recordings);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  // Admin › Tài khoản can switch manual upload off for this account; the server refuses it too.
  const [manualAllowed, setManualAllowed] = useState(true);
  // Only admins (isAdmin prop) get the source filters; everyone else just sees their files.
  useEffect(() => {
    api.account().then((a) => setManualAllowed(a.backup?.manual ?? true), () => {});
  }, []);

  const uploading = queue.some((q) => q.state === "waiting" || q.state === "uploading");
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  const patch = (key: string, p: Partial<QueueItem>) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...p } : x)));

  // One file at a time (each file already sends several parts in parallel).
  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (;;) {
        const nextItem = queueRef.current.find((x) => x.state === "waiting");
        if (!nextItem) break;
        const ctrl = new AbortController();
        nextItem.state = "uploading";
        patch(nextItem.key, { state: "uploading", ctrl, sent: 0 });
        try {
          await uploadFile(nextItem.file, (p) => patch(nextItem.key, { sent: p.sentBytes }), ctrl.signal);
          nextItem.state = "done";
          patch(nextItem.key, { state: "done", sent: nextItem.file.size, ctrl: undefined });
          void load();
        } catch (e) {
          const cancelled = ctrl.signal.aborted;
          nextItem.state = cancelled ? "cancelled" : "failed";
          patch(nextItem.key, { state: nextItem.state, error: cancelled ? undefined : (e as Error).message, ctrl: undefined });
          void load();
        }
      }
    } finally {
      running.current = false;
    }
  }, [load]);

  function addFiles(files: FileList | File[]) {
    const accepted = Array.from(files).filter(isUploadable);
    const skipped = Array.from(files).length - accepted.length;
    if (skipped > 0) alert(`Bỏ qua ${skipped} tệp không phải ảnh hoặc video.`);
    if (!accepted.length) return;
    const added: QueueItem[] = accepted.map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`, file, state: "waiting", sent: 0 }));
    queueRef.current = [...queueRef.current.filter((x) => x.state === "waiting" || x.state === "uploading"), ...added];
    setQueue((q) => [...q, ...added]);
    void pump();
  }

  function retry(item: QueueItem) {
    const again: QueueItem = { ...item, key: `${item.key}-r`, state: "waiting", sent: 0, error: undefined };
    queueRef.current = [...queueRef.current.filter((x) => x.state === "waiting" || x.state === "uploading"), again];
    setQueue((q) => [...q.filter((x) => x.key !== item.key), again]);
    void pump();
  }

  function cancel(item: QueueItem) {
    if (item.state === "uploading") item.ctrl?.abort();
    else {
      const live = queueRef.current.find((x) => x.key === item.key);
      if (live) live.state = "cancelled";
      patch(item.key, { state: "cancelled" });
    }
  }

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    try {
      await fn();
      await load();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const matches = (r: RecordingSummary, f: Filter) =>
    f === "all" ? true : f === "recorded" ? r.mode !== "file" : r.mode === "file" && (r.backupSource ?? "manual") === f;
  // Regular users never see auto-backup files (they upload silently in the background); admins see and filter all.
  const shown = (items ?? []).filter((r) => (isAdmin ? matches(r, filter) : !(r.mode === "file" && r.backupSource === "auto")));
  const counts = {
    all: items?.length ?? 0,
    recorded: items?.filter((r) => matches(r, "recorded")).length ?? 0,
    manual: items?.filter((r) => matches(r, "manual")).length ?? 0,
    auto: items?.filter((r) => matches(r, "auto")).length ?? 0,
  };
  const activeQueue = queue.filter((q) => q.state !== "cancelled");

  return (
    <main className="app library">
      <header className="topbar">
        <h1>Thư viện</h1>
        <div className="links">
          {isAdmin && <Link href="/admin">Quản trị</Link>}
          <Link href="/">Camera</Link>
        </div>
      </header>

      {!manualAllowed && (
        <section className="card muted">Quản trị viên đã tắt tải lên thủ công cho tài khoản này.</section>
      )}
      {manualAllowed && <section
        className={`card dropzone${dragging ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}
      >
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div style={{ flex: 2 }}>
            <strong>Tải ảnh / video lên</strong>
            <div className="muted" style={{ fontSize: 13 }}>Chọn hoặc kéo thả tệp vào đây. Tệp gốc được giữ nguyên, không nén lại.</div>
          </div>
          <button className="primary" style={{ flex: "none" }} onClick={() => inputRef.current?.click()}>Chọn tệp…</button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*,.mov,.heic,.heif,.mkv"
          multiple
          hidden
          onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
        />
        {activeQueue.length > 0 && (
          <ul className="queue">
            {activeQueue.map((q) => {
              const pct = q.file.size ? Math.min(100, Math.round((q.sent / q.file.size) * 100)) : 0;
              return (
                <li key={q.key} className={q.state}>
                  <div className="qname">
                    <span title={q.file.name}>{q.file.name}</span>
                    <span className="muted">{formatBytes(q.file.size)}</span>
                  </div>
                  <div className="bar"><span style={{ width: `${q.state === "done" ? 100 : pct}%` }} /></div>
                  <div className="qstate">
                    {q.state === "waiting" && <span className="muted">Đang chờ</span>}
                    {q.state === "uploading" && <span>{pct}%</span>}
                    {q.state === "done" && <span className="okc">Đã tải lên ✓</span>}
                    {q.state === "failed" && <span className="badc" title={q.error}>Lỗi: {q.error}</span>}
                    {(q.state === "waiting" || q.state === "uploading") && <button className="link" onClick={() => cancel(q)}>Huỷ</button>}
                    {q.state === "failed" && <button className="link" onClick={() => retry(q)}>Thử lại</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {activeQueue.length > 0 && !uploading && (
          <button className="link" style={{ alignSelf: "flex-start" }} onClick={() => { setQueue([]); queueRef.current = []; }}>Xoá danh sách</button>
        )}
      </section>}

      {isAdmin && <div className="chips">
        {(["all", "recorded", "manual", "auto"] as Filter[]).map((f) => (
          <button key={f} className={filter === f ? "chip on" : "chip"} onClick={() => setFilter(f)}>
            {f === "all" ? "Tất cả" : f === "recorded" ? "Video quay" : f === "manual" ? "Tải lên thủ công" : "Sao lưu tự động"} <span className="muted">{counts[f]}</span>
          </button>
        ))}
      </div>}

      {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}
      {items === null && !error && <div className="muted">Đang tải…</div>}
      {items !== null && shown.length === 0 && <div className="muted center" style={{ padding: 24 }}>Chưa có gì ở đây.</div>}

      <div className="lib-grid">
        {shown.map((r) => <Tile key={r.id} r={r} busy={busy === r.id} onAbort={() => act(r.id, () => api.abort(r.id))} />)}
      </div>
      <AccountCard />
    </main>
  );
}

function Tile({ r, busy, onAbort }: { r: RecordingSummary; busy: boolean; onAbort: () => void }) {
  const [noThumb, setNoThumb] = useState(false);
  const finished = FINISHED.includes(r.status);
  const isPhoto = r.mode === "file" && (r.mimeType ?? "").startsWith("image/");
  const unfinished = ["created", "uploading", "failed", "recording", "finishing", "assembling", "completing"].includes(r.status);
  const label = r.mode === "file" ? r.originalName ?? "Tệp" : new Date(r.createdAt).toLocaleString();
  const body = (
    <>
      <div className="lib-thumb">
        {finished && !noThumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/recordings/${r.id}/thumbnail`} alt="" loading="lazy" onError={() => setNoThumb(true)} />
        ) : (
          <div className="ph">{isPhoto ? "🖼" : "🎬"}</div>
        )}
        {r.duration != null && !isPhoto && <span className="dur">{formatDuration(r.duration * 1000)}</span>}
        {!finished && <span className={`st ${r.status === "failed" || r.status === "aborted" ? "bad" : ""}`}>{statusText(r.status)}</span>}
      </div>
      <div className="meta">
        <div className="name" title={label}>{label}</div>
        <div className="muted">
          {r.mode === "file" ? new Date(r.createdAt).toLocaleDateString() : r.width && r.height ? `${Math.min(r.width, r.height)}p` : "Video"}
          {" · "}
          {r.fileSize != null ? formatBytes(r.fileSize) : formatBytes(r.uploadedBytes)}
        </div>
      </div>
    </>
  );
  return (
    <div className="lib-tile">
      <Link href={`/recordings/${r.id}`}>{body}</Link>
      {unfinished && r.mode !== "segments" && (r.status === "created" || r.status === "uploading" || r.status === "failed") && (
        <button className="link danger-text" disabled={busy} onClick={() => { if (confirm("Huỷ phần tải lên dở này?")) onAbort(); }}>Huỷ tải dở</button>
      )}
    </div>
  );
}

function statusText(s: string): string {
  const m: Record<string, string> = {
    created: "Chờ tải", uploading: "Đang tải", completing: "Đang hoàn tất", recording: "Đang quay", finishing: "Đang gửi",
    assembling: "Đang ghép", failed: "Lỗi", aborted: "Đã huỷ",
  };
  return m[s] ?? s;
}
