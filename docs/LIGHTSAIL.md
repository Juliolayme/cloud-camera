# Deploy lên AWS Lightsail — host web và lưu video ngay trên instance

Cấu hình khuyến nghị: **một instance Lightsail Ubuntu 24.04** chạy Next.js + ffprobe, **một ổ Block Storage** gắn thêm để chứa video (`STORAGE_BACKEND=local`), Nginx + Let's Encrypt cho HTTPS. Không cần Cloudflare R2, không cần CORS, không có presigned URL: iPhone PUT từng part 8 MiB thẳng vào server cùng origin.

## 0. Chọn gói

| Thành phần | Khuyến nghị | Lý do |
| --- | --- | --- |
| Instance | Linux, **2 GB RAM / 2 vCPU / 60 GB SSD** (≈ $12/tháng) trở lên | Next.js + ffprobe + nginx; 1 GB RAM dễ OOM khi build |
| Ổ video | **Block Storage** 8 GB–16 TB, ≈ $0.10/GB-tháng | Ổ hệ thống 60 GB không đủ (1 video 30 phút @12 Mbps ≈ 2.7 GB) |
| Vùng | Gần người quay (ví dụ `ap-southeast-1` Singapore) | Upload từ iPhone nhạy với độ trễ |
| IP tĩnh | Bắt buộc | Để trỏ DNS |

Dung lượng: 10 video/ngày × 2.7 GB ≈ **27 GB/ngày ≈ 820 GB/tháng** nếu không xoá. Lên kế hoạch xoá/di chuyển video cũ, hoặc chấp nhận ổ 1 TB (≈ $100/tháng). Xem [COST.md](COST.md) để so với R2.

Kiểm tra giá vùng bạn dùng tại trang Lightsail pricing; số trên là tham khảo.

## 1. Tạo instance và ổ đĩa

1. Lightsail → **Create instance** → Linux/Unix → OS only → **Ubuntu 24.04 LTS** → chọn gói ≥ 2 GB → tạo.
2. **Networking** → Create static IP → attach vào instance.
3. Trong instance → **Networking** → Firewall: giữ SSH 22, thêm **HTTP 80** và **HTTPS 443** (TCP). Không mở 3000.
4. **Storage** → Create disk → kích thước (ví dụ 500 GB) → attach vào instance.
5. DNS: tạo bản ghi **A** `camera.example.com → <static IP>` (Lightsail DNS zone hoặc nhà cung cấp domain).

## 2. SSH vào máy và chuẩn bị hệ thống

```bash
ssh -i LightsailDefaultKey.pem ubuntu@<static-ip>
```

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y ffmpeg nginx certbot python3-certbot-nginx git build-essential python3
# Node.js 22 (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v && ffprobe -version | head -1
```

Swap 2 GB (tránh OOM khi `npm run build` trên máy 2 GB):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Gắn ổ Block Storage vào `/mnt/videos`

```bash
lsblk                     # ổ mới thường là /dev/xvdf hoặc /dev/nvme1n1, chưa có partition
sudo mkfs.ext4 /dev/xvdf  # CHỈ chạy lần đầu, xoá sạch ổ
sudo mkdir -p /mnt/videos
sudo mount /dev/xvdf /mnt/videos
echo "UUID=$(sudo blkid -s UUID -o value /dev/xvdf) /mnt/videos ext4 defaults,nofail 0 2" | sudo tee -a /etc/fstab
sudo mount -a && df -h /mnt/videos
```

## 4. Cài ứng dụng

```bash
sudo useradd -r -m -s /usr/sbin/nologin camera
sudo mkdir -p /opt/cloud-camera /var/lib/cloud-camera /var/tmp/cloud-camera
sudo chown -R camera:camera /opt/cloud-camera /var/lib/cloud-camera /var/tmp/cloud-camera /mnt/videos
sudo -u camera git clone https://github.com/Juliolayme/cloud-camera.git /opt/cloud-camera
cd /opt/cloud-camera
sudo -u camera git checkout claude/sleepy-knuth-lmm2k3   # hoặc main sau khi merge
```

`.env` (quyền 600, chủ `camera`):

```bash
sudo -u camera tee /opt/cloud-camera/.env >/dev/null <<EOF2
STORAGE_BACKEND=local
VIDEO_STORAGE_DIR=/mnt/videos
DISK_RESERVE_BYTES=2147483648
DATABASE_PATH=/var/lib/cloud-camera/cloud-camera.db
VALIDATION_TMP_DIR=/var/tmp/cloud-camera
FFPROBE_PATH=/usr/bin/ffprobe
VALIDATION_AUTO=true
APP_ORIGIN=https://camera.example.com
SESSION_SECRET=$(openssl rand -hex 32)
SESSION_TTL_HOURS=2160
MAX_ACTIVE_RECORDINGS_PER_USER=3
EOF2
sudo chmod 600 /opt/cloud-camera/.env
```

Build và tạo user:

```bash
cd /opt/cloud-camera
sudo -u camera npm ci
sudo -u camera npm run build
sudo -u camera npm run db:migrate
sudo -u camera env CC_USER_PASSWORD='mat-khau' npm run user:create -- tenuser   # mật khẩu ≥ 4 ký tự
```

## 5. systemd service

```bash
sudo tee /etc/systemd/system/cloud-camera.service >/dev/null <<'EOF2'
[Unit]
Description=Cloud Camera (Next.js)
After=network.target mnt-videos.mount
Requires=mnt-videos.mount

