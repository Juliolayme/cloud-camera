# ADR-0004: Ghép segment thành MP4 hoàn chỉnh và validate

Trạng thái: chấp nhận; cần benchmark trên Lightsail trước khi bật cho file 60 phút.

- Khi `finish` và mọi segment 1..n `verified`: server ghi `assembled.fmp4` = init + seg1 + … + segn (stream copy từ đĩa hoặc GET từ bucket, không giữ trong RAM), rồi `ffmpeg -i assembled.fmp4 -c copy -movflags +faststart final.mp4` (remux, không re-encode; CPU thấp, đĩa tạm ≈ 2× kích thước).
- Sau đó ffprobe (module hiện có) → verdict; với backend s3, upload `final.mp4` lên bucket bằng multipart SDK, xoá file tạm.
- Không re-encode trên VPS nhỏ. Không chạy FFmpeg trên iPhone.
- Nếu thiếu segment ở giữa: không ghép; recording ở `finishing` với `missingSegments`; admin thấy; app có thể upload lại từ local nếu còn.
- Phát lại khi chưa ghép: HLS playlist (`#EXT-X-MAP` init + các segment verified) — không cần ghép.
