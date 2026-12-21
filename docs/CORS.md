# Cấu hình CORS cho bucket R2

Trình duyệt PUT từng part trực tiếp lên R2 từ origin của website, nên bucket cần CORS cho đúng origin đó và phải **expose header `ETag`** (nếu không, JavaScript không đọc được ETag và không thể hoàn tất multipart).

Cloudflare Dashboard → R2 → bucket → **Settings** → **CORS policy** → **Edit**:

```json
[
  {
    "AllowedOrigins": ["https://camera.example.com"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type", "content-length"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

- `AllowedOrigins`: đúng origin HTTPS của app (`APP_ORIGIN`). Khi test qua tunnel, thêm origin của tunnel. Không dùng `*` trong production.
- `AllowedMethods`: `PUT` cho part; `GET`/`HEAD` nếu bạn muốn tải/preview file bằng presigned URL ngay trong trình duyệt.
- `ExposeHeaders: ["ETag"]` là **bắt buộc**.
- Presigned URL được ký không gồm `Content-Type`; engine không set header này để tránh lệch chữ ký. Nếu bật `R2_BIND_PART_SIZE=true` (mặc định), `Content-Length` nằm trong chữ ký — trình duyệt luôn gửi đúng nên không cần cấu hình thêm.

## Kiểm tra nhanh

Trong Safari Web Inspector (Develop → iPhone → trang), tab Network: request `PUT …?partNumber=1&uploadId=…` phải có response header `ETag`. Trong app, mục *Chi tiết kỹ thuật & nhật ký* sẽ hiện `R2 response has no readable ETag header` nếu CORS thiếu.

## CORS của API Next.js

API chỉ phục vụ cùng origin. Server kiểm tra header `Origin`/`Referer` với `APP_ORIGIN` cho mọi request POST và cookie là `SameSite=Lax` (không gửi kèm POST từ site khác), nên không cần (và không nên) mở CORS cho API.
