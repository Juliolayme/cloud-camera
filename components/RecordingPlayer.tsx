"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api-client";
import type { RecordingSummary } from "@/lib/shared/types";
import { formatBytes, formatDuration } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";

/**
 * Plays one finished recording straight from /api/recordings/:id/download (local backend streams
 * with Range support; s3 backend 302s to a short-lived presigned URL). Owner or admin.
 */
export default function RecordingPlayer({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const router = useRouter();
  const [rec, setRec] = useState<RecordingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .getRecording(id)
        .then((r) => setRec(r.recording))
        .catch((e) => setError((e as Error).message));
    }, 0);
    return () => clearTimeout(t);
  }, [id]);

  const playable = rec && ["completed", "validating", "validated"].includes(rec.status);
  const src = `/api/recordings/${id}/download?redirect=1`;

  return (
    <main className="app">
      <header className="topbar">
        <h1>Xem bản ghi</h1>
        <div className="links">
          <Link href="/recordings">Bản ghi</Link>
          {isAdmin && <Link href="/admin">Quản trị</Link>}
          <Link href="/">Camera</Link>
        </div>
      </header>
      {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}
      {!rec && !error && <div className="muted">Đang tải…</div>}
      {rec && (
        <>
          {playable ? (
            <div className="player">
              <video
                controls
                playsInline
                preload="metadata"
                src={src}
                onError={() => setMediaError("Trình duyệt không phát được file này (codec/container). Hãy tải về để xem.")}
              />
            </div>
          ) : (
            <div className="status warn"><span className="dot" /><div>Bản ghi đang ở trạng thái {rec.status}, chưa có file hoàn chỉnh để phát.</div></div>
          )}
          {mediaError && <div className="status warn"><span className="dot" /><div>{mediaError}</div></div>}
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{new Date(rec.createdAt).toLocaleString()}</strong>
              <ValidationBadge status={rec.validationStatus} recordingStatus={rec.status} />
            </div>
            <div className="kv">
              <span className="k">Kích thước</span><span>{rec.fileSize != null ? formatBytes(rec.fileSize) : `${formatBytes(rec.uploadedBytes)} (${rec.uploadedParts} part)`}</span>
              <span className="k">Thời lượng</span><span>{rec.duration != null ? formatDuration(rec.duration * 1000) : "—"}</span>
              <span className="k">Video</span>
              <span>
                {rec.width && rec.height ? `${rec.width}×${rec.height}` : "—"} · track {rec.actualTrackFps ?? "?"} fps · mục tiêu {rec.targetFps ?? "?"} fps
                {rec.verifiedAvgFps != null ? ` · file ${rec.verifiedAvgFps.toFixed(1)} fps` : ""}
              </span>
              <span className="k">MIME</span><span>{rec.mimeType ?? "—"}</span>
              {rec.validationReport?.video && (
                <>
                  <span className="k">ffprobe</span>
                  <span>
                    {rec.validationReport.video.codec} {rec.validationReport.video.pixelFormat ?? ""} · avg {rec.validationReport.video.avgFrameRate ?? "?"} / r{" "}
                    {rec.validationReport.video.rFrameRate ?? "?"} · đếm {rec.validationReport.video.countedFrames ?? "?"} frame
                    {rec.validationReport.overallBitrate ? ` · ${(rec.validationReport.overallBitrate / 1e6).toFixed(1)} Mbps` : ""}
                  </span>
                </>
              )}
              {rec.errorMessage && (<><span className="k">Lỗi</span><span>{rec.errorMessage}</span></>)}
            </div>
            {rec.validationReport?.reasons.map((x, i) => (
              <div key={i} className="muted" style={{ fontSize: 12 }}>· {x}</div>
            ))}
            <div className="row">
              {playable && <a className="center" href={`/api/recordings/${id}/download`}>Tải file</a>}
              <button
                className="danger"
                disabled={busy}
                onClick={async () => {
                  if (!confirm("Xoá vĩnh viễn bản ghi này và file video?")) return;
                  setBusy(true);
                  try {
                    await api.deleteRecording(id);
                    router.replace(isAdmin ? "/admin" : "/recordings");
                  } catch (e) {
                    alert((e as Error).message);
                    setBusy(false);
                  }
                }}
              >
                Xoá
              </button>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
