import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Hỗ trợ — Cloud Camera" };

/** Support URL for App Store Connect: contact, FAQ, and the account/data deletion request path. */
export default function SupportPage() {
  const info = legalInfo();
  const subject = encodeURIComponent("[Cloud Camera] Yêu cầu hỗ trợ");
  const del = encodeURIComponent("[Cloud Camera] Yêu cầu xoá tài khoản và dữ liệu");
  return (
    <LegalPage title="Hỗ trợ" titleEn="Support" info={info}>
      <section>
        <h2>Liên hệ</h2>
        <p>
          Email: <a href={`mailto:${info.email}?subject=${subject}`}>{info.email}</a>
          {info.phone ? <> · Điện thoại: {info.phone}</> : null}
          {info.address ? <> · Địa chỉ: {info.address}</> : null}. Giờ hỗ trợ: giờ hành chính ({info.country}). Chúng tôi trả lời trong 2 ngày làm việc.
        </p>
        <h2>Xoá tài khoản và dữ liệu</h2>
        <p>
          Gửi email tới <a href={`mailto:${info.email}?subject=${del}`}>{info.email}</a> với tên đăng nhập của bạn (từ cùng địa chỉ email đã đăng ký với {info.orgName}).
          Chúng tôi xác nhận trong 7 ngày và xoá tài khoản, thiết bị, phiên đăng nhập, bản ghi và số liệu kỹ thuật trong 30 ngày (trừ phần phải lưu theo luật).
          Trong lúc chờ, bạn có thể <em>Đăng xuất</em> trong Cài đặt (thu hồi mọi token trên máy) và xoá dữ liệu cục bộ trong Thư viện.
        </p>
        <h2>Câu hỏi thường gặp</h2>
        <ul>
          <li><strong>App báo “thiếu 1080p60”.</strong> Camera của máy không khoá được 60 fps ở 1080p trong điều kiện hiện tại; app tự dùng bậc thấp hơn và hiển thị thông số thật. Chọn 1080p30 trong Cài đặt nếu máy nóng.</li>
          <li><strong>Video chưa lên máy chủ.</strong> Mở Thư viện để xem tiến độ; upload tiếp tục ở nền khi có mạng. Nếu bật “Chỉ Wi‑Fi”, hàng đợi chờ tới khi có Wi‑Fi.</li>
          <li><strong>App dừng quay giữa chừng.</strong> Do cuộc gọi đến, app ra nền, máy quá nóng hoặc hết dung lượng — phần đã quay vẫn được giữ và tải lên.</li>
          <li><strong>App bị đóng khi đang quay.</strong> Mở lại, vào Thư viện › “Cần quyết định” › <em>Giữ phần đã quay</em>.</li>
          <li><strong>Không đăng nhập được.</strong> Tài khoản do quản trị viên cấp; nếu thiết bị bị thu hồi, hãy liên hệ quản trị viên để cho phép lại.</li>
        </ul>
      </section>
      <hr />
      <section lang="en">
        <h2>Support (English)</h2>
        <p>Email <a href={`mailto:${info.email}`}>{info.email}</a>{info.phone ? ` or call ${info.phone}` : ""}. We reply within 2 business days.</p>
        <p>
          <strong>Account and data deletion:</strong> email us with your username from the address registered with {info.orgName}. We acknowledge within 7 days and delete the account,
          devices, sessions, recordings and metrics within 30 days (except data we must retain by law). Meanwhile you can Sign out in Settings (revokes all tokens on the device) and delete local data in the Library.
        </p>
      </section>
    </LegalPage>
  );
}
