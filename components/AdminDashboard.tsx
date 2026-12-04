"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/api-client";
import type { AdminLiveRecording, AdminOverview, AdminRecording, AdminUser, AuditEntryDto, DeviceDto } from "@/lib/shared/types";
import { formatBytes, formatDuration } from "@/lib/client/format";
import ValidationBadge from "./ValidationBadge";

type Tab = "live" | "recordings" | "devices" | "users" | "audit";

const TAB_LABEL: Record<Tab, string> = { live: "Live", recordings: "Video", devices: "Thiết bị", users: "Người dùng", audit: "Nhật ký" };

function shortModel(model: string | null): string {
  if (!model) return "?";
  const map: Record<string, string> = {
    "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max", "iPhone12,8": "iPhone SE 2",
    "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12", "iPhone13,3": "iPhone 12 Pro", "iPhone13,4": "iPhone 12 Pro Max",
    "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max", "iPhone14,4": "iPhone 13 mini", "iPhone14,5": "iPhone 13",
    "iPhone14,6": "iPhone SE 3", "iPhone14,7": "iPhone 14", "iPhone14,8": "iPhone 14 Plus", "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max",
    "iPhone15,4": "iPhone 15", "iPhone15,5": "iPhone 15 Plus", "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max",
  };
  return map[model] ?? model;
}

