import SwiftUI
import PhotosUI
import Photos

/// "Tải lên": pick existing photos/videos, upload them in chunks, then free space by deleting the originals.
@MainActor
struct UploadView: View {
    @ObservedObject private var files: FileUploadService
    @ObservedObject private var uploads: UploadService
    @State private var picked: [PhotosPickerItem] = []
    @State private var adding = false
    @State private var confirmDelete = false
    @State private var fetching: LocalRecording?

    init() {
        let a = AppState.shared
        _files = ObservedObject(wrappedValue: a.files)
        _uploads = ObservedObject(wrappedValue: a.uploadService)
    }

    var body: some View {
        NavigationStack {
            List {
                if files.isWorking { keepAwakeBanner }
                pickerSection
                if !files.deletable.isEmpty { freeSpaceSection }
                if let e = files.lastError {
                    Section { Text(e).font(.footnote).foregroundStyle(.red) }
                }
                Section("Tệp (\(files.visibleItems.count))") {
                    if files.visibleItems.isEmpty { Text("Chưa có tệp nào").foregroundStyle(.secondary) }
                    ForEach(files.visibleItems) { r in
                        FileRow(rec: r, progress: files.progress(r), remaining: files.remainingBytes(r),
                                mbps: uploads.uploadMbps, failedChunks: files.hasFailedChunks(r))
                            .contentShape(Rectangle())
                            .onTapGesture { if r.state == .completed, r.serverId != nil { fetching = r } }
                            .swipeActions {
                                if [.creating, .recording, .uploading, .failed].contains(r.state) {
                                    Button("Huỷ", role: .destructive) { Task { await files.cancel(r) } }
                                }
                                if files.hasFailedChunks(r) {
                                    Button("Thử lại") { files.retry(r) }.tint(.blue)
                                }
                            }
                    }
                }
            }
            .navigationTitle("Tải lên")
            .sheet(item: $fetching) { r in
                NavigationStack {
                    Form {
                        Section { Text(r.fileName ?? String(localized: "Tệp")).font(.subheadline) }
                        if let id = r.serverId {
                            SaveShareSection(recordingId: id, mimeType: r.contentType, sizeBytes: r.totalBytes)
                        }
                    }
                    .navigationTitle("Lấy về máy").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Xong") { fetching = nil } } }
                }
                .presentationDetents([.medium, .large])
            }
            .onChange(of: picked) { items in
                let ids = items.compactMap(\.itemIdentifier)
                guard !ids.isEmpty else { return }
                picked = []
                adding = true
                Task { await files.add(assetIds: ids); adding = false }
            }
            .task {
                files.refresh()
                if files.authorization == .notDetermined { await files.requestAccess() }
            }
        }
    }

    // MARK: sections

    private var keepAwakeBanner: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label("Giữ màn hình sáng, không thoát app", systemImage: "exclamationmark.triangle.fill")
                    .font(.headline).foregroundStyle(.orange)
                Text("App đang đọc và gửi từng phần của tệp gốc; việc này dừng lại nếu bạn khoá máy hoặc chuyển sang app khác. App đã tự giữ màn hình không tắt.")
                    .font(.footnote)
                HStack {
                    Text("Còn \(Fmt.bytes(files.totalRemainingBytes))")
                    Spacer()
                    Text(etaText(files.totalRemainingBytes, uploads.uploadMbps))
                }
                .font(.subheadline.monospacedDigit().weight(.semibold))
                Text("Tốc độ \(Fmt.mbps(uploads.uploadMbps * 1_000_000)) · \(uploads.network)")
                    .font(.caption).foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
        }
    }

    @ViewBuilder private var pickerSection: some View {
        Section {
            switch files.authorization {
            case .authorized, .limited:
                PhotosPicker(selection: $picked, maxSelectionCount: 50, matching: .any(of: [.videos, .images]),
                             preferredItemEncoding: .current, photoLibrary: .shared()) {
                    HStack(spacing: 14) {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 34))
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(.white, Color.accentColor)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Chọn ảnh / video để tải lên").font(.headline)
                            Text("Từ Thư viện Ảnh trên iPhone").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if adding { ProgressView() } else { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
                    }
                    .padding(.vertical, 6)
                }
                if files.authorization == .limited {
                    Text("Bạn chỉ cho phép một số ảnh. Mục ngoài danh sách đó sẽ không đọc được — chọn \"Toàn bộ ảnh\" trong Cài đặt.")
                        .font(.caption).foregroundStyle(.orange)
                }
            case .notDetermined:
                Button("Cho phép truy cập Ảnh") { Task { await files.requestAccess() } }
            default:
                Text("App chưa được truy cập Ảnh. Mở Cài đặt › Camera Cloud › Ảnh › Toàn bộ ảnh.").font(.footnote)
                Button("Mở Cài đặt") {
                    if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
                }
            }
        }
    }

    private var freeSpaceSection: some View {
        Section {
            Button(role: .destructive) { confirmDelete = true } label: {
                Label("Xoá \(files.deletable.count) mục đã tải lên khỏi iPhone · giải phóng \(Fmt.bytes(files.deletableBytes))", systemImage: "trash")
            }
            .confirmationDialog("Xoá khỏi iPhone?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Xoá \(files.deletable.count) mục", role: .destructive) {
                    Task { await files.deleteFromLibrary(files.deletable) }
                }
            } message: {
                Text("Máy chủ đã nhận đủ các tệp này. Chúng sẽ vào \"Đã xoá gần đây\" trong app Ảnh (30 ngày) — xoá ở đó để lấy lại dung lượng ngay.")
            }
        }
    }
}

