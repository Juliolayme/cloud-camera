import Foundation

/// Where things live on disk. Segments are written under Application Support/Recordings/<id>/
/// (not Caches, which iOS may purge; not Documents, so they are not exposed in Files).
/// Everything is marked `isExcludedFromBackup` — these are transient until uploaded.
enum FileLayout {
    static let root: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("CameraCloud", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        var d = dir; try? d.setResourceValues(values)
        return dir
    }()

    static var databaseURL: URL { root.appendingPathComponent("state.sqlite") }

    /// The app's Documents directory — visible in the Files app (see UIFileSharingEnabled). Restored files land here.
    static var documentsDir: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }
    static var recordingsDir: URL {
        let d = root.appendingPathComponent("Recordings", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    static func recordingDir(_ localId: String) -> URL {
        let d = recordingsDir.appendingPathComponent(localId, isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    static func segmentURL(recording localId: String, seq: Int) -> URL {
        let name = seq == 0 ? "init.mp4" : String(format: "seg-%05d.m4s", seq)
        return recordingDir(localId).appendingPathComponent(name)
    }

    static func fileSize(_ url: URL) -> Int64 {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int64) ?? 0
    }
}
