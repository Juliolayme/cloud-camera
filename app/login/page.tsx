"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiRequestError } from "@/lib/client/api-client";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Không thể đăng nhập");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app">
      <form className="card login" onSubmit={submit}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Cloud Camera</h1>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>
          Đăng nhập bằng tài khoản do quản trị viên cấp.
        </p>
        <input
          autoComplete="username"
          placeholder="Tên đăng nhập"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
        <div className="pwrow">
          <input
            type={showPw ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Mật khẩu"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="button" className="ghost" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Ẩn mật khẩu" : "Hiện mật khẩu"}>
            {showPw ? "Ẩn" : "Hiện"}
          </button>
        </div>
        {error && <div className="status danger"><span className="dot" /><div>{error}</div></div>}
        <button className="primary" disabled={busy} type="submit">
          {busy ? "Đang đăng nhập…" : "Đăng nhập"}
        </button>
        <p className="muted" style={{ margin: 0, fontSize: 12, textAlign: "center" }}>
          <a href="/privacy">Quyền riêng tư</a> · <a href="/terms">Điều khoản</a> · <a href="/support">Hỗ trợ</a>
        </p>
      </form>
    </main>
  );
}
