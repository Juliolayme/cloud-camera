"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RecorderController, type Snapshot } from "@/lib/client/recorder-controller";
import { QUALITY_MODES, type QualityMode } from "@/lib/shared/constants";
import { formatBytes, formatDuration, formatMbps } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";
import { api } from "@/lib/client/api-client";

function uploadStateLabel(s: Snapshot): { cls: string; title: string; sub?: string } {
  const u = s.upload;
  switch (s.phase) {
    case "init":
      return { cls: "info", title: "Đang khởi tạo…" };
    case "unsupported":
      return { cls: "danger", title: "Trình duyệt không được hỗ trợ", sub: s.message ?? undefined };
    case "camera-starting":
      return { cls: "info", title: "Đang chuẩn bị camera…" };
    case "camera-error":
      return { cls: "danger", title: "Không mở được camera", sub: s.message ?? undefined };
    case "ready":
      return { cls: "ok", title: "Sẵn sàng quay", sub: s.message && s.message !== "Sẵn sàng quay." ? s.message : undefined };
    case "starting":
      return { cls: "info", title: "Đang tạo phiên upload…" };
    case "recovery":
      return { cls: "warn", title: "Phiên upload chưa hoàn tất", sub: s.message ?? undefined };
    case "finishing":
      return { cls: "info", title: s.message ?? "Đang hoàn tất…" };
    case "completed":
      return { cls: "ok", title: "Đã lưu thành công lên Cloud", sub: s.message ?? undefined };
    case "failed":
      return { cls: "danger", title: "Thất bại", sub: s.message ?? undefined };
    case "paused":
      return s.autoPaused
        ? { cls: "warn", title: "Tạm dừng vì upload chậm", sub: "Sẽ tự tiếp tục khi hàng đợi giảm." }
        : { cls: "warn", title: "Đã tạm dừng", sub: "Upload vẫn tiếp tục chạy." };
    case "recording":
    default:
      break;
  }
  switch (s.uploadState) {
    case "NETWORK_OFFLINE":
      return { cls: "danger", title: "Mất mạng — đang quay, chờ kết nối lại", sub: "Dữ liệu được giữ trong hàng đợi có giới hạn." };
    case "NETWORK_DEGRADED":
      return { cls: "warn", title: "Mạng yếu — đang thử lại", sub: u?.lastError ?? undefined };
    case "RECOVERING":
      return { cls: "warn", title: "Đang phục hồi upload", sub: u?.lastError ?? undefined };
    default:
      if (u?.fallingBehind || s.pressure === "warn") return { cls: "warn", title: "Đang quay — upload chậm hơn tốc độ quay" };
      return { cls: "ok", title: "Đang quay và upload" };
  }
}

