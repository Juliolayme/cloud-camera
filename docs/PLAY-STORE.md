# Nộp Cloud Camera lên Google Play

Đi kèm [ANDROID.md](ANDROID.md) (build, ký, checklist máy thật). Tài liệu này là các bước trên **Play Console** và nội dung cần điền.
Chưa có gì được tải lên Google Play; chỉ tải lên khi chủ dự án đồng ý.

## 0. Thứ tự

1. **Deploy server** có trang `/privacy` và `/support` mới (nhắc tới Android). Không đổi API, DB hay `.env`.
2. **Thử APK trên ít nhất 1–2 điện thoại Android thật** theo checklist mục 4 của ANDROID.md.
3. Tạo upload key, thêm secret, chạy workflow **android-release** để lấy AAB đã ký (ANDROID.md mục 5).
4. Play Console: tạo app, điền mục 2–6 dưới đây, tải AAB lên **Closed testing**.
5. Nếu là **tài khoản nhà phát triển cá nhân tạo sau 13/11/2023**: phải có **ít nhất 12 người thử tham gia closed test liên tục 14 ngày**
   thì mới được bấm *Apply for production* (mục 7). Tài khoản tổ chức (organization) không bị yêu cầu này.
6. Xin quyền production, rồi phát hành.

## 1. Tạo app

- **App name:** Cloud Camera
- **Default language:** Vietnamese – vi-VN (thêm English (United States) ở Store listing)
- **App or game:** App · **Free or paid:** Free
- Đồng ý Developer Program Policies và US export laws.
- **Play App Signing:** bật (mặc định). Tải AAB ký bằng upload key.
- Package: `com.ronganminh.cameracloud` (không đổi được sau lần tải đầu tiên).

## 2. Store listing

**Short description (≤ 80 ký tự)**
- VI: `Quay video 1080p, tự tải lên đám mây riêng của bạn trong lúc quay.`
- EN: `Record 1080p video that uploads to your private cloud as you film.`

**Full description (VI)**
```
Cloud Camera quay video và lưu ngay lên đám mây riêng của bạn, từng đoạn một, để video không bị mất khi điện thoại hết pin, mất mạng hay ứng dụng bị tắt giữa chừng.

• Quay 1080p, tới 60 khung hình/giây trên các máy hỗ trợ; ứng dụng hiển thị thông số thật camera đang ghi và báo rõ khi máy chỉ quay được 30 fps.
• Tải lên tự động trong lúc quay và tiếp tục ở nền khi bạn rời ứng dụng.
• Phục hồi: nếu ứng dụng bị đóng khi đang quay, phần đã quay vẫn được giữ và tải lên.
• Thẻ Tải lên: sao lưu ảnh và video có sẵn trên điện thoại (chỉ những mục bạn chọn).
• Xem lại, lưu về Thư viện ảnh, chia sẻ và tải về video trên điện thoại hoặc trình duyệt.
• Riêng tư: video chỉ mình bạn xem, không chia sẻ công khai, không quảng cáo, không theo dõi.
• Tạo tài khoản chỉ với tên đăng nhập và mật khẩu, không cần email. Xoá tài khoản và toàn bộ dữ liệu ngay trong ứng dụng.

Mỗi tài khoản miễn phí có 5 GB lưu trữ.
```

**Full description (EN)**
```
Cloud Camera records video and uploads it to your private cloud piece by piece, so nothing is lost if your phone dies, loses signal or the app is closed mid-recording.

• Record 1080p at up to 60 fps on supported phones; the app shows what the camera actually captures and tells you when a phone can only record 30 fps.
• Uploads automatically while you record and keeps going in the background when you leave the app.
• Recovery: if the app is closed while recording, everything recorded so far is kept and uploaded.
• Upload tab: back up photos and videos already on your phone (only the items you pick), or turn on Auto backup in Settings.
• Watch, save to your gallery, share and download your videos on the phone or in a browser.
• Private: only you can see your videos. No public sharing, no ads, no tracking.
• Sign up with just a username and password, no email. Delete your account and all data right inside the app.

Every free account includes 5 GB of storage.
```
(Nếu đổi `SELF_SIGNUP_QUOTA_GB` trên server, sửa dòng cuối cho khớp.)

**Đồ hoạ bắt buộc**
- App icon 512 × 512 PNG (32-bit, có alpha cũng được): xuất từ icon của app (`android/app/src/main/res/drawable/ic_launcher_foreground.xml` trên nền màu nền của icon).
- Feature graphic 1024 × 500 JPG/PNG (không alpha).
- Ảnh chụp điện thoại: 2–8 ảnh (nên 4–6), PNG/JPG, tỉ lệ 9:16, cạnh ngắn ≥ 1080 px để đủ điều kiện được đề xuất. Chụp trên **máy thật** bằng tài khoản demo, không lộ tên/số điện thoại thật:
  1. Màn Tạo tài khoản. 2. Màn Quay đang quay (REC, HUD 1080p60 hoặc 30 nếu máy chỉ có 30). 3. Thư viện có vài bản ghi trên máy chủ.
  4. Chi tiết đang phát video. 5. Thẻ Tải lên đang sao lưu. 6. Cài đặt (Dung lượng máy chủ, Xoá tài khoản).
