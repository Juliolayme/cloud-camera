"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RecorderController, type Snapshot } from "@/lib/client/recorder-controller";
import { QUALITY_MODES, type QualityMode } from "@/lib/shared/constants";
import { formatBytes, formatDuration, formatMbps } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";
import { api } from "@/lib/client/api-client";
import { netVerdict, requiredMbps } from "@/lib/client/net-test";

const QUALITY_ORDER = Object.keys(QUALITY_MODES) as QualityMode[];

function statusLabel(s: Snapshot): { cls: string; title: string; sub?: string } {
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
    case "ready": {
      const n = s.netCheck;
      const sub = s.message && s.message !== "Sẵn sàng quay." ? s.message : undefined;
      const need = requiredMbps(s.camera.quality).toFixed(0);
      if (n.state === "running") return { cls: "info", title: "Sẵn sàng quay · đang đo tốc độ upload…", sub };
      if (n.state === "failed") return { cls: "warn", title: "Sẵn sàng quay · không đo được mạng", sub: n.error ?? sub };
      if (n.state === "done" && n.uploadMbps !== null) {
        const v = netVerdict(n.uploadMbps, s.camera.quality);
        const up = n.uploadMbps.toFixed(1);
        if (v === "good") return { cls: "ok", title: `Mạng tốt: upload ~${up} Mb/s, cần ~${need}`, sub: `Đủ cho ${s.camera.quality}. Sẵn sàng quay.` };
        if (v === "marginal") return { cls: "warn", title: `Mạng sát ngưỡng: upload ~${up} Mb/s, cần ~${need}`, sub: "Có thể bị dồn hàng đợi; cân nhắc hạ chất lượng." };
        return { cls: "danger", title: `Mạng yếu: upload ~${up} Mb/s, cần ~${need}`, sub: "Không đủ cho chế độ này. Hãy hạ chất lượng hoặc đổi mạng." };
      }
      return { cls: "ok", title: "Sẵn sàng quay", sub };
    }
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
      return { cls: "ok", title: "Đang quay và upload song song" };
  }
}

function Hud({ s }: { s: Snapshot }) {
  const set = s.camera.settings;
  const q = QUALITY_MODES[s.camera.quality];
  const u = s.upload;
  const isRec = s.phase === "recording" || s.phase === "paused";
  const previewFps = s.previewFps?.supported ? s.previewFps.fps.toFixed(0) : "n/a";
  const trackFps = set?.frameRate ?? "?";
  const meets = s.camera.meetsRequest;
  const bufPct = u && u.partSize > 0 ? Math.min(100, Math.round((u.bufferedBytes / u.partSize) * 100)) : 0;
  const online = u ? u.online : typeof navigator !== "undefined" ? navigator.onLine : true;
  return (
    <div className="hud-stats" aria-live="off">
      <div>
        <span className="k">track </span>
        <span className={set && !meets ? "warnc" : ""}>{set ? `${set.width}×${set.height}@${trackFps}` : "—"}</span>
        <span className="k"> / yc {q.width}×{q.height}@{q.frameRate}</span>
      </div>
      <div>
        <span className="k">preview </span>{previewFps} fps
        <span className="k"> · bitrate </span>{q.videoBitsPerSecond / 1e6} Mb/s
      </div>
      {isRec || s.phase === "finishing" ? (
        <>
          <div>
            <span className="k">quay </span>{u ? formatMbps(u.generationMbps) : "—"}
            <span className="k"> · up </span>
            <span className={u?.fallingBehind ? "warnc" : "okc"}>{u ? formatMbps(u.uploadMbps) : "—"}</span>
            {u && u.inflightParts === 0 && <span className="k"> (chờ part)</span>}
          </div>
          <div>
            <span className="k">đã up </span>{formatBytes(u?.uploadedBytes ?? 0)}
            <span className="k"> ({u?.uploadedParts ?? 0} part)</span>
            {u && u.inflightParts > 0 && (
              <>
                <span className="k"> · đang gửi </span>{formatBytes(u.inflightSentBytes)}
              </>
            )}
          </div>
          <div>
            <span className="k">gom part </span>
            {formatBytes(u?.bufferedBytes ?? 0)}/{formatBytes(u?.partSize ?? 0)} ({bufPct}%)
          </div>
          <div>
            <span className="k">hàng đợi </span>
            <span className={s.pressure === "pause" || s.pressure === "hard" ? "badc" : s.pressure === "warn" ? "warnc" : ""}>
              {formatBytes(Math.max(0, (u?.pendingBytes ?? 0) - (u?.bufferedBytes ?? 0)))} · {u?.queuedParts ?? 0} chờ
            </span>
            <span className="k"> · </span>
            <span className={online ? "okc" : "badc"}>{online ? "online" : "offline"}</span>
            {u?.totalRetries ? <span className="warnc"> · retry {u.totalRetries}</span> : null}
          </div>
        </>
      ) : (
        <>
        <div>
          <span className="k">mạng </span>
          {s.netCheck.state === "running" ? (
            "đang đo…"
          ) : s.netCheck.state === "done" && s.netCheck.uploadMbps !== null ? (
            <>
              <span className={{ good: "okc", marginal: "warnc", poor: "badc" }[netVerdict(s.netCheck.uploadMbps, s.camera.quality)]}>
                up ~{s.netCheck.uploadMbps.toFixed(1)} Mb/s
              </span>
              <span className="k"> / cần ~{requiredMbps(s.camera.quality).toFixed(0)} · rtt {s.netCheck.rttMs?.toFixed(0)} ms</span>
            </>
          ) : s.netCheck.state === "failed" ? (
            <span className="badc">không đo được</span>
          ) : (
            "—"
          )}
        </div>
        <div>
          <span className="k">{s.storage?.backend === "local" ? "server" : "cloud"} </span>
          {s.storage?.backend === "local" && s.storage.freeBytes !== null ? `trống ${formatBytes(s.storage.freeBytes)}` : s.uploadState}
          <span className="k"> · </span>
          <span className={online ? "okc" : "badc"}>{online ? "online" : "offline"}</span>
        </div>
        </>
      )}
      <div>
        <span className="k">màn hình </span>
        {s.wakeLock === "active" ? "giữ sáng" : s.wakeLock === "unsupported" ? "tự tắt (ko wake lock)" : "tự tắt"}
        <span className="k"> · mic </span>{s.camera.audio ? "bật" : "tắt"}
      </div>
    </div>
  );
}

