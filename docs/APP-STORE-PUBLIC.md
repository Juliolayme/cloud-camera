# Nộp Cloud Camera lên App Store CÔNG KHAI

Áp dụng từ **build 8** (bundle `com.ronganminh.cameracloud`, Team `NW22NWLTK4`, phiên bản `0.1.0`). **App chỉ chạy trên iPhone** (`UIDeviceFamily = [1]`): không cần ảnh iPad. Build 7 bị App Store Connect chặn vì lỡ khai iPad — đừng chọn build 7.
Tài liệu cũ về phân phối nội bộ/Unlisted: [app-store-submission.md](app-store-submission.md).

## 0. Vì sao trước đây dễ bị từ chối và đã sửa gì

| Guideline | Rủi ro cũ | Đã sửa (build 6 + server mới) |
| --- | --- | --- |
| 3.2 / 4.2 — app cho một tổ chức, người ngoài không dùng được | Tài khoản chỉ do admin tạo | **Tự đăng ký** trong app và web: tên đăng nhập + mật khẩu (≥ 4 ký tự), vào app ngay |
| 5.1.1(v) — tạo được tài khoản thì phải xoá được trong app | Xoá theo yêu cầu qua email | **Cài đặt › Xoá tài khoản**, xác nhận 2 bước; server xoá user, phiên, thiết bị, mọi video/ảnh/ảnh thu nhỏ/bản ghi trên đĩa |
| 2.1 — reviewer phải dùng được app | Cần tài khoản do admin cấp | Reviewer tự đăng ký được; vẫn nên cấp thêm tài khoản demo có sẵn video (mục 4) |
| 1.2 — nội dung người dùng | — | Video **riêng tư**, không chia sẻ, không bảng tin/hồ sơ công khai → không phải app UGC; vẫn có kênh báo vi phạm trong Điều khoản |
| 4.8 — Sign in with Apple | — | Không có đăng nhập bên thứ ba (Google/Facebook) → không bắt buộc Sign in with Apple |
| 5.1.1 — chỉ thu thập dữ liệu cần thiết | — | Đăng ký không hỏi email/số điện thoại/họ tên |
| Lạm dụng ổ đĩa | Người lạ có thể lấp đầy ổ 40 GB | Hạn mức mỗi tài khoản tự đăng ký (mặc định 5 GB), giới hạn đăng ký theo IP, công tắc tắt đăng ký |
| Chữ “nội bộ/nhân viên” | Có trong UI và chính sách | Đã bỏ khỏi iOS, web, `/privacy`, `/terms`, `/support`; chính sách viết lại cho người dùng công khai |

`PrivacyInfo.xcprivacy` **không đổi**: loại dữ liệu vẫn là User ID, Device ID, Audio, Photos or Videos, Performance Data, đều “App Functionality”, gắn với tài khoản, không tracking. Đăng ký không thêm loại dữ liệu mới.

## 1. Deploy server (phải làm TRƯỚC khi nộp build 6)

Server đang chạy `109e4d5`. Bản mới chỉ **thêm**: cột `users.self_registered` (tự thêm khi app mở DB, không đổi dữ liệu cũ), route mới, biến môi trường mới có mặc định an toàn. `.env` hiện có không phải sửa.

```bash
cd <thư mục repo trên server>   # thư mục có docker-compose.yml
git status --short              # phải trống; có sửa tay thì dừng lại
git rev-parse HEAD              # ghi lại để rollback (đang là 109e4d5…)
```

```bash
sudo docker compose cp app:/app/data/cloud-camera.db ./cloud-camera.db.bak-$(date +%Y%m%d-%H%M)
df -h
```

```bash
git fetch origin && git checkout claude/sleepy-knuth-lmm2k3 && git pull --ff-only
sudo docker compose build && sudo docker compose up -d && sudo docker compose ps
```

Tuỳ chọn — chỉ **thêm** vào `.env` nếu muốn khác mặc định (rồi `sudo docker compose up -d` lại):

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `REGISTRATION_ENABLED` | `true` | `false` = đóng đăng ký mới khi bị lạm dụng; tài khoản cũ vẫn dùng được |
| `SELF_SIGNUP_QUOTA_GB` | `5` | Hạn mức mỗi tài khoản tự đăng ký (GB, số thập phân được). `0` = không giới hạn |
| `USER_QUOTA_GB` | `0` | Hạn mức tài khoản do admin/CLI tạo (khách, người dùng). Admin luôn không giới hạn |
| `SIGNUP_PER_IP_PER_HOUR` | `5` | Số lần đăng ký mỗi IP mỗi giờ |

