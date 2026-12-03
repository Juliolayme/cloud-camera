import AVFoundation

/// Description of one AVCaptureDevice.Format, for selection and for the compatibility report.
struct CameraFormatInfo: Identifiable, Equatable {
    var index: Int
    var width: Int
    var height: Int
    var maxFps: Double
    var pixelFormat: String      // "420v" / "420f" / "x420" (10-bit HDR) …
    var isHDR: Bool
    var isBinned: Bool
    var fieldOfView: Float

    var id: Int { index }
    var description: String { "\(width)×\(height) @≤\(Int(maxFps)) \(pixelFormat)\(isHDR ? " HDR" : "")\(isBinned ? " binned" : "")" }

    static func describe(_ f: AVCaptureDevice.Format, index: Int) -> CameraFormatInfo {
        let dims = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
        let sub = CMFormatDescriptionGetMediaSubType(f.formatDescription)
        let maxFps = f.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0
        return CameraFormatInfo(index: index, width: Int(dims.width), height: Int(dims.height), maxFps: maxFps,
                                pixelFormat: fourCC(sub), isHDR: f.isVideoHDRSupported, isBinned: f.isVideoBinned, fieldOfView: f.videoFieldOfView)
    }

    static func fourCC(_ code: FourCharCode) -> String {
        let bytes = [UInt8(code >> 24 & 0xff), UInt8(code >> 16 & 0xff), UInt8(code >> 8 & 0xff), UInt8(code & 0xff)]
        return String(bytes: bytes, encoding: .ascii) ?? String(code)
    }
}

/// Pure selection logic (unit-tested without a device): pick the first rung of the ladder that the
/// device supports. Prefers 8-bit 4:2:0 video-range SDR formats (H.264 pipeline, no HDR in MVP).
enum FormatSelector {
    struct Rung: Equatable { var width: Int; var height: Int; var fps: Int }

    static func ladder(for preset: QualityPreset) -> [Rung] {
        switch preset {
        case .p1080f60: return [.init(width: 1920, height: 1080, fps: 60), .init(width: 1920, height: 1080, fps: 30), .init(width: 1280, height: 720, fps: 60), .init(width: 1280, height: 720, fps: 30)]
        case .p1080f30: return [.init(width: 1920, height: 1080, fps: 30), .init(width: 1280, height: 720, fps: 30)]
        case .p720f60: return [.init(width: 1280, height: 720, fps: 60), .init(width: 1280, height: 720, fps: 30)]
        case .p720f30: return [.init(width: 1280, height: 720, fps: 30)]
        }
    }

    static func isUsable(_ f: CameraFormatInfo) -> Bool {
        (f.pixelFormat == "420v" || f.pixelFormat == "420f") && !f.isHDR
    }

    /// Returns (format index, rung) or nil when nothing on the ladder exists.
    static func select(from formats: [CameraFormatInfo], preset: QualityPreset) -> (CameraFormatInfo, Rung)? {
        for rung in ladder(for: preset) {
            let candidates = formats.filter { isUsable($0) && $0.width == rung.width && $0.height == rung.height && $0.maxFps >= Double(rung.fps) }
            // Prefer video-range, non-binned, widest field of view, and the *lowest* max fps that still satisfies (avoids exotic 120/240 modes).
            if let best = candidates.sorted(by: { a, b in
                if a.pixelFormat != b.pixelFormat { return a.pixelFormat == "420v" }
                if a.isBinned != b.isBinned { return !a.isBinned }
                if a.maxFps != b.maxFps { return a.maxFps < b.maxFps }
                return a.fieldOfView > b.fieldOfView
            }).first {
                return (best, rung)
            }
        }
        return nil
    }
}