[Service]
User=camera
Group=camera
WorkingDirectory=/opt/cloud-camera
EnvironmentFile=/opt/cloud-camera/.env
Environment=NODE_ENV=production PORT=3000 HOSTNAME=127.0.0.1
ExecStart=/usr/bin/npm run start
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF2
sudo systemctl daemon-reload
sudo systemctl enable --now cloud-camera
sudo systemctl status cloud-camera --no-pager
curl -s http://127.0.0.1:3000/api/auth/me
```

`Requires=mnt-videos.mount` đảm bảo app không chạy khi ổ video chưa mount (tránh ghi nhầm vào ổ hệ thống).

## 6. Nginx + HTTPS

```bash
sudo tee /etc/nginx/sites-available/cloud-camera >/dev/null <<'EOF2'
server {
    listen 80;
    listen [::]:80;
    server_name camera.example.com;

    # Part upload 8 MiB (DEFAULT_PART_SIZE) + dự phòng; API JSON nhỏ hơn nhiều
    client_max_body_size 32m;
    # Không ghi body ra file tạm, stream thẳng tới Node (tiết kiệm đĩa, nhanh hơn)
    proxy_request_buffering off;
    proxy_http_version 1.1;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF2
sudo ln -sf /etc/nginx/sites-available/cloud-camera /etc/nginx/sites-enabled/cloud-camera
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d camera.example.com --redirect -m you@example.com --agree-tos -n
```

Certbot tự thêm `listen 443 ssl` và gia hạn bằng timer. Kiểm tra: mở `https://camera.example.com/login` trên iPhone.

`X-Forwarded-For` được app dùng cho rate limit theo IP (chỉ tin khi nginx đứng trước; không mở cổng 3000 ra ngoài).

## 7. Vận hành

```bash
# log ứng dụng (kết quả ffprobe xuất hiện ở đây: "[validate] <id>: PASS_1080P_60")
sudo journalctl -u cloud-camera -f
# dung lượng ổ video
df -h /mnt/videos
# dọn upload dở (cũng chạy bằng cron)
cd /opt/cloud-camera && sudo -u camera npm run cleanup:multipart -- --older-than-hours 24
```

Cron (user `camera`): `sudo -u camera crontab -e`

```
17 * * * * cd /opt/cloud-camera && npm run cleanup:multipart -- --older-than-hours 24 >> /var/lib/cloud-camera/cleanup.log 2>&1
```

Cập nhật phiên bản:

```bash
cd /opt/cloud-camera && sudo -u camera git pull && sudo -u camera npm ci && sudo -u camera npm run build && sudo systemctl restart cloud-camera
```

Sao lưu: Lightsail **Snapshots** cho instance và cho disk (tự động theo ngày); DB SQLite nhỏ, nằm trong snapshot instance. Video nằm ở disk snapshot (tính phí theo GB).

Đĩa đầy: app từ chối part mới với HTTP 507 khi còn dưới `DISK_RESERVE_BYTES`; iPhone hiển thị "Server disk is full" và dừng quay an toàn, phần đã upload vẫn hoàn tất được. Mở rộng disk: Lightsail không resize disk tại chỗ → tạo disk lớn hơn từ snapshot, gắn, đổi `/etc/fstab`.

## 8. Tuỳ chọn thay thế

- **Docker** trên Lightsail (Caddy hoặc nginx ở host làm HTTPS): xem mục 10.
- **Lightsail Object Storage (bucket)** thay cho block storage: tạo bucket, access key, rồi đặt `STORAGE_BACKEND=s3`, `R2_ENDPOINT=https://s3.<region>.amazonaws.com`, `R2_REGION=<region>`, `R2_BUCKET=<bucket>`, `R2_ACCESS_KEY_ID/SECRET` và cấu hình CORS bucket (CORS.md). Lưu ý bucket plans có hạn mức transfer.
- **Cloudflare R2**: như tài liệu R2-SETUP.md (`STORAGE_BACKEND=s3`).

## 10. Chạy bằng Docker Compose (thay cho mục 4–5)

```bash
cd /opt/cloud-camera
cp .env.example .env            # STORAGE_BACKEND=local, APP_ORIGIN=https://<domain>, SESSION_SECRET=...
echo "VIDEO_HOST_DIR=/mnt/videos" >> .env   # thư mục trên host được mount vào /app/videos
docker compose build
docker compose up -d
docker compose ps               # healthy
```

Các lệnh vận hành chạy **trong container** qua CLI đã bundle sẵn (`/usr/local/bin/cloud-camera`, không cần tsx hay source TypeScript trong image):

```bash
# tạo user — cách 1: nhập mật khẩu trên terminal (không hiện ký tự, hỏi 2 lần)
sudo docker compose exec -it app cloud-camera user:create tenuser
# cách 2: mật khẩu qua biến môi trường (không lưu vào lịch sử shell nếu để khoảng trắng đầu dòng / HISTCONTROL=ignorespace)
sudo docker compose exec -e CC_USER_PASSWORD='mat-khau' app cloud-camera user:create tenuser --admin
# cách 3: đưa mật khẩu qua stdin
echo 'mat-khau' | sudo docker compose exec -T app cloud-camera user:create tenuser

# tài khoản --admin mới vào được trang /admin (xem video mọi người, khoá tài khoản, xoá). Cấp quyền sau cũng được trong /admin → Người dùng.
# đổi / đặt lại mật khẩu (cùng 3 cách nhập), liệt kê user
sudo docker compose exec -it app cloud-camera user:password tenuser
sudo docker compose exec -T app cloud-camera user:list

# dọn upload dở (cron trên host, mỗi giờ)
docker compose exec -T app cloud-camera cleanup:multipart --older-than-hours 24 --dry-run
docker compose exec -T app cloud-camera cleanup:multipart --older-than-hours 24

# Quy tắc: tên đăng nhập 3–64 ký tự, chỉ chữ/số/._- (không dấu, không khoảng trắng); mật khẩu ≥ 4 ký tự (khách --guest: ≥ 3), không yêu cầu hoa/thường/số/ký tự đặc biệt (quy tắc trong lib/shared/password-policy.ts).
# Admin cũng tạo tài khoản khách/nhân viên trên web: /admin › Người dùng › Tạo tài khoản.
# Lỗi hay gặp: "No TTY" → thêm -it; "already exists" → dùng user:password; mật khẩu < 4 ký tự bị từ chối.

# validate lại một bản ghi, áp schema DB
docker compose exec -T app cloud-camera validate <recordingId>
docker compose exec -T app cloud-camera migrate
```

Cron trên host: `17 * * * * cd /opt/cloud-camera && docker compose exec -T app cloud-camera cleanup:multipart --older-than-hours 24 >> /var/log/cloud-camera-cleanup.log 2>&1`

Reverse proxy ở host trỏ tới `127.0.0.1:3000` (Caddy: `reverse_proxy 127.0.0.1:3000` + `request_body { max_size 32MB }`; nginx: khối ở mục 6). Lưu ý `.env` của compose phải chứa `APP_ORIGIN` đúng domain HTTPS, nếu không mọi POST bị 403 `BAD_ORIGIN`.

Cập nhật: `git pull && docker compose build && docker compose up -d`.

## 11. Kiểm tra sau deploy

1. `curl -I https://camera.example.com/login` → 200, có header `Content-Security-Policy`, `Strict-Transport-Security` (certbot).
2. Đăng nhập trên iPhone, quay 1 phút, chờ verdict ffprobe.
3. `ls -la /mnt/videos/objects/recordings/<user>/<yyyy>/<mm>/` thấy file `.mp4` và `.mp4.meta.json`.
4. `ffprobe /mnt/videos/objects/.../<id>.mp4` trên server khớp với report trong app.
