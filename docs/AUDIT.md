# Giai đoạn 1 — Audit source hiện có

**Ngày:** 2026-12-03
**Repository:** `Juliolayme/cloud-camera`

## Kết quả

Repository **hoàn toàn trống** tại thời điểm audit:

- `git ls-remote origin` không trả về ref nào; GitHub API báo `size: 0`, `pushed_at` trùng `created_at` (repo vừa được tạo).
- Không có `package.json`, không có Next.js, không có API route, không có cấu hình R2.
- Không có code multipart upload, không có logic gom Blob, không có CORS/ETag/presigned URL, không có lớp bảo mật.

Vì vậy các mục 3.3–3.6 của spec (kiểm tra lỗi multipart, Blob/bộ nhớ, CORS/ETag, bảo mật API) **không có đối tượng để kiểm tra**. Không có chức năng đang hoạt động nào bị xoá hay thay đổi.

## Quyết định

Xây dựng toàn bộ hệ thống từ đầu theo đúng kiến trúc đề xuất ở mục 4 của spec, trên branch `claude/sleepy-knuth-lmm2k3`. Mọi thành phần được thiết kế để tránh trước các lỗi thường gặp mà spec yêu cầu kiểm tra:

| Lỗi thường gặp | Cách phòng trong source mới |
| --- | --- |
| Giữ toàn bộ Blob video trong `chunks[]` | `PartAssembler` chỉ giữ chunk của part đang gom; part upload xong được `blob = null` |
| Part < 5 MiB không phải part cuối | Assembler chỉ emit khi đủ `partSize` (≥ 8 MiB); server kiểm tra lại trước Complete |
| Complete với danh sách part client tự khai | Server gọi `ListParts` và đối chiếu số part + ETag, từ chối nếu thiếu/thừa |
| Không đọc được ETag do thiếu CORS ExposeHeaders | Engine báo lỗi cụ thể "ETag header not exposed"; docs/CORS.md hướng dẫn |
| Presigned URL không hết hạn / tái sử dụng sai kích thước | Hết hạn 15 phút; Content-Length gắn vào chữ ký (`R2_BIND_PART_SIZE`) |
| Secret R2 lộ xuống client | Chỉ `lib/server/*` (import `server-only`) chạm tới secret |
| Không kiểm tra ownership | Mọi route `/api/recordings/:id/*` dùng `getOwnedRecording(id, user.id)` |
| Không rate limit | Sliding window per IP (login) / per user (create, sign-part) |
| Upload lỗi nhưng vẫn quay âm thầm | `UploadEngine` FAILED → controller dừng recorder ngay |
| Queue tăng vô hạn khi mạng chậm | 3 ngưỡng 48/96/160 MiB: cảnh báo → pause recorder → dừng an toàn |

## Danh sách việc đã làm sau audit

Xem [STATUS.md](STATUS.md) cho bảng chi tiết theo từng giai đoạn 2–9.
