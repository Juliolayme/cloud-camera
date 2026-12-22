# App Android Cloud Camera

Mã ở `android/`. Package `com.ronganminh.cameracloud`, tên hiển thị **Cloud Camera**, minSdk 26 (Android 8.0), targetSdk 37.
Dùng đúng API v1 mà app iOS dùng; **server không cần đổi gì cho app Android** (chỉ có thay đổi chữ trên trang `/privacy`, `/support`, xem mục 7).
Thiết kế chi tiết: [android-plan.md](android-plan.md). Nộp Google Play: [PLAY-STORE.md](PLAY-STORE.md).

> Trạng thái kiểm thử: build, unit test, lint và e2e trên **emulator** chạy trong CI. **Chưa thử trên điện thoại Android thật.**
> 60 fps, chiều video thật của camera trước/sau, tải nền khi máy khoá và phục hồi khi bị kill phải được kiểm tra trên máy thật (mục 4) trước khi phát hành.

## 1. Cấu trúc

| Thư mục | Nội dung |
| --- | --- |
| `android/media` | Kotlin thuần JVM, không phụ thuộc Android: muxer fMP4/CMAF (`Fmp4`, `SegmentWriter`), tách NAL H.264, logic xoay (`Rotation`), chọn fps (`CapturePolicy`), chia chunk tệp. Test bằng JUnit + ffmpeg/ffprobe thật. |
| `android/app/.../api` | `ApiClient` (HttpURLConnection, refresh token một lần khi 401, token **chỉ gửi tới host API**, kể cả khi bị chuyển hướng sang kho lưu trữ) |
| `.../auth` | Phiên đăng nhập mã hoá AES-256-GCM bằng khoá trong **Android Keystore** |
| `.../camera` | Camera2 (preview + Surface của bộ mã hoá), `VideoEncoder` H.264, `AudioEncoder` AAC 48 kHz, `Muxer` |
| `.../recording` | `RecordingController` (tạo bản ghi, heartbeat 5 s, dừng khi hết dung lượng máy/hạn mức), `Recovery` |
| `.../store`, `.../upload` | Hàng đợi SQLite, `Uploader` (register → PUT → confirm → finish), `UploadWorker` (WorkManager) |
| `.../library` | Tải lên từ Photo Picker, lưu về Thư viện ảnh (MediaStore), chia sẻ (FileProvider) |
| `.../ui` | Compose: Đăng nhập, Quay (HUD), Thư viện, Tải lên, Cài đặt |

Không có SDK bên thứ ba: chỉ AndroidX/Jetpack (Compose, WorkManager, Media3) và thư viện Kotlin chính thức.
Quyền: `CAMERA`, `RECORD_AUDIO`, `INTERNET`, `WRITE_EXTERNAL_STORAGE` (chỉ Android 8–9, để lưu về Thư viện ảnh) và các quyền WorkManager tự thêm
(`ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`). Quyền foreground service bị gỡ khỏi manifest. CI chặn mọi quyền ngoài danh sách này.

## 2. Build

Cần JDK 21 và Android SDK (platform 37.2 tự tải khi build nếu có `sdkmanager`).

```bash
cd android
```

```bash
./gradlew :media:test :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

APK debug: `android/app/build/outputs/apk/debug/app-debug.apk`. Bản debug và release đều trỏ tới `https://cloud-camera.duckdns.org`
(`DEFAULT_API_BASE_URL` trong `app/build.gradle.kts`). Bản debug cho phép HTTP tới `10.0.2.2`/`localhost` để test với server chạy trên máy dev.

Test tích hợp ffprobe (`FfprobeIntegrationTest`) cần `ffmpeg` và `ffprobe` trong PATH; thiếu thì test tự bỏ qua.

### CI (`.github/workflows/ci.yml`)

- **android**: unit test (`:media`, `:app`), lint (lỗi là fail), APK debug, APK test, kiểm tra danh sách quyền. Artifact `android-debug` chứa APK.
- **android-emulator** (API 35, x86_64): build server, chạy `tests/e2e/run-android-e2e.mjs`:
  - `LoginSmokeTest`: app mở ở màn đăng nhập, kiểm tra luật tạo tài khoản.
  - `RecoveryTest`: bản ghi bị kill giữa chừng được hoàn tất từ các segment đã đóng.
  - `AndroidSegmentsE2ETest`: bộ mã hoá MediaCodec của emulator mã hoá 6 s 1080p60 + AAC, đi qua `Muxer` → `LocalStore` → `Uploader` thật của app tới server test;
    script kiểm tra server cho **PASS_1080P_60** và file ghép: h264 1920×1080, 60/1, 360 khung, rotation −90, AAC 48 kHz, 6 s.
  - `AccountE2ETest`: tự đăng ký → tải 1 ảnh qua đường tải lên của Photo Picker (`FileUploads`) → thấy trên thẻ Tải lên → xoá tài khoản 2 bước trong Cài đặt → về màn đăng nhập, đăng nhập lại bị từ chối.

  Đây là bộ mã hoá phần mềm của emulator, không phải camera điện thoại.

## 3. Cài APK thử lên điện thoại

1. Tải artifact **android-debug** của lần CI mới nhất (GitHub › Actions › CI › run › Artifacts), giải nén lấy `app-debug.apk`.
2. Cách A (USB): bật *Tuỳ chọn nhà phát triển › Gỡ lỗi USB* trên điện thoại, cắm máy rồi chạy:

```bash
adb install -r app-debug.apk
```

3. Cách B: chép `app-debug.apk` vào điện thoại, mở bằng trình quản lý tệp, cho phép *Cài ứng dụng không rõ nguồn* cho ứng dụng đó.

Bản debug ký bằng khoá debug: muốn cài bản release sau này phải gỡ bản debug trước (khác chữ ký).

## 4. Checklist thử trên máy thật (chưa làm)

Ghi lại tên máy, phiên bản Android và kết quả từng dòng.

1. Tạo tài khoản mới, đăng xuất, đăng nhập lại.
2. HUD: có báo **60 fps** không, hay báo lý do quay 30 fps. Quay 30 s, xem fps đo được trên HUD và kết quả kiểm tra trên trang web (PASS_1080P_60 / PASS_1080P_30).
3. **Chiều video**, camera sau và camera trước, mỗi camera 4 hướng cầm (dọc, ngang trái, ngang phải, dọc ngược): xem lại trên web và trong thẻ Thư viện, hình phải đúng chiều,
   camera trước **không bị lật ngược**. Xem trước trên màn quay cũng phải đúng chiều.
4. Đang quay thì bấm Home: bản ghi dừng, phần đã quay vẫn tải lên (WorkManager), không có thông báo nào hiện ra.
5. Đang quay thì vuốt tắt app (hoặc `adb shell am kill com.ronganminh.cameracloud`): mở lại app, bản ghi được hoàn tất từ các đoạn đã ghi và lên máy chủ.
6. Bật chế độ máy bay khi đang quay 1 phút rồi tắt: các đoạn tải lên lại, không mất đoạn nào.
7. Tài khoản gần hết hạn mức: app dừng quay và báo hết dung lượng máy chủ.
8. Thẻ Tải lên: chọn 3 ảnh + 1 video lớn, đóng app, chờ: các tệp vẫn lên đủ.
9. Thư viện › chi tiết: phát video, **Lưu về Thư viện ảnh** (Android 10+ và nếu có máy Android 8–9), **Chia sẻ…**.
10. Xoá tài khoản 2 bước; đăng nhập lại phải bị từ chối.
11. Đổi ngôn ngữ máy Việt ↔ Anh: mọi màn đổi theo.

## 5. Ký bản release

Khoá **upload key** và mật khẩu **không bao giờ commit** vào repo (`.gitignore` đã chặn `*.jks`, `*.keystore`, `keystore.properties`).

1. Tạo upload key một lần, cất ở nơi an toàn (trình quản lý mật khẩu + bản sao lưu ngoại tuyến):

```bash
keytool -genkeypair -v -keystore cloud-camera-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

2. Thêm 4 secret ở GitHub › Settings › Secrets and variables › Actions:
   - `ANDROID_KEYSTORE_BASE64`: nội dung `base64 -w0 cloud-camera-upload.jks`
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`), `ANDROID_KEY_PASSWORD`
3. GitHub › Actions › **android-release** › *Run workflow* (chọn nhánh). Workflow chạy test + lint, build AAB và APK release đã ký, kiểm tra chữ ký, xoá keystore khỏi runner,
   rồi đưa lên artifact `android-release` (AAB, APK, `mapping.txt` của R8). Không có secret thì workflow vẫn build nhưng **không ký** và ghi cảnh báo.
4. Ký trên máy mình (không qua CI):

```bash
ANDROID_KEYSTORE_FILE=$PWD/cloud-camera-upload.jks ANDROID_KEYSTORE_PASSWORD=… ANDROID_KEY_ALIAS=upload ANDROID_KEY_PASSWORD=… ./gradlew :app:bundleRelease
```

Trên Google Play nên bật **Play App Signing**: Google giữ khoá ký app, mình chỉ giữ upload key (mất upload key thì xin Google đặt lại được).

**Phiên bản:** `versionCode` (số nguyên, phải tăng mỗi lần tải lên Play) và `versionName` trong `android/app/build.gradle.kts`. Hiện tại `1` / `0.1.0`.

## 6. Khác biệt so với iOS

- Codec: H.264 High (iOS ghi HEVC). Bitrate 12 Mb/s cho 1080p60, 8 Mb/s cho 1080p30. Chrome và mọi trình duyệt xem được H.264.
- 60 fps chỉ bật khi camera có dải AE cố định [60,60] **và** cảm biến + bộ mã hoá làm được 1080p60; nhiều máy tầm trung chỉ có 30 fps qua Camera2.
- Thẻ Tải lên dùng Photo Picker nên **không xoá bản gốc** khỏi máy (iOS có tuỳ chọn này vì có quyền thư viện ảnh). Muốn giải phóng dung lượng thì xoá trong app Ảnh.
- Tải nền dùng WorkManager (worker thường, tối đa ~10 phút mỗi lượt, tự lặp lại khi có mạng); không có thông báo thường trực.

## 7. Thay đổi phía server kèm theo

Chỉ đổi **chữ** trên `/privacy` và `/support` để nói tới app Android (Photo Picker, Android Keystore, WorkManager, xoá tài khoản trên Android).
Không đổi API, DB hay `.env`. Cần deploy server để trang công khai khớp với khai báo Data safety trên Google Play.