> Ổ 40 GB với hạn mức 5 GB chỉ đủ khoảng 7 tài khoản dùng hết hạn mức (còn `DISK_RESERVE_BYTES` dự phòng, mặc định 2 GiB, server từ chối nhận thêm khi chạm mức này). Nếu lo, đặt `SELF_SIGNUP_QUOTA_GB=2`, theo dõi tab **Quản trị › Người dùng** (nhãn “tự ĐK”, dung lượng từng người) và tắt đăng ký khi cần. Trang `/privacy`, `/terms`, `/support` tự hiển thị đúng con số hạn mức đang cấu hình.

Kiểm tra sau deploy:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://cloud-camera.duckdns.org/api/v1/auth/register -H 'Content-Type: application/json' -d '{}'
```
Phải ra **400** (route có, thiếu dữ liệu). 404 = chưa đúng bản.

```bash
curl -s https://cloud-camera.duckdns.org/privacy | grep -c "tự tạo tài khoản"
```
Phải ≥ 1.

```bash
sudo docker compose logs --since 5m app | grep -iE "error|fail" || echo "không có lỗi"
```

Rollback: `git checkout <commit ghi ở trên>` rồi build + `up -d` như trên. Cột mới không ảnh hưởng bản cũ; chỉ khôi phục bản sao lưu DB nếu DB hỏng.

## 2. Build iOS 6 trên Mac

Làm theo [MAC-AGENT-HANDOFF.md](MAC-AGENT-HANDOFF.md) mục 2, 4, 5 (cách A). Build number `8` đã đặt sẵn trong `ios/CameraCloud/project.yml` (`CURRENT_PROJECT_VERSION`). Nếu App Store Connect báo build 8 đã tồn tại, tăng lên số lớn hơn rồi `xcodegen generate` lại.

Thử trên iPhone thật trước khi upload:
1. Màn đăng nhập › **Chưa có tài khoản? Tạo tài khoản** › tạo `test-<ngày>` / mật khẩu 4 ký tự → vào thẳng app.
2. Quay 10 giây, xem trong Thư viện; thẻ Tải lên chọn 1 ảnh.
3. Cài đặt: thấy **Dung lượng máy chủ x / 5 GB**.
4. Cài đặt › **Xoá tài khoản** › Tiếp tục xoá › gõ tên › Xoá vĩnh viễn → về màn đăng nhập; đăng nhập lại báo sai mật khẩu.
5. Đăng nhập tài khoản cũ trên cùng máy vẫn được (thiết bị tự chuyển sang tài khoản đang đăng nhập).

## 3. Điền App Store Connect

App ID `com.ronganminh.cameracloud` và bản ghi app “Cloud Camera” đã tạo khi làm TestFlight (nếu chưa: MAC-AGENT-HANDOFF mục 3). **Không** dùng app 6820999304 (RepCoach).

### 3.1 App Information

| Mục | Giá trị |
| --- | --- |
| Name | Cloud Camera |
| Subtitle (VI, ≤ 30) | Quay video, lưu lên đám mây |
| Subtitle (EN, ≤ 30) | Record & back up video safely |
| Primary category | Photo & Video |
| Secondary category | Utilities |
| Content rights | Không chứa nội dung bên thứ ba |
| Age rating | Trả lời **None/No** cho mọi câu (không bạo lực, không nội dung người lớn, không web không giới hạn, không chat/UGC công khai, không cờ bạc) → **4+**. Độ tuổi dùng tối thiểu 16 nằm trong Điều khoản, không phải age rating |
| Privacy Policy URL | `https://cloud-camera.duckdns.org/privacy` |
| Support URL | `https://cloud-camera.duckdns.org/support` |
| Marketing URL | để trống |
| License Agreement | Apple Standard EULA (để trống); `/terms` bổ sung |
| Price | Free; Availability: tất cả quốc gia hoặc chỉ Việt Nam |
| Export compliance | `ITSAppUsesNonExemptEncryption = false` đã có trong Info.plist (chỉ HTTPS) → không hỏi lại |
| Copyright | `2026 <tên tổ chức trong LEGAL_ORG_NAME>` |

### 3.2 Mô tả (Vietnamese — ngôn ngữ chính)

**Promotional text (≤ 170):**
Quay video 1080p và tự động tải lên đám mây riêng của bạn, kể cả khi mạng chập chờn. Không mất đoạn nào, không cần email.

