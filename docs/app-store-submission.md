# Nộp App Store / phân phối nội bộ — checklist theo yêu cầu Apple

> **Từ build 6, app nộp App Store CÔNG KHAI: xem [APP-STORE-PUBLIC.md](APP-STORE-PUBLIC.md).** Tài liệu dưới đây là phương án nội bộ/Unlisted cũ, giữ để tham khảo.

> Chưa nộp gì. Tài liệu này liệt kê những gì Apple yêu cầu và vị trí trong repo đã đáp ứng.
> Thông tin tổ chức phải điền bằng biến `LEGAL_*` trong `.env` (trang pháp lý hiển thị “[…]” khi chưa điền).

## 0. Chọn kênh phân phối trước

App này dành cho 5–20 nhân viên nội bộ. Guideline 3.2.2 / 4.2 có thể từ chối app “không dành cho công chúng” trên App Store công khai. Ba lựa chọn hợp lệ:

| Kênh | Review | Phù hợp |
| --- | --- | --- |
| **TestFlight Internal** (≤ 100 người trong App Store Connect) | không | thử nghiệm; build hết hạn 90 ngày |
| **Unlisted App Distribution** (App Store nhưng chỉ ai có link mới thấy) | có, như App Store + đơn xin unlisted | **khuyến nghị** cho app nội bộ không muốn quản lý MDM |
| **Custom App qua Apple Business Manager** | có | công ty có ABM/MDM |

Nộp đơn unlisted tại App Store Connect › App › *App Information* › “Request unlisted distribution” (sau khi app đã sẵn sàng review).

## 1. Thông tin App Store Connect

| Mục | Giá trị / nguồn |
| --- | --- |
| Bundle ID | `com.ronganminh.cameracloud` (đã cố định trong `project.yml`, `AppState.swift`, `UploadService.swift`, entitlements; Team `NW22NWLTK4`). Phải đăng ký App ID này trên developer.apple.com trước |
| Tên | Cloud Camera (hoặc tên nội bộ) |
| Danh mục | Business hoặc Productivity |
| **Privacy Policy URL** | `https://<domain>/privacy` (bắt buộc, công khai, không cần đăng nhập) |
| **Support URL** | `https://<domain>/support` |
| EULA | để trống → Apple Standard EULA; `/terms` là điều khoản nội bộ bổ sung |
| Độ tuổi | 4+ (không nội dung hạn chế); app chỉ cấp cho nhân viên ≥ 18 |
| Export compliance | `ITSAppUsesNonExemptEncryption = false` đã có trong `project.yml` (chỉ dùng HTTPS/ATS) |
| Tài khoản demo cho App Review | tạo `cloud-camera user:create reviewer` trên server, điền vào *App Review Information* › Sign-in required; ghi chú: “Internal staff tool. Accounts are provisioned by the administrator; there is no sign-up. Recording works on a physical iPhone only.” |
| Ảnh chụp màn hình | iPhone 6.7" và 6.1" (màn hình Camera, Thư viện, Cài đặt) — chụp trên máy thật sau khi build |

## 2. App Privacy (nutrition label) — phải khớp `PrivacyInfo.xcprivacy` và `/privacy`

| Loại dữ liệu | Thu thập? | Gắn với danh tính | Dùng để tracking | Mục đích |
| --- | --- | --- | --- | --- |
| User Content › Photos or Videos | Có | Có | Không | App Functionality |
| User Content › Audio Data | Có | Có | Không | App Functionality |
| Identifiers › User ID | Có | Có | Không | App Functionality |
| Identifiers › Device ID | Có (UUID app tự sinh, không IDFA) | Có | Không | App Functionality |
| Diagnostics › Performance Data | Có (fps, pin, nhiệt, mạng khi quay) | Có | Không | App Functionality |
| Contact Info, Location, Contacts, Health, Purchases, Browsing, Usage Data, Crash Data | Không | — | — | — |

Trả lời “Does this app use data for tracking?” = **No**. Không có SDK bên thứ ba.

## 3. Trong app (Guideline 5.1.1, 5.1.2)

- [x] `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` nêu rõ mục đích (tiếng Việt, `project.yml`).
- [x] Link Chính sách quyền riêng tư / Điều khoản / Hỗ trợ trong Cài đặt (`SettingsView.swift`).
- [x] Privacy manifest `PrivacyInfo.xcprivacy`: UserDefaults (CA92.1), file timestamp (C617.1), disk space (E174.1, 85F4.1).
- [x] Không quay ở nền, không `UIBackgroundModes`; chỉ background transfer của URLSession.
- [x] Đăng xuất thu hồi token; xoá dữ liệu local trong Thư viện.
- [ ] **Xoá tài khoản (5.1.1 v)**: app không có đăng ký trong app nên không bắt buộc nút xoá trong app; quy trình xoá theo yêu cầu ghi ở `/privacy` §6 và `/support`. Nếu reviewer yêu cầu, thêm nút “Yêu cầu xoá tài khoản” mở `mailto:` (đã có link Hỗ trợ).
- [ ] Ảnh/biểu tượng: thay `AppIcon` placeholder bằng icon thật 1024×1024.

## 4. Trước khi bấm Submit

1. CI job **ios** xanh; chạy QA Q1–Q14 trên máy thật (`docs/testflight-release.md` §5) và điền `docs/compatibility-report.md`.
2. `.env` production: `LEGAL_ORG_NAME`, `LEGAL_ADDRESS`, `LEGAL_CONTACT_EMAIL` đã điền; mở `https://<domain>/privacy` không đăng nhập thấy đúng tên tổ chức.
3. Chạy workflow *iOS release (signed)* với *Upload TestFlight* (sau khi được duyệt), kiểm tra build trên TestFlight ≥ 1 tuần với nhóm nội bộ.
4. App Store Connect: điền mục 1–2, tài khoản reviewer, ghi chú review; nếu chọn unlisted, gửi đơn và chờ Apple xác nhận trước khi Submit for Review.
