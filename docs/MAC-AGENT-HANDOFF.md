# Bàn giao cho agent trên Mac — build, ký và phát hành app iOS Cloud Camera

Tài liệu này dành cho một AI agent (hoặc người) làm việc trên máy Mac có Xcode, để lấy mã nguồn, build, ký, chạy trên
iPhone thật và đẩy lên TestFlight. Mọi thứ mô tả ở đây đã biên dịch + qua 27 unit test trên GitHub Actions (macOS 15,
Xcode 16.4, iOS Simulator); **chưa từng chạy trên iPhone thật**, nên bước 6 là bắt buộc trước khi phát cho nhân viên.

## 0. Thông tin cố định

| Mục | Giá trị |
| --- | --- |
| Repo | `https://github.com/Juliolayme/cloud-camera` |
| Nhánh | `claude/sleepy-knuth-lmm2k3` (chứa toàn bộ app iOS + backend v1) |
| Thư mục app | `ios/CameraCloud` (XcodeGen; **không** có `.xcodeproj` trong repo, phải sinh) |
| Bundle ID | `com.ronganminh.cameracloud` (đã cố định trong `project.yml`, `AppState.swift`, `UploadService.swift`, entitlements) |
| Team ID | `NW22NWLTK4` (tài khoản Individual; đã có chứng chỉ *Apple Distribution*) |
| Tên hiển thị | Cloud Camera |
| Server | `https://cloud-camera.duckdns.org` (mặc định trong `project.yml` › `CAMERA_CLOUD_API_BASE_URL`; đổi được trong app › Cài đặt) |
| iOS tối thiểu | 16.0; chạy thử trên iPhone 11/12 |
| Thiết bị | **Chỉ iPhone** (`TARGETED_DEVICE_FAMILY = 1` ở cả cấp project lẫn từng target trong `project.yml`; `UIDeviceFamily` trong app = `[1]`). Không hỗ trợ iPad → App Store Connect không đòi ảnh iPad 13". Build 7 từng lỡ khai iPad vì preset XcodeGen đặt `1,2` ở cấp target; sửa từ build 8 |
| **Lưu ý** | App `6820999304` trên App Store Connect là **RepCoach** (`com.ronganminh.repCounterApp`), app khác. Cloud Camera **chưa có** App ID lẫn bản ghi App Store Connect — phải tạo mới (bước 3). |

## 1. Yêu cầu trên Mac

- macOS 14+; **Xcode 16.x** (đã kiểm chứng với 16.4) với iOS 18 SDK; đăng nhập Apple ID của Team `NW22NWLTK4` trong Xcode › Settings › Accounts.
- Homebrew, rồi:
```bash
brew install xcodegen xcbeautify
xcodebuild -version        # Xcode 16.x
```
- iPhone thật cắm cáp (hoặc Wi‑Fi debugging), đã bật *Developer Mode* (Cài đặt › Quyền riêng tư & Bảo mật › Chế độ nhà phát triển).

## 2. Lấy mã nguồn và sinh project

```bash
git clone --branch claude/sleepy-knuth-lmm2k3 https://github.com/Juliolayme/cloud-camera.git
cd cloud-camera/ios/CameraCloud
xcodegen generate
open CameraCloud.xcodeproj
```
`CameraCloud.xcodeproj` là file sinh ra, không commit. Mọi thay đổi cấu hình làm trong `project.yml` rồi chạy lại `xcodegen generate`.

## 3. Đăng ký App ID và tạo app trên App Store Connect (một lần)

1. developer.apple.com › **Certificates, Identifiers & Profiles › Identifiers › +** › *App IDs* › *App*:
   Description `Cloud Camera`, Bundle ID **Explicit** `com.ronganminh.cameracloud`. Capabilities: không cần bật gì thêm
   (app chỉ dùng Keychain mặc định; không Push, không Background Modes).
   *Nếu dùng Signing Automatic trong Xcode, Xcode tự tạo App ID này khi chọn Team — vẫn nên kiểm tra nó tồn tại.*
2. appstoreconnect.apple.com › **Apps › + › New App**: Platform iOS, Name `Cloud Camera`, Primary Language Vietnamese,
   Bundle ID chọn `com.ronganminh.cameracloud`, SKU `cloud-camera`, User Access Full.
3. (Chỉ khi ký thủ công / qua GitHub Actions) **Profiles › +** › *App Store Connect* › App ID trên › chứng chỉ Apple Distribution › tải `.mobileprovision`.

## 4. Build, chạy trên iPhone thật (ký tự động bằng Xcode)

