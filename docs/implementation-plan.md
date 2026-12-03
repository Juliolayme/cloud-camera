# Kế hoạch triển khai Native iOS Camera Cloud

| Phase | Nội dung | Trạng thái |
|---|---|---|
| 1 | Audit, architecture, ADR, kế hoạch | ✅ |
| 2 | Backend: devices, bearer/refresh token, segment API, heartbeat, finish → ghép → validate, playlist HLS | ✅ (test: unit + e2e giả lập client iOS trên Node) |
| 3 | iOS foundation: project XcodeGen, Login, Keychain, permissions, liệt kê format camera | ✅ build + unit test trên CI (macOS); ❌ chưa chạy máy thật |
| 4 | AVFoundation capture, AVAssetWriter fMP4 segment, audio sync, SQLite state, recovery | ✅ build trên CI; ❌ chưa chạy máy thật |
| 5 | Background URLSession upload, retry/backoff, backpressure, verify, cleanup local | ✅ build trên CI; ❌ chưa kiểm chứng máy thật |
| 6 | Playback, Library, Admin: devices (thu hồi), live monitor, HLS (Safari native / hls.js) | ✅ web (e2e local + mock S3); iOS Library/AVPlayer ✅ source ❌ chưa chạy |
| 7 | Security review, QA | ✅ tự review ([privacy-and-security.md](privacy-and-security.md)); QA máy thật ❌ (mẫu [compatibility-report.md](compatibility-report.md)) |
| 8 | TestFlight docs, release prep | ✅ docs ([testflight-release.md](testflight-release.md)); chưa upload build nào |

## Việc phải làm trên Mac (người dùng)

1. `brew install xcodegen && cd ios/CameraCloud && xcodegen generate && open CameraCloud.xcodeproj`.
2. Chọn Team, Bundle ID (`com.<company>.cameracloud`), build lên iPhone 11/12 thật.
3. Sửa lỗi compile nếu có (source chưa được compile ở đây), chạy `Tests/`.
4. Chạy ma trận test trong `docs/testflight-release.md` §QA, điền `docs/compatibility-report.md`.
5. Archive → App Store Connect → TestFlight → mời 5–20 tester.

## Ngoài phạm vi MVP (đã ghi)

- Quay khi app ở nền/khoá máy (không hứa).
- Live realtime < 3 s (WebRTC, phase 2 — `docs/live-monitor.md`).
- HEVC/HDR.
