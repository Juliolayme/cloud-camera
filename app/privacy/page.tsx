import type { Metadata } from "next";
import LegalPage from "@/components/legal/LegalPage";
import { legalInfo } from "@/lib/shared/legal";
import { getEnv } from "@/lib/server/env";
import { quotaText } from "@/lib/shared/quota-text";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chính sách quyền riêng tư — Cloud Camera", robots: { index: true } };

/**
 * Public privacy policy for the Cloud Camera iOS app, Android app and web app (App Store Review Guideline 5.1.1,
 * Google Play Data safety,
 * App Store Connect "Privacy Policy URL", and the in-app link in Settings). Vietnamese first, English below.
 * Everything stated here must match what the code actually does (see docs/APP-STORE-PUBLIC.md, App Privacy table,
 * and ios/CameraCloud/CameraCloud/Resources/PrivacyInfo.xcprivacy).
 */
export default function PrivacyPage() {
  const info = legalInfo();
  const quota = quotaText(getEnv().SELF_SIGNUP_QUOTA_GB);
  const quotaEn = quotaText(getEnv().SELF_SIGNUP_QUOTA_GB, "en");
  const contact = (
    <p>
      {info.orgName}
      {info.address ? ` · ${info.address}` : ""} · <a href={`mailto:${info.email}`}>{info.email}</a>
      {info.phone ? ` · ${info.phone}` : ""}
    </p>
  );
  return (
    <LegalPage title="Chính sách quyền riêng tư" titleEn="Privacy Policy" info={info}>
      <section>
        <h2>1. Phạm vi</h2>
        <p>
          Chính sách này áp dụng cho ứng dụng <strong>Cloud Camera</strong> trên iOS và Android, và ứng dụng web tại <code>{info.siteOrigin}</code>
          (gọi chung là “Ứng dụng”) do <strong>{info.orgName}</strong> (“chúng tôi”) vận hành. Ứng dụng cho phép bạn quay video, tải ảnh/video
          từ điện thoại lên và lưu trữ riêng tư trên máy chủ của chúng tôi. Bất kỳ ai từ 16 tuổi trở lên đều có thể tự tạo tài khoản.
        </p>
      </section>
      <section>
        <h2>2. Dữ liệu chúng tôi thu thập và lý do</h2>
        <table>
          <thead><tr><th>Dữ liệu</th><th>Khi nào</th><th>Mục đích</th><th>Lưu ở đâu / bao lâu</th></tr></thead>
          <tbody>
            <tr><td><strong>Tài khoản</strong>: tên đăng nhập bạn chọn, mật khẩu (chỉ lưu dạng băm), vai trò</td><td>Khi bạn tạo tài khoản và đăng nhập</td><td>Xác thực, tách dữ liệu của từng người</td><td>Máy chủ; tới khi bạn xoá tài khoản. Chúng tôi không yêu cầu email, số điện thoại hay họ tên.</td></tr>
            <tr><td><strong>Video và âm thanh</strong> bạn quay</td><td>Chỉ khi bạn bấm nút Quay, khi Ứng dụng đang mở</td><td>Chức năng chính: lưu video của bạn</td><td>Máy chủ của chúng tôi; bản tạm trên điện thoại bị xoá ngay khi máy chủ xác nhận đã nhận đủ; trên máy chủ tới khi bạn xoá</td></tr>
            <tr><td><strong>Ảnh và video bạn chọn</strong> trong thư viện ảnh để tải lên</td><td>Chỉ những mục bạn tự chọn trong thẻ Tải lên</td><td>Chức năng chính: sao lưu lên tài khoản của bạn</td><td>Máy chủ; tới khi bạn xoá. Ứng dụng chỉ xoá bản gốc trên iPhone khi máy chủ đã nhận đủ và bạn đồng ý.</td></tr>
            <tr><td><strong>Ảnh thu nhỏ</strong> (một khung hình nhỏ) của mỗi video/ảnh</td><td>Khi tệp đã lên máy chủ</td><td>Hiển thị danh sách</td><td>Máy chủ; bị xoá cùng tệp gốc</td></tr>
            <tr><td><strong>Mã thiết bị</strong> do Ứng dụng tự tạo (UUID), kiểu máy, phiên bản iOS/Android, phiên bản Ứng dụng</td><td>Khi đăng nhập trên điện thoại</td><td>Gắn phiên đăng nhập với thiết bị, đăng xuất từ xa khi mất máy</td><td>Máy chủ; UUID lưu trên máy (Keychain trên iPhone, dữ liệu riêng của Ứng dụng trên Android). Không dùng mã quảng cáo (IDFA/Android Advertising ID) hay số sê-ri.</td></tr>
            <tr><td><strong>Số liệu kỹ thuật khi đang quay</strong>: thời lượng, số khung hình/giây, khung bị rớt, dung lượng chờ tải, tốc độ tải, mức pin, trạng thái nhiệt, dung lượng trống, loại mạng</td><td>Mỗi 5 giây trong lúc quay</td><td>Đảm bảo bản ghi không bị mất, hỗ trợ kỹ thuật</td><td>Máy chủ; gắn với bản ghi và xoá cùng bản ghi</td></tr>
            <tr><td><strong>Nhật ký máy chủ</strong>: địa chỉ IP, thời điểm, hành động (đăng ký, đăng nhập, tải lên, xoá)</td><td>Mỗi yêu cầu tới máy chủ</td><td>Bảo mật, chống lạm dụng, xử lý sự cố</td><td>Máy chủ; tối đa 12 tháng</td></tr>
          </tbody>
        </table>
        <p>
          Chúng tôi <strong>không</strong> thu thập: vị trí, danh bạ, lịch, dữ liệu sức khoẻ, mã quảng cáo, lịch sử duyệt web, và không đọc ảnh bạn không chọn.
          Ứng dụng không chứa SDK phân tích hay quảng cáo của bên thứ ba, không đăng nhập qua bên thứ ba và không theo dõi bạn trên ứng dụng/website khác.
        </p>
      </section>
      <section>
        <h2>3. Quyền truy cập trên điện thoại</h2>
        <ul>
          <li><strong>Camera</strong> và <strong>Micro</strong>: chỉ để quay khi bạn bấm Quay. Không quay khi Ứng dụng ở nền hoặc màn hình khoá.</li>
          <li><strong>Ảnh</strong>: trên iPhone, để đọc các ảnh/video bạn chọn tải lên và, nếu bạn đồng ý, xoá chúng khỏi iPhone sau khi đã lên máy chủ. Trên Android, nút “Chọn ảnh và video” dùng trình chọn ảnh của hệ thống, không cần quyền. Nếu bạn mở “Duyệt thư viện máy”, Ứng dụng mới xin quyền đọc ảnh và video (hoặc chỉ những mục bạn cho phép) để hiện danh sách cho bạn chọn; Ứng dụng chỉ tải lên các mục bạn chọn và bấm Tải lên. Nếu bạn bật <em>Cài đặt › Tự động sao lưu</em>, Ứng dụng sẽ tự tải lên mọi ảnh và video mà quyền cho phép (cả ảnh mới chụp) vào tài khoản của bạn, theo điều kiện bạn chọn (Wi‑Fi, đang sạc); tắt công tắc này là dừng. Ứng dụng không bao giờ xoá bản gốc. Khi bạn bấm “Lưu về Thư viện ảnh”, Ứng dụng thêm video vào thư viện (Android 8–9 cần quyền ghi bộ nhớ cho việc này).</li>
          <li>Tải lên tiếp tục ở nền (cơ chế tải nền của iOS, WorkManager của Android) cho tới khi xong; đây là truyền tệp đã có, không phải quay tiếp.</li>
          <li>Bạn có thể thu hồi quyền trong Cài đặt của iOS hoặc Android › Ứng dụng › Cloud Camera.</li>
        </ul>
      </section>
      <section>
        <h2>4. Ai xem được dữ liệu của bạn</h2>
        <p>
          Video và ảnh của bạn là <strong>riêng tư</strong>: Ứng dụng không có chức năng chia sẻ công khai, không có trang hồ sơ hay bảng tin. Chỉ bạn xem được trong Ứng dụng.
          Quản trị viên vận hành dịch vụ của {info.orgName} có quyền kỹ thuật truy cập để vận hành, bảo trì, xử lý báo cáo vi phạm Điều khoản hoặc khi pháp luật yêu cầu;
          mọi thao tác quản trị được ghi nhật ký. Chúng tôi không bán, không cho thuê, không chia sẻ dữ liệu cho tiếp thị. Dữ liệu nằm trên máy chủ chúng tôi thuê
          (ví dụ AWS), nhà cung cấp chỉ xử lý theo hợp đồng và không được dùng dữ liệu cho mục đích riêng. Chúng tôi có thể tiết lộ dữ liệu khi pháp luật {info.country} yêu cầu.
        </p>
      </section>
      <section>
        <h2>5. Dung lượng và lưu giữ</h2>
        <ul>
          <li>Mỗi tài khoản tự đăng ký có hạn mức lưu trữ <strong>{quota}</strong>. Khi hết, Ứng dụng báo rõ và không nhận thêm tệp cho tới khi bạn xoá bớt.</li>
          <li>Video và ảnh được lưu cho tới khi <strong>bạn xoá</strong> chúng hoặc xoá tài khoản. Chúng tôi có thể xoá nội dung vi phạm Điều khoản hoặc pháp luật.</li>
          <li>Trên điện thoại, mỗi đoạn video bị xoá ngay khi máy chủ xác nhận đã nhận.</li>
        </ul>
      </section>
      <section>
        <h2>6. Xoá tài khoản và quyền của bạn</h2>
        <p>
          Bạn có thể <strong>tự xoá tài khoản ngay trong Ứng dụng</strong>: trên iPhone hoặc Android vào <em>Cài đặt › Xoá tài khoản</em>; trên web vào <em>Bản ghi › Xoá tài khoản</em>.
          Sau khi bạn xác nhận hai lần, máy chủ xoá ngay tài khoản, mọi video, ảnh, ảnh thu nhỏ, bản ghi, thiết bị và phiên đăng nhập của bạn; việc này không thể hoàn tác.
          Nhật ký máy chủ chỉ giữ lại sự kiện “một tài khoản đã bị xoá” (không có tên đăng nhập) cho mục đích bảo mật. Bạn cũng có thể yêu cầu xem, tải về hoặc
          xoá dữ liệu qua <a href={`mailto:${info.email}`}>{info.email}</a>; chúng tôi trả lời trong 7 ngày. Bạn tải được từng video/ảnh của mình trong Ứng dụng web.
        </p>
      </section>
      <section>
        <h2>7. Bảo mật</h2>
        <p>
          Mọi kết nối dùng HTTPS. Mật khẩu được băm bằng scrypt, không lưu dạng gốc. Token đăng nhập lưu trong Keychain của iOS hoặc được mã hoá bằng khoá trong Android Keystore, có thời hạn, gắn với thiết bị và bị huỷ khi đăng xuất.
          Kho lưu trữ là riêng tư; mỗi yêu cầu xem/tải đều kiểm tra quyền chủ sở hữu. Đăng nhập và đăng ký bị giới hạn số lần để chống dò mật khẩu và lạm dụng.
        </p>
      </section>
      <section>
        <h2>8. Trẻ em</h2>
        <p>Ứng dụng dành cho người từ 16 tuổi trở lên. Chúng tôi không cố ý thu thập dữ liệu của trẻ em; nếu phát hiện, chúng tôi sẽ xoá tài khoản đó.</p>
      </section>
      <section>
        <h2>9. Thay đổi</h2>
        <p>Khi chính sách thay đổi, chúng tôi cập nhật ngày ở đầu trang và thông báo trong Ứng dụng nếu thay đổi quan trọng.</p>
      </section>
      <section>
        <h2>10. Liên hệ</h2>
        {contact}
      </section>

      <hr />

      <section lang="en">
        <h2>Privacy Policy (English)</h2>
        <h3>1. Scope</h3>
        <p>
          This policy covers the <strong>Cloud Camera</strong> app for iOS and Android and the web app at <code>{info.siteOrigin}</code> (the “App”), operated by <strong>{info.orgName}</strong> (“we”).
          The App lets you record video, upload photos and videos from your phone, and keep them privately on our server. Anyone aged 16 or over can create an account.
        </p>
        <h3>2. Data we collect and why</h3>
        <ul>
          <li><strong>Account</strong> — the username you choose, your password (stored only as a hash) and role. For sign-in and keeping each user’s data separate. Kept until you delete the account. We do not ask for email, phone number or real name.</li>
          <li><strong>Video and audio you record</strong> — only while the App is open and you pressed Record. App functionality. The temporary copy on the phone is deleted once the server confirms receipt; on the server it is kept until you delete it.</li>
          <li><strong>Photos and videos you pick</strong> in the Upload tab — only the items you select. App functionality (backup to your account). Originals are removed from the iPhone only after the server has them and you agree.</li>
          <li><strong>Thumbnails</strong> — one small frame per item, to show your list. Deleted with the item.</li>
          <li><strong>Device data</strong> — an app-generated device UUID, device model, iOS/Android and app version. To bind sessions to a device and sign out a lost phone. No advertising identifier (IDFA / Android Advertising ID) or serial number.</li>
          <li><strong>Technical metrics while recording</strong> — duration, frame rate, dropped frames, bytes waiting, upload speed, battery, thermal state, free space, network type, every 5 seconds. To keep recordings from being lost and for support. Deleted with the recording.</li>
          <li><strong>Server logs</strong> — IP address, time and action (sign-up, sign-in, upload, delete). Security, abuse prevention, troubleshooting. Kept up to 12 months.</li>
        </ul>
        <p>
          We do <strong>not</strong> collect location, contacts, calendar, health data, advertising identifiers or browsing history, and we never read photos you did not pick.
          No third-party analytics, advertising or sign-in SDKs; no tracking across other apps or websites.
        </p>
        <h3>3. Permissions</h3>
        <p>
          <strong>Camera</strong> and <strong>Microphone</strong> are used only while you record. On iPhone, <strong>Photos</strong> is used to read the items you pick and, if you agree, remove them from the
          iPhone after upload. On Android, “Choose photos and videos” uses the system photo picker and needs no permission. Only if you open “Browse phone library” does the app ask for photo and video access (all, or only the items you allow) to list them for you; it uploads only the items you select and tap Upload on. If you turn on <em>Settings › Auto backup</em>, the app uploads every photo and video the permission exposes (including new ones) to your account under the conditions you choose (Wi‑Fi, charging); turning it off stops it. Originals are never deleted; “Save to gallery”
          adds a video to your gallery (Android 8–9 ask for storage permission for this). Already-recorded files keep uploading in the background (iOS background transfer, Android WorkManager).
          You can withdraw permissions in iOS or Android Settings › Apps › Cloud Camera.
        </p>
        <h3>4. Who can see your data</h3>
        <p>
          Your videos and photos are <strong>private</strong>: there is no public sharing, profile or feed, and only you can see them in the App. Service administrators of {info.orgName}
          have technical access to operate the service, handle reports of Terms violations, or when required by law; administrator actions are logged. We do not sell, rent or share
          data for marketing. Data is hosted on servers we rent (for example AWS), which process it under contract only. We may disclose data where required by the law of {info.country}.
        </p>
        <h3>5. Storage quota and retention</h3>
        <p>
          Each self-registered account has a storage quota of <strong>{quotaEn}</strong>; when it is full the App says so and accepts no new files until you delete some.
          Content is kept until <strong>you delete it</strong> or your account. We may remove content that breaks the Terms or the law.
        </p>
        <h3>6. Account deletion and your rights</h3>
        <p>
          You can <strong>delete your account inside the App</strong>: on iPhone or Android, <em>Settings › Delete account</em>; on the web, <em>Recordings › Delete account</em>. After you confirm twice,
          the server immediately deletes your account and all your videos, photos, thumbnails, recordings, devices and sessions. This cannot be undone. Server logs keep only the fact
          that an account was deleted (without the username) for security. You may also ask for access, export or deletion at <a href={`mailto:${info.email}`}>{info.email}</a>;
          we reply within 7 days. You can download each of your items in the web app.
        </p>
        <h3>7. Security</h3>
        <p>
          HTTPS everywhere. Passwords are hashed with scrypt. Sign-in tokens live in the iOS Keychain or are encrypted with an Android Keystore key, expire, are bound to the device and are revoked on sign-out. Storage is private
          and every view/download checks ownership. Sign-in and sign-up are rate limited.
        </p>
        <h3>8. Children</h3>
        <p>The App is for people aged 16 or over. We do not knowingly collect data from children and will delete such accounts if we learn of them.</p>
        <h3>9. Changes</h3>
        <p>When this policy changes we update the date at the top and notify users in the App for material changes.</p>
        <h3>10. Contact</h3>
        {contact}
      </section>
    </LegalPage>
  );
}
