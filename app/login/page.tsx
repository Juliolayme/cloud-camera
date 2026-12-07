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
  const [mode, setMode] = useState<"login" | "register">("login");
  const registering = mode === "register";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (registering) await api.register(username.trim(), password);
      else await api.login(username.trim(), password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : registering ? "Không thể tạo tài khoản" : "Không thể đăng nhập");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app">
      <form className="card login" onSubmit={submit}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Cloud Camera</h1>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>
          {registering
            ? "Tạo tài khoản miễn phí: chỉ cần tên đăng nhập và mật khẩu (tối thiểu 4 ký tự). Video của bạn là riêng tư."
            : "Đăng nhập để quay và lưu video lên máy chủ."}
        </p>
        <input
          autoComplete="username"
          placeholder="Tên đăng nhập"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          {...(registering ? { minLength: 3, maxLength: 64, pattern: "[a-zA-Z0-9][a-zA-Z0-9._\\-]{2,63}", title: "3–64 ký tự: chữ không dấu, số, . _ -" } : {})}
        />
        <div className="pwrow">
          <input
            type={showPw ? "text" : "password"}
            autoComplete={registering ? "new-password" : "current-password"}
            placeholder={registering ? "Mật khẩu (tối thiểu 4 ký tự)" : "Mật khẩu"}
            minLength={registering ? 4 : undefined}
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
          {busy ? (registering ? "Đang tạo…" : "Đang đăng nhập…") : registering ? "Tạo tài khoản" : "Đăng nhập"}
        </button>
        <button type="button" className="ghost" onClick={() => { setMode(registering ? "login" : "register"); setError(null); }}>
          {registering ? "Đã có tài khoản? Đăng nhập" : "Chưa có tài khoản? Tạo tài khoản"}
        </button>
        {registering && (
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Khi tạo tài khoản, bạn đồng ý với <a href="/terms">Điều khoản</a> và <a href="/privacy">Chính sách quyền riêng tư</a>. Bạn có thể xoá tài khoản bất kỳ lúc nào.
          </p>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 12, textAlign: "center" }}>
          <a href="/privacy">Quyền riêng tư</a> · <a href="/terms">Điều khoản</a> · <a href="/support">Hỗ trợ</a>
        </p>
      </form>
    </main>
  );
}
