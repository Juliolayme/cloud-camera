import SwiftUI
import Photos
import UIKit

/// "Lưu về Ảnh" / "Chia sẻ…" for a finished recording or uploaded file: downloads it from the server
/// (with progress), then adds it to the photo library or opens the share sheet. Temporary copies are removed.
@MainActor
struct SaveShareSection: View {
    @EnvironmentObject private var app: AppState
    let recordingId: String
    /// Server MIME type when known ("video/mp4", "image/heic"…); decides whether Photos can take it.
    let mimeType: String?
    let sizeBytes: Int64?

    @State private var phase: Phase = .idle
    @State private var progress = 0.0
    @State private var message: String?
    @State private var messageIsError = false
    @State private var shareFile: ShareFile?
    @State private var task: Task<Void, Never>?

    enum Phase: Equatable { case idle, saving, sharing }

    private var canSaveToPhotos: Bool {
        guard let m = mimeType?.lowercased() else { return true }   // recordings are always video
        return m.hasPrefix("video/") || m.hasPrefix("image/")
    }

    var body: some View {
        Section {
            if canSaveToPhotos {
                Button { start(.saving) } label: {
                    Label("Lưu về Ảnh", systemImage: "square.and.arrow.down")
                }
                .disabled(phase != .idle)
            }
            Button { start(.sharing) } label: {
                Label("Chia sẻ…", systemImage: "square.and.arrow.up")
            }
            .disabled(phase != .idle)
            if phase != .idle {
                VStack(alignment: .leading, spacing: 4) {
                    ProgressView(value: progress)
                    HStack {
                        Text(phase == .saving ? "Đang tải về để lưu… \(Int(progress * 100))%" : "Đang tải về… \(Int(progress * 100))%")
                        Spacer()
                        Button("Huỷ", role: .cancel) { task?.cancel() }
                    }
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            if let message {
                Text(message).font(.footnote).foregroundStyle(messageIsError ? .red : .green)
            }
        } header: { Text("Lấy về máy") } footer: {
            if let sizeBytes, sizeBytes > 0 { Text("Cần khoảng \(Fmt.bytes(sizeBytes)) trống trên iPhone.") }
        }
        .sheet(item: $shareFile) { f in
            ActivityView(items: [f.url]).ignoresSafeArea()
                .onDisappear { Self.cleanup(f.url) }
        }
        .onDisappear { task?.cancel() }
    }

    private func start(_ p: Phase) {
        message = nil
        if let sizeBytes, sizeBytes > 0, DiskSpace.available() < sizeBytes + 200 * 1024 * 1024 {
            show(String(localized: "Không đủ dung lượng trống trên iPhone (cần khoảng \(Fmt.bytes(sizeBytes)))."), error: true)
            return
        }
        phase = p
        progress = 0
        task = Task {
            defer { phase = .idle; task = nil }
            if p == .saving {
                let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
                guard status == .authorized || status == .limited else {
                    show(String(localized: "App chưa được phép thêm vào Ảnh. Mở Cài đặt › Camera Cloud › Ảnh."), error: true)
                    return
                }
            }
            let file: URL
            do {
                file = try await app.api.download(recordingId: recordingId) { value in
                    Task { @MainActor in progress = value }
                }
            } catch {
                if Task.isCancelled || (error as? APIError).map(Self.isCancel) == true { show(String(localized: "Đã huỷ tải về."), error: false); return }
                show(String(localized: "Tải về lỗi: \(error.localizedDescription)"), error: true)
                return
            }
            if Task.isCancelled { Self.cleanup(file); return }
            if p == .sharing { shareFile = ShareFile(url: file); return }
            do {
                try await Self.addToPhotos(file, mimeType: mimeType)
                show(String(localized: "Đã lưu vào app Ảnh ✓"), error: false)
            } catch {
                show(String(localized: "Không lưu được vào Ảnh: \(error.localizedDescription)"), error: true)
            }
            Self.cleanup(file)
        }
    }

    private func show(_ text: String, error: Bool) { message = text; messageIsError = error }

    private static func isCancel(_ e: APIError) -> Bool {
        if case let .network(inner) = e { return (inner as? URLError)?.code == .cancelled }
        return false
    }

    nonisolated static func addToPhotos(_ file: URL, mimeType: String?) async throws {
        let isImage = mimeType?.lowercased().hasPrefix("image/") == true
        try await PHPhotoLibrary.shared().performChanges {
            let req = PHAssetCreationRequest.forAsset()
            let opts = PHAssetResourceCreationOptions()
            opts.originalFilename = file.lastPathComponent
            req.addResource(with: isImage ? .photo : .video, fileURL: file, options: opts)
        }
    }

    nonisolated static func cleanup(_ file: URL) {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
}

struct ShareFile: Identifiable { let url: URL; var id: String { url.absoluteString } }

/// UIKit share sheet (AirDrop, Files, Messages…).
struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
