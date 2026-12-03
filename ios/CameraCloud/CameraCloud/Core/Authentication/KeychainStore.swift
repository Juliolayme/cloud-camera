import Foundation
import Security

/// Minimal Keychain wrapper. Items use `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so the
/// background upload session can still read the access token after the phone was locked once.
/// Stateless apart from the service name, so it is safe to use from any actor.
final class KeychainStore: @unchecked Sendable {
    private let service: String
    init(service: String) { self.service = service }

    func set(_ value: String, for key: String) {
        set(Data(value.utf8), for: key)
    }

    func set(_ data: Data, for key: String) {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(add as CFDictionary, nil)
        if status != errSecSuccess { Log.app.error("keychain add \(key, privacy: .public) failed: \(status)") }
    }

    func get(_ key: String) -> String? {
        guard let d = getData(key) else { return nil }
        return String(data: d, encoding: .utf8)
    }

    func getData(_ key: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key,
            kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        guard status == errSecSuccess else { return nil }
        return out as? Data
    }

    func delete(_ key: String) {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(query as CFDictionary)
    }
}
