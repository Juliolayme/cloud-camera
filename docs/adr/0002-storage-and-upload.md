# ADR-0002: Lưu trữ và upload segment

Trạng thái: chấp nhận.

## Quyết định
- Giữ abstraction `StorageBackend` với hai backend: `local` (đĩa VPS, đang chạy) và `s3` (Lightsail Object Storage / R2 / AWS S3).
- Segment upload bằng **một PUT cho mỗi segment** (không multipart): local → `PUT /api/v1/recordings/:id/segments/:seq/blob` cùng origin, Bearer; s3 → presigned PUT hết hạn 15 phút, ràng buộc Content-Length.
- Server xác minh bằng HEAD (size) khi `confirm`, chỉ sau đó app được xoá file local.
- Không coi ETag là MD5 (Lightsail/AWS multipart không phải MD5; PUT đơn thường là MD5 nhưng không dựa vào). Checksum tuỳ chọn: app gửi `sha256` của file; server lưu để đối chiếu khi ghép (backend local kiểm tra được ngay; s3 chỉ lưu).
- Không log presigned URL đầy đủ.

## Lightsail Object Storage — phải kiểm chứng trên bucket staging
- Endpoint `https://s3.<region>.amazonaws.com`, region của bucket, path-style tắt. Bucket private, access key chỉ ở VPS.
- Cần test: presigned PUT với `Content-Length` ký, HEAD, GET presigned, DeleteObject, ListObjects với prefix. Mock S3 trong repo chỉ mô phỏng, không thay thế test thật.
