import AVFoundation
import UniformTypeIdentifiers
import VideoToolbox

/// ADR-0001 option B2: one AVAssetWriter in Apple-HLS fMP4 mode. The writer emits an
/// initialization segment followed by media segments every `segmentIntervalSec` seconds, each
/// starting on a keyframe. Segments are written to `outputDir` and handed to the delegate.
///
/// Timing: the writer session starts at the PTS of the first *video* sample (audio arriving before
/// it is dropped), so segment boundaries and the HLS timeline are anchored to real capture time.
final class SegmentWriter: NSObject, SegmentWriting, AVAssetWriterDelegate {
    weak var delegate: SegmentWriterDelegate?
    private(set) var appendedVideoFrames = 0
    private(set) var mediaSegmentCount = 0

    private let config: WriterConfig
    private let outputDir: URL
    private var writer: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var audioInput: AVAssetWriterInput?
    private var sessionStarted = false
    private var finished = false
    private let ioQueue = DispatchQueue(label: "writer.io", qos: .utility)
    private var nextSeq = 0
    private var droppedForBackpressure = 0

    /// HEVC ≈ half the bytes of H.264 at the same quality, so the upload backlog on (often nearly full) phones
    /// stays small. Every iPhone since A10 encodes HEVC in hardware; fall back to H.264 otherwise.
    static let usesHEVC: Bool = AVOutputSettingsAssistant(preset: .hevc1920x1080) != nil
    static var codecName: String { usesHEVC ? "hevc" : "h264" }

    init(config: WriterConfig, outputDir: URL) {
        self.config = config
        self.outputDir = outputDir
    }

    func start() throws {
        let w = AVAssetWriter(contentType: UTType.mpeg4Movie)
        w.outputFileTypeProfile = .mpeg4AppleHLS
        w.preferredOutputSegmentInterval = CMTime(seconds: Double(config.segmentIntervalSec), preferredTimescale: 1)
        w.initialSegmentStartTime = .zero   // replaced with the first video PTS in startSession(at:)
        w.delegate = self

        func videoSettings(hevc: Bool) -> [String: Any] {
            var compression: [String: Any] = [
                AVVideoAverageBitRateKey: config.videoBitrate,
                AVVideoExpectedSourceFrameRateKey: config.fps,
                // Keyframe at every segment boundary (required for clean fMP4 segments).
                AVVideoMaxKeyFrameIntervalDurationKey: config.segmentIntervalSec,
                AVVideoMaxKeyFrameIntervalKey: config.segmentIntervalSec * config.fps,
                AVVideoAllowFrameReorderingKey: false,  // no B-frames: lower latency, simpler timestamps
            ]
            if hevc {
                compression[AVVideoProfileLevelKey] = kVTProfileLevel_HEVC_Main_AutoLevel as String
            } else {
                compression[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel
                compression[AVVideoH264EntropyModeKey] = AVVideoH264EntropyModeCABAC
            }
            return [
                AVVideoCodecKey: hevc ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
                AVVideoWidthKey: config.width,
                AVVideoHeightKey: config.height,
                AVVideoCompressionPropertiesKey: compression,
            ]
        }
        var hevc = Self.usesHEVC
        if hevc, !w.canApply(outputSettings: videoSettings(hevc: true), forMediaType: .video) { hevc = false }
        let vi = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings(hevc: hevc))
        vi.expectsMediaDataInRealTime = true
        vi.transform = config.transform
        guard w.canAdd(vi) else { throw WriterError.cannotAddInput("video") }
        w.add(vi)

        if config.audio {
            let settings: [String: Any] = config.audioSettings ?? [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 128_000,
            ]
            let ai = AVAssetWriterInput(mediaType: .audio, outputSettings: settings)
            ai.expectsMediaDataInRealTime = true
            guard w.canAdd(ai) else { throw WriterError.cannotAddInput("audio") }
            w.add(ai)
            audioInput = ai
        }
        writer = w
        videoInput = vi
        Log.writer.ui("writer", "AVAssetWriter fMP4 \(hevc ? "HEVC" : "H.264"): \(config.width)×\(config.height)@\(config.fps) \(config.videoBitrate / 1_000_000) Mb/s, segment \(config.segmentIntervalSec) s, audio \(config.audio)")
    }

