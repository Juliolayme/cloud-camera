# Báo cáo tương thích thiết bị

Điền sau mỗi vòng QA trên máy thật. Mọi ô trống nghĩa là **chưa đo**. Không ghi số ước lượng.

| Ngày | Máy / iOS | App build | Server (local/s3) | Preset | Camera khoá (fps) | Writer fps (30 phút) | Rớt frame | Nhiệt tối đa | Pin /30 phút | Verdict server | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-04 | iPhone 15 Pro Max (iPhone16,2) / iOS 27.0.1 | 0.1.0 Debug @ `99a290d` | local (`/api/v1/…/blob`) | 1080p60 | 60 (min=max 1/60 s, format 1920×1080 `420v`, 1–120 fps) | 59.8–60.0 (2 phút; 7386 frame / 123 s) — **chưa đo 30 phút** | 4–5, chỉ ở giây đầu | chưa đo (HUD áp lực `ok` suốt 2 phút) | chưa đo | `PASS_1080P_60` ×4 (đo 59.8–59.9 fps) | Xcode 27.0. Upload Wi‑Fi 1–7 Mb/s < tạo 4–5 Mb/s → hàng chờ tới 67 MB khi quay, xả hết sau khi dừng. 2 lần HTTP 502 khi PUT (tự retry OK) |
| | iPhone 11 / iOS | | | 1080p60 | | | | | | | |
| | iPhone 11 / iOS | | | 1080p30 | | | | | | | |
| | iPhone 12 / iOS | | | 1080p60 | | | | | | | |
| | iPhone 12 / iOS | | | 1080p30 | | | | | | | |

Nguồn số liệu: HUD (*khoá*, *Writer*, *rớt*), sheet *Nhật ký* (dòng `camera`/`writer`/`thermal`), admin › Live, trang chi tiết (ffprobe).

## Kết quả kiểm thử trên máy thật — 2026-12-04, iPhone 15 Pro Max / iOS 27.0.1

Chạy tự động bằng XCUITest trên máy thật (`ios/CameraCloud/UITests/DeviceQATests.swift`, scheme `CameraCloudDeviceQA`), qua cáp rồi
Wi‑Fi debugging; số liệu lấy từ chữ HUD, sheet *Nhật ký*, trang Thư viện (verdict server) và log hệ thống
(`FigCaptureFrameRateMonitor`: 59.79 / 59.99 / 59.99 fps, frame period 16.6–16.7 ms).

| Kiểm tra | Kết quả |
| --- | --- |
| HUD | `Yêu cầu 1080p60 · Camera 1.920×1.080 khoá 60 fps` · `Capture 59.6–60.6 fps · Writer 59.8–60.0 fps · rớt 4–5` |
| Quay 2 phút → máy chủ | Đạt (sau 2 bản sửa dưới): 26/26 segment 5 s, server `PASS_1080P_60`, đo 59.9 fps, 81.5 MB |
| Upload nền (app ra nền 90 s ngay sau khi dừng) | Đạt: hàng chờ tiếp tục giảm (67 MB → 54 MB → 26.6 MB), bản ghi hoàn tất sau đó. *Chưa thử khoá màn hình bằng nút nguồn.* |
| Vuốt tắt khi đang quay → mở lại | Đạt: "Cần quyết định (bị gián đoạn)" → *Giữ phần đã quay* → 5/5 segment → `PASS_1080P_60` (20 s, 59.8 fps) |
| Token hết hạn khi mở app | Đạt: 401 → refresh → 200 |
| Quay 30 phút (nhiệt, pin, rớt frame) | **Chưa đo** |
| Heartbeat trên admin › Live | **Chưa kiểm tra** (không có quyền admin web trong phiên này) |
| iPhone 11 / 12 | **Chưa đo** (chỉ có iPhone 15 Pro Max) |

