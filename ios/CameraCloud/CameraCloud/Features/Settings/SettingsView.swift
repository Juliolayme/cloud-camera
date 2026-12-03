import SwiftUI

@MainActor
struct SettingsView: View {
    @EnvironmentObject private var app: AppState
    @ObservedObject private var settings: AppSettings
    @ObservedObject private var uploads: UploadService
    @State private var serverText = ""
    @State private var me: MeResponse?
    @State private var confirmLogout = false

    init() { let a = AppState.shared; _settings = ObservedObject(wrappedValue: a.settings); _uploads = ObservedObject(wrappedValue: a.uploadService) }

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
                Section("Tài khoản & thiết bị") {
                    if let s = app.session {
                        LabeledContent("Người dùng", value: "\(s.user.username) (\(s.user.role))")
                        LabeledContent("Thiết bị", value: String(s.deviceId.prefix(8)) + "…")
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
                    TextField("https://…", text: $serverText).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Lưu địa chỉ") {
                        if let u = URL(string: serverText.trimmingCharacters(in: .whitespaces)), u.scheme == "https" { app.setServerURL(u) }
                    }.disabled(serverText == app.serverURL.absoluteString)
                } header: { Text("Máy chủ") } footer: { Text("Đổi máy chủ sẽ cần đăng nhập lại.") }
                Section("Về ứng dụng") {
                    Link("Chính sách quyền riêng tư", destination: app.serverURL.appendingPathComponent("privacy"))
                    Link("Điều khoản sử dụng", destination: app.serverURL.appendingPathComponent("terms"))
                    Link("Hỗ trợ / xoá tài khoản", destination: app.serverURL.appendingPathComponent("support"))
                }
            }
            .navigationTitle("Cài đặt")
            .onAppear { serverText = app.serverURL.absoluteString; Task { me = try? await app.api.me() } }
        }
    }
}