export default function RecorderScreen({ username, isAdmin = false }: { username: string; isAdmin?: boolean }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ctrl] = useState(() => new RecorderController());
  const [sheet, setSheet] = useState(false);
  const s = useSyncExternalStore(
    (cb) => ctrl.subscribe(() => cb()),
    () => ctrl.snapshot,
    () => ctrl.snapshot,
  );

  useEffect(() => {
    if (videoRef.current) void ctrl.init(videoRef.current);
    return () => ctrl.dispose();
  }, [ctrl]);

  const st = statusLabel(s);
  const q = QUALITY_MODES[s.camera.quality];
  const set = s.camera.settings;
  const isRec = s.phase === "recording" || s.phase === "paused";
  const canStart = s.phase === "ready";
  const canChange = s.phase === "ready" || s.phase === "camera-error" || s.phase === "completed" || s.phase === "failed";
  const timerMs = s.recorder?.recordedMs ?? 0;
  const showTimer = isRec || s.phase === "finishing";
  const mirrored = s.camera.facing === "user";

  const cycleQuality = () => {
    const i = QUALITY_ORDER.indexOf(s.camera.quality);
    void ctrl.setQuality(QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length]);
  };

  return (
    <main className="cam">
      <video ref={videoRef} autoPlay muted playsInline style={mirrored ? { transform: "scaleX(-1)" } : undefined} />

      <div className="hud">
        {s.phase !== "unsupported" && <Hud s={s} />}
        <div className="hud-right">
          {showTimer && (
            <div className={`hud-timer ${s.phase === "paused" ? "paused" : "rec"}`}>
              {s.phase === "paused" ? "PAUSED " : ""}
              {formatDuration(timerMs)}
            </div>
          )}
          <button className="hud-chip" onClick={cycleQuality} disabled={!canChange} aria-label="Đổi chất lượng">
            {s.camera.quality.replace("p", "p·")} · {q.videoBitsPerSecond / 1e6}M
          </button>
        </div>
      </div>

      {s.phase === "unsupported" && (
        <div className="overlay-card">
          <strong>Trình duyệt không được hỗ trợ</strong>
          <div className="muted">{s.message}</div>
          <Link href="/recordings">Xem bản ghi</Link>
        </div>
      )}

      {s.phase === "recovery" && s.recovery && (
        <div className="overlay-card">
          <strong>Phiên upload chưa hoàn tất</strong>
          <div>
            Bản ghi <code>{s.recovery.recordingId.slice(0, 8)}</code> bắt đầu lúc {new Date(s.recovery.startedAt).toLocaleString()} có{" "}
            {s.recovery.parts.length} part đã upload ({formatBytes(s.recovery.parts.reduce((n, p) => n + p.size, 0))}).
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Phần video còn nằm trong RAM khi trang bị đóng đã mất và không thể khôi phục. Bạn có thể hoàn tất file từ những part đã
            upload (video sẽ ngắn hơn thực tế) hoặc huỷ để xoá các part dở.
          </div>
          <div className="row">
            <button className="primary" onClick={() => ctrl.recoverFinalize()}>Hoàn tất phần đã upload</button>
            <button className="danger" onClick={() => ctrl.recoverAbort()}>Huỷ và xoá</button>
          </div>
        </div>
      )}

      {(s.phase === "completed" || s.phase === "failed") && s.result && (
        <div className="overlay-card">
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
                  File: {s.result.validationReport.video.width}×{s.result.validationReport.video.height} {s.result.validationReport.video.codec} · đo được{" "}
                  {s.result.validationReport.video.measuredFps ?? "?"} fps (avg {s.result.validationReport.video.avgFrameRate ?? "?"}, r{" "}
                  {s.result.validationReport.video.rFrameRate ?? "?"})
                </div>
                {s.result.validationReport.reasons.map((r, i) => (
                  <div key={i} className="muted">· {r}</div>
                ))}
              </>
            )}
            {s.result.validationStatus === "VALIDATION_FAILED" && s.result.validationReport?.rawError && (
              <div className="muted">Lỗi: {s.result.validationReport.rawError}</div>
            )}
            {s.phase === "failed" && s.message && <div className="muted">{s.message}</div>}
          </div>
          {(s.result.status === "completed" || s.result.status === "validated" || s.result.status === "validating") && (
            <a href={`/api/recordings/${s.result.id}/download?redirect=1`} target="_blank" rel="noreferrer">
              Tải file (link hết hạn sau 10 phút)
            </a>
          )}
          <button className="primary" onClick={() => ctrl.reset()}>Quay bản mới</button>
        </div>
      )}

      <div className="bottom">
        <div className={`statusline ${st.cls}`}>
          <span className="dot" />
          <div>
            <div>{st.title}</div>
            {st.sub && <small>{st.sub}</small>}
            {s.warning && <small style={{ color: "var(--warn)" }}>{s.warning}</small>}
          </div>
        </div>

        <div className="ctl">
          <div className="left">
            {isRec ? (
              s.phase === "recording" ? (
                <button className="round" onClick={() => ctrl.pause()} aria-label="Tạm dừng" title="Tạm dừng">❚❚</button>
              ) : (
                <button className="round" onClick={() => ctrl.resume()} disabled={s.autoPaused} aria-label="Tiếp tục" title="Tiếp tục">▶</button>
              )
            ) : (
              <>
                <LibraryButton refreshKey={s.phase} />
                <button className="round" onClick={() => setSheet(true)} aria-label="Thông tin & nhật ký" title="Thông tin">ⓘ</button>
              </>
            )}
          </div>

          <div>
            {canStart && (
              <button className="shutter" onClick={() => ctrl.start()} disabled={!s.recorderSupport?.chosen} aria-label="Bắt đầu quay" title="Bắt đầu quay">
                <span className="inner" />
              </button>
            )}
            {isRec && (
              <button className="shutter stop" onClick={() => ctrl.stop()} aria-label="Dừng & lưu" title="Dừng & lưu">
                <span className="inner" />
              </button>
            )}
            {(s.phase === "completed" || s.phase === "failed") && !s.result && (
              <button className="primary" onClick={() => ctrl.reset()}>Quay bản mới</button>
            )}
            {s.phase === "camera-error" && (
              <button className="primary" onClick={() => ctrl.openCamera()}>Thử mở camera lại</button>
            )}
            {(s.phase === "init" || s.phase === "camera-starting" || s.phase === "starting" || s.phase === "finishing") && (
              <button className="shutter" disabled aria-label="Đang xử lý"><span className="inner" /></button>
            )}
          </div>

          <div className="right">
            {isRec ? (
              <button
                className="round"
                onClick={() => {
                  if (confirm("Huỷ bản ghi này và xoá dữ liệu đã upload?")) void ctrl.discard();
                }}
                aria-label="Huỷ bản ghi"
                title="Huỷ bản ghi"
              >
                ✕
              </button>
            ) : (
              <button
                className="round"
                onClick={() => ctrl.setFacing(s.camera.facing === "environment" ? "user" : "environment")}
                disabled={!canChange}
                aria-label="Đổi camera"
                title="Đổi camera trước/sau"
              >
                ⟲
              </button>
            )}
          </div>
        </div>
      </div>

      {sheet && (
        <>
          <div className="sheet-backdrop" onClick={() => setSheet(false)} />
          <div className="sheet" role="dialog" aria-label="Thông tin & nhật ký">
            <div className="grab" />
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>{username}</strong>
              <span style={{ display: "flex", gap: 14 }}>
                <Link href="/recordings">Thư viện</Link>
                {isAdmin && <Link href="/admin">Quản trị</Link>}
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
              </span>
            </div>

            <h2>Cài đặt</h2>
            <div className="row">
              <label>
                <div className="muted" style={{ fontSize: 12 }}>Chất lượng (yêu cầu)</div>
                <select value={s.camera.quality} disabled={!canChange} onChange={(e) => ctrl.setQuality(e.target.value as QualityMode)}>
                  {QUALITY_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {k} · {QUALITY_MODES[k].videoBitsPerSecond / 1e6} Mbps
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <div className="muted" style={{ fontSize: 12 }}>Micro</div>
                <select value={s.camera.audio ? "on" : "off"} disabled={!canChange} onChange={(e) => ctrl.setAudio(e.target.value === "on")}>
                  <option value="on">Bật</option>
                  <option value="off">Tắt</option>
                </select>
              </label>
            </div>

            <h2>Mạng</h2>
            <div className="kv">
              <span className="k">Upload đo được</span>
              <span>{s.netCheck.uploadMbps !== null ? `${s.netCheck.uploadMbps.toFixed(1)} Mb/s` : s.netCheck.state === "running" ? "đang đo…" : "—"}</span>
              <span className="k">Cần cho {s.camera.quality}</span>
              <span>~{requiredMbps(s.camera.quality).toFixed(1)} Mb/s</span>
              <span className="k">RTT</span>
              <span>{s.netCheck.rttMs !== null ? `${s.netCheck.rttMs.toFixed(0)} ms` : "—"}</span>
              <span className="k">Đo lúc</span>
              <span>{s.netCheck.at ? new Date(s.netCheck.at).toLocaleTimeString() : "—"}</span>
            </div>
            {s.netCheck.error && <div className="muted" style={{ fontSize: 12 }}>Lỗi: {s.netCheck.error}</div>}
            <button onClick={() => void ctrl.checkNetwork()} disabled={s.netCheck.state === "running" || isRec}>
              Đo lại tốc độ upload
            </button>

            <h2>Chi tiết kỹ thuật</h2>
            <div className="kv">
              <span className="k">Recorder</span>
              <span>{s.recorder?.mimeType || s.recorderSupport?.chosen || "—"}</span>
              <span className="k">Bitrate yêu cầu / chọn</span>
              <span>
                {q.videoBitsPerSecond / 1e6} Mbps / {s.recorder?.videoBitsPerSecond ? `${(s.recorder.videoBitsPerSecond / 1e6).toFixed(1)} Mbps` : "n/a"}
              </span>
              <span className="k">Track</span>
              <span>{set ? `${set.width}×${set.height} @ ${set.frameRate ?? "?"} fps` : "—"}</span>
              <span className="k">Capabilities</span>
              <span>
                {s.camera.capabilities?.frameRate
                  ? `fps ${s.camera.capabilities.frameRate.min}–${s.camera.capabilities.frameRate.max}, max ${s.camera.capabilities.width?.max}×${s.camera.capabilities.height?.max}`
                  : "—"}
              </span>
              <span className="k">Chunks</span>
              <span>
                {s.recorder?.chunkCount ?? 0} · {formatBytes(s.recorder?.totalBytes ?? 0)}
              </span>
              <span className="k">Part size</span>
              <span>{formatBytes(s.upload?.partSize ?? 0)}</span>
              <span className="k">File FPS (ffprobe)</span>
              <span>{s.result?.verifiedAvgFps != null ? s.result.verifiedAvgFps.toFixed(1) : "chưa đo"}</span>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              Bốn chỉ số FPS khác nhau: yêu cầu ({q.frameRate}) · track ({set?.frameRate ?? "?"}) · preview (
              {s.previewFps?.supported ? s.previewFps.fps.toFixed(0) : "n/a"}) · file ({s.result?.verifiedAvgFps ?? "chưa đo"}). Chỉ chỉ số cuối chứng minh
              file đạt FPS.
            </div>
            {s.camera.notes.length > 0 && (
              <div className="muted" style={{ fontSize: 12 }}>{s.camera.notes.join(" · ")}</div>
            )}

            <h2>Nhật ký</h2>
            <pre className="log">{s.logs.join("\n")}</pre>
            <button onClick={() => setSheet(false)}>Đóng</button>
          </div>
        </>
      )}
    </main>
  );
}

/** Library shortcut next to the shutter (like the phone camera): latest finished item's thumbnail, or an icon. */
function LibraryButton({ refreshKey }: { refreshKey: string }) {
  const [thumbId, setThumbId] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api
      .listRecordings()
      .then(({ recordings }) => {
        if (cancelled) return;
        const latest = recordings.find((r) => ["completed", "validating", "validated"].includes(r.status));
        setThumbId(latest?.id ?? null);
        setBroken(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);
  return (
    <Link href="/recordings" className="lib-btn" aria-label="Thư viện" title="Thư viện">
      {thumbId && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/recordings/${thumbId}/thumbnail`} alt="" onError={() => setBroken(true)} />
      ) : (
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8.5" cy="8.5" r="1.8" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
      )}
    </Link>
  );
}
