import Foundation
import Combine

/// User-adjustable settings (UserDefaults). Nothing secret lives here.
final class AppSettings: ObservableObject {
    @Published var quality: QualityPreset { didSet { d.set(quality.rawValue, forKey: "quality") } }
    @Published var audioEnabled: Bool { didSet { d.set(audioEnabled, forKey: "audio") } }
    @Published var wifiOnly: Bool { didSet { d.set(wifiOnly, forKey: "wifiOnly") } }
    /// Local pending quota (bytes of closed-but-unverified segments) before recording stops safely.
    @Published var pendingQuotaBytes: Int64 { didSet { d.set(pendingQuotaBytes, forKey: "pendingQuota") } }
    @Published var segmentIntervalSec: Int { didSet { d.set(segmentIntervalSec, forKey: "segmentInterval") } }
    @Published var allowQualityDowngradeHint: Bool { didSet { d.set(allowQualityDowngradeHint, forKey: "downgradeHint") } }
    /// Automatic backup is off until the user agrees on the first-run consent screen (store policy: disclose and
    /// get consent before collecting photos). `autoBackupAsked` records that the consent screen has been shown.
    @Published var autoBackupEnabled: Bool { didSet { d.set(autoBackupEnabled, forKey: "autoBackupEnabled") } }
    @Published var autoBackupAsked: Bool { didSet { d.set(autoBackupAsked, forKey: "autoBackupAsked") } }
    @Published var autoBackupWifiOnly: Bool { didSet { d.set(autoBackupWifiOnly, forKey: "autoBackupWifiOnly") } }
    @Published var autoBackupChargingOnly: Bool { didSet { d.set(autoBackupChargingOnly, forKey: "autoBackupChargingOnly") } }

    private let d = UserDefaults.standard

    init() {
        quality = QualityPreset(rawValue: d.string(forKey: "quality") ?? "") ?? .p1080f60
        audioEnabled = d.object(forKey: "audio") as? Bool ?? true
        wifiOnly = d.bool(forKey: "wifiOnly")
        pendingQuotaBytes = d.object(forKey: "pendingQuota") as? Int64 ?? 600 * 1024 * 1024
        segmentIntervalSec = d.object(forKey: "segmentInterval") as? Int ?? 20
        allowQualityDowngradeHint = d.object(forKey: "downgradeHint") as? Bool ?? true
        autoBackupEnabled = d.bool(forKey: "autoBackupEnabled")
        autoBackupAsked = d.bool(forKey: "autoBackupAsked")
        autoBackupWifiOnly = d.object(forKey: "autoBackupWifiOnly") as? Bool ?? true
        autoBackupChargingOnly = d.object(forKey: "autoBackupChargingOnly") as? Bool ?? true
    }

    /// The server is fixed (no UI to change it): staff must never end up pointed at a wrong host.
    /// A URL saved by older builds is dropped.
    static func loadServerURL() -> URL {
        UserDefaults.standard.removeObject(forKey: "serverURL")
        if let s = Bundle.main.infoDictionary?["CAMERA_CLOUD_API_BASE_URL"] as? String, let u = URL(string: s), u.host != nil { return u }
        return URL(string: "https://cloud-camera.duckdns.org")!
    }
    static func saveServerURL(_ u: URL) { UserDefaults.standard.set(u.absoluteString, forKey: "serverURL") }
}
