# Test cases

Trạng thái: **Chưa chạy** = chưa thực hiện trên thiết bị thật; **Tự động** = chạy trong CI/e2e Chromium; **Đã chạy** = có kết quả thực tế ghi kèm.

## A. Tự động (đã chạy trong phiên phát triển này)

| ID | Mô tả | Cách chạy | Kết quả |
| --- | --- | --- | --- |
| U1 | PartAssembler cắt part đúng kích thước, không part nhỏ < 5 MiB trừ cuối, giữ đúng thứ tự byte | `npm test` | PASS |
| U2 | Backpressure 3 mức + hysteresis | `npm test` | PASS |
| U3 | Backoff mũ có jitter, cap 30 s | `npm test` | PASS |
| U4 | RateMeter cửa sổ trượt | `npm test` | PASS |
| U5 | contiguousPrefix cho recovery | `npm test` | PASS |
| U6 | Classifier ffprobe: 1080p60 PASS, portrait, r_frame_rate 60 nhưng packet 30 → PASS_1080P_30, 720p → BELOW_TARGET, ước lượng frame rơi, file hỏng → VALIDATION_FAILED | `npm test` | PASS |
| U7 | scrypt hash/verify, session token, revoke, ownership recordings/parts | `npm test` | PASS |
| E1 | End-to-end Chromium (camera giả 1080p60) → multipart 2 part (12 MiB + part cuối) → Complete → ffprobe đếm 3602 frame/60 s → PASS_1080P_60 | `node tests/e2e/run-e2e.mjs 60` | PASS (Chromium Linux, **không phải iPhone**) |
| E2 | Upload bị chặn (CSP sai endpoint) → engine retry 8 lần với backoff → FAILED → recorder dừng, không quay âm thầm | quan sát trong e2e khi CSP thiếu endpoint | PASS (hành vi đúng thiết kế) |
| E4 | End-to-end backend `local`: PUT part cùng origin → ghép trên đĩa → ffprobe PASS_1080P_60 → download `Range: bytes=0-99` trả 206/100 byte | `node tests/e2e/run-e2e.mjs 60` | PASS (Chromium Linux) |
| E3 | Complete trả 502 (mock lỗi parse XML) → client retry 6 lần → FAILED, DB giữ `uploading` + `error_message`, upload vẫn có thể hoàn tất lại | quan sát trong e2e lần 1 | PASS |

## B. Thiết bị thật — iPhone 11 / iPhone 12 (**chưa chạy**)

Không có iPhone trong môi trường phát triển này. Các case sau phải chạy theo IPHONE-TEST.md và điền kết quả.

| ID | Kịch bản | iPhone 11 (iOS __) | iPhone 12 (iOS __) | Ghi chú |
| --- | --- | --- | --- | --- |
| D1 | Mở camera sau, badge track | Chưa chạy | Chưa chạy | |
| D2 | Quay 1 phút, verdict ffprobe | Chưa chạy | Chưa chạy | |
| D3 | Quay 5 phút | Chưa chạy | Chưa chạy | |
| D4 | Quay 30 phút | Chưa chạy | Chưa chạy | |
| D5 | Quay 60 phút | Chưa chạy | Chưa chạy | |
| D6 | Wi-Fi nhanh | Chưa chạy | Chưa chạy | |
| D7 | Wi-Fi yếu (auto-pause) | Chưa chạy | Chưa chạy | |
| D8 | Mất mạng khi quay | Chưa chạy | Chưa chạy | |
| D9 | Có mạng lại, không part trùng | Chưa chạy | Chưa chạy | |
| D10 | Cuộc gọi đến | Chưa chạy | Chưa chạy | |
| D11 | Safari chuyển nền | Chưa chạy | Chưa chạy | |
| D12 | Khoá màn hình | Chưa chạy | Chưa chạy | |
| D13 | Trống 1 GB | Chưa chạy | Chưa chạy | |
| D14 | Trống 2 GB | Chưa chạy | Chưa chạy | |
| D15 | Nhiệt độ tăng | Chưa chạy | Chưa chạy | |
| D16 | Pin yếu | Chưa chạy | Chưa chạy | |
| D17 | Upload part lỗi | Chưa chạy | Chưa chạy | |
| D18 | Complete lỗi | Chưa chạy | Chưa chạy | |
| D19 | Reload giữa lúc quay | Chưa chạy | Chưa chạy | |

## C. Chưa có test tự động

- Tích hợp thật với Cloudflare R2 (chữ ký có `content-length`, quy tắc part cùng kích thước, CORS). Mock S3 mô phỏng các quy tắc này nhưng không thay thế R2 thật.
- Docker image (không có daemon Docker chạy được trong môi trường phát triển).
