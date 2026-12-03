# CameraCloud — app iOS native (SwiftUI + AVFoundation)

> **Trạng thái: biên dịch thành công và 27 unit test pass trên GitHub Actions (macos-15, Xcode 16.4, iOS Simulator).**
> Chưa chạy trên iPhone thật, nên chưa có bằng chứng quay được 1080p60, upload nền hay phục hồi sau crash.
> Các bước dưới đây chạy trên Mac với máy thật. Kết quả ghi vào `docs/compatibility-report.md`.

## Yêu cầu
- macOS 14+, Xcode 15.4+ (Swift 5.9), tài khoản Apple Developer (để chạy trên máy thật / TestFlight).
- iPhone 11/12 trở lên, iOS 16+.
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`) — project Xcode được sinh từ `project.yml`, không commit `.xcodeproj`.

## Tạo project và build
```bash
cd ios/CameraCloud
brew install xcodegen            # một lần
xcodegen generate                # tạo CameraCloud.xcodeproj từ project.yml
open CameraCloud.xcodeproj
```
Trong Xcode:
1. Target **CameraCloud › Signing & Capabilities**: chọn Team của bạn (hoặc điền `DEVELOPMENT_TEAM` trong `project.yml`).
2. Bundle id `com.ronganminh.cameracloud` và Team `NW22NWLTK4` đã cố định trong `project.yml`. Nếu đổi, sửa cùng lúc
   `UploadService.sessionIdentifier`, `KeychainStore(service:)` trong `AppState.swift` và `keychain-access-groups` cho khớp.
3. `CAMERA_CLOUD_API_BASE_URL` (Build Settings) = địa chỉ backend HTTPS; có thể đổi trong app (Cài đặt).
4. Chọn iPhone thật (camera không chạy trên Simulator) › **Run**.

Dòng lệnh (sau khi `xcodegen generate`):
```bash
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud -destination 'generic/platform=iOS' build
xcodebuild -project CameraCloud.xcodeproj -scheme CameraCloud -destination 'platform=iOS Simulator,name=iPhone 15' test   # unit test (không cần camera)
```

## CI (GitHub Actions)
`.github/workflows/ci.yml` job **ios** chạy trên `macos-15`: `xcodegen generate` → build cho iOS Simulator (không ký) → XCTest.
Kết quả test tải về được ở artifact `ios-test-results` (`.xcresult`). Job này chỉ chứng minh mã **biên dịch và unit test qua**;
camera/upload nền vẫn phải thử trên iPhone thật.

## Kiến trúc (xem `docs/adr/0001…0005`, `docs/video-pipeline.md`, `docs/upload-recovery.md`)
```
App/            CameraCloudApp (AppDelegate nhận background URLSession), AppState (DI), RootView
Core/           APIClient (/api/v1, Bearer + refresh), KeychainStore, DeviceIdentity, AppSettings,
                SQLiteDatabase + RecordingStore (trạng thái segment, sống qua crash), FileLayout, Log
Models/         QualityPreset, LocalRecording, LocalSegment (state machine)
Services/
  CameraService/   AVCaptureSession, chọn format theo thang 1080p60→1080p30→720p60→720p30, đo FPS thực
  SegmentWriter/   AVAssetWriter .mpeg4AppleHLS → init.mp4 + seg-NNNNN.m4s mỗi N giây (keyframe đầu segment)
  RecordingService Máy trạng thái 1 phiên quay, heartbeat 5 s, rails: gián đoạn/nhiệt/pin/đĩa/hạn mức → dừng an toàn
  UploadService/   URLSession background: đăng ký → PUT (presigned hoặc same-origin) → confirm → xoá local
  Recovery/        Đối soát khi mở app: file mồ côi, bản ghi gián đoạn (giữ phần đã quay / huỷ), hỏi server
Features/       Login, Camera (HUD: FPS yêu cầu / khoá / capture / writer), Library + chi tiết (AVPlayer), Settings, Log
Tests/          XCTest cho backoff, backpressure, chọn format, store SQLite, DTO
```

## Những điều đã *không* làm (cố ý)
- Không quay khi app ở nền (không khai `UIBackgroundModes`); ra nền ⇒ dừng an toàn, upload vẫn tiếp tục nền.
- Không HDR/10-bit, không HEVC (H.264 High để ffprobe/trình duyệt chắc chắn đọc được).
- Không tự hạ chất lượng khi đang quay; chỉ gợi ý cho lần quay sau.
- Không log token/mật khẩu/URL ký (URL trong log đã cắt query).

## Checklist chạy thử trên máy thật (điền vào `docs/compatibility-report.md`)
1. Đăng nhập, xem `Cài đặt` hiện đúng thiết bị/máy chủ.
2. Quay 2 phút 1080p60: HUD phải hiện *Camera 1920×1080 khoá 60 fps*, *Writer ≈ 59–60 fps*; sau khi dừng, Thư viện → chi tiết → máy chủ `PASS_1080P_60`.
3. Quay 30 phút rồi 60 phút: theo dõi nhiệt (HUD/nhật ký), rớt frame, dung lượng chờ.
4. Khoá máy / ra nền giữa chừng: app dừng an toàn; segment vẫn upload (xem admin › Live).
5. Tắt mạng 1 phút khi quay: lượng chờ tăng, rồi tự upload tiếp khi có mạng.
6. Buộc đóng app khi đang quay: mở lại → Thư viện › "Cần quyết định" → *Giữ phần đã quay* → server ghép `partial`.
7. Admin thu hồi thiết bị → app phải về màn hình đăng nhập ở request kế tiếp.
