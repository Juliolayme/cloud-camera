import AVFoundation

struct ClosedSegment {
    var seq: Int               // 0 = init
    var kind: String           // init | media
    var fileURL: URL
    var size: Int64
    var durationMs: Int
    var ptsStartMs: Int64?
    var ptsEndMs: Int64?
}

protocol SegmentWriterDelegate: AnyObject {
    /// Called on the writer's IO queue after the file is fully written.
    func segmentWriter(_ writer: SegmentWriting, didClose segment: ClosedSegment)
    func segmentWriter(_ writer: SegmentWriting, didFail error: Error)
}

struct WriterConfig {
    var width: Int
    var height: Int
    var fps: Int
    var videoBitrate: Int
    var segmentIntervalSec: Int
    var audio: Bool
    var audioSettings: [String: Any]?
    var transform: CGAffineTransform
}

/// ADR-0001: the writer abstraction so the fMP4 implementation (B2) can be swapped for a
/// manual writer-rotation implementation (B1) if device testing demands it.
protocol SegmentWriting: AnyObject {
    var delegate: SegmentWriterDelegate? { get set }
    var appendedVideoFrames: Int { get }
    var mediaSegmentCount: Int { get }
    func start() throws
    /// Called on the capture queue.
    func append(_ sampleBuffer: CMSampleBuffer, type: AVMediaType)
    func finish(_ completion: @escaping (Error?) -> Void)
}
