# Hướng dẫn test trên iPhone 11 / iPhone 12

## Chuẩn bị

1. Deploy app lên HTTPS (xem DEPLOY.md). Test local: chạy `npm run dev` rồi mở tunnel HTTPS, ví dụ:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
   Đặt `APP_ORIGIN=https://<subdomain>.trycloudflare.com` trong `.env` và thêm origin đó vào CORS của bucket R2 (CORS.md). Khởi động lại server sau khi đổi `.env`.
2. Tạo user: `CC_USER_PASSWORD='...' npm run user:create -- tester`.
3. Trên iPhone: Cài đặt → Safari → Nâng cao → bật **Web Inspector** để xem log từ Mac (Safari → Develop → tên iPhone).
4. Ghi lại phiên bản iOS (Cài đặt → Cài đặt chung → Giới thiệu). Kết quả phụ thuộc mạnh vào phiên bản iOS; iOS 26 có regression MediaRecorder đã được báo cáo (LIMITATIONS.md).
5. Tắt Chế độ tiết kiệm pin, sạc đầy, đảm bảo trống ≥ 2 GB để lần đầu.

## Quy trình một lần quay

1. Mở `https://<domain>/login` trong Safari, đăng nhập.
2. Cho phép Camera + Micro khi Safari hỏi.
3. Đọc badge trên preview: `WxH @ fps (track)` — đây là `getSettings()`, chưa phải file.
4. Mở *Chi tiết kỹ thuật & nhật ký*: xem dòng `gUM exact 1920x1080@60: OK/…` để biết bậc constraint nào thành công; `Capabilities fps` cho biết trần phần cứng Safari khai báo.
5. Quan sát **Preview FPS** trong vài giây (đo bằng `requestVideoFrameCallback`, iOS 15.4+).
6. Bấm **Bắt đầu quay**. Theo dõi: đồng hồ, *Đã upload*, *Tốc độ upload* so với *quay*, *Hàng đợi*, *Mạng*, *Cloud*.
7. Bấm **Dừng & lưu**. Chờ trạng thái "Đã lưu thành công lên Cloud" rồi "Đã lưu và kiểm tra xong" (ffprobe chạy trên server; file 30 phút cần vài phút).
8. Đọc kết quả: **File FPS** và badge `1080p ≈60 fps (đã xác minh)` / `≈30 fps` / `Dưới mục tiêu`. Chỉ con số này mới là bằng chứng.
9. Tải file bằng link (hết hạn 10 phút) và kiểm tra lại trên máy tính nếu cần:
   ```bash
   ffprobe -v error -select_streams v:0 -count_packets -show_entries stream=width,height,avg_frame_rate,r_frame_rate,nb_read_packets,codec_name,bit_rate -of default=nw=1 file.mp4
   ```

## Kịch bản bắt buộc (ghi kết quả vào TEST-CASES.md)

| # | Kịch bản | Cách làm | Kỳ vọng |
| --- | --- | --- | --- |
| 1 | Mở camera | Đăng nhập, cho phép quyền | Preview hiện, badge có fps |
| 2 | Quay 1 phút | Start → 60 s → Stop | COMPLETED, ffprobe ra verdict |
| 3 | Quay 5 phút | | ~450 MB @12 Mbps, queue không tăng dần |
| 4 | Quay 30 phút | Màn hình giữ sáng (Wake Lock) | Không dừng bất thường; nhiệt độ ghi lại |
| 5 | Quay 60 phút | | Như trên; ghi RAM/nhiệt |
| 6 | Wi-Fi nhanh | ≥ 30 Mbps upload | *Tốc độ upload* ≥ *quay*, pressure `ok` |
| 7 | Wi-Fi yếu | Giới hạn ~5 Mbps (router QoS) | pressure `warn` → `pause` (recorder tự dừng), tự resume khi bắt kịp |
| 8 | Mất mạng khi quay | Bật Airplane 60 s | Trạng thái "Mất mạng", vẫn quay, queue tăng có giới hạn |
| 9 | Có mạng lại | Tắt Airplane | RECOVERING → UPLOADING, không part trùng (kiểm tra list-parts) |
| 10 | Cuộc gọi đến | Gọi vào máy | Ghi lại: track mute/ended? recorder unexpected-stop? App phải tự lưu phần đã quay |
| 11 | Safari chuyển nền | Bấm Home 30 s | Cảnh báo; khi quay lại, recorder còn chạy không? Nếu iOS dừng, app tự finish |
| 12 | Khoá màn hình | Bấm nút nguồn | Như 11 |
| 13 | Trống 1 GB | Xoá bớt để còn ~1 GB | Quay 10 phút: Safari có crash không? (Blob tạm có thể ghi đĩa) |
| 14 | Trống 2 GB | | Như trên |
| 15 | Nhiệt độ tăng | Quay ngoài nắng 20 phút | Preview FPS / File FPS giảm? iOS throttling |
| 16 | Pin yếu | < 20 % + Low Power Mode | FPS/bitrate có giảm không |
| 17 | Upload part lỗi | Tạm đổi CORS bucket sai origin giữa chừng | Engine retry + báo lỗi ETag/403 rõ ràng, dừng quay khi FAILED |
| 18 | Complete lỗi | Tạm thu hồi token R2 trước khi Stop | COMPLETE_FAILED 502, upload vẫn mở, bấm lại hoàn tất sau khi khôi phục token |
| 19 | Reload giữa lúc quay | Kéo refresh | Màn hình "Phiên upload chưa hoàn tất": Hoàn tất phần đã upload / Huỷ |

## Thông tin cần ghi cho mỗi lần test

- Model, iOS version, Safari version, trạng thái PWA (tab Safari hay Add to Home Screen).
- Dòng `recorder mimeType=… videoBps=…` trong nhật ký.
- Dòng `track settings` và `Capabilities fps`.
- Preview FPS trung bình.
- Verdict ffprobe + `measuredFps`, `avgFrameRate`, `rFrameRate`, `droppedFrameEstimate`, bitrate thực.
- Nhiệt độ cảm nhận / cảnh báo nhiệt của iOS, % pin trước/sau.
