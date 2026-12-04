import Foundation

/// Pure chunk arithmetic for library-file uploads (unit-tested). Chunks are numbered from 1 so they
/// travel through the same segment endpoints as recorded media segments.
enum FileChunkPlan {
    struct Chunk: Equatable {
        var seq: Int
        var offset: Int64
        var length: Int
    }

    static func chunkCount(total: Int64, chunkSize: Int) -> Int {
        guard total > 0, chunkSize > 0 else { return 0 }
        return Int((total + Int64(chunkSize) - 1) / Int64(chunkSize))
    }

    /// The next chunk to cut after `produced` bytes, or nil when the whole file has been cut.
    /// `produced` is always a multiple of `chunkSize` except at the very end.
    static func next(produced: Int64, total: Int64, chunkSize: Int) -> Chunk? {
        guard chunkSize > 0, produced >= 0, produced < total else { return nil }
        let seq = Int(produced / Int64(chunkSize)) + 1
        let offset = Int64(seq - 1) * Int64(chunkSize)
        let length = Int(min(Int64(chunkSize), total - offset))
        return Chunk(seq: seq, offset: offset, length: length)
    }

    /// Safe to remove the original from the photo library: the server finished, and the size it measured
    /// for the joined file equals the size of the original we read.
    static func canDeleteOriginal(_ r: LocalRecording) -> Bool {
        r.kind == .file && r.state == .completed && !r.assetDeleted && r.assetId != nil
            && r.totalBytes != nil && r.fileSize == r.totalBytes
    }
}
