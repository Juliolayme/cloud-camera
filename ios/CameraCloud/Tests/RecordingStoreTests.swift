import XCTest
@testable import CameraCloud

final class RecordingStoreTests: XCTestCase {
    private var url: URL!
    private var store: RecordingStore!

    override func setUp() {
        url = FileManager.default.temporaryDirectory.appendingPathComponent("test-\(UUID().uuidString).sqlite")
        store = RecordingStore(url: url)
        store.setOwner("user-a")
    }

    override func tearDown() {
        store.setOwner(nil)
        store = nil
        try? FileManager.default.removeItem(at: url)
    }

    private func rec(_ id: String, state: LocalRecordingState = .recording, createdAt: Date = Date()) -> LocalRecording {
        LocalRecording(localId: id, serverId: "srv-\(id)", state: state, createdAt: createdAt, width: 1920, height: 1080, requestedFps: 60,
                       bitrate: 12_000_000, segmentIntervalSec: 20, segmentCount: nil, durationMs: 0, finishedAt: nil, error: nil,
                       serverStatus: nil, validationStatus: nil, fileSize: nil)
    }

    private func seg(_ r: String, _ seq: Int, state: SegmentState, size: Int64 = 1000, taskId: Int? = nil) -> LocalSegment {
        LocalSegment(recordingLocalId: r, seq: seq, kind: seq == 0 ? "init" : "media", fileURL: URL(fileURLWithPath: "/tmp/\(r)/\(seq)"), size: size,
                     durationMs: 20_000, ptsStartMs: nil, ptsEndMs: nil, state: state, attempts: 0, taskId: taskId, uploadURL: nil, uploadMethod: nil,
                     uploadHeaders: ["Content-Type": "video/mp4"], uploadExpiresAt: nil, etag: nil, lastError: nil, updatedAt: Date())
    }

    func testRoundTripRecording() {
        var r = rec("a")
        store.insert(r)
        XCTAssertEqual(store.recording("a")?.state, .recording)
        r.state = .uploading; r.segmentCount = 3; r.durationMs = 61_000
        store.update(r)
        let got = store.recording("a")!
        XCTAssertEqual(got.state, .uploading)
        XCTAssertEqual(got.segmentCount, 3)
        XCTAssertEqual(got.durationMs, 61_000)
    }

    func testPendingOrderAndFilters() {
        store.insert(rec("old", createdAt: Date(timeIntervalSince1970: 1)))
        store.insert(rec("new", createdAt: Date(timeIntervalSince1970: 2)))
        store.insert(rec("dead", state: .aborted, createdAt: Date(timeIntervalSince1970: 0)))
        store.upsert(seg("new", 0, state: .closed))
        store.upsert(seg("new", 1, state: .queued))
        store.upsert(seg("old", 2, state: .uploaded))
        store.upsert(seg("old", 1, state: .verified))     // done: excluded
        store.upsert(seg("old", 0, state: .deletedLocal)) // done: excluded
        store.upsert(seg("dead", 1, state: .closed))      // aborted recording: excluded
        let pending = store.pendingSegments().map { "\($0.recordingLocalId)#\($0.seq)" }
        XCTAssertEqual(pending, ["old#2", "new#0", "new#1"])
        XCTAssertEqual(store.pendingCount(), 4)            // counts the aborted one too (bytes on disk)
        XCTAssertEqual(store.pendingBytes(), 4000)
    }

    func testUpsertReplacesAndTaskLookup() {
        store.insert(rec("a"))
        store.upsert(seg("a", 1, state: .queued))
        store.upsert(seg("a", 1, state: .uploading, taskId: 42))
        XCTAssertEqual(store.segments(of: "a").count, 1)
        XCTAssertEqual(store.segment(taskId: 42)?.seq, 1)
        XCTAssertEqual(store.segment("a", seq: 1)?.uploadHeaders["Content-Type"], "video/mp4")
        store.upsert(seg("a", 1, state: .uploaded, taskId: 42))
        XCTAssertNil(store.segment(taskId: 42), "only uploading segments resolve by task id")
    }

