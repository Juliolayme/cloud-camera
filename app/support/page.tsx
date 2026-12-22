import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";
import { getEnv } from "@/lib/server/env";
import { quotaText } from "@/lib/shared/quota-text";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Hỗ trợ — Cloud Camera" };

/** Support URL for App Store Connect: contact, FAQ, and how to delete an account. */
export default function SupportPage() {
  const info = legalInfo();
  const gb = getEnv().SELF_SIGNUP_QUOTA_GB;
  const subject = encodeURIComponent("[Cloud Camera] Yêu cầu hỗ trợ");
  return (
    <LegalPage title="Hỗ trợ" titleEn="Support" info={info}>
      <section>
        <h2>Liên hệ</h2>
        <p>
          Email: <a href={`mailto:${info.email}?subject=${subject}`}>{info.email}</a>
          {info.phone ? <> · Điện thoại: {info.phone}</> : null}
          {info.address ? <> · Địa chỉ: {info.address}</> : null}. Chúng tôi trả lời trong 2 ngày làm việc.
        </p>
        <h2>Bắt đầu</h2>
        <ol>
          <li>Mở ứng dụng, bấm <em>Tạo tài khoản</em>, nhập tên đăng nhập (3–64 ký tự, chữ không dấu/số/._-) và mật khẩu (tối thiểu 4 ký tự).</li>
          <li>Cho phép Camera và Micro, bấm nút đỏ để quay. Video tự tải lên khi có mạng, kể cả khi ứng dụng ở nền.</li>
          <li>Thẻ <em>Tải lên</em>: chọn ảnh/video trong điện thoại để sao lưu. Thẻ <em>Thư viện</em>: xem lại và xoá.</li>
        </ol>
        <h2>Xoá tài khoản</h2>
        <p>
          Trong ứng dụng iPhone hoặc Android: <em>Cài đặt › Xoá tài khoản</em>, xác nhận hai lần. Trên web: đăng nhập, vào <em>Bản ghi</em>, cuối trang chọn <em>Xoá tài khoản</em>.
          Tài khoản cùng mọi video, ảnh và dữ liệu liên quan bị xoá ngay và không thể khôi phục. Nếu không đăng nhập được, gửi email cho chúng tôi kèm tên đăng nhập.
        </p>
        <h2>Câu hỏi thường gặp</h2>
        <ul>
          <li><strong>Dung lượng bao nhiêu?</strong> Mỗi tài khoản tự đăng ký có {quotaText(gb)}. Xem mức đã dùng trong Cài đặt. Khi đầy, xoá bớt video trong Thư viện để quay tiếp.</li>
          <li><strong>Ai xem được video của tôi?</strong> Chỉ bạn. Ứng dụng không có chia sẻ công khai.</li>
          <li><strong>App báo “thiếu 1080p60”.</strong> Camera không khoá được 60 fps trong điều kiện hiện tại; chọn 1080p30 trong Cài đặt nếu máy nóng.</li>
          <li><strong>Video chưa lên máy chủ.</strong> Mở Thư viện để xem tiến độ; nếu bật “Chỉ Wi‑Fi”, hàng đợi chờ tới khi có Wi‑Fi.</li>
          <li><strong>App dừng quay giữa chừng.</strong> Do cuộc gọi đến, app ra nền, máy quá nóng, hết dung lượng máy hoặc hết hạn mức — phần đã quay vẫn được giữ và tải lên.</li>
          <li><strong>Quên mật khẩu.</strong> Tài khoản không gắn email nên không tự đặt lại được; gửi email cho chúng tôi kèm tên đăng nhập và thông tin về các video gần nhất để xác minh.</li>
        </ul>
      </section>
      <hr />
      <section lang="en">
        <h2>Support (English)</h2>
        <p>Email <a href={`mailto:${info.email}`}>{info.email}</a>{info.phone ? ` or call ${info.phone}` : ""}. We reply within 2 business days.</p>
        <p><strong>Getting started:</strong> open the app, tap <em>Create account</em>, choose a username (3–64 characters: letters, digits, . _ -) and a password (at least 4 characters). Allow Camera and Microphone and tap the red button to record. Videos upload automatically, also in the background. Use the Upload tab to back up photos/videos from your phone.</p>
        <p><strong>Delete your account:</strong> in the iPhone or Android app, <em>Settings › Delete account</em> and confirm twice; on the web, <em>Recordings › Delete account</em>. Your account and all videos and photos are deleted immediately and cannot be recovered. If you cannot sign in, email us with your username.</p>
        <p><strong>Storage:</strong> each self-registered account has {quotaText(gb, "en")}; usage is shown in Settings. <strong>Privacy:</strong> only you can see your videos; there is no public sharing.</p>
      </section>
    </LegalPage>
  );
}