/// "còn ~3 phút" style ETA from bytes left and the sustained upload rate.
func etaText(_ remaining: Int64, _ mbps: Double) -> String {
    guard let s = FileUploadService.eta(remainingBytes: remaining, mbps: mbps) else { return String(localized: "đang tính thời gian…") }
    if s < 1 { return String(localized: "sắp xong") }
    if s < 60 { return String(localized: "còn ~\(Int(s.rounded())) giây") }
    if s < 3600 { return String(localized: "còn ~\(Int((s / 60).rounded(.up))) phút") }
    let h = Int(s / 3600), m = Int((s.truncatingRemainder(dividingBy: 3600) / 60).rounded(.up))
    return String(localized: "còn ~\(h) giờ \(m) phút")
}

private struct FileRow: View {
    let rec: LocalRecording
    let progress: Double
    let remaining: Int64
    let mbps: Double
    let failedChunks: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(rec.fileName ?? String(localized: "Tệp")).font(.subheadline).lineLimit(1).truncationMode(.middle)
                Spacer()
                Text(status).font(.caption).foregroundStyle(color)
            }
            Text("\(Fmt.bytes(rec.totalBytes ?? 0)) · \(Fmt.dateTime.string(from: rec.createdAt))")
                .font(.caption).foregroundStyle(.secondary)
            if [.creating, .recording, .uploading].contains(rec.state) {
                ProgressView(value: progress)
                HStack {
                    Text("\(Int(progress * 100))%")
                    Spacer()
                    Text(etaText(remaining, mbps))
                }
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            if rec.state == .completed, rec.serverId != nil {
                Label("Chạm để lưu về Ảnh hoặc chia sẻ", systemImage: "square.and.arrow.down").font(.caption).foregroundStyle(.tint)
            }
            if failedChunks { Text("Có phần tải lên lỗi — vuốt trái › Thử lại").font(.caption).foregroundStyle(.red) }
            if let e = rec.error, rec.state == .failed { Text(e).font(.caption).foregroundStyle(.red) }
        }
    }

    private var status: String {
        switch rec.state {
        case .creating: return String(localized: "Đang chuẩn bị")
        case .recording: return String(localized: "Đang chia & gửi")
        case .uploading: return String(localized: "Đang gửi phần cuối")
        case .finishing: return String(localized: "Máy chủ đang ghép")
        case .completed: return rec.assetDeleted ? String(localized: "Đã tải lên · đã xoá khỏi máy") : String(localized: "Đã tải lên ✓")
        case .failed: return String(localized: "Lỗi")
        case .aborted: return String(localized: "Đã huỷ")
        default: return rec.state.label
        }
    }

    private var color: Color {
        switch rec.state {
        case .completed: return .green
        case .failed, .aborted: return .red
        default: return .blue
        }
    }
}
