import XCTest
@testable import CameraCloud

final class APIModelsTests: XCTestCase {
    func testRegisterSegmentResponseWithUploadTarget() throws {
        let json = """
        {"segment":{"seq":1,"kind":"media","status":"expected","declaredSize":2500000},
         "upload":{"url":"https://bucket.example/recordings/u/2026/12/r/seg-00001.m4s?X-Amz-Signature=abc","method":"PUT",
                   "headers":{"Content-Type":"video/iso.segment"},"expiresAt":"2026-12-03T10:00:00.000Z"}}
        """
        let r = try JSONDecoder().decode(RegisterSegmentResponse.self, from: Data(json.utf8))
        XCTAssertEqual(r.segment.seq, 1)
        XCTAssertEqual(r.upload?.method, "PUT")
        XCTAssertEqual(r.upload?.headers["Content-Type"], "video/iso.segment")
        XCTAssertNotNil(Fmt.parseISO(r.upload?.expiresAt))
        XCTAssertNil(r.alreadyVerified)
    }

    func testAlreadyVerifiedShortForm() throws {
        let json = #"{"segment":{"seq":0,"kind":"init","status":"verified","size":812,"etag":"\"x\""},"alreadyVerified":true}"#
        let r = try JSONDecoder().decode(RegisterSegmentResponse.self, from: Data(json.utf8))
        XCTAssertEqual(r.alreadyVerified, true)
        XCTAssertNil(r.upload)
    }

    func testRecordingDtoToleratesMissingOptionalFields() throws {
        let json = #"{"id":"abc","status":"recording","createdAt":"2026-12-03T09:00:00Z"}"#
        let r = try JSONDecoder().decode(RecordingDTO.self, from: Data(json.utf8))
        XCTAssertEqual(r.status, "recording")
        XCTAssertNil(r.validationReport)
    }

    func testLiveStatsEncodesAllKeys() throws {
        let s = LiveStatsDTO(elapsedMs: 1000, measuredFps: 59.9, droppedFrames: 0, pendingBytes: 10, pendingSegments: 1, uploadedBytes: 5,
                             uploadMbps: 8.2, batteryLevel: 0.5, lowPowerMode: false, thermalState: "nominal", freeDiskBytes: 100, network: "wifi", lastSegmentSeq: 3)
        let obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(s)) as! [String: Any]
        XCTAssertEqual(obj["elapsedMs"] as? Int, 1000)
        XCTAssertEqual(obj["network"] as? String, "wifi")
        XCTAssertEqual(obj["lastSegmentSeq"] as? Int, 3)
    }

    func testRedactedURLDropsQuery() {
        let u = URL(string: "https://bucket.example/k/seg-00001.m4s?X-Amz-Signature=secret&X-Amz-Credential=c")!
        XCTAssertEqual(redactedURL(u), "https://bucket.example/k/seg-00001.m4s")
    }

    func testSameOriginDetectionForBearer() {
        let base = URL(string: "https://cloud-camera.duckdns.org")!
        let same = URL(string: "/api/v1/recordings/r/segments/1/blob", relativeTo: base)!.absoluteURL
        let s3 = URL(string: "https://bucket.us-east-1.amazonaws.com/x?sig=1")!
        XCTAssertEqual(same.host, base.host)
        XCTAssertNotEqual(s3.host, base.host)
    }
}
