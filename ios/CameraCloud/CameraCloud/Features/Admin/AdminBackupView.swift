import SwiftUI

/// Admin-only: per-account backup switches and storage quota. Mirrors the web Admin › Tài khoản page.
@MainActor
struct AdminBackupView: View {
    @State private var users: [AdminUserDTO] = []
    @State private var loading = true
    @State private var error: String?
    @State private var busy: Set<String> = []        // user ids with a PATCH in flight
    @State private var quotaEditing: AdminUserDTO?
    @State private var quotaText = ""

    private let api = AppState.shared.api

    var body: some View {
        Form {
            if loading {
                HStack { ProgressView(); Text("Đang tải…").foregroundStyle(.secondary) }
            } else if let error {
                Text(error).foregroundStyle(.red)
            }
            ForEach(users) { u in row(u) }
        }
        .navigationTitle("Sao lưu theo tài khoản")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .alert("Hạn mức dung lượng", isPresented: Binding(get: { quotaEditing != nil }, set: { if !$0 { quotaEditing = nil } })) {
            TextField("Số GB (trống = mặc định, 0 = không giới hạn)", text: $quotaText)
                .keyboardType(.decimalPad)
            Button("Huỷ", role: .cancel) { quotaEditing = nil }
            Button("Lưu") { saveQuota() }
        } message: {
            Text("Nhập số GB cho \(quotaEditing?.username ?? ""). Để trống dùng mặc định theo vai trò; 0 là không giới hạn.")
        }
    }

    @ViewBuilder private func row(_ u: AdminUserDTO) -> some View {
        Section {
            Toggle("Tải lên thủ công", isOn: binding(u, \.manualBackup, "manual"))
                .disabled(u.role == "admin" || busy.contains(u.id))
            Toggle("Sao lưu tự động", isOn: binding(u, \.autoBackup, "auto"))
                .disabled(u.role == "admin" || busy.contains(u.id))
            Button {
                quotaEditing = u
                quotaText = u.quotaMb.map { $0 == 0 ? "0" : String(format: "%g", Double($0) / 1024) } ?? ""
            } label: {
                LabeledContent("Hạn mức", value: quotaLabel(u))
            }
            .tint(.primary)
            .disabled(u.role == "admin" || busy.contains(u.id))
        } header: {
            HStack {
                Text(u.username)
                if u.role == "admin" { Text("admin").font(.caption2).padding(.horizontal, 6).padding(.vertical, 2).background(.quaternary, in: Capsule()) }
                Spacer()
                if let b = u.bytes { Text(Fmt.storageBytes(b)).font(.caption).foregroundStyle(.secondary) }
            }
        }
    }

    private func quotaLabel(_ u: AdminUserDTO) -> String {
        guard let mb = u.quotaMb else { return String(localized: "Mặc định") }
        if mb == 0 { return "∞" }
        return Fmt.storageBytes(Int64(mb) * 1024 * 1024)
    }

    private func binding(_ u: AdminUserDTO, _ key: KeyPath<AdminUserDTO, Bool?>, _ which: String) -> Binding<Bool> {
        Binding(
            get: { u[keyPath: key] ?? true },
            set: { newVal in patch(u, which: which, value: newVal) }
        )
    }

    private func patch(_ u: AdminUserDTO, which: String, value: Bool) {
        guard !busy.contains(u.id) else { return }
        busy.insert(u.id)
        var req = AdminPatchUserRequest()
        if which == "manual" { req.manualBackup = value } else { req.autoBackup = value }
        Task {
            defer { busy.remove(u.id) }
            do {
                let res = try await api.adminPatchUser(id: u.id, req)
                if let updated = res.user, let i = users.firstIndex(where: { $0.id == u.id }) { users[i] = updated }
            } catch { self.error = String(localized: "Không lưu được: \(error.localizedDescription)"); await load() }
        }
    }

    private func saveQuota() {
        guard let u = quotaEditing else { return }
        quotaEditing = nil
        let trimmed = quotaText.trimmingCharacters(in: .whitespaces)
        var req = AdminPatchUserRequest()
        if trimmed.isEmpty { req.quota = .reset }
        else if let gb = Double(trimmed.replacingOccurrences(of: ",", with: ".")), gb >= 0 {
            req.quota = .mb(Int((gb * 1024).rounded()))
        } else { error = String(localized: "Số GB không hợp lệ."); return }
        busy.insert(u.id)
        Task {
            defer { busy.remove(u.id) }
            do {
                let res = try await api.adminPatchUser(id: u.id, req)
                if let updated = res.user, let i = users.firstIndex(where: { $0.id == u.id }) { users[i] = updated }
            } catch { self.error = String(localized: "Không lưu được: \(error.localizedDescription)"); await load() }
        }
    }

    private func load() async {
        loading = users.isEmpty
        do { users = try await api.adminUsers().users; error = nil }
        catch let e { error = String(localized: "Không tải được danh sách: \(e.localizedDescription)") }
        loading = false
    }
}