    func append(_ sampleBuffer: CMSampleBuffer, type: AVMediaType) {
        guard let w = writer, !finished else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        if !sessionStarted {
            guard type == .video else { return } // anchor the session on video
            w.initialSegmentStartTime = pts
            guard w.startWriting() else {
                fail(w.error ?? WriterError.startFailed)
                return
            }
            w.startSession(atSourceTime: pts)
            sessionStarted = true
            Log.writer.ui("writer", "session bắt đầu tại pts \(String(format: "%.3f", pts.seconds)) s")
        }
        if w.status == .failed { fail(w.error ?? WriterError.failed); return }
        switch type {
        case .video:
            guard let vi = videoInput else { return }
            if vi.isReadyForMoreMediaData {
                if vi.append(sampleBuffer) { appendedVideoFrames += 1 } else if w.status == .failed { fail(w.error ?? WriterError.failed) }
            } else {
                droppedForBackpressure += 1
                if droppedForBackpressure % 60 == 1 { Log.writer.ui("writer", "encoder bận, bỏ frame (\(droppedForBackpressure))") }
            }
        case .audio:
            guard let ai = audioInput, ai.isReadyForMoreMediaData else { return }
            _ = ai.append(sampleBuffer)
        default:
            break
        }
    }

    func finish(_ completion: @escaping (Error?) -> Void) {
        guard let w = writer, !finished else { completion(nil); return }
        finished = true
        guard sessionStarted, w.status == .writing else {
            completion(w.status == .failed ? (w.error ?? WriterError.failed) : nil)
            return
        }
        videoInput?.markAsFinished()
        audioInput?.markAsFinished()
        // The last media segment is delivered to the delegate before this handler runs.
        w.finishWriting { [weak self] in
            guard let self else { return }
            self.ioQueue.async {
                Log.writer.ui("writer", "finishWriting: status \(w.status.rawValue), \(self.mediaSegmentCount) media segment, \(self.appendedVideoFrames) frame")
                completion(w.status == .failed ? (w.error ?? WriterError.failed) : nil)
            }
        }
    }

    private func fail(_ error: Error) {
        guard !finished else { return }
        finished = true
        Log.writer.ui("writer", "LỖI: \(error.localizedDescription)")
        delegate?.segmentWriter(self, didFail: error)
    }

    // MARK: AVAssetWriterDelegate

    func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData segmentData: Data, segmentType: AVAssetSegmentType, segmentReport: AVAssetSegmentReport?) {
        let seq: Int
        let kind: String
        switch segmentType {
        case .initialization: seq = 0; kind = "init"; nextSeq = 1
        case .separable: seq = nextSeq; nextSeq += 1; kind = "media"
        @unknown default: return
        }
        var durationMs = 0
        var ptsStart: Int64?
        var ptsEnd: Int64?
        if let v = segmentReport?.trackReports.first(where: { $0.mediaType == .video }) {
            durationMs = Int(v.duration.seconds * 1000)
            ptsStart = Int64(v.earliestPresentationTimeStamp.seconds * 1000)
            ptsEnd = ptsStart.map { $0 + Int64(durationMs) }
        }
        let url = outputDir.appendingPathComponent(seq == 0 ? "init.mp4" : String(format: "seg-%05d.m4s", seq))
        let data = segmentData
        ioQueue.async { [weak self] in
            guard let self else { return }
            do {
                try data.write(to: url, options: .atomic)
                if kind == "media" { self.mediaSegmentCount += 1 }
                let closed = ClosedSegment(seq: seq, kind: kind, fileURL: url, size: Int64(data.count), durationMs: durationMs, ptsStartMs: ptsStart, ptsEndMs: ptsEnd)
                Log.writer.ui("writer", "segment \(seq) (\(kind)) \(Fmt.bytes(Int64(data.count))) \(durationMs) ms")
                self.delegate?.segmentWriter(self, didClose: closed)
            } catch {
                self.fail(error)
            }
        }
    }

    enum WriterError: LocalizedError {
        case cannotAddInput(String), startFailed, failed
        var errorDescription: String? {
            switch self {
            case let .cannotAddInput(k): return String(localized: "Không thêm được input \(k) vào AVAssetWriter")
            case .startFailed: return String(localized: "AVAssetWriter không khởi động được")
            case .failed: return String(localized: "AVAssetWriter thất bại")
            }
        }
    }
}
