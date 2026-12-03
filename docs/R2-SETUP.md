# Tạo Cloudflare R2

## 1. Tạo bucket (private)

1. Cloudflare Dashboard → **R2 Object Storage** → **Create bucket**.
2. Tên: ví dụ `cloud-camera`. Location: Automatic (hoặc gần người dùng).
3. **Không** bật Public access / r2.dev domain. Bucket phải private; ứng dụng chỉ dùng presigned URL.

## 2. Tạo API token (S3-compatible)

1. R2 → **Manage R2 API Tokens** → **Create API token**.
2. Permission: **Object Read & Write**, giới hạn **Specify bucket(s)** → chọn đúng bucket.
3. TTL: nên đặt và xoay vòng định kỳ.
4. Lưu `Access Key ID`, `Secret Access Key` vào `.env` (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`). `R2_ACCOUNT_ID` là Account ID trên trang R2.
5. Endpoint mặc định: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (đặt `R2_ENDPOINT` nếu dùng endpoint jurisdiction như `…r2.cloudflarestorage.com/eu`).

Token này chỉ được dùng trên server. Không bao giờ nhúng vào client, không commit vào git.

## 3. CORS

Bắt buộc, xem [CORS.md](CORS.md). Thiếu `ExposeHeaders: ETag` thì PUT thành công nhưng trình duyệt không đọc được ETag và upload sẽ báo lỗi cụ thể.

## 4. Lifecycle: dọn multipart bỏ dở

R2 tính phí dung lượng của các part thuộc multipart upload chưa complete/abort. Thiết lập lifecycle rule:

Bucket → **Settings** → **Object lifecycle rules** → **Add rule**:
- Prefix: `recordings/`
- **Abort incomplete multipart uploads**: sau **2 ngày** (đủ cho phiên dài + phục hồi; chọn 1 ngày nếu muốn chặt hơn).

Ngoài ra chạy định kỳ (cron mỗi giờ) để dọn sớm hơn và cập nhật DB:

```bash
npm run cleanup:multipart -- --older-than-hours 24 --dry-run
npm run cleanup:multipart -- --older-than-hours 24
```

Tuỳ chọn thêm rule xoá object sau N ngày nếu không cần lưu lâu dài.

## 5. Kiểm tra bằng AWS CLI (tuỳ chọn)

```bash
aws s3api list-multipart-uploads --bucket cloud-camera \
  --endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com
```

## 6. Ghi chú tương thích

- SDK được cấu hình `requestChecksumCalculation: WHEN_REQUIRED` vì R2 không hỗ trợ checksum mặc định mới của AWS SDK v3 ở mọi thao tác.
- Giới hạn multipart của R2: part tối thiểu 5 MiB (trừ part cuối), tối đa 10.000 part, và **mọi part trừ part cuối phải có cùng kích thước** (R2 trả `InvalidPart: All non-trailing parts must have the same length` khi complete — khác với AWS S3). `PartAssembler` cắt part đúng `partSize` bằng `Blob.slice()` (tham chiếu byte-range, không copy) để thoả điều kiện này; server kiểm tra lại trước khi gọi Complete (`PART_SIZE_UNEVEN`).
