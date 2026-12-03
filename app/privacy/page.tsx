import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chính sách quyền riêng tư — Cloud Camera", robots: { index: true } };

/**
 * Public privacy policy for the Cloud Camera iOS app and web app (App Store Review Guideline 5.1.1,
 * App Store Connect "Privacy Policy URL", and the in-app link in Settings). Vietnamese first, English below.
 * Everything stated here must match what the code actually does (see docs/privacy-and-security.md).
 */
export default function PrivacyPage() {
  const info = legalInfo();
  return (
    <LegalPage title="Chính sách quyền riêng tư" titleEn="Privacy Policy" info={info}>
      <section>
        <h2>1. Phạm vi</h2>
        <p>
          Chính sách này áp dụng cho ứng dụng iOS <strong>Cloud Camera</strong> và ứng dụng web tại <code>{info.siteOrigin}</code>
          (gọi chung là “Ứng dụng”) do <strong>{info.orgName}</strong> (“chúng tôi”) vận hành cho nhân viên và cộng tác viên của mình.
          Ứng dụng dùng để quay video công việc và tải lên máy chủ của chúng tôi. Ứng dụng không dành cho công chúng và không
          dành cho trẻ em dưới 13 tuổi.
        </p>
      </section>
      <section>
        <h2>2. Dữ liệu chúng tôi thu thập và lý do</h2>
        <table>
          <thead><tr><th>Dữ liệu</th><th>Khi nào</th><th>Mục đích</th><th>Lưu ở đâu / bao lâu</th></tr></thead>
          <tbody>
            <tr><td><strong>Video và âm thanh</strong> bạn quay</td><td>Chỉ khi bạn bấm nút Quay, khi Ứng dụng đang mở</td><td>Chức năng chính: lưu trữ video công việc để người quản lý xem</td><td>Máy chủ/kho lưu trữ riêng của chúng tôi; bản tạm trên điện thoại bị xoá ngay sau khi máy chủ xác nhận nhận đủ; thời hạn lưu theo chính sách nội bộ (mục 5)</td></tr>
            <tr><td><strong>Tài khoản</strong>: tên đăng nhập, mật khẩu (băm), vai trò</td><td>Khi quản trị viên tạo tài khoản và khi bạn đăng nhập</td><td>Xác thực, phân quyền</td><td>Máy chủ; tới khi tài khoản bị xoá</td></tr>
            <tr><td><strong>Mã thiết bị</strong> do Ứng dụng tự tạo (UUID), kiểu máy, phiên bản iOS, phiên bản Ứng dụng, tên máy</td><td>Khi đăng nhập trên iPhone</td><td>Gắn phiên đăng nhập với thiết bị, cho phép thu hồi thiết bị bị mất</td><td>Máy chủ; UUID trong Keychain của máy; không dùng mã định danh quảng cáo (IDFA) hay số sê-ri</td></tr>
            <tr><td><strong>Số liệu kỹ thuật khi đang quay</strong>: thời lượng, số khung hình/giây, số khung bị rớt, dung lượng chờ tải lên, tốc độ tải, mức pin, trạng thái nhiệt, dung lượng trống, loại mạng (Wi‑Fi/di động)</td><td>Mỗi 5 giây trong lúc quay</td><td>Giám sát chất lượng bản ghi, hỗ trợ kỹ thuật, cảnh báo máy nóng/đầy bộ nhớ</td><td>Máy chủ, ghi đè liên tục; gắn với bản ghi; xoá cùng bản ghi</td></tr>
            <tr><td><strong>Nhật ký máy chủ</strong>: địa chỉ IP, thời điểm, hành động (đăng nhập, tải lên, xoá, thu hồi)</td><td>Mỗi yêu cầu tới máy chủ</td><td>Bảo mật, kiểm toán hành động quản trị, xử lý sự cố</td><td>Máy chủ; tối đa 12 tháng</td></tr>
          </tbody>
        </table>
        <p>
          Chúng tôi <strong>không</strong> thu thập: vị trí, danh bạ, ảnh trong thư viện, lịch, dữ liệu sức khoẻ, mã định danh quảng cáo, lịch sử duyệt web.
          Ứng dụng không chứa SDK phân tích hay quảng cáo của bên thứ ba và không theo dõi bạn trên ứng dụng/website khác.
        </p>
      </section>
      <section>
        <h2>3. Quyền truy cập trên iPhone</h2>
        <ul>
          <li><strong>Camera</strong> và <strong>Micro</strong>: chỉ để quay video khi bạn bấm Quay. Không quay khi Ứng dụng ở nền hoặc màn hình khoá; nếu Ứng dụng rời màn hình, việc quay dừng lại.</li>
          <li>Tải lên tiếp tục ở chế độ nền (dùng cơ chế tải nền của iOS) cho tới khi hoàn tất; đây là truyền tệp đã quay, không phải quay tiếp.</li>
          <li>Bạn có thể thu hồi quyền trong Cài đặt iOS › Cloud Camera; khi đó Ứng dụng không thể quay.</li>
        </ul>
      </section>
      <section>
        <h2>4. Chia sẻ dữ liệu</h2>
        <p>
          Video và dữ liệu nêu trên chỉ được xem bởi bạn và những người quản trị được {info.orgName} uỷ quyền. Chúng tôi không bán, không cho thuê,
          không chia sẻ dữ liệu cho mục đích tiếp thị. Dữ liệu được lưu trên hạ tầng do chúng tôi thuê (ví dụ máy chủ/kho lưu trữ đám mây của AWS Lightsail
          hoặc Cloudflare R2) hoạt động như bên xử lý theo hợp đồng của họ; các nhà cung cấp này không được phép dùng dữ liệu cho mục đích riêng.
          Chúng tôi có thể tiết lộ dữ liệu khi pháp luật {info.country} yêu cầu.
        </p>
      </section>
      <section>
        <h2>5. Lưu giữ và xoá</h2>
        <ul>
          <li>Video được lưu theo thời hạn do {info.orgName} quy định (mặc định 30 ngày, có thể dài hơn cho hồ sơ cần lưu) rồi bị xoá hoặc chuyển lưu trữ.</li>
          <li>Trên điện thoại, mỗi đoạn video bị xoá ngay khi máy chủ xác nhận đã nhận; bạn có thể xoá dữ liệu cục bộ bất cứ lúc nào trong Thư viện hoặc bằng cách gỡ Ứng dụng.</li>
          <li>Khi tài khoản bị xoá, các bản ghi, thiết bị, phiên đăng nhập và số liệu kỹ thuật gắn với tài khoản sẽ bị xoá trong vòng 30 ngày, trừ phần phải giữ theo nghĩa vụ pháp lý.</li>
        </ul>
      </section>
      <section>
        <h2>6. Quyền của bạn và xoá tài khoản</h2>
        <p>
          Bạn có quyền yêu cầu xem, sửa, tải về hoặc xoá dữ liệu cá nhân của mình, và yêu cầu <strong>xoá tài khoản</strong>. Tài khoản do quản trị viên cấp,
          nên việc xoá được thực hiện theo yêu cầu: gửi tới <a href={`mailto:${info.email}`}>{info.email}</a> hoặc dùng trang <a href="/support">Hỗ trợ</a>;
          chúng tôi xác nhận trong 7 ngày và hoàn tất trong 30 ngày. Trong Ứng dụng, bạn có thể Đăng xuất (thu hồi mọi token của thiết bị) và xoá dữ liệu cục bộ.
        </p>
      </section>
      <section>
        <h2>7. Bảo mật</h2>
        <p>
          Mọi kết nối dùng HTTPS. Mật khẩu được băm (bcrypt). Token đăng nhập lưu trong Keychain của iOS, có thời hạn, gắn với thiết bị và có thể bị thu hồi.
          Kho lưu trữ video là riêng tư; đường dẫn tải lên/tải về có chữ ký và hết hạn trong vài phút. Hành động của quản trị viên được ghi nhật ký kiểm toán.
        </p>
      </section>
      <section>
        <h2>8. Trẻ em</h2>
        <p>Ứng dụng chỉ cấp cho người từ 18 tuổi là nhân viên/cộng tác viên. Chúng tôi không cố ý thu thập dữ liệu của trẻ em dưới 13 tuổi.</p>
      </section>
      <section>
        <h2>9. Thay đổi</h2>
        <p>Khi chính sách thay đổi, chúng tôi cập nhật ngày ở đầu trang và thông báo trong Ứng dụng nếu thay đổi quan trọng.</p>
      </section>
      <section>
        <h2>10. Liên hệ</h2>
        <p>
          {info.orgName}
          {info.address ? ` · ${info.address}` : ""} · <a href={`mailto:${info.email}`}>{info.email}</a>
          {info.phone ? ` · ${info.phone}` : ""}
        </p>
      </section>

      <hr />

      <section lang="en">
        <h2>Privacy Policy (English)</h2>
        <h3>1. Scope</h3>
        <p>
          This policy covers the <strong>Cloud Camera</strong> iOS app and the web app at <code>{info.siteOrigin}</code> (the “App”), operated by{" "}
          <strong>{info.orgName}</strong> (“we”) for its own staff and contractors. The App records work videos and uploads them to our server.
          It is not intended for the general public or for children under 13.
        </p>
        <h3>2. Data we collect and why</h3>
        <ul>
          <li><strong>Video and audio you record</strong> — only while the App is open and you pressed Record. Purpose: app functionality (storing work videos for your managers). Stored on our private server/storage; the temporary copy on the phone is deleted as soon as the server confirms receipt. Retention per section 5.</li>
          <li><strong>Account data</strong> — username, hashed password, role. Purpose: authentication and authorisation. Kept until the account is deleted.</li>
          <li><strong>Device data</strong> — an app-generated device UUID, device model, iOS version, app version and device name, collected at sign-in on iPhone. Purpose: binding sessions to a device so a lost device can be revoked. We do not use the advertising identifier (IDFA) or serial numbers.</li>
          <li><strong>Technical metrics while recording</strong> — duration, frames per second, dropped frames, bytes waiting to upload, upload speed, battery level, thermal state, free disk space, network type (Wi‑Fi/cellular), sent every 5 seconds during a recording. Purpose: recording quality monitoring and technical support. Linked to the recording and deleted with it.</li>
          <li><strong>Server logs</strong> — IP address, timestamps and actions (sign-in, upload, delete, revoke). Purpose: security, audit of administrator actions, troubleshooting. Kept up to 12 months.</li>
        </ul>
        <p>
          We do <strong>not</strong> collect location, contacts, photo library, calendar, health data, advertising identifiers or browsing history. The App contains no third-party
          analytics or advertising SDKs and does not track you across other apps or websites.
        </p>
        <h3>3. Permissions</h3>
        <p>
          <strong>Camera</strong> and <strong>Microphone</strong> are used only to record when you press Record. Recording never happens in the background or while the screen is locked;
          leaving the App stops the recording. Uploading of already-recorded files continues in the background using iOS background transfer. You can withdraw
          permissions in iOS Settings › Cloud Camera.
        </p>
        <h3>4. Sharing</h3>
        <p>
          Your videos and data are visible only to you and to administrators authorised by {info.orgName}. We do not sell, rent or share data for marketing.
          Data is hosted on infrastructure we rent (for example AWS Lightsail or Cloudflare R2), which acts as a processor under its own terms and may not use the data for its own purposes.
          We may disclose data where required by the law of {info.country}.
        </p>
        <h3>5. Retention and deletion</h3>
        <p>
          Videos are kept for the period set by {info.orgName} (30 days by default, longer for records that must be retained) and then deleted or archived. On the phone, each video
          segment is deleted as soon as the server confirms it; you may delete local data at any time from the Library or by uninstalling the App. When an account is deleted,
          its recordings, devices, sessions and metrics are deleted within 30 days except where retention is legally required.
        </p>
        <h3>6. Your rights and account deletion</h3>
        <p>
          You may request access to, correction, export or deletion of your personal data, and <strong>deletion of your account</strong>. Accounts are provisioned by an administrator,
          so deletion is handled on request: email <a href={`mailto:${info.email}`}>{info.email}</a> or use the <a href="/support">Support</a> page. We acknowledge within 7 days and
          complete within 30 days. In the App you can Sign out (which revokes all tokens for the device) and delete local data.
        </p>
        <h3>7. Security</h3>
        <p>
          All connections use HTTPS. Passwords are hashed (bcrypt). Sign-in tokens are stored in the iOS Keychain, expire, are bound to the device and can be revoked. Video storage is private;
          upload and download links are signed and expire within minutes. Administrator actions are written to an audit log.
        </p>
        <h3>8. Children</h3>
        <p>The App is provided only to staff and contractors aged 18 or over. We do not knowingly collect data from children under 13.</p>
        <h3>9. Changes</h3>
        <p>When this policy changes we update the date at the top of this page and notify users in the App for material changes.</p>
        <h3>10. Contact</h3>
        <p>
          {info.orgName}
          {info.address ? ` · ${info.address}` : ""} · <a href={`mailto:${info.email}`}>{info.email}</a>
          {info.phone ? ` · ${info.phone}` : ""}
        </p>
      </section>
    </LegalPage>
  );
}