Trong Xcode: target **CameraCloud › Signing & Capabilities** › *Automatically manage signing* › Team `NW22NWLTK4`
(đã điền sẵn `DEVELOPMENT_TEAM` trong `project.yml`). Chọn iPhone thật làm destination › **Run (⌘R)**.
Lần đầu, trên iPhone: Cài đặt › Cài đặt chung › VPN & Quản lý thiết bị › tin cậy developer.

Dòng lệnh tương đương (thay `<UDID>` bằng `xcrun xctrace list devices`):
```bash
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud -configuration Debug \
  -destination 'id=<UDID>' -allowProvisioningUpdates build | xcbeautify
```
Unit test (simulator, không cần máy thật):
```bash
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud \
  -destination 'platform=iOS Simulator,name=iPhone 16' test | xcbeautify
```

## 5. Archive, ký Distribution và upload TestFlight

### Cách A — trên Mac bằng Xcode (đơn giản nhất)
Tăng `CURRENT_PROJECT_VERSION` trong `project.yml` (mỗi lần upload) → `xcodegen generate` → Xcode › **Product › Archive** →
Organizer › **Distribute App › TestFlight & App Store › Upload** (Automatic signing). Xcode tự tạo profile App Store.

Dòng lệnh:
```bash
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/CameraCloud.xcarchive \
  -allowProvisioningUpdates archive | xcbeautify

cat > build/ExportOptions.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>teamID</key><string>NW22NWLTK4</string>
  <key>signingStyle</key><string>automatic</string>
  <key>destination</key><string>upload</string>
  <key>uploadSymbols</key><true/>
</dict></plist>
PLIST

xcodebuild -exportArchive -archivePath build/CameraCloud.xcarchive \
  -exportOptionsPlist build/ExportOptions.plist -exportPath build/export -allowProvisioningUpdates | xcbeautify
```
Trước khi upload, kiểm tra app chỉ khai iPhone (phải in ra `Array { 1 }` — nếu thấy `2` thì dừng, đừng upload):
```bash
/usr/libexec/PlistBuddy -c 'Print :UIDeviceFamily' build/CameraCloud.xcarchive/Products/Applications/CameraCloud.app/Info.plist
/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' build/CameraCloud.xcarchive/Products/Applications/CameraCloud.app/Info.plist
```
`destination=upload` đẩy thẳng lên App Store Connect bằng Apple ID đã đăng nhập trong Xcode. Nếu muốn `.ipa` thay vì upload, bỏ khoá `destination`
rồi upload bằng `xcrun altool --upload-app -f build/export/CameraCloud.ipa -t ios --apiKey <KEY_ID> --apiIssuer <ISSUER_ID>`
(API key tạo ở App Store Connect › Users and Access › Integrations; file `.p8` để ở `~/private_keys/`, **không commit**).

### Cách B — GitHub Actions (`.github/workflows/ios-release.yml`, chạy thủ công)
Khai báo trong repo › Settings › Secrets and variables › Actions:

| Loại | Tên | Giá trị |
| --- | --- | --- |
| Variable | `IOS_BUNDLE_ID` | `com.ronganminh.cameracloud` |
| Variable | `IOS_TEAM_ID` | `NW22NWLTK4` |
| Secret | `IOS_DIST_CERT_P12_BASE64` | Keychain Access › chứng chỉ *Apple Distribution: Nguyen Duy Thanh (NW22NWLTK4)* › Export `.p12` → `base64 -i dist.p12 \| tr -d '\n'` |
| Secret | `IOS_DIST_CERT_PASSWORD` | mật khẩu đặt khi export `.p12` |
| Secret | `IOS_PROFILE_BASE64` | profile App Store từ bước 3.3 → `base64 -i app.mobileprovision \| tr -d '\n'` |
| Secret | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_API_KEY_P8_BASE64` | API key (chỉ khi tích *Upload TestFlight*) |

Rồi GitHub › Actions › *iOS release (signed)* › Run workflow (nhánh `claude/sleepy-knuth-lmm2k3`). Mặc định chỉ ký và lưu `.ipa` làm artifact;
tích *Upload build lên TestFlight* khi đã được chủ dự án duyệt. Workflow này chưa chạy thử lần nào — lần đầu có thể cần chỉnh theo log.

### TestFlight
App Store Connect › app Cloud Camera › **TestFlight** › build vừa upload (xử lý 5–15 phút) › *Internal Testing* › tạo nhóm, thêm người
(phải là thành viên App Store Connect; ≤ 100; không cần Beta App Review, không cần URL chính sách). Build nội bộ hết hạn sau 90 ngày.
External testing / App Store: xem `docs/testflight-release.md` và `docs/app-store-submission.md` (URL chính sách đã có: `https://cloud-camera.duckdns.org/privacy`, hỗ trợ: `/support`).