### Lỗi tìm thấy trên máy thật và đã sửa
1. **Mất toàn bộ segment mỗi lần cập nhật bản ghi** (`0074c55`): `RecordingStore` dùng `INSERT OR REPLACE` với `foreign_keys = ON` →
   `ON DELETE CASCADE` xoá hết segment. Hệ quả: "segment 0/0", không bao giờ upload xong, phiên server kẹt `recording`, sau 3 lần quay
   server trả `409 TOO_MANY_ACTIVE` và **không quay được nữa**. Sửa bằng UPSERT + unit test; thêm nút *Huỷ phiên trên máy chủ* ở chi tiết bản ghi.
2. **Upload trùng segment** (`99a290d`): `pump()` khởi động lại segment đang đăng ký (trạng thái vẫn `queued`) → 2 PUT song song; bản thua
   ghi đè `deletedLocal` → retry thấy mất file → `BỎ CUỘC`, bản ghi kẹt 25/26. Sửa: theo dõi segment đang đăng ký/xác nhận, bỏ qua kết quả
   cũ, và hỏi server trước khi bỏ cuộc vì mất file (*Thử upload lại* đã cứu được bản kẹt → `PASS_1080P_60`).

### HEVC 6 Mb/s + 3 upload song song (build 4) — đo cùng máy, cùng cảnh gần như tĩnh, 2 phút 1080p60

| Bản ghi | Codec / bitrate mục tiêu | Tạo thực tế | File trên server | Hàng chờ trên máy cao nhất | Upload | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| 13:43 | H.264 / 12 Mb/s, 2 song song | ~4 Mb/s | 61.5 MB | 48 MB | 1–7 Mb/s | `PASS_1080P_60` 59.9 fps |
| 13:53 | H.264 / 12 Mb/s, 2 song song | ~5 Mb/s | 81.5 MB | 67 MB | 1–7 Mb/s | `PASS_1080P_60` 59.9 fps |
| 14:14 | **HEVC / 6 Mb/s, 3 song song** | 6.0 Mb/s | 94.8 MB | **35 MB** (về 0 ~1.5 phút sau khi dừng) | 3.4–9.7 Mb/s | `PASS_1080P_60` 59.9 fps |

Cảnh tĩnh: H.264 chỉ dùng 4–5 Mb/s nên HEVC 6 Mb/s không nhỏ hơn. Lợi ích HEVC nằm ở trần: cảnh chuyển động H.264 lên tới
12 Mb/s (~90 MB/phút), HEVC dừng ở 6 Mb/s (~45 MB/phút) — **chưa đo cảnh chuyển động thật**. Chủ dự án chọn giữ 6 Mb/s (ưu tiên chất lượng).
Writer 60.0 fps, rớt 3 frame (giây đầu). Server ghép và kiểm định HEVC bình thường.

### Cần theo dõi phía server
- 2 lần `HTTP 502` khi PUT segment (reverse proxy?) — app tự retry thành công.
- Tốc độ upload Wi‑Fi đo được 1–7 Mb/s, thấp hơn tốc độ tạo 4–5 Mb/s ở 1080p60 → cảnh báo "Mạng upload chậm hơn tốc độ quay" suốt khi quay.

## Kết quả ma trận QA ([testflight-release.md](testflight-release.md) §5)

| # | iPhone 11 | iPhone 12 | Ghi chú |
| --- | --- | --- | --- |
| Q1 | | | |
| Q2 | | | |
| … | | | |

## Quyết định sau QA
- Preset mặc định cho đội: ☑ 1080p60 (iPhone 15 Pro Max giữ 60 fps ổn định trong 2 phút; cần xác nhận trên iPhone 11/12 và 30 phút) ☐ 1080p30
- `SEGMENT_INTERVAL_SEC`: 5 s (server trả về)
- Lỗi mở: nhiệt/pin 30 phút chưa đo; HTTP 502 trên server; upload Wi‑Fi chậm hơn tốc độ quay.
