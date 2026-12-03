import Foundation
import UIKit

/// App-generated opaque device id (UUID in the Keychain). Not UDID, not IDFA, not identifierForVendor —
/// it survives reinstalls only while the Keychain item does, which is fine for revocation purposes.
enum DeviceIdentity {
    private static let key = "device.id"

    static func id(keychain: KeychainStore) -> String {
        if let v = keychain.get(key) { return v }
        let v = UUID().uuidString.lowercased()
        keychain.set(v, for: key)
        return v
    }

    static var modelIdentifier: String {
        var sys = utsname(); uname(&sys)
        let mirror = Mirror(reflecting: sys.machine)
        return mirror.children.reduce(into: "") { s, c in if let v = c.value as? Int8, v != 0 { s.append(Character(UnicodeScalar(UInt8(v)))) } }
    }

    static var osVersion: String { "iOS \(UIDevice.current.systemVersion)" }

    static var appVersion: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        return "\(v) (\(b))"
    }

    static func info(keychain: KeychainStore) -> DeviceInfoDTO {
        DeviceInfoDTO(deviceId: id(keychain: keychain), model: modelIdentifier, osVersion: osVersion, appVersion: appVersion, name: UIDevice.current.name)
    }
}
