import Foundation
import os

/// os.Logger categories plus a small in-memory ring buffer the UI can show ("Nhật ký").
/// Never log tokens, passwords or full presigned URLs.
enum Log {
    static let subsystem = Bundle.main.bundleIdentifier ?? "CameraCloud"
    static let camera = Logger(subsystem: subsystem, category: "camera")
    static let writer = Logger(subsystem: subsystem, category: "writer")
    static let upload = Logger(subsystem: subsystem, category: "upload")
    static let api = Logger(subsystem: subsystem, category: "api")
    static let app = Logger(subsystem: subsystem, category: "app")

    static let buffer = LogBuffer()
}

final class LogBuffer: ObservableObject {
    @Published private(set) var lines: [String] = []
    private let max = 400
    private let queue = DispatchQueue(label: "logbuffer")
    private static let fmt: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss.SSS"; return f
    }()

    func add(_ category: String, _ message: String) {
        let line = "\(Self.fmt.string(from: Date())) [\(category)] \(message)"
        queue.async {
            DispatchQueue.main.async {
                self.lines.append(line)
                if self.lines.count > self.max { self.lines.removeFirst(self.lines.count - self.max) }
            }
        }
    }
}

extension Logger {
    /// Log to os_log and to the UI buffer.
    func ui(_ category: String, _ message: String) {
        self.info("\(message, privacy: .public)")
        Log.buffer.add(category, message)
    }
}

/// Redact a URL for logs: keep scheme/host/path, drop query (presigned signatures live there).
func redactedURL(_ url: URL) -> String {
    var c = URLComponents(url: url, resolvingAgainstBaseURL: false)
    c?.query = nil
    return c?.url?.absoluteString ?? "<url>"
}