**Description:**
```
Cloud Camera quay video và lưu ngay lên đám mây riêng của bạn, từng đoạn một, để video không bị mất khi điện thoại hết pin, mất mạng hay bị tắt giữa chừng.

• Quay 1080p, tối đa 60 khung hình/giây trên các iPhone hỗ trợ; ứng dụng hiển thị thông số thật camera đang ghi.
• Tải lên tự động trong lúc quay và tiếp tục ở nền khi bạn khoá máy.
• Phục hồi: nếu ứng dụng bị đóng khi đang quay, phần đã quay vẫn được giữ và tải lên.
• Thẻ Tải lên: sao lưu ảnh và video có sẵn trong iPhone, rồi giải phóng dung lượng máy khi bạn đồng ý.
• Xem lại, tải về và xoá video trên iPhone hoặc trình duyệt.
• Riêng tư: video chỉ mình bạn xem, không chia sẻ công khai, không quảng cáo, không theo dõi.
• Tạo tài khoản chỉ với tên đăng nhập và mật khẩu, không cần email. Xoá tài khoản và toàn bộ dữ liệu ngay trong ứng dụng.

Mỗi tài khoản miễn phí có 5 GB lưu trữ.
```
(Nếu đổi `SELF_SIGNUP_QUOTA_GB`, sửa con số ở dòng cuối cho khớp.)

**Keywords (VI, ≤ 100 ký tự):** `quay video,camera,đám mây,sao lưu,lưu trữ,1080p,60fps,tải lên,video riêng tư,ghi hình`

### 3.3 English (thêm localization English (U.S.))

**Promotional text:** Record 1080p video that uploads to your private cloud as you film — even on a shaky connection. Nothing lost, no email needed.

**Description:**
```
Cloud Camera records video and uploads it to your private cloud piece by piece, so nothing is lost if your phone dies, loses signal or the app is closed mid-recording.

• Record 1080p at up to 60 fps on supported iPhones; the app shows what the camera actually captures.
• Uploads automatically while you record and keeps going in the background when you lock the phone.
• Recovery: if the app is closed while recording, everything recorded so far is kept and uploaded.
• Upload tab: back up photos and videos already on your iPhone, then free up space when you choose.
• Watch, download and delete your videos on iPhone or in a browser.
• Private: only you can see your videos. No public sharing, no ads, no tracking.
• Sign up with just a username and password, no email. Delete your account and all data right inside the app.

Every free account includes 5 GB of storage.
```

**Keywords (EN):** `video recorder,camera,cloud,backup,upload,1080p,60fps,private video,storage,record`

### 3.4 App Privacy (Data collection) — khớp `PrivacyInfo.xcprivacy` và `/privacy`

Trả lời “Yes, we collect data”, rồi đúng 5 loại sau. Mỗi loại: **Linked to the user = Yes**, **Used for tracking = No**, **Purpose = App Functionality** (không chọn mục đích nào khác).

| Nhóm | Loại | Ghi chú |
| --- | --- | --- |
| User Content | Photos or Videos | Video quay và ảnh/video người dùng chọn tải lên |
| User Content | Audio Data | Âm thanh trong video |
| Identifiers | User ID | Tên đăng nhập / id tài khoản |
| Identifiers | Device ID | UUID do app tự tạo (không phải IDFA) |
| Diagnostics | Performance Data | fps, khung rớt, pin, nhiệt, dung lượng trống khi đang quay |

**Không** khai: Contact Info (không hỏi email/điện thoại/tên), Location, Contacts, Browsing/Search History, Purchases, Usage Data, Crash Data (không có SDK crash), Other.
Tracking: **No**. Không có SDK bên thứ ba.

### 3.5 App Review Information

- **Sign-in required:** Yes. Tạo tài khoản demo có sẵn vài video để reviewer xem được ngay (vai trò người dùng thường, không phải admin):
  ```bash
  sudo docker compose exec -e CC_USER_PASSWORD='<mật-khẩu-demo>' app cloud-camera user:create appreview
  ```
  Đăng nhập tài khoản đó trên iPhone, quay 2 video ngắn và tải lên 1 ảnh. Hoặc tạo ở **Quản trị › + Tài khoản khách** (chọn Người dùng).
- **Username / Password:** `appreview` / `<mật-khẩu-demo>` (không đổi mật khẩu cho tới khi duyệt xong).
- **Contact:** họ tên, email, số điện thoại của bạn (Apple yêu cầu, không công khai).
- **Notes** (dán nguyên văn):
```
Cloud Camera is a camera app that records video in short segments and uploads them to the user's private cloud storage as they record, so recordings survive crashes, battery loss or network drops. Videos are private to each account: there is no sharing, feed or public profile.

Getting in:
• You can create your own account on the first screen: tap "Chưa có tài khoản? Tạo tài khoản" (Create account), choose any username (3+ letters/digits) and a password of 4+ characters. No email is required.
• Or use the demo account above, which already contains sample videos (tab "Thư viện" = Library).

Main features:
• Tab "Quay" (Record): tap the red button to record, tap again to stop. Camera/microphone are used only while recording in the foreground.
• Tab "Tải lên" (Upload): pick photos/videos from the photo library to back them up.
• Tab "Thư viện" (Library): recordings and upload status.

Account deletion (Guideline 5.1.1(v)): tab "Cài đặt" (Settings) → "Xoá tài khoản" (Delete account) → confirm → type the username → "Xoá vĩnh viễn". The account and all its videos, photos and devices are deleted from the server immediately.

Background: uploads of already-recorded files continue using background URLSession; the app never records in the background (no background modes are declared).
Recording requires a physical iPhone camera; the simulator shows a black preview.
The app is free, has no in-app purchases, ads, analytics or third-party sign-in.
```