    func testUpdatingRecordingKeepsItsSegments() {
        var r = rec("a")
        store.insert(r)
        store.upsert(seg("a", 0, state: .closed))
        store.upsert(seg("a", 1, state: .queued))
        r.state = .uploading; r.durationMs = 40_000
        store.update(r)
        XCTAssertEqual(store.segments(of: "a").map(\.seq), [0, 1], "updating a recording must not cascade-delete its segments")
        XCTAssertEqual(store.recording("a")?.state, .uploading)
    }

    func testDeleteSegmentsClearsPendingCounters() {
        store.insert(rec("a", state: .aborted))
        store.upsert(seg("a", 1, state: .queued))
        store.upsert(seg("a", 2, state: .queued))
        XCTAssertEqual(store.pendingCount(), 2)
        store.deleteSegments(of: "a")
        XCTAssertEqual(store.pendingCount(), 0)
        XCTAssertEqual(store.pendingBytes(), 0)
        XCTAssertNotNil(store.recording("a"), "the recording row (history) stays")
    }

    /// Found on device: after signing in as B, A's local recordings and file uploads were listed (and
    /// A's pending segments would have been sent with B's token).
    func testAccountsOnOnePhoneOnlySeeTheirOwnData() {
        store.insert(rec("a1"))
        store.upsert(seg("a1", 1, state: .queued))
        XCTAssertEqual(store.ownedRecordings().map(\.localId), ["a1"])
        XCTAssertEqual(store.pendingCount(), 1)

        store.setOwner("user-b")
        XCTAssertTrue(store.ownedRecordings().isEmpty, "B must not see A's recordings")
        XCTAssertTrue(store.pendingSegments().isEmpty, "B must not upload A's segments")
        XCTAssertEqual(store.pendingCount(), 0)
        XCTAssertEqual(store.pendingBytes(), 0)
        store.insert(rec("b1"))
        // Updating A's row while B is signed in (e.g. a background upload callback) keeps A as the owner.
        var a = store.recording("a1")!; a.state = .uploading; store.update(a)
        XCTAssertEqual(store.ownedRecordings().map(\.localId), ["b1"])

        store.setOwner("user-a")
        XCTAssertEqual(store.ownedRecordings().map(\.localId), ["a1"])
        XCTAssertEqual(store.recording("a1")?.ownerId, "user-a")

        store.setOwner(nil)
        XCTAssertTrue(store.ownedRecordings().isEmpty, "signed out: nothing shown")
        XCTAssertTrue(store.pendingSegments().isEmpty)
    }

    func testLegacyRowsAreHiddenUntilAdopted() {
        store.setOwner(nil)
        store.insert(rec("old"))                    // a build ≤ 6 row: no owner
        store.setOwner("user-a")
        XCTAssertTrue(store.ownedRecordings().isEmpty)
        XCTAssertEqual(store.unownedRecordings().map(\.localId), ["old"])
        store.adopt(recording: "old", owner: "user-a")
        XCTAssertEqual(store.ownedRecordings().map(\.localId), ["old"])
        store.adopt(recording: "old", owner: "user-b")   // never re-assigned once owned
        XCTAssertEqual(store.recording("old")?.ownerId, "user-a")
    }

    func testCascadeDelete() {
        store.insert(rec("a"))
        store.upsert(seg("a", 0, state: .closed))
        store.delete(recording: "a")
        XCTAssertTrue(store.segments(of: "a").isEmpty)
    }

    func testSegmentStateFlags() {
        XCTAssertTrue(SegmentState.closed.isPending)
        XCTAssertTrue(SegmentState.failed.isPending)
        XCTAssertFalse(SegmentState.verified.isPending)
        XCTAssertTrue(SegmentState.deletedLocal.isDone)
    }
}
