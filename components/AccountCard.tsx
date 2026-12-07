"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api-client";
import { formatBytes } from "@/lib/client/format";

/** Storage used / quota, sign-out and in-app account deletion (two confirmations). */
export default function AccountCard() {
  const router = useRouter();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.account>> | null>(null);
  const [step, setStep] = useState<0 | 1>(0);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.account().then(setInfo).catch(() => setInfo(null));
  }, []);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      router.replace("/login");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (!info) return null;
  const { usedBytes, quotaBytes } = info.storage;
  const pct = quotaBytes ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : null;
  return (
    <div className="card">
      <strong>Tài khoản: {info.user.username}</strong>
      <div className="muted" style={{ fontSize: 14 }}>
        Dung lượng đã dùng: {formatBytes(usedBytes)}
        {quotaBytes ? ` / ${formatBytes(quotaBytes)} (${pct}%)` : ""}
      </div>
      {pct !== null && (
        <div className="meter" aria-hidden="true"><div style={{ width: `${pct}%` }} className={pct >= 90 ? "danger" : undefined} /></div>
      )}
      <div className="row">
        <button onClick={async () => { await api.logout().catch(() => undefined); router.replace("/login"); }}>Đăng xuất</button>
        {step === 0 && <button className="danger" onClick={() => setStep(1)}>Xoá tài khoản…</button>}
      </div>
      {step === 1 && (
        <div className="status danger" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <div>
            Xoá vĩnh viễn tài khoản <strong>{info.user.username}</strong> cùng <strong>toàn bộ video và ảnh</strong> trên máy chủ. Không thể khôi phục.
            Gõ lại tên đăng nhập để xác nhận.
          </div>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={info.user.username} autoComplete="off" />
          {error && <div>{error}</div>}
          <div className="row">
            <button onClick={() => { setStep(0); setTyped(""); setError(null); }}>Huỷ</button>
            <button className="danger" disabled={busy || typed.trim() !== info.user.username} onClick={remove}>
              {busy ? "Đang xoá…" : "Xoá vĩnh viễn"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