- Không bắt buộc ảnh tablet: app không khai báo hỗ trợ riêng cho tablet.

**Phân loại:** Category **Video Players & Editors** (hoặc *Photography*). Tags: camera, video, cloud storage.
**Contact details:** email hỗ trợ (cùng `LEGAL_CONTACT_EMAIL`), website `https://cloud-camera.duckdns.org/support`.
**Privacy policy URL:** `https://cloud-camera.duckdns.org/privacy`

## 3. App content (Policy › App content)

| Mục | Trả lời |
| --- | --- |
| Privacy policy | `https://cloud-camera.duckdns.org/privacy` |
| Ads | **No**, app không có quảng cáo |
| App access | **All or some functionality is restricted** → thêm hướng dẫn và tài khoản demo (mục 5) |
| Content rating | Bảng câu hỏi IARC, mục 4 |
| Target audience | Chỉ chọn **18 and over** và **16–17**. Không chọn nhóm dưới 13. App không nhắm tới trẻ em |
| News app | No |
| COVID-19 contact tracing/status | No |
| Data safety | Mục 3.1 |
| Government apps | No |
| Financial features | None |
| Health | None |
| Account deletion | **Có tạo tài khoản trong app** → URL xoá tài khoản: `https://cloud-camera.duckdns.org/support` (mục “Xoá tài khoản” hướng dẫn từng bước, kể cả khi không đăng nhập được thì gửi email) |
| Permissions | **READ_MEDIA_IMAGES / READ_MEDIA_VIDEO**: phải khai form *Photo and video permissions*. Lý do: sao lưu đám mây là chức năng chính; quyền dùng cho *Cài đặt › Tự động sao lưu* (sao lưu cả thư viện, người dùng tự bật; admin bật/tắt theo tài khoản) và được xin khi người dùng bấm “Chọn ảnh và video” hoặc bật Tự động sao lưu; có READ_MEDIA_VISUAL_USER_SELECTED cho Android 14+. Không vị trí, không SMS/Call log, không foreground service, không background location |

### 3.1 Data safety (khớp `/privacy` và mã nguồn)

- *Does your app collect or share any of the required user data types?* **Yes**
- *Is all of the user data collected by your app encrypted in transit?* **Yes** (chỉ HTTPS; bản release không cho HTTP)
- *Do you provide a way for users to request that their data is deleted?* **Yes** (trong app: Cài đặt › Xoá tài khoản; và URL ở trên)
- **Shared with third parties:** **No** cho mọi loại (nhà cung cấp hạ tầng xử lý thay mình không tính là “share” theo định nghĩa của Google).

Khai **Collected** cho các loại sau, tất cả **không** phải optional trừ ghi chú, **không** xử lý tạm thời (ephemeral = No):

| Nhóm › Loại | Mục đích | Ghi chú |
| --- | --- | --- |
| Photos and videos › **Videos** | App functionality | Video người dùng quay và video chọn tải lên. Optional: No (chức năng chính) |
| Photos and videos › **Photos** | App functionality | Ảnh người dùng chọn tải lên và ảnh thu nhỏ. Optional: **Yes** |
| Audio › **Voice or sound recordings** | App functionality | Âm thanh trong video (khi người dùng cho quyền micro). Optional: **Yes** |
| Personal info › **User IDs** | App functionality, Account management | Tên đăng nhập, id tài khoản |
| Device or other IDs › **Device or other IDs** | App functionality, Account management, Fraud prevention/security | UUID do app tự tạo; địa chỉ IP trong nhật ký máy chủ (bảo mật, chống lạm dụng). Không dùng Advertising ID |
| App info and performance › **Diagnostics** | App functionality | fps, khung rớt, pin, nhiệt, dung lượng trống, loại mạng gửi mỗi 5 s khi đang quay |

**Không** khai: Location, Contacts, Calendar, Messages, Financial info, Health, Web browsing, App activity (không có analytics), Crash logs (không có SDK crash), Email/Name/Phone (không hỏi).

Nếu trang `/privacy` hoặc mã nguồn thay đổi (thêm dữ liệu, thêm SDK), phải sửa Data safety trước khi phát hành bản mới.

## 4. Content rating (IARC)

- Category: **All other app types** (không phải game, không phải mạng xã hội).
- Violence, sexuality, language, controlled substances, gambling: **No**.
- *Does the app allow users to interact or exchange content with other users?* **No**: video chỉ người dùng đó xem, không có chia sẻ giữa người dùng trong app
  (nút *Chia sẻ…* chỉ mở bảng chia sẻ của Android để người dùng tự gửi tệp của mình).
