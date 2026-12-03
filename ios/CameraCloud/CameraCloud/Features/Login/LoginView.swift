import SwiftUI

@MainActor
struct LoginView: View {
    @EnvironmentObject private var app: AppState
    @State private var username = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var serverText = ""
    @State private var showServer = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Tên đăng nhập", text: $username)
                        .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    HStack {
                        if showPassword {
                            TextField("Mật khẩu", text: $password).textContentType(.password).textInputAutocapitalization(.never).autocorrectionDisabled()
                        } else {
                            SecureField("Mật khẩu", text: $password).textContentType(.password)
                        }
                        Button { showPassword.toggle() } label: { Image(systemName: showPassword ? "eye.slash" : "eye") }
                            .buttonStyle(.borderless).accessibilityLabel(showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu")
                    }
                }
                Section {
                    Button(action: login) {
                        HStack { if busy { ProgressView().padding(.trailing, 6) }; Text(busy ? "Đang đăng nhập…" : "Đăng nhập") }
                    }
                    .disabled(busy || username.isEmpty || password.isEmpty)
                    if let error { Text(error).foregroundStyle(.red).font(.footnote) }
                }
                Section {
                    DisclosureGroup("Máy chủ", isExpanded: $showServer) {
                        TextField("https://…", text: $serverText)
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Text("Mặc định: \(app.serverURL.absoluteString)").font(.caption).foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("Thiết bị: \(DeviceIdentity.modelIdentifier) · \(DeviceIdentity.osVersion) · app \(DeviceIdentity.appVersion)")
                }
            }
            .navigationTitle("Camera Cloud")
            .onAppear { serverText = app.serverURL.absoluteString }
        }
    }

    private func login() {
        error = nil
        if showServer, let u = URL(string: serverText.trimmingCharacters(in: .whitespaces)), u.scheme == "https" || u.host == "localhost" {
            app.setServerURL(u)
        } else if showServer {
            error = "Địa chỉ máy chủ phải là https://…"; return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                let s = try await app.auth.login(username: username.trimmingCharacters(in: .whitespaces), password: password)
                password = ""
                app.signedIn(s)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
