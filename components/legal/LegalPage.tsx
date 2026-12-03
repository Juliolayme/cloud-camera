import Link from "next/link";
import type { LegalInfo } from "@/lib/shared/legal";

/** Shared chrome for the public legal pages (no login required, readable by App Review). */
export default function LegalPage({ title, titleEn, info, children }: { title: string; titleEn: string; info: LegalInfo; children: React.ReactNode }) {
  return (
    <main className="app wide legal">
      <header className="topbar">
        <h1>{title}</h1>
        <nav className="links">
          <Link href="/privacy">Quyền riêng tư</Link>
          <Link href="/terms">Điều khoản</Link>
          <Link href="/support">Hỗ trợ</Link>
          <Link href="/login">Đăng nhập</Link>
        </nav>
      </header>
      <div className="card">
        <p className="muted" style={{ margin: 0 }}>
          {titleEn} · Cập nhật / Last updated: {info.updatedAt} · {info.orgName}
        </p>
        {children}
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        © {new Date(info.updatedAt).getFullYear()} {info.orgName}. Liên hệ / Contact: {info.email}
        {info.phone ? ` · ${info.phone}` : ""} · {info.address}
      </p>
    </main>
  );
}
