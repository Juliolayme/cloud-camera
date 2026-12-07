import XCTest
@testable import CameraCloud

final class FileChunkPlanTests: XCTestCase {
    let mb = 16 * 1024 * 1024

    func testChunkCount() {
        XCTAssertEqual(FileChunkPlan.chunkCount(total: 0, chunkSize: mb), 0)
        XCTAssertEqual(FileChunkPlan.chunkCount(total: 1, chunkSize: mb), 1)
        XCTAssertEqual(FileChunkPlan.chunkCount(total: Int64(mb), chunkSize: mb), 1)
        XCTAssertEqual(FileChunkPlan.chunkCount(total: Int64(mb) + 1, chunkSize: mb), 2)
        XCTAssertEqual(FileChunkPlan.chunkCount(total: 3 * 1024 * 1024 * 1024, chunkSize: mb), 192)
    }

    func testWalkCoversEveryByteOnce() {
        let total = Int64(mb) * 3 + 12345
        var produced: Int64 = 0
        var seqs: [Int] = []
        while let c = FileChunkPlan.next(produced: produced, total: total, chunkSize: mb) {
            XCTAssertEqual(c.offset, produced)
            seqs.append(c.seq)
            produced = c.offset + Int64(c.length)
        }
        XCTAssertEqual(produced, total)
        XCTAssertEqual(seqs, [1, 2, 3, 4])
        XCTAssertEqual(FileChunkPlan.next(produced: Int64(mb) * 3, total: total, chunkSize: mb)?.length, 12345)
        XCTAssertNil(FileChunkPlan.next(produced: total, total: total, chunkSize: mb))
        XCTAssertNil(FileChunkPlan.next(produced: 0, total: 10, chunkSize: 0))
    }

    private func file(state: LocalRecordingState, total: Int64? = 100, server: Int64? = 100, deleted: Bool = false, asset: String? = "A") -> LocalRecording {
        LocalRecording(localId: "x", serverId: "s", state: state, createdAt: Date(), width: 0, height: 0, requestedFps: 0, bitrate: 0,
                       segmentIntervalSec: 0, segmentCount: 1, durationMs: 0, finishedAt: nil, error: nil, serverStatus: nil,
                       validationStatus: nil, fileSize: server, kind: .file, fileName: "IMG.MOV", contentType: "video/quicktime",
                       assetId: asset, totalBytes: total, assetDeleted: deleted)
    }

    func testDeleteOnlyWhenServerSizeMatches() {
        XCTAssertTrue(FileChunkPlan.canDeleteOriginal(file(state: .completed)))
        XCTAssertFalse(FileChunkPlan.canDeleteOriginal(file(state: .finishing)), "server has not joined it yet")
        XCTAssertFalse(FileChunkPlan.canDeleteOriginal(file(state: .completed, server: 99)), "size mismatch")
        XCTAssertFalse(FileChunkPlan.canDeleteOriginal(file(state: .completed, server: nil)))
        XCTAssertFalse(FileChunkPlan.canDeleteOriginal(file(state: .completed, deleted: true)))
        XCTAssertFalse(FileChunkPlan.canDeleteOriginal(file(state: .completed, asset: nil)))
    }

    func testStorageQuotaShowsWholeGigabytes() {
        XCTAssertEqual(Fmt.storageBytes(5 * 1024 * 1024 * 1024).replacingOccurrences(of: "\u{00A0}", with: " "), "5 GB")
    }

    func testEta() {
        XCTAssertNil(FileUploadService.eta(remainingBytes: 10, mbps: 0))
        XCTAssertEqual(FileUploadService.eta(remainingBytes: 0, mbps: 0), 0)
        XCTAssertEqual(FileUploadService.eta(remainingBytes: 1_000_000, mbps: 8)!, 1, accuracy: 0.001)
    }

    func testStoreRoundTripsFileFields() {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("f-\(UUID().uuidString).sqlite")
        defer { try? FileManager.default.removeItem(at: url) }
        let store = RecordingStore(url: url)
        var r = file(state: .recording)
        r.producedBytes = 64; r.chunkSize = 32
        store.insert(r)
        let got = store.recording("x")!
        XCTAssertEqual(got.kind, .file)
        XCTAssertEqual(got.fileName, "IMG.MOV")
        XCTAssertEqual(got.assetId, "A")
        XCTAssertEqual(got.totalBytes, 100)
        XCTAssertEqual(got.producedBytes, 64)
        XCTAssertEqual(got.chunkSize, 32)
        XCTAssertFalse(got.assetDeleted)
    }
}
