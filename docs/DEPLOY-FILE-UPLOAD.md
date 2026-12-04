# Deploy: chức năng "Tải lên" (upload ảnh/video từ Thư viện iPhone)

Dành cho người/agent có quyền SSH vào server `cloud-camera.duckdns.org` (AWS, IP 13.54.180.84, Caddy → Next.js).
Mã đã có trên nhánh `claude/sleepy-knuth-lmm2k3` (commit `47eb1b5` trở về sau). App iOS build 5 trở lên cần API này;
server cũ trả 404 cho `POST /api/v1/files`.

## Prompt dán cho agent trên server

```
Bạn đang ở trên server chạy Cloud Camera (https://cloud-camera.duckdns.org, Caddy reverse proxy → Next.js app,
SQLite, video lưu trên đĩa — STORAGE_BACKEND=local). Nhiệm vụ: deploy bản mới có API upload file
(POST /api/v1/files) từ nhánh claude/sleepy-knuth-lmm2k3 của https://github.com/Juliolayme/cloud-camera
(commit 47eb1b5 hoặc mới hơn trên nhánh đó). Đọc docs/DEPLOY-FILE-UPLOAD.md trong repo để biết chi tiết.

Quy tắc: không đổi .env/secret, không đổi domain/Caddy TLS, không xoá dữ liệu/video, không đổi mật khẩu user.
Trước mỗi lệnh khởi động lại dịch vụ, nói rõ sẽ làm gì. Nếu có gì khác với mô tả dưới đây, dừng lại và báo.

1. Tìm cách app đang chạy: `docker ps`, `docker compose ls`, `systemctl status cloud-camera`, `ps aux | grep -E "node|next"`,
   và thư mục mã (thường /opt/cloud-camera hoặc thư mục có docker-compose.yml). Ghi lại: kiểu chạy, thư mục,
   `git remote -v`, `git branch --show-current`, `git rev-parse HEAD`, `git status --short` (có sửa tay không?).
2. Sao lưu DB SQLite (DATABASE_PATH trong .env/compose; trong Docker là /app/data/cloud-camera.db trên volume app-data):
   `sqlite3 <db> ".backup '<db>.bak-$(date +%Y%m%d-%H%M)'"` (hoặc `docker compose exec app` + copy ra ngoài).
   Kiểm tra `df -h` cho ổ chứa video (VIDEO_STORAGE_DIR) và báo dung lượng trống.
3. Cập nhật mã: `git fetch origin && git checkout claude/sleepy-knuth-lmm2k3 && git pull --ff-only`.
   Nếu có thay đổi tay chưa commit thì DỪNG và báo, không ghi đè.
4. Build + khởi động lại theo đúng kiểu đang chạy:
   - Docker:  `docker compose build && docker compose up -d && docker compose ps` (chờ healthy)
   - systemd: `npm ci && npm run build && sudo systemctl restart cloud-camera`
   Migration cột mới (recordings.original_name, recordings.declared_size) tự chạy khi app mở DB; chỉ thêm cột, không đổi dữ liệu cũ.
5. Kiểm tra:
   - `curl -s -o /dev/null -w "%{http_code}\n" -X POST https://cloud-camera.duckdns.org/api/v1/files -H 'Content-Type: application/json' -d '{}'`
     phải ra 401 (route đã có; chưa đăng nhập). 404 = chưa deploy đúng bản.
   - `curl -s -o /dev/null -w "%{http_code}\n" https://cloud-camera.duckdns.org/login` → 200.
   - Sau request đầu tiên: `sqlite3 <db> "PRAGMA table_info(recordings)" | grep -E "original_name|declared_size"` có 2 dòng.
   - Log app 2–3 phút không có lỗi mới (`docker compose logs --since 5m app` hoặc `journalctl -u cloud-camera --since -5m`).
6. Caddy: app iPhone PUT từng phần 16 MiB vào /api/v1/recordings/<id>/segments/<n>/blob. Kiểm tra Caddyfile
   không đặt `request_body max_size` nhỏ hơn 32MB và không có timeout đọc/ghi ngắn hơn 300s. Chỉ báo, không tự sửa
   nếu cần đổi.
7. Điều tra lỗi đã thấy: lúc ~06:45 UTC ngày 2026-12-04 app iPhone nhận vài HTTP 502 khi PUT segment
   (app tự thử lại được). Tìm trong log Caddy và log app quanh thời điểm đó: app restart? OOM (`dmesg | grep -i kill`)?
   upstream timeout? Báo nguyên nhân nếu thấy.
8. Cron dọn dẹp: nếu đang có cron cho `cleanup:multipart`, đề xuất thêm `cleanup:recordings --stale-hours 6`
   (giờ cũng dọn upload file bỏ dở). Chỉ đề xuất, không tự thêm.

Rollback nếu lỗi: `git checkout <commit cũ ghi ở bước 1>` rồi build + restart như bước 4. Cột mới không ảnh hưởng
bản cũ, nên thường không cần khôi phục DB; chỉ restore bản sao lưu bước 2 nếu DB hỏng.

Báo cáo cuối: kiểu chạy + thư mục, commit trước/sau, kết quả từng lệnh kiểm tra ở bước 5, dung lượng trống,
cấu hình Caddy liên quan, nguyên nhân 502 (nếu tìm được), và mọi điều bất thường.
```

## Hợp đồng API (để đối chiếu)

| Bước | Gọi | Ghi chú |
| --- | --- | --- |
| Tạo | `POST /api/v1/files` `{name, contentType, size, mediaType: "video"\|"photo", takenAt?}` | 201 `{recording, chunkSize}` (16 MiB); 507 nếu đĩa server không đủ `size × 2` |
| Gửi phần n | `POST /api/v1/recordings/:id/segments` `{seq: n ≥ 1, kind: "media", size}` → PUT `upload.url` → `POST …/segments/n/confirm` | phần n = byte `[(n-1)·C, min(n·C, size))`; sai kích thước → 400 `BAD_CHUNK_SIZE` |
| Kết thúc | `POST /api/v1/recordings/:id/finish` `{segmentCount: ceil(size/C)}` | server nối các phần → `completed`, `fileSize === size`, xoá các phần |
| Huỷ | `POST /api/v1/recordings/:id/abort` | |

Upload file không tính vào giới hạn 3 phiên quay đang mở. Tải về giữ tên gốc (`filename*` UTF-8).
Kiểm thử: `npm test` (vitest) và `npm run build && node tests/e2e/run-files-e2e.mjs` (thêm `E2E_BACKEND=s3` cho S3).