## 6. Kiểm thử trên máy thật (bắt buộc, chưa có số liệu)

Đăng nhập bằng tài khoản do admin tạo trên server (`docker compose exec -e CC_USER_PASSWORD='…' app cloud-camera user:create <tên>`; mật khẩu ≥ 4 ký tự, không yêu cầu phức tạp).
Chạy ma trận Q1–Q14 trong `docs/testflight-release.md` §5, tối thiểu:
1. HUD hiện *Camera 1920×1080 khoá 60 fps*, *Writer ≈ 59–60 fps* khi quay 1080p60.
2. Quay 2 phút → Thư viện › chi tiết › máy chủ `PASS_1080P_60`; admin web `https://cloud-camera.duckdns.org/admin` › Live thấy heartbeat khi đang quay.
3. Khoá màn hình ngay sau khi dừng → vài phút sau mọi segment đã xác nhận (upload nền).
4. Vuốt tắt app khi đang quay → mở lại → Thư viện › "Cần quyết định" › *Giữ phần đã quay*.
5. Quay 30 phút: nhiệt, rớt frame (sheet *Nhật ký*), pin.
Ghi kết quả vào `docs/compatibility-report.md` và commit lên nhánh (hoặc nhánh mới từ nó). Nếu máy không giữ được 60 fps, đổi mặc định
`QualityPreset` trong `AppSettings.swift` sang `.p1080f30` và ghi rõ lý do.

## 7. Những thứ KHÔNG làm nếu chưa được chủ dự án đồng ý
- Không nộp App Store Review / không bật External Testing.
- Không đổi bundle id, Team, server URL.
- Không commit `.p12`, `.p8`, `.mobileprovision`, `.xcodeproj`, hay bất kỳ secret nào.

## 8. Sự cố thường gặp
| Triệu chứng | Xử lý |
| --- | --- |
| `No profiles for 'com.ronganminh.cameracloud'` | Automatic signing cần Apple ID đăng nhập trong Xcode và App ID tồn tại (bước 3.1); hoặc thêm `-allowProvisioningUpdates` |
| `No simulator runtime …` khi test | dùng Xcode 16.4 hoặc cài runtime iOS khớp SDK (Xcode › Settings › Components) |
| Camera đen trên Simulator | bình thường — camera chỉ chạy trên máy thật |
| App báo "thiếu 1080p60" | máy/format không khoá được 60 fps; đọc dòng `camera` trong sheet Nhật ký, ghi vào compatibility-report |
| Upload `401` sau 1 giờ | access token hết hạn và refresh thất bại → app về đăng nhập; kiểm tra giờ hệ thống và `ACCESS_TOKEN_TTL_MINUTES` trên server |

---

## Prompt dán cho agent trên Mac

```
Bạn làm việc trên máy Mac của tôi (có Xcode 16.x, Homebrew, iPhone thật cắm cáp, Apple ID Team NW22NWLTK4 đã đăng nhập trong Xcode).
Nhiệm vụ: build, ký và cài app iOS "Cloud Camera" lên iPhone, rồi upload TestFlight nội bộ.
Làm theo đúng tài liệu docs/MAC-AGENT-HANDOFF.md trong repo:
  git clone --branch claude/sleepy-knuth-lmm2k3 https://github.com/Juliolayme/cloud-camera.git
Thông tin cố định: bundle id com.ronganminh.cameracloud, Team NW22NWLTK4, server https://cloud-camera.duckdns.org.
App này CHƯA có App ID/bản ghi App Store Connect (app 6820999304 là RepCoach, app khác, đừng động vào) — tạo mới theo mục 3.
Thứ tự: mục 1 → 2 → 3 → 4 (chạy unit test và cài lên iPhone, ký tự động) → báo tôi kết quả HUD/khoá fps →
sau đó mục 5 cách A (Archive + upload TestFlight, Internal Testing) → mục 6 ghi kết quả vào docs/compatibility-report.md và commit.
Tuyệt đối không nộp App Store Review, không bật External Testing, không đổi bundle id/Team/server, không commit secret hay .xcodeproj.
Nếu build lỗi, sửa tối thiểu trong mã Swift, chạy lại unit test, commit với mô tả rõ, rồi tiếp tục. Báo cáo cuối: cái gì đã làm,
cái gì đo được trên máy thật (fps khoá/đo, nhiệt, upload nền, phục hồi), cái gì chưa.
```
