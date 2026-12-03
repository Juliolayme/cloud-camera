# Phát hành nội bộ qua TestFlight

> Chưa thực hiện bước nào dưới đây (không có Xcode trong môi trường phát triển). Đây là quy trình cần chạy trên Mac,
> **không** nộp App Store Review cho phân phối nội bộ ≤ 100 người thử nghiệm nội bộ (Internal Testing).
> Không đẩy lên TestFlight nếu người quản lý chưa duyệt build.

## 1. Chuẩn bị tài khoản (một lần)
1. Apple Developer Program (cá nhân/tổ chức). Với *Internal Testing* chỉ cần thành viên App Store Connect (≤ 100).
2. App Store Connect › **Apps › +**: tên "Camera Cloud", bundle id trùng `PRODUCT_BUNDLE_IDENTIFIER`
   (đổi `com.example.cameracloud` trong `ios/CameraCloud/project.yml`, `AppState.swift` (Keychain service),
   `UploadService.sessionIdentifier`, entitlements).
3. Xcode › Settings › Accounts: đăng nhập Apple ID; Signing *Automatic* với Team của bạn.

## 2. Build và upload
```bash
cd ios/CameraCloud
xcodegen generate
# tăng CURRENT_PROJECT_VERSION mỗi lần upload (project.yml hoặc agvtool)
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/CameraCloud.xcarchive archive
xcodebuild -exportArchive -archivePath build/CameraCloud.xcarchive -exportPath build/export \
  -exportOptionsPlist ExportOptions.plist     # method: app-store-connect, teamID
xcrun altool --upload-app -f build/export/CameraCloud.ipa -t ios --apiKey <KEY_ID> --apiIssuer <ISSUER>
```
(Hoặc Xcode › Product › Archive › Distribute App › TestFlight.) API key tạo ở App Store Connect › Users and Access › Integrations;
**không** commit `.p8` vào repo.

## 3. TestFlight
1. App Store Connect › TestFlight › build vừa upload (xử lý 5–15 phút).
2. *Internal Testing* › tạo nhóm "Nhân viên" › thêm người theo Apple ID (họ cài app **TestFlight** từ App Store).
3. Điền *Test Information* (ghi chú build: server URL, chất lượng mặc định).
4. Build nội bộ hết hạn sau **90 ngày** → phải upload build mới; nhắc trong lịch.
5. Nếu > 100 người hoặc muốn External Testing: cần Beta App Review (1–2 ngày), vẫn không phải App Store Review đầy đủ.

## 4. Cấu hình phía server trước khi phát
- `.env`: `APP_ORIGIN=https://<domain>`, `SEGMENT_INTERVAL_SEC=20`, `ACCESS_TOKEN_TTL_MINUTES=60`, `REFRESH_TOKEN_TTL_DAYS=30`,
  `FFMPEG_PATH`, `DELETE_SEGMENTS_AFTER_VALIDATION=true`; backend `local` hoặc `s3` theo [deployment.md](deployment.md).
- Tạo tài khoản: `docker compose exec -e CC_USER_PASSWORD='…' app cloud-camera user:create ten`.
- Mở admin › Thiết bị sau khi mọi người đăng nhập lần đầu để đối chiếu máy.

## 5. Ma trận QA trước khi phát rộng (điền vào [compatibility-report.md](compatibility-report.md))

| # | Kịch bản | iPhone 11 | iPhone 12 | Khác |
| --- | --- | --- | --- | --- |
| Q1 | Đăng nhập, HUD hiện *khoá 60 fps* ở 1080p60 | | | |
| Q2 | Quay 2 phút → server `PASS_1080P_60` | | | |
| Q3 | Quay 30 phút liên tục: writer fps, rớt frame, nhiệt | | | |
| Q4 | Quay 60 phút liên tục (cắm sạc / không) | | | |
| Q5 | Khoá màn hình ngay sau khi dừng → upload nền hoàn tất | | | |
| Q6 | Tắt mạng 1 phút khi quay → tự tiếp tục | | | |
| Q7 | Buộc đóng app khi quay → *Giữ phần đã quay* → `partial` PASS | | | |
| Q8 | Cuộc gọi đến khi quay → dừng an toàn, bản ghi còn | | | |
| Q9 | Đầy hạn mức chờ (đặt 300 MB, tắt Wi‑Fi) → dừng an toàn | | | |
| Q10 | Admin thu hồi thiết bị → app về đăng nhập | | | |
| Q11 | Camera trước, xoay ngang: file cuối đúng chiều | | | |
| Q12 | Audio sync ở phút 55 | | | |
| Q13 | Live monitor: độ trễ, heartbeat | | | |
| Q14 | Pin tiêu thụ /30 phút 1080p60 | | | |

Tiêu chí phát hành: Q1–Q2, Q5–Q7, Q10 đạt trên cả hai máy; Q3/Q4 ghi số thật (có thể chốt mặc định 1080p30 nếu 60 không giữ được).
