# Quyền riêng tư và bảo mật

## Dữ liệu và nơi lưu

| Dữ liệu | Trên iPhone | Trên server | Ghi chú |
| --- | --- | --- | --- |
| Video segment | `Application Support/CameraCloud/Recordings/<id>/`, loại khỏi iCloud backup, không hiện trong Files/Photos; **xoá ngay khi server xác nhận** | bucket/đĩa riêng tư, key `recordings/<user>/<yyyy>/<mm>/<rec>/…`; segment xoá sau khi final.mp4 qua kiểm định | không bao giờ public URL |
| Access/refresh token | Keychain `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` | chỉ hash SHA-256 (`auth_sessions`, `refresh_tokens`) | ADR-0003 |
| Mật khẩu | không lưu; xoá khỏi bộ nhớ sau khi đăng nhập | bcrypt | CLI nhập ẩn / stdin / biến môi trường |
| Device id | UUID app tự sinh trong Keychain (không UDID/IDFA/identifierForVendor) | bảng `devices` (model, iOS, app, tên máy do người dùng đặt) | đủ để thu hồi, không định danh ngoài hệ thống |
| Heartbeat | — | `recordings.live_stats` (fps, pin, nhiệt, mạng…) ghi đè mỗi 5 s | không có vị trí, không có ảnh |
| Nhật ký app | ring buffer 400 dòng trong RAM + `os_log` | — | URL ký đã cắt query; không có token |

Permission iOS: chỉ Camera và Micro (`NSCameraUsageDescription`, `NSMicrophoneUsageDescription` bằng tiếng Việt).
Không Location, không Photos, không Contacts, không tracking (`ITSAppUsesNonExemptEncryption = false`, không SDK bên thứ ba).
Quay **chỉ khi app ở foreground và người dùng bấm Quay**; đèn/chấm xanh camera của iOS luôn hiển thị.

## Xác thực và phân quyền (ADR-0003)

- App: `POST /auth/login {username,password,device}` → access token **opaque** 1 h gắn thiết bị + refresh token 30 ngày
  xoay vòng theo *family*; dùng lại refresh cũ → thu hồi cả family và mọi phiên của thiết bị (`REFRESH_REUSED`).
- Thu hồi thiết bị (admin hoặc chính chủ) → mọi token chết ngay ở request kế tiếp; đăng nhập lại trên máy đó bị
  `403 DEVICE_REVOKED` cho tới khi *Cho phép lại*.
- Web: cookie session HttpOnly + kiểm tra `Origin` cho mọi POST/PATCH/DELETE; bearer bỏ qua CSRF (không có cookie).
- Mọi route bản ghi kiểm `user_id` (và `device_id` cho upload); admin qua `requireAdmin`; mọi hành động admin
  ghi `audit_logs` (actor, action, target, IP).
- Rate limit theo người dùng cho login/sign/segment-put.

## Upload

- Presigned PUT ký kèm `Content-Length`; server `HEAD` lại trước khi tin; app xoá local **sau** đó.
- Bucket private, không CORS cho app native (chỉ web cần), không ETag-as-MD5.
- URL presigned sống 15 phút; app không ghi vào log; server không log.

## Vận hành

- Secrets chỉ trong `.env` trên server (chmod 600), không commit; `.env.example` không chứa giá trị thật.
- HTTPS bắt buộc (Caddy/Let's Encrypt); app từ chối server không `https://` (ATS mặc định, không `NSAllowsArbitraryLoads`).
- Dọn dẹp: `cleanup:recordings --stale-hours N` cho bản ghi bỏ dở; admin xoá bản ghi → xoá cả segment/final + audit.

## Tự rà soát (Phase 7) — kết quả

| Mục | Kết quả |
| --- | --- |
| Log token/mật khẩu/URL ký | `grep` toàn bộ `ios/` và `lib/`: không in token; `redactedURL` cắt query; APIClient chỉ log method/path/status |
| Secret trong repo | không có file `.env`, không key trong `project.yml` (DEVELOPMENT_TEAM để trống) |
| IDOR | mọi route `recordings/:id` kiểm chủ sở hữu; segment PUT còn kiểm `device_id`; e2e có case không token → 401 |
| CSRF | bearer không dùng cookie; cookie route kiểm Origin (e2e web) |
| Refresh reuse | e2e: dùng lại → 401 `REFRESH_REUSED`, access token cùng family → 401 |
| Thu hồi thiết bị | e2e: access/refresh/login đều bị từ chối, re-enable → đăng nhập lại được |
| Kích thước segment | `SEGMENT_MAX_BYTES` 512 MiB, `SEGMENT_MAX_COUNT` 4000, `Content-Length` phải khớp đăng ký (e2e: sai → 409) |
| Đĩa server | `DISK_RESERVE_BYTES` → 507, app coi là lỗi retry được |

Chưa làm: pentest độc lập; kiểm tra Keychain/ATS trên máy thật; review mã Swift bằng trình biên dịch (xem compatibility-report).
