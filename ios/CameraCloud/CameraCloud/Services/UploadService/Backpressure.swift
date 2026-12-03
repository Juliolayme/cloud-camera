import Foundation

enum PressureLevel: String { case ok, warn, stop }

/// Spec §7: the queue of closed-but-unverified segments must not grow without bound.
/// `warn` lets the UI warn (and suggest a lower quality for the *next* recording);
/// `stop` makes RecordingService stop safely (the recording is still complete up to that point).
struct Backpressure {
    var pendingQuotaBytes: Int64
    var minFreeDiskBytes: Int64 = 500 * 1024 * 1024

    func level(pendingBytes: Int64, freeDiskBytes: Int64) -> PressureLevel {
        if freeDiskBytes < minFreeDiskBytes { return .stop }
        if pendingBytes >= pendingQuotaBytes { return .stop }
        if pendingBytes >= pendingQuotaBytes * 6 / 10 || freeDiskBytes < minFreeDiskBytes * 2 { return .warn }
        return .ok
    }

    /// Upload is "falling behind" when the generation rate exceeds the sustained upload rate and there is real backlog.
    static func fallingBehind(generationBps: Double, uploadBps: Double, pendingSegments: Int) -> Bool {
        pendingSegments > 1 && generationBps > 100_000 && uploadBps < generationBps * 0.9
    }
}
