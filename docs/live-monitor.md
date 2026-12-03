# Live monitor (admin) và playback

## Nguồn dữ liệu

| Thành phần | Nguồn | Nhịp |
| --- | --- | --- |
| Trạng thái máy đang quay | `POST /api/v1/recordings/:id/heartbeat` (LiveStats: elapsed, fps đo, rớt frame, bytes chờ/đã lên, Mb/s, pin, nhiệt, đĩa, mạng, seq cuối) | app gửi mỗi 5 s |
| Danh sách live | `GET /api/admin/live` → recordings `mode=segments` ở `created/recording/finishing/assembling` + `staleSec` + devices | tab Live tải mỗi 5 s |
| Xem hình | `GET /api/v1/recordings/:id/playback` → `hls` khi có init + ≥ 1 segment liên tục đã `verified`; `mp4` khi đã ghép | trang `/recordings/:id` tải lại mỗi 5 s khi live |
| Playlist | `GET /api/v1/recordings/:id/playlist.m3u8` — CMAF, `#EXT-X-MAP` init, `EVENT`, **không** `ENDLIST` khi live; segment là same-origin stream (local) hoặc presigned GET ngắn hạn (s3) | player tự poll |

"Live" ở đây là **xem theo segment đã xác nhận**: độ trễ ≈ 1–2 × `SEGMENT_INTERVAL_SEC` (20–40 s mặc định).
Không phải WebRTC/RTMP; đổi lại không cần hạ tầng thêm và dùng đúng dữ liệu sẽ thành file cuối.

Admin coi máy *mất heartbeat* khi `staleSec > 20` (nhãn đỏ) — app vẫn có thể đang upload nền; server chỉ
chuyển bản ghi về `failed` khi dọn dẹp (`cleanup:recordings --stale-hours`).

## Player web (`components/RecordingPlayer.tsx`)

- Safari (iOS/macOS): `<video src=playlist.m3u8>` native.
- Chrome/Firefox/Edge: `hls.js` nạp động (`import("hls.js")`), `xhr.withCredentials` để gửi cookie admin;
  CSP `connect-src` đã có origin S3/R2 nếu segment redirect sang presigned URL.
- `mp4`: `/api/recordings/:id/download?redirect=1` (Range streaming / 302 presigned).
- Thẻ thông tin hiển thị LiveStats mới nhất khi chưa hoàn tất.

## Player iOS (Thư viện › chi tiết)

`AVPlayer` với `AVURLAssetHTTPHeaderFieldsKey = Authorization: Bearer …` cho URL same-origin; URL presigned không
kèm header. Người dùng chỉ xem được bản ghi của mình (server kiểm `canAccessRecording`).

## Kiểm chứng

- e2e `tests/e2e/run-segments-e2e.mjs`: heartbeat `measuredFps 59.9` hiện trong `/api/admin/live`; playlist có
  `EXT-X-MAP` + 1 `EXTINF`, không `ENDLIST`; cookie admin lấy được playlist/segment; `playback` = `hls live`
  rồi `mp4` sau khi ghép. Chạy trên local và mock S3.
- Chưa kiểm chứng: hls.js phát thật trong Chrome (chỉ kiểm tra bằng Node, không có trình duyệt tải segment),
  độ trễ thực tế với mạng 4G.
