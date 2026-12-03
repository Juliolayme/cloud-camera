import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Điều khoản sử dụng — Cloud Camera" };

/** Terms of use for an internal tool. Apple's standard EULA still applies to App Store downloads unless replaced in App Store Connect. */
export default function TermsPage() {
  const info = legalInfo();
  return (
    <LegalPage title="Điều khoản sử dụng" titleEn="Terms of Use" info={info}>
      <section>
        <h2>1. Đối tượng</h2>
        <p>Ứng dụng Cloud Camera được {info.orgName} cung cấp cho nhân viên và cộng tác viên có tài khoản do quản trị viên cấp. Không có đăng ký công khai.</p>
        <h2>2. Sử dụng đúng mục đích</h2>
        <ul>
          <li>Chỉ quay video phục vụ công việc theo hướng dẫn của {info.orgName}; tuân thủ pháp luật về hình ảnh, âm thanh và quyền riêng tư của người xuất hiện trong video.</li>
          <li>Không quay ở nơi cấm quay, không quay người khác khi chưa được phép theo quy định nội bộ và pháp luật.</li>
          <li>Không chia sẻ tài khoản; thông báo ngay cho quản trị viên khi mất máy để thu hồi thiết bị.</li>
        </ul>
        <h2>3. Quyền đối với nội dung</h2>
        <p>Video quay bằng Ứng dụng trong khuôn khổ công việc thuộc về {info.orgName} theo hợp đồng lao động/hợp tác. {info.orgName} chịu trách nhiệm lưu giữ và xoá theo <a href="/privacy">Chính sách quyền riêng tư</a>.</p>
        <h2>4. Giới hạn trách nhiệm</h2>
        <p>Ứng dụng được cung cấp “như hiện có”. Chất lượng video (độ phân giải, số khung hình) phụ thuộc vào thiết bị, nhiệt độ, pin và mạng; Ứng dụng hiển thị thông số thực tế và máy chủ kiểm định lại tệp. {info.orgName} không chịu trách nhiệm với thiệt hại gián tiếp do mất mạng, hết pin hoặc thiết bị bị gián đoạn.</p>
        <h2>5. Chấm dứt</h2>
        <p>{info.orgName} có thể khoá tài khoản hoặc thu hồi thiết bị bất cứ lúc nào. Khi chấm dứt hợp tác, tài khoản được xoá theo mục 5–6 của Chính sách quyền riêng tư.</p>
        <h2>6. Luật áp dụng</h2>
        <p>Điều khoản này tuân theo pháp luật {info.country}. Với bản tải từ App Store, Thoả thuận cấp phép tiêu chuẩn của Apple (Apple Standard EULA) cũng áp dụng.</p>
      </section>
      <hr />
      <section lang="en">
        <h2>Terms of Use (English)</h2>
        <p><strong>1. Who may use the App.</strong> Cloud Camera is provided by {info.orgName} to its staff and contractors with accounts issued by an administrator. There is no public sign-up.</p>
        <p><strong>2. Acceptable use.</strong> Record only work-related video as instructed by {info.orgName}; comply with laws on image, audio and privacy rights of people appearing in videos; do not record where prohibited; do not share accounts; report a lost device immediately so it can be revoked.</p>
        <p><strong>3. Content.</strong> Videos recorded with the App in the course of work belong to {info.orgName} under your employment or contractor agreement and are retained and deleted per the <a href="/privacy">Privacy Policy</a>.</p>
        <p><strong>4. Disclaimer.</strong> The App is provided “as is”. Video quality depends on the device, temperature, battery and network; the App shows actual values and the server re-verifies files. {info.orgName} is not liable for indirect damage caused by network loss, battery depletion or device interruptions.</p>
        <p><strong>5. Termination.</strong> {info.orgName} may disable accounts or revoke devices at any time. Accounts are deleted at the end of the engagement per the Privacy Policy.</p>
        <p><strong>6. Governing law.</strong> These terms are governed by the law of {info.country}. For App Store downloads, Apple’s Standard End User License Agreement also applies.</p>
      </section>
    </LegalPage>
  );
}
