# Triển khai (backend cho app iOS + web)

Hướng dẫn gốc từng lệnh: [LIGHTSAIL.md](LIGHTSAIL.md) (khuyến nghị) và [DEPLOY.md](DEPLOY.md) (Docker/VPS chung).
Tài liệu này bổ sung phần cần cho **app iOS native** (ADR-0002/0003/0004).

## Thành phần
```
iPhone (app) ──HTTPS──▶ Caddy ──▶ Next.js (API + web + admin) ──▶ SQLite (/app/data)
      │                                   │  ffmpeg/ffprobe (ghép + kiểm định, trong image)
      └── PUT presigned ──▶ S3-compatible (Lightsail Object Storage / R2 / S3)   hoặc   đĩa server (backend local)
```

## Biến môi trường thêm cho app (xem `.env.example`)

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `ACCESS_TOKEN_TTL_MINUTES` | 60 | access token Bearer |
| `REFRESH_TOKEN_TTL_DAYS` | 30 | refresh token xoay vòng |
| `SEGMENT_INTERVAL_SEC` | 20 | độ dài segment app phải dùng (2–120; 10–30 hợp lý) |
| `FFMPEG_PATH` | `ffmpeg` | remux khi ghép |
| `ASSEMBLY_TMP_DIR` | = `VALIDATION_TMP_DIR` | cần ~2× dung lượng bản ghi lớn nhất (concat + final) |
| `DELETE_SEGMENTS_AFTER_VALIDATION` | `true` | xoá object segment sau khi final.mp4 PASS/BELOW_TARGET |

## Chọn backend lưu trữ

| | `local` (đĩa Lightsail) | `s3` (Lightsail Object Storage / R2) |
| --- | --- | --- |
| App upload | PUT same-origin `/api/v1/recordings/:id/segments/:seq/blob` (qua Caddy, Bearer) | PUT thẳng presigned URL (không qua server) |
| Băng thông server | nhận toàn bộ video | chỉ API nhỏ + ghép (tải segment về để concat) |
| CORS | không cần | **không cần cho app**; web multipart cũ vẫn cần ([CORS.md](CORS.md)) |
| Cần kiểm chứng | đã e2e | đã e2e với mock S3; **chưa** với Lightsail Object Storage thật — ADR-0002 chỉ dùng PutObject/HeadObject/GetObject/DeleteObject + presign, là tập API cơ bản nhất |

Lightsail Object Storage: tạo bucket (private), tạo access key trong bucket › *Access keys*, điền
`R2_ENDPOINT=https://s3.<region>.amazonaws.com`, `R2_REGION=<region>`, `R2_BUCKET`, key/secret, `R2_FORCE_PATH_STYLE=false`.
Chạy `tests/e2e/run-segments-e2e.mjs` không được với bucket thật (script dùng mock); kiểm bằng app thật hoặc `aws s3api put-object` thủ công.

## Caddy
Giữ cấu hình trong LIGHTSAIL.md. Lưu ý cho app: upload segment lớn (8–60 MB) qua `request_body { max_size 600MB }` nếu backend `local`;
thời gian chờ ghép có thể 1–2 phút cho bản ghi 60 phút (ffmpeg `-c copy`, không re-encode).

## Vận hành
- `docker compose exec app cloud-camera migrate` sau khi cập nhật (thêm cột `devices`, `refresh_tokens`, `recording_segments`…; migration cộng thêm, không phá dữ liệu cũ).
- `cloud-camera cleanup:recordings --stale-hours 24 --dry-run` — bản ghi app bỏ dở (mất heartbeat) → `failed` + xoá segment.
- `cloud-camera user:create|user:password|user:list`.
- Dung lượng tạm: `ASSEMBLY_TMP_DIR` trên ổ có ≥ 2 × bản ghi lớn nhất (60 phút @ 12 Mb/s ≈ 5.5 GB → 11 GB trống).
- Sao lưu: SQLite (`/app/data`) hàng ngày; video theo chính sách lưu ([cost-estimate.md](cost-estimate.md)).
