"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/api-client";
import type { RecordingSummary } from "@/lib/shared/types";
import { formatBytes, formatDuration } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";
import AccountCard from "./AccountCard";

export default function RecordingsList({ isAdmin = false }: { isAdmin?: boolean }) {
  const [items, setItems] = useState<RecordingSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    try {
      const { recordings } = await api.listRecordings();
      setItems(recordings);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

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

  return (
    <main className="app">
      <header className="topbar">
        <h1>Bản ghi</h1>
        <div className="links">
          {isAdmin && <Link href="/admin">Quản trị</Link>}
          <Link href="/">Camera</Link>
        </div>
      </header>
      {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}
      {items === null && !error && <div className="muted">Đang tải…</div>}
      {items?.length === 0 && <div className="muted">Chưa có bản ghi nào.</div>}
      {items?.map((r) => (
        <div className="card" key={r.id}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong style={{ fontSize: 14 }}>{new Date(r.createdAt).toLocaleString()}</strong>
            <ValidationBadge status={r.validationStatus} recordingStatus={r.status} />
          </div>
          <table>
            <tbody>
              <tr><th>Trạng thái</th><td>{r.status}{r.errorMessage ? ` — ${r.errorMessage}` : ""}</td></tr>
              <tr><th>Kích thước</th><td>{r.fileSize != null ? formatBytes(r.fileSize) : `${formatBytes(r.uploadedBytes)} (${r.uploadedParts} part)`}</td></tr>
              <tr><th>Thời lượng</th><td>{r.duration != null ? formatDuration(r.duration * 1000) : "—"}</td></tr>
              {r.mode === "file" ? (
                <tr><th>Tệp</th><td>{r.originalName ?? "—"} · {r.mimeType ?? "?"} · tải lên từ Thư viện iPhone</td></tr>
              ) : (
                <tr>
                  <th>Video</th>
                  <td>
                    {r.width && r.height ? `${r.width}×${r.height}` : "—"} · track {r.actualTrackFps ?? "?"} fps · mục tiêu {r.targetFps ?? "?"} fps
                    {r.verifiedAvgFps != null ? ` · file ${r.verifiedAvgFps.toFixed(1)} fps` : ""}
                  </td>
                </tr>
              )}
              {r.validationReport && (
                <tr>
                  <th>ffprobe</th>
                  <td>
                    {r.validationReport.video
                      ? `${r.validationReport.video.codec} ${r.validationReport.video.pixelFormat ?? ""} · avg ${r.validationReport.video.avgFrameRate ?? "?"} / r ${r.validationReport.video.rFrameRate ?? "?"} · đếm ${r.validationReport.video.countedFrames ?? "?"} frame · ${r.validationReport.overallBitrate ? (r.validationReport.overallBitrate / 1e6).toFixed(1) + " Mbps" : ""}`
                      : r.validationReport.rawError}
                    {r.validationReport.reasons.map((x, i) => (
                      <div key={i} className="muted">· {x}</div>
                    ))}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="row">
            {(r.status === "completed" || r.status === "validated" || r.status === "validating") && (
              <>
                {(r.mode !== "file" || (r.mimeType ?? "").startsWith("video/")) && <Link className="btn primary center" href={`/recordings/${r.id}`}>▶ Xem</Link>}
                <a className="btn center" href={`/api/recordings/${r.id}/download`}>Tải file</a>
              </>
            )}
            {r.mode !== "file" && (r.status === "completed" || r.status === "validated") && (
              <button disabled={busy === r.id} onClick={() => act(r.id, () => api.validate(r.id))}>Kiểm tra lại</button>
            )}
            {(r.status === "created" || r.status === "uploading" || r.status === "failed") && (
              <button className="danger" disabled={busy === r.id} onClick={() => { if (confirm("Huỷ upload dở và xoá part?")) void act(r.id, () => api.abort(r.id)); }}>
                Huỷ upload dở
              </button>
            )}
            {(r.status === "completed" || r.status === "validated" || r.status === "validating" || r.status === "aborted" || r.status === "failed") && (
              <button className="danger" disabled={busy === r.id} onClick={() => { if (confirm("Xoá vĩnh viễn bản ghi và file video?")) void act(r.id, () => api.deleteRecording(r.id)); }}>
                Xoá
              </button>
            )}
          </div>
        </div>
      ))}
      <AccountCard />
    </main>
  );
}
