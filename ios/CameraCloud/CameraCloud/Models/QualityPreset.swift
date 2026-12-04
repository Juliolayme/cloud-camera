import Foundation

/// Requested capture configuration. "Requested" ≠ achieved: CameraService reports the format it
/// actually selected, the sample cadence it measured, and the server reports the verified file FPS.
enum QualityPreset: String, CaseIterable, Identifiable {
    case p1080f60 = "1080p60"
    case p1080f30 = "1080p30"
    case p720f60 = "720p60"
    case p720f30 = "720p30"

    var id: String { rawValue }
    var width: Int { self == .p1080f60 || self == .p1080f30 ? 1920 : 1280 }
    var height: Int { self == .p1080f60 || self == .p1080f30 ? 1080 : 720 }
    var fps: Int { self == .p1080f60 || self == .p720f60 ? 60 : 30 }
    /// Target average video bitrate (bits/s), sized for HEVC (≈ H.264 at twice the rate). Kept low on purpose:
    /// the app exists for phones that are nearly full, and every Mb/s above the upload rate piles up on disk.
    var defaultBitrate: Int {
        switch self {
        case .p1080f60: return 6_000_000
        case .p1080f30: return 4_000_000
        case .p720f60: return 4_000_000
        case .p720f30: return 3_000_000
        }
    }
    var label: String { "\(height)p · \(fps) fps · \(defaultBitrate / 1_000_000) Mb/s" }

    /// The next lower preset, used only as a *suggestion* when uploads cannot keep up (never applied silently).
    var downgrade: QualityPreset? {
        switch self {
        case .p1080f60: return .p1080f30
        case .p1080f30: return .p720f30
        case .p720f60: return .p720f30
        case .p720f30: return nil
        }
    }
}