function ago(iso: string | null): string {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} s trước`;
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  if (s < 86400) return `${Math.round(s / 3600)} giờ trước`;
  return new Date(iso).toLocaleDateString();
}

function shortDevice(ua: string | null): string {
  if (!ua) return "—";
  const m = /iPhone OS (\d+_\d+)/.exec(ua) ?? /CPU OS (\d+_\d+)/.exec(ua);
  if (m) return `iPhone iOS ${m[1].replace("_", ".")}`;
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return ua.slice(0, 24);
}

export default function AdminDashboard({ username }: { username: string }) {
  const [tab, setTab] = useState<Tab>("recordings");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [recs, setRecs] = useState<AdminRecording[] | null>(null);
  const [audit, setAudit] = useState<AuditEntryDto[]>([]);
  const [live, setLive] = useState<AdminLiveRecording[] | null>(null);
  const [devices, setDevices] = useState<DeviceDto[]>([]);
  const [filterUser, setFilterUser] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, u, r, l] = await Promise.all([
        api.admin.overview(),
        api.admin.users(),
        api.admin.recordings({ user: filterUser, status: filterStatus, limit: 200 }),
        api.admin.live(),
      ]);
      setOverview(o);
      setUsers(u.users);
      setRecs(r.recordings);
      setLive(l.recordings);
      setDevices(l.devices);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filterUser, filterStatus]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    // Live tab refreshes at the app's heartbeat cadence; the rest every 15 s.
    const t = setInterval(() => void load(), tab === "live" ? 5_000 : 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load, tab]);

  useEffect(() => {
    if (tab !== "audit") return;
    const t = setTimeout(() => {
      api.admin.audit().then((a) => setAudit(a.entries)).catch((e) => setError((e as Error).message));
    }, 0);
    return () => clearTimeout(t);
  }, [tab]);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
      await load();
      if (tab === "audit") setAudit((await api.admin.audit()).entries);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="app wide">
      <header className="topbar">
        <h1>Quản trị</h1>
        <div className="links">
          <span className="muted">{username}</span>
          <Link href="/recordings">Bản ghi của tôi</Link>
          <Link href="/">Camera</Link>
        </div>
      </header>
      {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}

      {overview && (
        <div className="tiles">
          <div className="tile"><div className="label">Người dùng</div><div className="value">{overview.users}</div><div className="sub">{overview.disabledUsers} bị khoá</div></div>
          <div className="tile"><div className="label">Bản ghi</div><div className="value">{overview.recordings}</div><div className="sub">{overview.activeRecordings} đang quay/upload</div></div>
          <div className="tile"><div className="label">Đã lưu</div><div className="value">{formatBytes(overview.storedBytes)}</div><div className="sub">file hoàn chỉnh</div></div>
          <div className="tile">
            <div className="label">{overview.storage.backend === "local" ? "Đĩa server" : "Cloud"}</div>
            <div className="value">{overview.storage.freeBytes !== null ? formatBytes(overview.storage.freeBytes) : "—"}</div>
            <div className="sub">{overview.storage.totalBytes !== null ? `trống / ${formatBytes(overview.storage.totalBytes)}` : overview.storage.backend}</div>
          </div>
        </div>
      )}

      <div className="tabs">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "primary" : ""} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
            {t === "live" && live && live.length > 0 ? ` (${live.length})` : ""}
          </button>
        ))}
      </div>

      {tab === "live" && (
        <>
          {live === null && <div className="muted">Đang tải…</div>}
          {live?.length === 0 && <div className="muted">Không có máy nào đang quay (app iOS).</div>}
          {live?.map((r) => {
            const s = r.liveStats;
            const stale = r.staleSec != null && r.staleSec > 20;
            const dev = devices.find((d) => d.id === r.deviceId);
            return (
              <div className="card" key={r.id}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{r.username ?? "?"}</strong>
                    <span className="muted"> · {dev ? shortModel(dev.model) : r.deviceId?.slice(0, 8) ?? "?"} · bắt đầu {r.startedAt ? new Date(r.startedAt).toLocaleTimeString() : "—"}</span>
                  </div>
                  <span className={`tag ${stale ? "danger" : r.status === "recording" ? "ok" : ""}`}>
                    {stale ? `mất heartbeat ${r.staleSec} s` : r.status === "recording" ? "● đang quay" : r.status}
                  </span>
                </div>
                <div className="kv">
                  <span className="k">Video</span>
                  <span>{r.width}×{r.height} mục tiêu {r.targetFps} fps{s?.measuredFps != null ? ` · máy đo ${s.measuredFps.toFixed(1)} fps` : ""}{s?.droppedFrames ? ` · rớt ${s.droppedFrames}` : ""}</span>
                  <span className="k">Thời lượng</span><span>{s ? formatDuration(s.elapsedMs) : "—"} · segment xác nhận {r.segmentsVerified ?? 0}{r.segmentCount != null ? `/${r.segmentCount}` : ""}</span>
                  <span className="k">Upload</span>
                  <span>
                    {s ? `${formatBytes(s.uploadedBytes)} lên · ${formatBytes(s.pendingBytes)} chờ (${s.pendingSegments}) · ${s.uploadMbps != null ? `${s.uploadMbps.toFixed(1)} Mb/s` : "?"} · ${s.network ?? "?"}` : "—"}
                  </span>
                  <span className="k">Máy</span>
                  <span>
                    {s ? `pin ${s.batteryLevel != null ? `${Math.round(s.batteryLevel * 100)}%` : "?"}${s.lowPowerMode ? " (tiết kiệm pin)" : ""} · nhiệt ${s.thermalState ?? "?"} · trống ${s.freeDiskBytes != null ? formatBytes(s.freeDiskBytes) : "?"}` : "—"}
                  </span>
                </div>
                <div className="row">
                  <Link className="btn primary center" href={`/recordings/${r.id}`}>▶ Xem live</Link>
                </div>
              </div>
            );
          })}
        </>
      )}

      {tab === "devices" && (
        <div className="card">
          {devices.length === 0 && <div className="muted">Chưa có thiết bị nào đăng nhập từ app iOS.</div>}
          {devices.length > 0 && (
            <table>
              <thead>
                <tr><th>Người dùng</th><th>Máy</th><th>iOS / app</th><th>Hoạt động</th><th></th></tr>
              </thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id} className={d.revoked ? "muted" : undefined}>
                    <td>{d.username ?? d.userId.slice(0, 8)}</td>
                    <td title={d.id}>{d.name ?? shortModel(d.model)}<div className="muted" style={{ fontSize: 11 }}>{shortModel(d.model)} · {d.id.slice(0, 8)}</div></td>
                    <td>{d.osVersion ?? "?"}<div className="muted" style={{ fontSize: 11 }}>{d.appVersion ?? "?"}</div></td>
                    <td>{ago(d.lastSeenAt)}{d.revoked ? " · đã thu hồi" : ""}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button
                        className={`small${d.revoked ? "" : " danger"}`}
                        disabled={busy === d.id}
                        onClick={() => {
                          if (d.revoked || confirm(`Thu hồi thiết bị của ${d.username}? App sẽ bị đăng xuất; segment chưa upload vẫn nằm trên máy.`))
                            void act(d.id, () => api.admin.patchDevice(d.id, { revoked: !d.revoked }));
                        }}
                      >
                        {d.revoked ? "Cho phép lại" : "Thu hồi"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="muted" style={{ fontSize: 12 }}>
            Thu hồi = huỷ toàn bộ access/refresh token của thiết bị đó (ADR-0003). Người dùng đăng nhập lại trên cùng máy sẽ cần “Cho phép lại”.
          </div>
        </div>
      )}

      {tab === "recordings" && (
        <>
          <div className="row">
            <select value={filterUser} onChange={(e) => setFilterUser(e.target.value)}>
              <option value="">Tất cả người dùng</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.username}</option>
              ))}
            </select>
            <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="">Mọi trạng thái</option>
              {["recording", "finishing", "assembling", "uploading", "completed", "validating", "validated", "failed", "aborted"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          {recs === null && <div className="muted">Đang tải…</div>}
          {recs?.length === 0 && <div className="muted">Không có bản ghi.</div>}
          {recs?.map((r) => {
            const finished = ["completed", "validating", "validated"].includes(r.status);
            const segments = r.mode === "segments";
            const isFile = r.mode === "file";
            const previewable = segments && ["recording", "finishing", "assembling"].includes(r.status) && (r.segmentsVerified ?? 0) > 1;
            const playable = !isFile || (r.mimeType ?? "").startsWith("video/");
            return (
              <div className="card" key={r.id}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{r.username}</strong> <span className="muted">· {new Date(r.createdAt).toLocaleString()}</span>
                  </div>
                  <ValidationBadge status={r.validationStatus} recordingStatus={r.status} />
                </div>
                <div className="kv">
                  <span className="k">Thiết bị</span>
                  <span title={r.device ?? undefined}>
                    {isFile
                      ? `App iOS · ${shortModel(devices.find((d) => d.id === r.deviceId)?.model ?? null)} · tải lên từ Thư viện`
                      : `${segments ? `App iOS · ${shortModel(devices.find((d) => d.id === r.deviceId)?.model ?? null)}` : shortDevice(r.device)} · ${r.qualityMode ?? "?"}`}
                    {r.partial ? " · ghép một phần" : ""}
                  </span>
                  <span className="k">Kích thước</span>
                  <span>
                    {r.fileSize != null
                      ? formatBytes(r.fileSize)
                      : segments || isFile
                        ? `${formatBytes(r.uploadedBytes)} (${r.segmentsVerified ?? 0}${r.segmentCount != null ? `/${r.segmentCount}` : ""} ${isFile ? "phần" : "segment"})`
                        : `${formatBytes(r.uploadedBytes)} (${r.uploadedParts} part)`}
                  </span>
                  <span className="k">Thời lượng</span><span>{r.duration != null ? formatDuration(r.duration * 1000) : "—"}</span>
                  {isFile ? (
                    <><span className="k">Tệp</span><span>{r.originalName ?? "—"} · {r.mimeType ?? "?"}</span></>
                  ) : (
                    <>
                      <span className="k">Video</span>
                      <span>
                        {r.width && r.height ? `${r.width}×${r.height}` : "—"} · track {r.actualTrackFps ?? "?"} · file {r.verifiedAvgFps != null ? r.verifiedAvgFps.toFixed(1) : "?"} fps
                      </span>
                    </>
                  )}
                  {r.errorMessage && (<><span className="k">Lỗi</span><span>{r.errorMessage}</span></>)}
                </div>
                <div className="row">
                  {(finished || previewable) && playable && <Link className="btn primary center" href={`/recordings/${r.id}`}>▶ {finished ? "Xem" : "Xem live"}</Link>}
                  {finished && <a className="btn center" href={`/api/recordings/${r.id}/download`}>Tải</a>}
                  {!isFile && (r.status === "completed" || r.status === "validated") && (
                    <button disabled={busy === r.id} onClick={() => act(r.id, () => api.validate(r.id))}>Kiểm tra lại</button>
                  )}
                  <button
                    className="danger"
                    disabled={busy === r.id}
                    onClick={() => {
                      if (confirm(`Xoá bản ghi của ${r.username} (${r.fileSize != null ? formatBytes(r.fileSize) : "chưa hoàn tất"})?`)) void act(r.id, () => api.deleteRecording(r.id));
                    }}
                  >
                    Xoá
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}

      {tab === "users" && (
        <div className="card">
          <table>
            <thead>
              <tr><th>Tên</th><th>Vai trò</th><th>Bản ghi</th><th>Dung lượng</th><th>Gần nhất</th><th></th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.disabled ? "muted" : undefined}>
                  <td>{u.username}{u.disabled ? " (khoá)" : ""}</td>
                  <td>{u.role}</td>
                  <td>{u.recordings}</td>
                  <td>{formatBytes(u.bytes)}</td>
                  <td>{u.lastRecordingAt ? new Date(u.lastRecordingAt).toLocaleDateString() : "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {u.username !== username && (
                      <>
                        <button className="small" disabled={busy === u.id} onClick={() => act(u.id, () => api.admin.patchUser(u.id, { disabled: !u.disabled }))}>
                          {u.disabled ? "Mở khoá" : "Khoá"}
                        </button>{" "}
                        <button className="small" disabled={busy === u.id} onClick={() => act(u.id, () => api.admin.patchUser(u.id, { role: u.role === "admin" ? "user" : "admin" }))}>
                          {u.role === "admin" ? "Bỏ admin" : "Cho admin"}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted" style={{ fontSize: 12 }}>
            Tạo tài khoản / đặt lại mật khẩu bằng CLI trên server: <code>cloud-camera user:create &lt;tên&gt;</code>, <code>cloud-camera user:password &lt;tên&gt;</code>.
          </div>
        </div>
      )}

      {tab === "audit" && (
        <div className="card">
          {audit.length === 0 && <div className="muted">Chưa có hành động nào.</div>}
          <table>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(a.createdAt).toLocaleString()}</td>
                  <td>{a.actorName ?? a.actorId ?? "?"}</td>
                  <td>{a.action}</td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {a.targetId?.slice(0, 8)} {a.metadata ? JSON.stringify(a.metadata) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
