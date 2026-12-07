import Foundation

struct AuthSession: Equatable {
    var user: UserDTO
    var deviceId: String
    static func == (a: AuthSession, b: AuthSession) -> Bool { a.user.id == b.user.id && a.deviceId == b.deviceId }
}

/// Login / refresh / logout against /api/v1/auth. Tokens live only in the Keychain.
@MainActor
final class AuthService {
    private let api: APIClient
    private let keychain: KeychainStore
    private enum K { static let access = "auth.access"; static let refresh = "auth.refresh"; static let user = "auth.user" }

    init(api: APIClient, keychain: KeychainStore) { self.api = api; self.keychain = keychain }

    nonisolated static func cachedAccessToken(keychain: KeychainStore) -> String? { keychain.get(K.access) }

    func restoreSession() -> AuthSession? {
        guard keychain.get(K.refresh) != nil, let data = keychain.getData(K.user),
              let user = try? JSONDecoder().decode(UserDTO.self, from: data) else { return nil }
        return AuthSession(user: user, deviceId: DeviceIdentity.id(keychain: keychain))
    }

    func login(username: String, password: String) async throws -> AuthSession {
        let res = try await api.login(LoginRequest(username: username, password: password, device: DeviceIdentity.info(keychain: keychain)))
        return accept(res, action: "đăng nhập")
    }

    /// Create an account (public sign-up) and sign in with it.
    func register(username: String, password: String) async throws -> AuthSession {
        let res = try await api.register(LoginRequest(username: username, password: password, device: DeviceIdentity.info(keychain: keychain)))
        return accept(res, action: "tạo tài khoản")
    }

    /// Delete the account on the server, then forget the local tokens. Throws if the server refused.
    func deleteAccount() async throws {
        _ = try await api.deleteAccount()
        Log.api.ui("auth", "đã xoá tài khoản trên máy chủ")
        clear()
    }

    private func accept(_ res: LoginResponse, action: String) -> AuthSession {
        store(res.tokens)
        if let d = try? JSONEncoder().encode(res.user) { keychain.set(d, for: K.user) }
        Log.api.ui("auth", "\(action): \(res.user.username), thiết bị \(res.device.id.prefix(8))")
        return AuthSession(user: res.user, deviceId: res.device.id)
    }

    /// Rotate the refresh token. nil ⇒ session is gone (revoked / expired / reused); caller shows login.
    func refresh() async -> String? {
        guard let rt = keychain.get(K.refresh) else { return nil }
        do {
            let res = try await api.refresh(refreshToken: rt)
            store(res.tokens)
            return res.tokens.accessToken
        } catch let e as APIError where e.isRetryable {
            // Network trouble: keep the old tokens, caller retries later.
            Log.api.ui("auth", "refresh tạm thất bại: \(e.localizedDescription)")
            return keychain.get(K.access)
        } catch {
            Log.api.ui("auth", "refresh bị từ chối: \(error.localizedDescription) → đăng xuất")
            clear()
            return nil
        }
    }

    func logout() async {
        _ = try? await api.logout()
        clear()
    }

    private func store(_ t: TokensDTO) {
        keychain.set(t.accessToken, for: K.access)
        keychain.set(t.refreshToken, for: K.refresh)
    }

    private func clear() {
        keychain.delete(K.access); keychain.delete(K.refresh); keychain.delete(K.user)
    }
}