- *Does the app share the user's current physical location with other users?* **No**.
- *Does the app allow users to purchase digital goods?* **No**.
- Kết quả dự kiến: mức thấp nhất (Everyone / PEGI 3 / 3+). Độ tuổi dùng (16+) được giới hạn ở *Target audience* và trong Điều khoản.

## 5. App access: tài khoản cho người duyệt

Tạo tài khoản demo có sẵn vài video (vai trò người dùng thường), giống tài khoản `appreview` của App Store (có thể dùng chung):

```bash
sudo docker compose exec -e CC_USER_PASSWORD='<mật-khẩu-demo>' app cloud-camera user:create playreview
```

Đăng nhập tài khoản đó trên một máy Android, quay 2 video ngắn và tải lên 1 ảnh. Trong Play Console › App access điền:

- Name: `Demo account` · Username: `playreview` · Password: `<mật-khẩu-demo>` · *No other information required*.
- Instructions (dán nguyên văn):
```
Sign in with the demo account above (tab "Library" already has sample videos), or create your own account on the first screen: tap "Create account", choose any username (3+ letters/digits) and a password of 4+ characters. No email is required.

Record tab: tap the red button to record, tap again to stop. Camera and microphone are used only while recording in the foreground; the app never records in the background.
Upload tab: pick photos/videos to back them up (asks for photo/video access first); Settings › Auto backup uploads the whole library.
Library tab: recordings on the phone and on the server; open one to play it, save it to the gallery or share it.
Account deletion: Settings -> Delete account -> Continue -> type the username -> Delete forever. The account and all its data are deleted from the server immediately.
No ads, no in-app purchases, no analytics or third-party SDKs.
```

## 6. Release

- **Closed testing** › tạo track (ví dụ *Testers*), thêm danh sách email người thử (Google Group hoặc danh sách), tải AAB, ghi *Release notes* VI/EN.
- **Countries/regions:** chọn Việt Nam (và các nước muốn phát hành).
- Lần đầu, Google duyệt bản closed test (vài giờ tới vài ngày).
- Mỗi lần tải lên phải tăng `versionCode` trong `android/app/build.gradle.kts`.

## 7. Yêu cầu 12 người thử / 14 ngày (tài khoản cá nhân mới)

Áp dụng cho tài khoản Play Console **cá nhân** tạo **sau 13/11/2023**:
- Closed test phải có **≥ 12 người thử đã bấm tham gia (opted-in)**, giữ tham gia **liên tục ≥ 14 ngày**, rồi mới có nút *Apply for production*.
- Khi xin production, Google hỏi: tuyển người thử thế nào, họ phản hồi gì, đã sửa gì, app có sẵn sàng không. Trả lời trung thực, ghi lại phản hồi từ người thử.
- Người thử cần tài khoản Google, mở link tham gia (opt-in URL) rồi cài app từ Play. Nên mời 15–20 người để dư khi có người rời.
- Trong 14 ngày vẫn có thể tải bản sửa lỗi mới lên closed test; người thử vẫn được tính.

Nếu tài khoản là **tổ chức** (có D-U-N-S) thì không có yêu cầu này: có thể đi thẳng internal/closed test → production.

## 8. Checklist trước khi gửi production

- [ ] Server đã deploy trang `/privacy`, `/support` có nội dung Android; `LEGAL_*` trong `.env` đã điền (không còn “[…]”).
- [ ] Đã thử trên máy thật theo ANDROID.md mục 4, ghi lại máy và kết quả.
- [ ] AAB ký bằng upload key, Play App Signing bật; `versionCode` mới.
- [ ] Data safety khớp mục 3.1; Account deletion URL mở được khi chưa đăng nhập.
- [ ] Tài khoản `playreview` đăng nhập được và có dữ liệu mẫu.
- [ ] Ảnh chụp màn hình từ máy thật, đúng giao diện hiện tại.

## MANAGE_EXTERNAL_STORAGE (All files access) — Backup & Restore

The app requests `MANAGE_EXTERNAL_STORAGE` so it can back up **every file type** (documents,
downloads, archives — not just photos/videos) and **restore** them to the phone. Google Play allows
All files access only for a few categories, and **"Backup and restore"** is one of them.

To ship on Play you must, in the Play Console permissions declaration:
- select the Backup-and-restore use case and explain that core functionality is backing up and
  restoring the user's whole file set across devices;
- usually record a short demo video showing the backup + restore flow;
- show that a scoped alternative (photo picker / READ_MEDIA / SAF) does not cover the use case,
  i.e. the app genuinely backs up all file types, not only media.

Approval is reviewed by Google and not guaranteed. If it is rejected, fall back to READ_MEDIA for
photos/videos (user picks "Allow all") plus SAF `OPEN_DOCUMENT_TREE` for other folders, which needs
no restricted permission. The permission is in the CI allowlist (`ci.yml`).
