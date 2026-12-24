import Foundation
import Combine

/// "Khôi phục": download every finished file/recording of the signed-in account back onto this phone. Photos and
/// videos go to the Photos library; other files are saved into the app's Documents › Cloud Camera folder (visible
/// in the Files app). Items already restored on this phone (by server id, per user) are skipped. Foreground only.
@MainActor
final class RestoreService: ObservableObject {
    struct Progress { var done = 0; var total = 0; var running = false; var error: String? }

    @Published private(set) var progress = Progress()

    private let api: APIClient
    private let session: () -> String?
    private var task: Task<Void, Never>?
    private let downloadable: Set<String> = ["completed", "validating", "validated"]

    init(api: APIClient, session: @escaping () -> String?) { self.api = api; self.session = session }

    private func doneURL(_ user: String) -> URL {
        FileLayout.root.appendingPathComponent("restore-\(user).txt")
    }
    private func loadDone(_ user: String) -> Set<String> {
        guard let s = try? String(contentsOf: doneURL(user), encoding: .utf8) else { return [] }
        return Set(s.split(separator: "\n").map(String.init))
    }
    private func markDone(_ user: String, _ id: String) {
        let url = doneURL(user)
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(Data((id + "\n").utf8)); try? h.close() }
        else { try? (id + "\n").write(to: url, atomically: true, encoding: .utf8) }
    }

    func start() {
        guard task == nil, session() != nil else { return }
        task = Task { await run(); task = nil }
    }
    func cancel() { task?.cancel(); task = nil }

    private func run() async {
        guard let user = session() else { return }
        progress = Progress(running: true)
        let recs: [RecordingDTO]
        do { recs = try await api.recordings().recordings.filter { downloadable.contains($0.status) && ($0.fileSize ?? 0) > 0 } }
        catch { progress = Progress(error: error.localizedDescription); return }

        let done = loadDone(user)
        let todo = recs.filter { !done.contains($0.id) }
        progress = Progress(done: recs.count - todo.count, total: recs.count, running: true)

        let destDir = FileLayout.documentsDir.appendingPathComponent("Cloud Camera", isDirectory: true)
        try? FileManager.default.createDirectory(at: destDir, withIntermediateDirectories: true)

        for r in todo {
            if Task.isCancelled || session() != user { break }
            do {
                let file = try await api.download(recordingId: r.id, progress: { _ in })
                defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
                let mime = r.mimeType?.lowercased()
                let isMedia = mime == nil || mime!.hasPrefix("image/") || mime!.hasPrefix("video/")
                if isMedia {
                    try await SaveShareSection.addToPhotos(file, mimeType: r.mimeType)
                } else {
                    let name = r.originalName ?? file.lastPathComponent
                    let dst = destDir.appendingPathComponent(name)
                    try? FileManager.default.removeItem(at: dst)
                    try FileManager.default.copyItem(at: file, to: dst)
                }
                markDone(user, r.id)
            } catch is CancellationError { break }
            catch { /* skip this one; a later run retries it */ }
            progress.done += 1
        }
        progress.running = false
    }
}
