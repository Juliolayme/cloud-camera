"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api-client";
import type { PlaybackInfo, RecordingSummary } from "@/lib/shared/types";
import { formatBytes, formatDuration } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";

const LIVE_POLL_MS = 5_000;

/**
 * Plays one recording. The server decides what is playable right now (/api/v1/recordings/:id/playback):
 *  - mp4: finished file via /api/recordings/:id/download (Range streaming or 302 to a presigned URL)
 *  - hls: segment recording still in progress / not yet assembled → fMP4 playlist. Safari plays it
 *    natively; other browsers load hls.js on demand. While live, the playlist is EVENT-type without
 *    ENDLIST so the player keeps polling for new segments (≈ one segment interval of delay).
 */
export default function RecordingPlayer({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const router = useRouter();
  const [rec, setRec] = useState<RecordingSummary | null>(null);
  const [play, setPlay] = useState<PlaybackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [photoFallback, setPhotoFallback] = useState(false);
  const [engine, setEngine] = useState<"native" | "hls.js" | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const attachedRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([api.getRecording(id), api.playback(id)]);
      setRec(r.recording);
      setPlay(p);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  // Keep polling while the recording is live or the server is still assembling.
  const polling = !!rec && ["created", "recording", "finishing", "assembling", "completed", "validating"].includes(rec.status);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => void load(), LIVE_POLL_MS);
    return () => clearInterval(t);
  }, [polling, load]);

  // Attach the media source once per (type,url); hls.js handles live playlist refreshes itself.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !play || play.type === "none" || !play.url) return;
    const key = `${play.type}:${play.url}`;
    if (attachedRef.current === key) return;
    attachedRef.current = key;
    hlsRef.current?.destroy();
    hlsRef.current = null;
    let cancelled = false;
    // State updates happen asynchronously (after the source is attached), not inside the effect body.
    const announce = (e: "native" | "hls.js") => queueMicrotask(() => { if (!cancelled) { setMediaError(null); setEngine(e); } });
    if (play.type === "mp4" || video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = play.url;
      announce("native");
      return () => {
        cancelled = true;
      };
    }
    import("hls.js").then(({ default: Hls }) => {
      if (cancelled || !Hls.isSupported()) {
        if (!cancelled) setMediaError("Trình duyệt này không phát được HLS; dùng Safari hoặc chờ file hoàn chỉnh.");
        return;
      }
      const hls = new Hls({ lowLatencyMode: false, liveSyncDurationCount: 2, xhrSetup: (xhr) => { xhr.withCredentials = true; } });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setMediaError(`HLS lỗi: ${data.details}`);
      });
      hls.loadSource(play.url!);
      hls.attachMedia(video);
      hlsRef.current = hls;
      announce("hls.js");
    });
    return () => {
      cancelled = true;
    };
  }, [play]);

  useEffect(() => () => hlsRef.current?.destroy(), []);

  const playable = !!play && play.type !== "none";
  const finished = !!rec && ["completed", "validating", "validated"].includes(rec.status);
  const segmentsMode = rec?.mode === "segments";
  const isPhoto = rec?.mode === "file" && (rec.mimeType ?? "").startsWith("image/");

  return (
    <main className="app">
      <header className="topbar">
        <h1>{play?.live ? "Đang quay (live)" : isPhoto ? "Xem ảnh" : "Xem bản ghi"}</h1>
        <div className="links">
          <Link href="/recordings">Thư viện</Link>
          {isAdmin && <Link href="/admin">Quản trị</Link>}
          <Link href="/">Camera</Link>
        </div>
      </header>
      {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}
      {!rec && !error && <div className="muted">Đang tải…</div>}
      {rec && (
        <>
          {isPhoto && finished ? (
            <div className="photo-view">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoFallback ? `/api/recordings/${id}/thumbnail` : `/api/recordings/${id}/download?redirect=1`}
                alt={rec.originalName ?? ""}
                onError={() => setPhotoFallback(true)}
              />
            </div>
          ) : playable ? (
            <div className="player">
              <video
                ref={videoRef}
                controls
                playsInline
                autoPlay={!!play?.live}
                muted={!!play?.live}
                preload="metadata"
                onError={() => setMediaError("Trình duyệt không phát được file này (codec/container). Hãy tải về để xem.")}
              />
            </div>
          ) : (
            <div className="status warn">
              <span className="dot" />
              <div>
                {play?.live ? "Đang quay, chưa có segment nào được xác nhận để xem." : `Bản ghi đang ở trạng thái ${rec.status}, chưa có gì để phát.`}
              </div>
            </div>
          )}
          {play?.type === "hls" && (
            <div className="muted" style={{ fontSize: 12 }}>
              {play.live ? "Live" : "Xem trước"} từ {play.segments ?? "?"} segment đã xác nhận ({play.durationMs ? formatDuration(play.durationMs) : "?"}) · {engine ?? "…"} · độ trễ ≈ 1–2 segment
            </div>
          )}
          {isPhoto && photoFallback && (
            <div className="muted" style={{ fontSize: 12 }}>Trình duyệt này không hiển thị được định dạng ảnh gốc (ví dụ HEIC) nên đang hiện bản xem trước. Bấm “Tải file” để lấy ảnh gốc.</div>
          )}
          {mediaError && <div className="status warn"><span className="dot" /><div>{mediaError}</div></div>}
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{new Date(rec.createdAt).toLocaleString()}</strong>
              {rec.mode === "file" && finished ? <span className="tag ok">Đã tải lên</span> : <ValidationBadge status={rec.validationStatus} recordingStatus={rec.status} />}
            </div>
            <div className="kv">
              <span className="k">Kích thước</span>
              <span>{rec.fileSize != null ? formatBytes(rec.fileSize) : segmentsMode ? `${formatBytes(rec.uploadedBytes)} (${rec.segmentsVerified ?? 0}${rec.segmentCount != null ? `/${rec.segmentCount}` : ""} segment)` : `${formatBytes(rec.uploadedBytes)} (${rec.uploadedParts} part)`}</span>
              <span className="k">Thời lượng</span><span>{rec.duration != null ? formatDuration(rec.duration * 1000) : rec.liveStats ? formatDuration(rec.liveStats.elapsedMs) : "—"}</span>
              {rec.mode === "file" && (<><span className="k">Tệp</span><span>{rec.originalName ?? "—"}</span></>)}
              {rec.mode !== "file" && <span className="k">Video</span>}
              {rec.mode !== "file" && <span>
                {rec.width && rec.height ? `${rec.width}×${rec.height}` : "—"} · track {rec.actualTrackFps ?? "?"} fps · mục tiêu {rec.targetFps ?? "?"} fps
                {rec.verifiedAvgFps != null ? ` · file ${rec.verifiedAvgFps.toFixed(1)} fps` : ""}
              </span>}
              {segmentsMode ? (
                <>
                  <span className="k">Nguồn</span><span>App iOS · segment {rec.segmentIntervalSec ?? "?"} s{rec.partial ? " · ghép một phần" : ""}</span>
                </>
              ) : (
                <>
                  <span className="k">MIME</span><span>{rec.mimeType ?? "—"}</span>
                </>
              )}
              {rec.liveStats && !finished && (
                <>
                  <span className="k">Máy</span>
                  <span>
                    {rec.liveStats.measuredFps != null ? `${rec.liveStats.measuredFps.toFixed(1)} fps` : "?"} · rớt {rec.liveStats.droppedFrames ?? 0} · chờ {formatBytes(rec.liveStats.pendingBytes)} ·{" "}
                    {rec.liveStats.uploadMbps != null ? `${rec.liveStats.uploadMbps.toFixed(1)} Mb/s` : "?"} · {rec.liveStats.network ?? "?"} · pin{" "}
                    {rec.liveStats.batteryLevel != null ? `${Math.round(rec.liveStats.batteryLevel * 100)}%` : "?"} · nhiệt {rec.liveStats.thermalState ?? "?"}
                  </span>
                </>
              )}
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
              {finished && <a className="center" href={`/api/recordings/${id}/download`}>Tải file</a>}
              {rec.mode !== "file" && (rec.status === "completed" || rec.status === "validated") && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api.validate(id);
                    } catch (e) {
                      alert((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Kiểm tra lại
                </button>
              )}
              <button
                className="danger"
                disabled={busy}
                onClick={async () => {
                  if (!confirm(rec.mode === "file" ? "Xoá vĩnh viễn tệp này trên máy chủ?" : "Xoá vĩnh viễn bản ghi này và file video?")) return;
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
