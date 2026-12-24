import SwiftUI

@MainActor
struct SettingsView: View {
    @EnvironmentObject private var app: AppState
    @ObservedObject private var settings: AppSettings
    @ObservedObject private var uploads: UploadService
    @ObservedObject private var autoBackup: AutoBackupService
    @ObservedObject private var restore: RestoreService
    @State private var me: MeResponse?
    @State private var confirmLogout = false
    @State private var confirmDelete = false      // step 1: confirmation dialog
    @State private var finalDelete = false        // step 2: alert, type the username
    @State private var typedName = ""
    @State private var deleting = false
    @State private var deleteError: String?

    init() { let a = AppState.shared; _settings = ObservedObject(wrappedValue: a.settings); _uploads = ObservedObject(wrappedValue: a.uploadService); _autoBackup = ObservedObject(wrappedValue: a.autoBackup); _restore = ObservedObject(wrappedValue: a.restore) }

    private let quotaOptions: [Int64] = [300, 600, 1200, 2400].map { $0 * 1024 * 1024 }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Chế độ", selection: $settings.quality) { ForEach(QualityPreset.allCases) { Text($0.label).tag($0) } }
                    Toggle("Ghi âm thanh", isOn: $settings.audioEnabled)
                    Stepper("Segment \(settings.segmentIntervalSec) s", value: $settings.segmentIntervalSec, in: 5...60, step: 5)
                    Toggle("Gợi ý hạ chất lượng khi upload chậm", isOn: $settings.allowQualityDowngradeHint)
                } header: { Text("Chất lượng quay") } footer: {
                    Text("1080p60 là mục tiêu; app hiển thị FPS thực tế camera khoá được và máy chủ kiểm định lại file. Chất lượng không bao giờ tự hạ khi đang quay.")
                }
                Section {
                    Toggle("Chỉ upload qua Wi‑Fi", isOn: $settings.wifiOnly)
                    Picker("Hạn mức chờ upload", selection: $settings.pendingQuotaBytes) { ForEach(quotaOptions, id: \.self) { Text(Fmt.bytes($0)).tag($0) } }
                    LabeledContent("Đang chờ", value: "\(Fmt.bytes(uploads.pendingBytes)) · \(uploads.pendingCount) segment")
                    LabeledContent("Mạng", value: uploads.network)
                    LabeledContent("Trống trên máy", value: Fmt.bytes(DiskSpace.available()))
                    Button("Tiếp tục upload ngay") { uploads.resume() }
                } header: { Text("Upload") } footer: {
                    Text("Khi lượng chờ vượt hạn mức, app dừng quay an toàn (phần đã quay vẫn được giữ và upload).")
                }
                autoBackupSection
                restoreSection
                Section("Tài khoản & thiết bị") {
                    if let s = app.session {
                        LabeledContent("Người dùng", value: s.user.username)
                        LabeledContent("Thiết bị", value: String(s.deviceId.prefix(8)) + "…")
                    }
                    if let st = me?.storage {
                        storageRow(st)
                    }
                    if me?.user.role == "admin" {
                        NavigationLink("Quản trị: sao lưu theo tài khoản") { AdminBackupView() }
                            .accessibilityIdentifier("settings.admin")
                    }
                    LabeledContent("Máy", value: "\(DeviceIdentity.modelIdentifier) · \(DeviceIdentity.osVersion)")
                    LabeledContent("App", value: DeviceIdentity.appVersion)
                    if let me { LabeledContent("Lưu trữ máy chủ", value: me.settings.storageBackend) }
                    Button("Đăng xuất", role: .destructive) { confirmLogout = true }
                        .confirmationDialog("Đăng xuất? Segment chưa upload vẫn ở trên máy và sẽ tiếp tục sau khi đăng nhập lại.", isPresented: $confirmLogout, titleVisibility: .visible) {
                            Button("Đăng xuất", role: .destructive) { Task { await app.signOut() } }
                        }
                }
                Section {
                    Button(role: .destructive) { confirmDelete = true } label: {
                        HStack {
                            Text(deleting ? "Đang xoá tài khoản…" : "Xoá tài khoản")
                            if deleting { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(deleting || app.session == nil)
                    .accessibilityIdentifier("settings.deleteAccount")
                    .confirmationDialog(
                        "Xoá tài khoản sẽ xoá vĩnh viễn toàn bộ video, ảnh và dữ liệu của bạn trên máy chủ, cùng các bản chưa tải lên trên máy này. Không thể khôi phục.",
                        isPresented: $confirmDelete, titleVisibility: .visible
                    ) {
                        Button("Tiếp tục xoá", role: .destructive) { typedName = ""; finalDelete = true }
                    }
                    .alert("Xác nhận lần cuối", isPresented: $finalDelete) {
                        TextField("Tên đăng nhập", text: $typedName)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        Button("Huỷ", role: .cancel) {}
                        Button("Xoá vĩnh viễn", role: .destructive) { deleteAccount() }
                            .disabled(typedName.trimmingCharacters(in: .whitespaces) != app.session?.user.username)
                    } message: {
                        Text("Gõ “\(app.session?.user.username ?? "")” để xoá tài khoản và mọi dữ liệu.")
                    }
                    if let deleteError { Text(deleteError).font(.footnote).foregroundStyle(.red) }
                } header: { Text("Xoá tài khoản") } footer: {
                    Text("Tài khoản, mọi video, ảnh, ảnh thu nhỏ và thiết bị đăng nhập bị xoá ngay trên máy chủ.")
                }
                Section {
                    // iOS keeps the per-app language in Settings › Camera Cloud › Language.
                    Button {
                        if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
                    } label: {
                        LabeledContent("Ngôn ngữ", value: Self.currentLanguageName)
                    }
                    .tint(.primary)
                    .accessibilityIdentifier("settings.language")
                } header: { Text("Ngôn ngữ") } footer: {
                    Text("Mở Cài đặt iPhone › Camera Cloud › Ngôn ngữ để chọn Tiếng Việt hoặc English.")
                }
                Section("Về ứng dụng") {
                    Link("Chính sách quyền riêng tư", destination: app.serverURL.appendingPathComponent("privacy"))
                    Link("Điều khoản sử dụng", destination: app.serverURL.appendingPathComponent("terms"))
                    Link("Hỗ trợ", destination: app.serverURL.appendingPathComponent("support"))
                }
            }
            .navigationTitle("Cài đặt")
            .onAppear { Task { me = try? await app.api.me() } }
        }
    }

    @ViewBuilder private var autoBackupSection: some View {
        Section {
            if me?.backup?.auto == false {
                Text("Quản trị viên đã tắt tự động sao lưu cho tài khoản này.").font(.footnote).foregroundStyle(.secondary)
            } else {
                Toggle("Tự động sao lưu", isOn: $settings.autoBackupEnabled)
                    .accessibilityIdentifier("settings.autobackup.enable")
                    .onChange(of: settings.autoBackupEnabled) { on in
                        settings.autoBackupAsked = true
                        if on { autoBackup.kickOrRequest() }
                    }
                if settings.autoBackupEnabled {
                    if !autoBackup.hasAccess {
                        Text("Cần cho phép truy cập Ảnh để sao lưu.").font(.footnote).foregroundStyle(.secondary)
                        Button("Cho phép truy cập Ảnh") { Task { await autoBackup.requestAccess(); autoBackup.kick() } }
                            .accessibilityIdentifier("settings.autobackup.grant")
                    } else {
                        if autoBackup.isLimited {
                            Text("Bạn mới cho phép một số ảnh. Để sao lưu toàn bộ, mở Cài đặt và chọn “Tất cả ảnh”.")
                                .font(.footnote).foregroundStyle(.orange)
                            Button("Mở Cài đặt để cho phép Tất cả ảnh") {
                                if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
                            }
                            .accessibilityIdentifier("settings.autobackup.full")
                        }
                        Toggle("Chỉ khi có Wi‑Fi", isOn: $settings.autoBackupWifiOnly)
                        Toggle("Chỉ khi đang sạc", isOn: $settings.autoBackupChargingOnly)
                        if autoBackup.running {
                            LabeledContent("Trạng thái", value: "Đang sao lưu…")
                        } else if !autoBackup.conditionsMet() {
                            LabeledContent("Trạng thái", value: settings.autoBackupChargingOnly ? "Chờ Wi‑Fi và sạc" : "Chờ Wi‑Fi")
                        }
                        Button("Sao lưu ngay") { autoBackup.kick() }
                            .disabled(autoBackup.running)
                            .accessibilityIdentifier("settings.autobackup.now")
                        if let e = autoBackup.lastError { Text(e).font(.footnote).foregroundStyle(.red) }
                    }
                }
            }
        } header: { Text("Tự động sao lưu") } footer: {
            Text("Khi bật, ảnh và video trong máy được tự động tải lên tài khoản của bạn. Bản gốc không bị đổi hay xoá. iOS tự chọn thời điểm chạy nền, nên có thể chậm hơn vài phút.")
        }
    }

    @ViewBuilder private var restoreSection: some View {
        Section {
            if restore.progress.running {
                let p = restore.progress
                if p.total > 0 { ProgressView(value: Double(p.done), total: Double(max(p.total, 1))) }
                else { ProgressView() }
                LabeledContent("Đang khôi phục", value: "\(p.done) / \(p.total)")
                Button("Dừng", role: .destructive) { restore.cancel() }
            } else {
                Button("Tải tất cả về máy này") { restore.start() }
                    .accessibilityIdentifier("settings.restore")
                let p = restore.progress
                if p.total > 0 { Text("Đã khôi phục \(p.done) / \(p.total)").font(.footnote).foregroundStyle(.secondary) }
                if let e = p.error { Text(e).font(.footnote).foregroundStyle(.red) }
            }
        } header: { Text("Khôi phục") } footer: {
            Text("Tải toàn bộ ảnh, video và tệp trong tài khoản về máy này — ảnh/video vào app Ảnh, tệp khác vào Files › Cloud Camera. Mục đã khôi phục sẽ được bỏ qua.")
        }
    }

    static var currentLanguageName: String {
        let code = Bundle.main.preferredLocalizations.first ?? "vi"
        return Locale(identifier: code).localizedString(forLanguageCode: code)?.capitalized ?? code
    }

    @ViewBuilder private func storageRow(_ st: MeResponse.Storage) -> some View {
        if let q = st.quotaBytes, q > 0 {
            VStack(alignment: .leading, spacing: 6) {
                LabeledContent("Dung lượng máy chủ", value: "\(Fmt.storageBytes(st.usedBytes)) / \(Fmt.storageBytes(q))")
                    .accessibilityIdentifier("settings.storage")
                ProgressView(value: Double(min(st.usedBytes, q)), total: Double(q))
                    .tint(st.usedBytes >= q * 9 / 10 ? .red : .accentColor)
                if st.usedBytes >= q {
                    Text("Đã hết dung lượng. Xoá bớt video trong Thư viện để quay hoặc tải lên tiếp.").font(.footnote).foregroundStyle(.red)
                }
            }
        } else {
            LabeledContent("Dung lượng máy chủ", value: Fmt.storageBytes(st.usedBytes))
                .accessibilityIdentifier("settings.storage")
        }
    }

    private func deleteAccount() {
        guard typedName.trimmingCharacters(in: .whitespaces) == app.session?.user.username else {
            deleteError = String(localized: "Tên đăng nhập không khớp, tài khoản chưa bị xoá.")
            return
        }
        deleting = true
        deleteError = nil
        Task {
            defer { deleting = false }
            do { try await app.deleteAccount() } catch { deleteError = String(localized: "Chưa xoá được: \(error.localizedDescription)") }
        }
    }
}
