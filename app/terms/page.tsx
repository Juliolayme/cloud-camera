import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";
import { getEnv } from "@/lib/server/env";
import { quotaText } from "@/lib/shared/quota-text";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Điều khoản sử dụng — Cloud Camera" };

/** Terms of use for the public app. Apple's Standard EULA also applies to App Store downloads. */
export default function TermsPage() {
  const info = legalInfo();
  const gb = getEnv().SELF_SIGNUP_QUOTA_GB;
  return (
    <LegalPage title="Điều khoản sử dụng" titleEn="Terms of Use" info={info}>
      <section>
        <h2>1. Tài khoản</h2>
        <p>
          Cloud Camera do {info.orgName} cung cấp. Bạn cần từ 16 tuổi trở lên để tạo tài khoản. Bạn chịu trách nhiệm giữ bí mật mật khẩu và mọi hoạt động trên tài khoản của mình.
          Tài khoản tự đăng ký được dùng miễn phí với hạn mức lưu trữ {quotaText(gb)}.
        </p>
        <h2>2. Sử dụng được phép</h2>
        <ul>
          <li>Nội dung bạn quay hoặc tải lên phải hợp pháp; tôn trọng quyền hình ảnh, âm thanh và quyền riêng tư của người xuất hiện trong video.</li>
          <li>Không quay ở nơi cấm quay; không quay hay tải lên nội dung khiêu dâm, bạo lực, xâm hại trẻ em, vi phạm bản quyền hoặc nội dung trái pháp luật.</li>
          <li>Không dùng dịch vụ để phát tán, lưu trữ thay cho người khác, tạo hàng loạt tài khoản hay làm quá tải máy chủ.</li>
        </ul>
        <h2>3. Nội dung của bạn</h2>
        <p>
          Bạn giữ toàn bộ quyền đối với video và ảnh của mình. Nội dung là riêng tư, không được chia sẻ công khai. Bạn cho phép chúng tôi lưu trữ, xử lý kỹ thuật (ghép đoạn, tạo ảnh thu nhỏ,
          kiểm tra tệp) và hiển thị lại cho chính bạn, chỉ để cung cấp dịch vụ. Xem thêm <a href="/privacy">Chính sách quyền riêng tư</a>.
        </p>
        <h2>4. Báo cáo vi phạm</h2>
        <p>Gửi báo cáo tới <a href={`mailto:${info.email}`}>{info.email}</a>. Chúng tôi có thể xoá nội dung và khoá tài khoản vi phạm các điều trên hoặc pháp luật.</p>
        <h2>5. Giới hạn trách nhiệm</h2>
        <p>
          Dịch vụ được cung cấp “như hiện có”, miễn phí và có thể thay đổi. Hãy giữ bản sao quan trọng ở nơi khác. Chất lượng video phụ thuộc thiết bị, nhiệt độ, pin và mạng.
          {info.orgName} không chịu trách nhiệm với thiệt hại gián tiếp do mất mạng, hết pin, gián đoạn dịch vụ hay mất dữ liệu ngoài khả năng kiểm soát hợp lý.
        </p>
        <h2>6. Chấm dứt</h2>
        <p>Bạn có thể xoá tài khoản bất cứ lúc nào trong Ứng dụng (Cài đặt › Xoá tài khoản). Chúng tôi có thể khoá tài khoản vi phạm. Khi xoá, mọi dữ liệu bị xoá như mô tả trong Chính sách quyền riêng tư.</p>
        <h2>7. Luật áp dụng</h2>
        <p>Điều khoản này tuân theo pháp luật {info.country}. Với bản tải từ App Store, Thoả thuận cấp phép tiêu chuẩn của Apple (Apple Standard EULA) cũng áp dụng.</p>
      </section>
      <hr />
      <section lang="en">
        <h2>Terms of Use (English)</h2>
        <p><strong>1. Accounts.</strong> Cloud Camera is provided by {info.orgName}. You must be 16 or older to create an account. Keep your password secret; you are responsible for activity on your account. Self-registered accounts are free with a storage quota of {quotaText(gb, "en")}.</p>
        <p><strong>2. Acceptable use.</strong> Content you record or upload must be lawful and respect the image, audio and privacy rights of people in it. Do not record where prohibited; do not record or upload pornographic, violent, child-abuse, infringing or otherwise illegal content; do not use the service to distribute content, host files for others, mass-create accounts or overload the servers.</p>
        <p><strong>3. Your content.</strong> You keep all rights to your videos and photos. Content is private and never shared publicly. You allow us to store and technically process it (joining segments, thumbnails, file checks) and show it back to you, only to provide the service. See the <a href="/privacy">Privacy Policy</a>.</p>
        <p><strong>4. Reporting abuse.</strong> Email <a href={`mailto:${info.email}`}>{info.email}</a>. We may remove content and disable accounts that break these terms or the law.</p>
        <p><strong>5. Disclaimer.</strong> The service is provided “as is”, free of charge, and may change. Keep important copies elsewhere. Video quality depends on device, temperature, battery and network. {info.orgName} is not liable for indirect damage from network loss, battery depletion, service interruptions or data loss beyond reasonable control.</p>
        <p><strong>6. Termination.</strong> You can delete your account at any time in the App (Settings › Delete account). We may disable accounts that break these terms. Deletion removes your data as described in the Privacy Policy.</p>
        <p><strong>7. Governing law.</strong> These terms are governed by the law of {info.country}. For App Store downloads, Apple’s Standard End User License Agreement also applies.</p>
      </section>
    </LegalPage>
  );
}
