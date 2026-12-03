import Foundation

enum DiskSpace {
    /// Bytes the system says this app may still use (accounts for purgeable space the OS can free).
    static func available() -> Int64 {
        let url = FileLayout.root
        if let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
           let cap = values.volumeAvailableCapacityForImportantUsage {
            return cap
        }
        if let attrs = try? FileManager.default.attributesOfFileSystem(forPath: url.path),
           let free = attrs[.systemFreeSize] as? Int64 {
            return free
        }
        return 0
    }
}
