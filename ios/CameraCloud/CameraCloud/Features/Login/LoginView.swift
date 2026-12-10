import SwiftUI

/// Sign-in / sign-up screen. The server is fixed (AppSettings.loadServerURL); there is no server field.
/// Sign-up only asks for a username and a password (no email, no third-party sign-in).
@MainActor
struct LoginView: View {
    @EnvironmentObject private var app: AppState
    @State private var username = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var busy = false
    @State private var error: String?
    @State private var registering = false
    @FocusState private var focus: Field?

    private enum Field { case username, password }

    private static let brand = Color(red: 0.31, green: 0.55, blue: 1.0)        // #4F8CFF (app icon)
    private static let brandDeep = Color(red: 0.20, green: 0.38, blue: 0.95)
    private static let background = Color(red: 0.043, green: 0.051, blue: 0.071) // #0B0D12 (app icon)

    /// Mirrors the server rules (lib/shared/password-policy.ts) so the button only enables for valid input.
    nonisolated static let minPassword = 4
    private var trimmedName: String { username.trimmingCharacters(in: .whitespaces) }
    private var canSubmit: Bool {
        guard !busy, !trimmedName.isEmpty, !password.isEmpty else { return false }
        return !registering || (Self.validUsername(trimmedName) && password.count >= Self.minPassword)
    }
    nonisolated static func validUsername(_ s: String) -> Bool {
        s.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$", options: .regularExpression) != nil
    }

    var body: some View {
        ZStack {
            LinearGradient(colors: [Self.background, Color(red: 0.07, green: 0.10, blue: 0.20)], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            Circle().fill(Self.brand.opacity(0.18)).frame(width: 420).blur(radius: 90).offset(x: 120, y: -300)
                .allowsHitTesting(false)

            ScrollView {
                VStack(spacing: 28) {
                    header.padding(.top, 72)
                    VStack(spacing: 14) {
                        usernameField
                        passwordField
                        if registering { rulesHint }
                        if let error { errorBanner(error) }
                        loginButton.padding(.top, 6)
                        modeSwitch
                        if registering { termsNote }
                    }
                    Spacer(minLength: 40)
                    Text("\(DeviceIdentity.modelIdentifier) · \(DeviceIdentity.osVersion) · app \(DeviceIdentity.appVersion)")
                        .font(.caption2).foregroundStyle(.white.opacity(0.35))
                        .padding(.bottom, 12)
                }
                .padding(.horizontal, 24)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .preferredColorScheme(.dark)
        .onTapGesture { focus = nil }
    }

    // MARK: pieces

    private var header: some View {
        VStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .fill(LinearGradient(colors: [Self.brand, Self.brandDeep], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 88, height: 88)
                    .shadow(color: Self.brand.opacity(0.45), radius: 24, y: 10)
                Image(systemName: "video.fill").font(.system(size: 38, weight: .semibold)).foregroundStyle(.white)
            }
            Text("Camera Cloud").font(.system(size: 32, weight: .bold, design: .rounded)).foregroundStyle(.white)
            Text(registering ? "Tạo tài khoản miễn phí để quay và lưu video riêng tư" : "Đăng nhập để quay và lưu video riêng tư trên đám mây")
                .font(.subheadline).foregroundStyle(.white.opacity(0.6)).multilineTextAlignment(.center)
        }
    }

    private var usernameField: some View {
        InputRow(icon: "person.fill", focused: focus == .username) {
            TextField("", text: $username, prompt: Text("Tên đăng nhập").foregroundColor(.white.opacity(0.4)))
                .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(.next).focused($focus, equals: .username)
                .onSubmit { focus = .password }
        }
    }

    private var passwordField: some View {
        InputRow(icon: "lock.fill", focused: focus == .password) {
            Group {
                if showPassword {
                    TextField("", text: $password, prompt: Text("Mật khẩu").foregroundColor(.white.opacity(0.4)))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                } else {
                    SecureField("", text: $password, prompt: Text("Mật khẩu").foregroundColor(.white.opacity(0.4)))
                }
            }
            .textContentType(registering ? .newPassword : .password).submitLabel(.go).focused($focus, equals: .password)
            .onSubmit { if canSubmit { submit() } }
            Button { showPassword.toggle() } label: {
                Image(systemName: showPassword ? "eye.slash.fill" : "eye.fill").foregroundStyle(.white.opacity(0.5))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu")
        }
    }

    private func errorBanner(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.circle.fill")
            Text(text).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .font(.footnote).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55))
        .padding(12)
        .background(Color.red.opacity(0.14), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    private var rulesHint: some View {
        Text("Tên đăng nhập 3–64 ký tự (chữ không dấu, số, . _ -). Mật khẩu tối thiểu \(Self.minPassword) ký tự. Không cần email.")
            .font(.caption).foregroundStyle(.white.opacity(0.55))
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var modeSwitch: some View {
        Button {
            withAnimation { registering.toggle(); error = nil }
        } label: {
            Text(registering ? "Đã có tài khoản? **Đăng nhập**" : "Chưa có tài khoản? **Tạo tài khoản**")
                .font(.subheadline).foregroundStyle(.white.opacity(0.8))
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("auth.modeSwitch")
    }

    private var termsNote: some View {
        let base = AppState.shared.serverURL
        let terms = base.appendingPathComponent("terms").absoluteString, privacy = base.appendingPathComponent("privacy").absoluteString
        let md = String(localized: "Khi tạo tài khoản, bạn đồng ý với [Điều khoản](\(terms)) và [Chính sách quyền riêng tư](\(privacy)).")
        return Text((try? AttributedString(markdown: md)) ?? AttributedString(md))
            .font(.caption2).foregroundStyle(.white.opacity(0.5)).tint(Self.brand)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
    }

    private var loginButton: some View {
        Button(action: submit) {
            HStack(spacing: 10) {
                if busy { ProgressView().tint(.white) }
                Text(busy ? (registering ? "Đang tạo…" : "Đang đăng nhập…") : (registering ? "Tạo tài khoản" : "Đăng nhập")).font(.headline)
                if !busy { Image(systemName: "arrow.right").font(.headline) }
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(
                LinearGradient(colors: [Self.brand, Self.brandDeep], startPoint: .leading, endPoint: .trailing),
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .shadow(color: Self.brand.opacity(canSubmit ? 0.45 : 0), radius: 16, y: 8)
            .opacity(canSubmit || busy ? 1 : 0.45)
        }
        .buttonStyle(PressScaleStyle())
        .disabled(!canSubmit)
        .animation(.easeOut(duration: 0.15), value: canSubmit)
    }

    // MARK: action

    private func submit() {
        focus = nil
        withAnimation { error = nil }
        busy = true
        let signUp = registering
        Task {
            defer { busy = false }
            do {
                let s = signUp
                    ? try await app.auth.register(username: trimmedName, password: password)
                    : try await app.auth.login(username: trimmedName, password: password)
                password = ""
                app.signedIn(s)
            } catch {
                withAnimation { self.error = error.localizedDescription }
            }
        }
    }
}

/// Rounded dark input with a leading icon; highlights its border while focused.
private struct InputRow<Content: View>: View {
    let icon: String
    let focused: Bool
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 20).foregroundStyle(.white.opacity(focused ? 0.9 : 0.45))
            content
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .frame(minHeight: 54)
        .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(focused ? Color(red: 0.31, green: 0.55, blue: 1.0) : Color.white.opacity(0.08), lineWidth: focused ? 1.5 : 1)
        )
        .animation(.easeOut(duration: 0.15), value: focused)
    }
}

/// Slight shrink on press for the primary button.
private struct PressScaleStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
