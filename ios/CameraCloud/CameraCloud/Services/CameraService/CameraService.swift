import AVFoundation
import UIKit
import Combine

enum CameraEvent {
    case interrupted(String)
    case interruptionEnded
    case runtimeError(String)
    case audioInterrupted
    case audioRouteChanged
    case thermal(ProcessInfo.ThermalState)
}

/// Owns the AVCaptureSession. Independent of UI and of the writer: it hands sample buffers to
/// `sampleSink` on the capture queue and reports what the hardware actually gave us.
final class CameraService: NSObject, ObservableObject {
    enum Position { case back, front }

    struct Selected: Equatable {
        var requested: FormatSelector.Rung
        var format: CameraFormatInfo
        var achievedFps: Int          // frame duration we managed to lock
        var deviceName: String
        var meetsRequest: Bool { requested.fps == achievedFps && requested.width == format.width && requested.height == format.height }
    }

    let session = AVCaptureSession()
    let captureQueue = DispatchQueue(label: "camera.capture", qos: .userInteractive)

    @Published private(set) var selected: Selected?
    @Published private(set) var formats: [CameraFormatInfo] = []
    @Published private(set) var measuredFps: Double = 0        // actual capture sample cadence (3)
    @Published private(set) var droppedFrames: Int = 0
    @Published private(set) var isRunning = false
    @Published private(set) var lastError: String?

    /// Set by RecordingService while recording. Called on `captureQueue`.
    var sampleSink: ((CMSampleBuffer, AVMediaType) -> Void)?
    var onEvent: ((CameraEvent) -> Void)?

    private(set) var position: Position = .back
    private var videoDevice: AVCaptureDevice?
    private var videoInput: AVCaptureDeviceInput?
    private var audioInput: AVCaptureDeviceInput?
    private let videoOutput = AVCaptureVideoDataOutput()
    private let audioOutput = AVCaptureAudioDataOutput()
    private var fpsWindowStart = CACurrentMediaTime()
    private var fpsWindowCount = 0
    private var observers: [NSObjectProtocol] = []