export default function RecorderScreen({ username }: { username: string }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ctrl] = useState(() => new RecorderController());
  const s = useSyncExternalStore(
    (cb) => ctrl.subscribe(() => cb()),
    () => ctrl.snapshot,
    () => ctrl.snapshot,
  );

  useEffect(() => {
    if (videoRef.current) void ctrl.init(videoRef.current);
    return () => ctrl.dispose();
  }, [ctrl]);

  const st = uploadStateLabel(s);
  const q = QUALITY_MODES[s.camera.quality];
  const set = s.camera.settings;
  const isRec = s.phase === "recording" || s.phase === "paused";
  const canStart = s.phase === "ready";
  const canChange = s.phase === "ready" || s.phase === "camera-error" || s.phase === "completed" || s.phase === "failed";
  const timerMs = s.recorder?.recordedMs ?? 0;
  const u = s.upload;

  return (
    <main className="app">
      <header className="topbar">
        <h1>Cloud Camera</h1>
        <div className="links">
          <Link href="/recordings">Bản ghi</Link>
          <span className="muted">{username}</span>
          <a
            href="#"
            onClick={async (e) => {
              e.preventDefault();
              await api.logout();
              router.replace("/login");
            }}
          >
            Thoát
          </a>
        </div>
      </header>

      <section className="preview">
        <video ref={videoRef} autoPlay muted playsInline />
        {isRec && <div className="badge rec">{s.phase === "paused" ? "PAUSED" : "REC"}</div>}
        {!isRec && set && (
          <div className="badge">
            {set.width}×{set.height} @ {set.frameRate ?? "?"} fps (track)
          </div>
        )}
        {(isRec || s.phase === "finishing") && <div className="timer">{formatDuration(timerMs)}</div>}
      </section>

      <div className={`status ${st.cls}`}>
        <span className="dot" />
        <div>
          <div>{st.title}</div>
          {st.sub && <small>{st.sub}</small>}
        </div>
      </div>
      {s.warning && (
        <div className="status warn">
          <span className="dot" />
          <div>{s.warning}</div>
        </div>
      )}

      {s.phase === "recovery" && s.recovery && (
        <div className="card">
          <div>
            Bản ghi <code>{s.recovery.recordingId.slice(0, 8)}</code> bắt đầu lúc {new Date(s.recovery.startedAt).toLocaleString()} có{" "}
            {s.recovery.parts.length} part đã upload ({formatBytes(s.recovery.parts.reduce((n, p) => n + p.size, 0))}).
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Phần video còn nằm trong RAM khi trang bị đóng đã mất và không thể khôi phục. Bạn có thể hoàn tất file từ những part đã
            lên R2 (video sẽ ngắn hơn thực tế) hoặc huỷ để xoá các part dở.
          </div>
          <div className="row">
            <button className="primary" onClick={() => ctrl.recoverFinalize()}>Hoàn tất phần đã upload</button>
            <button className="danger" onClick={() => ctrl.recoverAbort()}>Huỷ và xoá</button>
          </div>
        </div>
      )}

      {s.phase !== "recovery" && s.phase !== "unsupported" && (
        <>
          <div className="grid">
            <label className="stat">
              <div className="label">Camera</div>
              <select value={s.camera.facing} disabled={!canChange} onChange={(e) => ctrl.setFacing(e.target.value as "environment" | "user")}>
                <option value="environment">Sau</option>
                <option value="user">Trước</option>
              </select>
            </label>
            <label className="stat">
              <div className="label">Chất lượng (yêu cầu)</div>
              <select value={s.camera.quality} disabled={!canChange} onChange={(e) => ctrl.setQuality(e.target.value as QualityMode)}>
                {(Object.keys(QUALITY_MODES) as QualityMode[]).map((k) => (
                  <option key={k} value={k}>
                    {k} · {QUALITY_MODES[k].videoBitsPerSecond / 1e6} Mbps
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid three">
            <div className="stat">
              <div className="label">Track thực tế</div>
              <div className="value small">{set ? `${set.width}×${set.height}` : "—"}</div>
              <div className="sub">{set?.frameRate ? `${set.frameRate} fps` : "fps ?"} · yêu cầu {q.frameRate}</div>
            </div>
            <div className="stat">
              <div className="label">Preview FPS</div>
              <div className="value">{s.previewFps?.supported ? s.previewFps.fps.toFixed(0) : "n/a"}</div>
              <div className="sub">{s.previewFps?.supported ? "rVFC đo được" : "không có rVFC"}</div>
            </div>
            <div className="stat">
              <div className="label">File FPS</div>
              <div className="value">{s.result?.verifiedAvgFps != null ? s.result.verifiedAvgFps.toFixed(1) : "—"}</div>
              <div className="sub">ffprobe sau upload</div>
            </div>
          </div>

          <div className="grid three">
            <div className="stat">
              <div className="label">Đã upload</div>
              <div className="value">{formatBytes(u?.uploadedBytes ?? 0)}</div>
              <div className="sub">{u?.uploadedParts ?? 0} part</div>
            </div>
            <div className="stat">
              <div className="label">Tốc độ upload</div>
              <div className="value">{u ? formatMbps(u.uploadMbps) : "—"}</div>
              <div className="sub">quay: {u ? formatMbps(u.generationMbps) : "—"}</div>
            </div>
            <div className="stat">
              <div className="label">Hàng đợi</div>
              <div className="value">{formatBytes(u?.pendingBytes ?? 0)}</div>
              <div className="sub">
                {u?.queuedParts ?? 0} chờ · {u?.inflightParts ?? 0} đang gửi · {s.pressure}
              </div>
            </div>
          </div>

          <div className="grid three">
            <div className="stat">
              <div className="label">Mạng</div>
              <div className="value small">{u ? (u.online ? "Online" : "Offline") : typeof navigator !== "undefined" && navigator.onLine ? "Online" : "Offline"}</div>
              <div className="sub">{u?.totalRetries ? `${u.totalRetries} lần thử lại` : "không lỗi"}</div>
            </div>
            <div className="stat">
              <div className="label">{s.storage?.backend === "local" ? "Server" : "Cloud"}</div>
              <div className="value small">{s.uploadState}</div>
              <div className="sub">
                {s.storage?.backend === "local" && s.storage.freeBytes !== null
                  ? `đĩa trống ${formatBytes(s.storage.freeBytes)}`
                  : (s.result?.status ?? "—")}
              </div>
            </div>
            <div className="stat">
              <div className="label">Màn hình</div>
              <div className="value small">{s.wakeLock === "active" ? "Giữ sáng" : s.wakeLock === "unsupported" ? "Không hỗ trợ" : "Tự tắt"}</div>
              <div className="sub">{s.wakeLock === "unsupported" ? "Tắt Auto-Lock trong Cài đặt" : "Wake Lock"}</div>
            </div>
          </div>

          <div className="controls">
            {canStart && (
              <button className="primary wide" onClick={() => ctrl.start()} disabled={!s.recorderSupport?.chosen}>
                ● Bắt đầu quay
              </button>
            )}
            {s.phase === "recording" && (
              <>
                <button onClick={() => ctrl.pause()}>❚❚ Tạm dừng</button>
                <button className="danger" onClick={() => ctrl.stop()}>■ Dừng & lưu</button>
              </>
            )}
            {s.phase === "paused" && (
              <>
                <button onClick={() => ctrl.resume()} disabled={s.autoPaused}>▶ Tiếp tục</button>
                <button className="danger" onClick={() => ctrl.stop()}>■ Dừng & lưu</button>
              </>
            )}
            {isRec && (
              <button
                className="ghost wide"
                onClick={() => {
                  if (confirm("Huỷ bản ghi này và xoá dữ liệu đã upload?")) void ctrl.discard();
                }}
              >
                Huỷ bản ghi
              </button>
            )}
            {(s.phase === "completed" || s.phase === "failed") && (
              <button className="primary wide" onClick={() => ctrl.reset()}>
                Quay bản mới
              </button>
            )}
            {s.phase === "camera-error" && (
              <button className="primary wide" onClick={() => ctrl.openCamera()}>
                Thử mở camera lại
              </button>
            )}
          </div>

          {s.result && (
            <div className="card">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>Kết quả</strong>
                <ValidationBadge status={s.result.validationStatus} recordingStatus={s.result.status} />
              </div>
              <div style={{ fontSize: 13 }}>
                {s.result.fileSize != null && <div>Kích thước: {formatBytes(s.result.fileSize)}</div>}
                {s.result.duration != null && <div>Thời lượng: {formatDuration(s.result.duration * 1000)}</div>}
                {s.result.validationReport?.video && (
                  <>
                    <div>
                      File: {s.result.validationReport.video.width}×{s.result.validationReport.video.height}{" "}
                      {s.result.validationReport.video.codec} · đo được {s.result.validationReport.video.measuredFps ?? "?"} fps (avg_frame_rate{" "}
                      {s.result.validationReport.video.avgFrameRate ?? "?"}, r_frame_rate {s.result.validationReport.video.rFrameRate ?? "?"})
                    </div>
                    {s.result.validationReport.reasons.map((r, i) => (
                      <div key={i} className="muted">· {r}</div>
                    ))}
                  </>
                )}
                {s.result.validationStatus === "VALIDATION_FAILED" && s.result.validationReport?.rawError && (
                  <div className="muted">Lỗi: {s.result.validationReport.rawError}</div>
                )}
              </div>
              {(s.result.status === "completed" || s.result.status === "validated" || s.result.status === "validating") && (
                <a href={`/api/recordings/${s.result.id}/download?redirect=1`} target="_blank" rel="noreferrer">
                  Tải file (link hết hạn sau 10 phút)
                </a>
              )}
            </div>
          )}
        </>
      )}

      <details>
        <summary>Chi tiết kỹ thuật & nhật ký</summary>
        <div style={{ marginTop: 8 }}>
          <div>
            Recorder: {s.recorder?.mimeType || s.recorderSupport?.chosen || "—"} · bitrate yêu cầu {q.videoBitsPerSecond / 1e6} Mbps · trình duyệt chọn{" "}
            {s.recorder?.videoBitsPerSecond ? `${(s.recorder.videoBitsPerSecond / 1e6).toFixed(1)} Mbps` : "n/a"}
          </div>
          <div>
            Chunks: {s.recorder?.chunkCount ?? 0} · {formatBytes(s.recorder?.totalBytes ?? 0)} · chunk cuối cách{" "}
            {s.recorder?.lastChunkAgoMs != null ? `${(s.recorder.lastChunkAgoMs / 1000).toFixed(1)}s` : "—"}
          </div>
          {s.camera.capabilities?.frameRate && (
            <div>
              Capabilities fps: {s.camera.capabilities.frameRate.min}–{s.camera.capabilities.frameRate.max}; width max {s.camera.capabilities.width?.max}; height
              max {s.camera.capabilities.height?.max}
            </div>
          )}
          <div className="muted">Audio: {s.camera.audio ? "bật" : "tắt"}{" "}
            {canChange && (
              <a href="#" onClick={(e) => { e.preventDefault(); void ctrl.setAudio(!s.camera.audio); }}>
                ({s.camera.audio ? "tắt" : "bật"})
              </a>
            )}
          </div>
          <div className="muted" style={{ marginTop: 6 }}>
            Bốn chỉ số FPS khác nhau: yêu cầu ({q.frameRate}) · track ({set?.frameRate ?? "?"}) · preview ({s.previewFps?.supported ? s.previewFps.fps : "n/a"}) · file
            ({s.result?.verifiedAvgFps ?? "chưa đo"}). Chỉ chỉ số cuối chứng minh file đạt FPS.
          </div>
          <pre className="log">{s.logs.join("\n")}</pre>
        </div>
      </details>
    </main>
  );
}
