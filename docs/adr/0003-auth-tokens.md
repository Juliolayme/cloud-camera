# ADR-0003: Auth cho app native

Trạng thái: chấp nhận.

- Web giữ cookie session (HttpOnly, SameSite=Strict, Origin check).
- App: `POST /api/v1/auth/login {username, password, device:{deviceId, model, osVersion, appVersion}}` → `accessToken` (opaque 32 byte, HMAC-hash lưu `auth_sessions`, TTL 1 giờ, gắn `device_id`) + `refreshToken` (opaque, hash lưu `refresh_tokens`, TTL 30 ngày, gắn device).
- `POST /api/v1/auth/refresh {refreshToken}`: xoay vòng — token cũ bị `revoked_at`, token mới trả về; nếu token đã revoke bị dùng lại → thu hồi cả chuỗi của device đó (reuse detection) và ghi audit.
- `POST /api/v1/auth/logout`: thu hồi access + refresh của device.
- Admin revoke device → mọi token của device vô hiệu ngay (kiểm tra `devices.revoked_at` mỗi request).
- Token trong Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) để background URLSession vẫn dùng được sau khi khoá máy.
- Bearer không yêu cầu Origin/CSRF (không có cookie); rate limit login theo IP + username.
- Device ID do app sinh (UUID trong Keychain), không dùng UDID/IDFA.