    override init() {
        super.init()
        let nc = NotificationCenter.default
        observers = [
            nc.addObserver(forName: .AVCaptureSessionWasInterrupted, object: session, queue: .main) { [weak self] n in
                let reason = (n.userInfo?[AVCaptureSessionInterruptionReasonKey] as? Int).flatMap { AVCaptureSession.InterruptionReason(rawValue: $0) }
                self?.onEvent?(.interrupted(Self.describe(reason)))
            },
            nc.addObserver(forName: .AVCaptureSessionInterruptionEnded, object: session, queue: .main) { [weak self] _ in self?.onEvent?(.interruptionEnded) },
            nc.addObserver(forName: .AVCaptureSessionRuntimeError, object: session, queue: .main) { [weak self] n in
                let err = n.userInfo?[AVCaptureSessionErrorKey] as? AVError
                self?.lastError = err?.localizedDescription
                self?.onEvent?(.runtimeError(err?.localizedDescription ?? "runtime error"))
            },
            nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
                if let t = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, t == AVAudioSession.InterruptionType.began.rawValue { self?.onEvent?(.audioInterrupted) }
            },
            nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.onEvent?(.audioRouteChanged) },
            nc.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.onEvent?(.thermal(ProcessInfo.processInfo.thermalState)) },
        ]
    }

    deinit { observers.forEach(NotificationCenter.default.removeObserver) }

    private static func describe(_ r: AVCaptureSession.InterruptionReason?) -> String {
        switch r {
        case .videoDeviceNotAvailableInBackground: return String(localized: "app ra nền")
        case .audioDeviceInUseByAnotherClient: return String(localized: "micro đang bị ứng dụng khác dùng (cuộc gọi?)")
        case .videoDeviceInUseByAnotherClient: return String(localized: "camera đang bị ứng dụng khác dùng")
        case .videoDeviceNotAvailableWithMultipleForegroundApps: return String(localized: "nhiều app foreground")
        case .videoDeviceNotAvailableDueToSystemPressure: return String(localized: "hệ thống quá tải/nóng")
        default: return String(localized: "không rõ")
        }
    }

    // MARK: permissions

    static func requestPermissions(audio: Bool) async -> (camera: Bool, mic: Bool) {
        let cam = await AVCaptureDevice.requestAccess(for: .video)
        let mic = audio ? await AVCaptureDevice.requestAccess(for: .audio) : true
        return (cam, mic)
    }

    // MARK: configuration

    /// Configure (or reconfigure) the session. Safe to call again with a different preset/position.
    func configure(preset: QualityPreset, position: Position, audio: Bool) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            captureQueue.async {
                do { try self.configureSync(preset: preset, position: position, audio: audio); cont.resume() }
                catch { cont.resume(throwing: error) }
            }
        }
    }

    private func configureSync(preset: QualityPreset, position: Position, audio: Bool) throws {
        self.position = position
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .inputPriority
        session.automaticallyConfiguresApplicationAudioSession = false
        session.automaticallyConfiguresCaptureDeviceForWideColor = false

        for i in session.inputs { session.removeInput(i) }
        for o in session.outputs { session.removeOutput(o) }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position == .back ? .back : .front) else {
            throw CameraError.noDevice
        }
        videoDevice = device
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else { throw CameraError.cannotAddInput }
        session.addInput(input)
        videoInput = input

        let infos = device.formats.enumerated().map { CameraFormatInfo.describe($0.element, index: $0.offset) }
        DispatchQueue.main.async { self.formats = infos }
        guard let selection = FormatSelector.select(from: infos, preset: preset) else { throw CameraError.noFormat }
        let (chosen, rung) = selection
        let format = device.formats[chosen.index]

        try device.lockForConfiguration()
        defer { device.unlockForConfiguration() }
        device.activeFormat = format
        var achieved = rung.fps
        let range = format.videoSupportedFrameRateRanges.first { $0.maxFrameRate >= Double(rung.fps) }
        if range != nil {
            let dur = CMTime(value: 1, timescale: CMTimeScale(rung.fps))
            device.activeVideoMinFrameDuration = dur
            device.activeVideoMaxFrameDuration = dur
        } else {
            achieved = Int(format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 30)
        }
        if device.automaticallyAdjustsVideoHDREnabled { device.automaticallyAdjustsVideoHDREnabled = false }
        if format.isVideoHDRSupported, device.isVideoHDREnabled { device.isVideoHDREnabled = false }
        if format.supportedColorSpaces.contains(.sRGB) { device.activeColorSpace = .sRGB }
        if device.isSmoothAutoFocusSupported { device.isSmoothAutoFocusEnabled = true }

        videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.setSampleBufferDelegate(self, queue: captureQueue)
        guard session.canAddOutput(videoOutput) else { throw CameraError.cannotAddOutput }
        session.addOutput(videoOutput)
        // Keep sensor-native (landscape) buffers; rotation is written as metadata by the writer (no per-frame cost).
        if let c = videoOutput.connection(with: .video) {
            if c.isVideoOrientationSupported { c.videoOrientation = .landscapeRight }
            // Record what the lens sees (like the system Camera app); the preview layer still mirrors the selfie view.
            if c.isVideoMirroringSupported { c.automaticallyAdjustsVideoMirroring = false; c.isVideoMirrored = false }
            if c.isVideoStabilizationSupported { c.preferredVideoStabilizationMode = .standard }
        }

        if audio {
            try configureAudioSession()
            if let mic = AVCaptureDevice.default(for: .audio) {
                let ai = try AVCaptureDeviceInput(device: mic)
                if session.canAddInput(ai) { session.addInput(ai); audioInput = ai }
                audioOutput.setSampleBufferDelegate(self, queue: captureQueue)
                if session.canAddOutput(audioOutput) { session.addOutput(audioOutput) }
            }
        } else {
            audioInput = nil
        }

        let sel = Selected(requested: rung, format: chosen, achievedFps: achieved, deviceName: device.localizedName)
        DispatchQueue.main.async { self.selected = sel; self.lastError = nil }
        Log.camera.ui("camera", "chọn \(chosen.description) → khoá \(achieved) fps (yêu cầu \(rung.width)×\(rung.height)@\(rung.fps)) trên \(device.localizedName)")
    }

    private func configureAudioSession() throws {
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.playAndRecord, mode: .videoRecording, options: [.defaultToSpeaker, .allowBluetooth])
        try s.setActive(true)
    }

    /// Audio settings the writer should use for this output (matches the live format).
    func recommendedAudioSettings() -> [String: Any]? {
        audioOutput.recommendedAudioSettingsForAssetWriter(writingTo: .mp4)
    }

    func start() {
        captureQueue.async {
            if !self.session.isRunning { self.session.startRunning() }
            DispatchQueue.main.async { self.isRunning = self.session.isRunning }
        }
    }

    func stop() {
        captureQueue.async {
            if self.session.isRunning { self.session.stopRunning() }
            DispatchQueue.main.async { self.isRunning = false }
        }
    }

    func resetCounters() {
        captureQueue.async { self.fpsWindowCount = 0; self.fpsWindowStart = CACurrentMediaTime(); DispatchQueue.main.async { self.droppedFrames = 0 } }
    }

    enum CameraError: LocalizedError {
        case noDevice, cannotAddInput, cannotAddOutput, noFormat
        var errorDescription: String? {
            switch self {
            case .noDevice: return String(localized: "Không tìm thấy camera")
            case .cannotAddInput: return String(localized: "Không thêm được input camera")
            case .cannotAddOutput: return String(localized: "Không thêm được output")
            case .noFormat: return String(localized: "Camera không có format phù hợp (1080p/720p)")
            }
        }
    }
}

extension CameraService: AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if output === videoOutput {
            fpsWindowCount += 1
            let now = CACurrentMediaTime()
            let dt = now - fpsWindowStart
            if dt >= 1.0 {
                let fps = Double(fpsWindowCount) / dt
                fpsWindowCount = 0; fpsWindowStart = now
                DispatchQueue.main.async { self.measuredFps = fps }
            }
            sampleSink?(sampleBuffer, .video)
        } else if output === audioOutput {
            sampleSink?(sampleBuffer, .audio)
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didDrop sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if output === videoOutput { DispatchQueue.main.async { self.droppedFrames += 1 } }
    }
}