### 3.6 Ảnh chụp màn hình (bắt buộc)

iPhone 6.9" (1320 × 2868 hoặc 1290 × 2796, dọc), 3–10 ảnh, chụp trên máy thật bằng tài khoản demo có dữ liệu đẹp (không để lộ tên/số điện thoại thật). App **chỉ hỗ trợ iPhone** nên **không cần ảnh iPad** (13" hay 12.9"). Nếu App Store Connect vẫn đòi ảnh iPad, build đã chọn đang khai iPad: chọn build 8 trở lên.

1. Màn **Tạo tài khoản** (đã chọn chế độ tạo, có nhập tên).
2. Màn **Quay** đang quay: chấm đỏ REC, HUD 1080p60, tiến độ upload.
3. **Thư viện** với vài bản ghi đã lên máy chủ.
4. Chi tiết một bản ghi / đang phát video.
5. Thẻ **Tải lên** với vài ảnh/video đang sao lưu.
6. **Cài đặt** với dòng *Dung lượng máy chủ* và mục *Xoá tài khoản*.

Có thể thêm chữ chú thích lên ảnh, nhưng không dùng khung máy giả hay hình không có thật trong app.

## 4. Checklist trước khi bấm “Submit for Review”

- [ ] Server đã chạy bản mới (mục 1), `POST /api/v1/auth/register` trả 400 với body rỗng.
- [ ] `LEGAL_ORG_NAME`, `LEGAL_ADDRESS`, `LEGAL_CONTACT_EMAIL` đã điền trong `.env` (trang pháp lý không còn “[…]”).
- [ ] `/privacy`, `/terms`, `/support` mở được không cần đăng nhập, không còn chữ “nội bộ/nhân viên”, hiển thị đúng hạn mức.
- [ ] Build 8 đã upload (đúng `UIDeviceFamily = [1]`, xem MAC-AGENT-HANDOFF mục 5), đã thử mục 2 trên iPhone thật.
- [ ] Tài khoản demo có dữ liệu, mật khẩu điền đúng trong App Review Information.
- [ ] App Privacy điền đúng bảng 3.4 và đã bấm **Publish**.
- [ ] Ảnh chụp màn hình 6.9" đã tải lên.
- [ ] Không bật External Testing hay đổi bundle id/Team/server.
- [ ] Theo dõi Quản trị › Người dùng vài ngày sau khi lên store; nếu có spam, đặt `REGISTRATION_ENABLED=false`.

## 5. API mới (để đối chiếu)

| Route | Ai gọi | Ghi chú |
| --- | --- | --- |
| `POST /api/v1/auth/register` `{username, password, device}` | App iOS | 201 + token như login; 400 tên/mật khẩu sai quy tắc; 409 trùng tên (không phân biệt hoa thường); 403 `REGISTRATION_CLOSED`; 429 quá số lần/IP |
| `POST /api/auth/register` `{username, password}` | Web | Như trên, trả cookie phiên; kiểm tra Origin |
| `GET /api/v1/me` | App + web | Thêm `storage: {usedBytes, quotaBytes}` (`null` = không giới hạn) |
| `DELETE /api/v1/me` | App (Bearer) + web (cookie, kiểm Origin) | Xoá tài khoản + mọi dữ liệu; 409 `LAST_ADMIN` nếu là admin cuối; ghi audit `account.delete` (không lưu tên) |
| `POST /api/admin/users/:id/password` `{password}` | Admin | Đặt mật khẩu mới (khách ≥ 3, còn lại ≥ 4), đăng xuất người đó khỏi mọi thiết bị; audit `user.password` |
| Lỗi `413 QUOTA_EXCEEDED` | Tạo bản ghi/tệp, đăng ký segment, ký part web | Thông báo tiếng Việt hiển thị nguyên văn trong app; bản ghi đang quay được vượt thêm tối đa 512 MB để không bị cắt giữa chừng |

Thiết bị: đăng nhập tài khoản khác trên cùng iPhone giờ chuyển thiết bị sang tài khoản mới (trước đây báo `DEVICE_OWNED`), token cũ của máy đó bị huỷ; thiết bị đã bị admin thu hồi thì vẫn bị chặn.
