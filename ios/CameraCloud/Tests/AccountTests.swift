import XCTest
@testable import CameraCloud

/// Public sign-up / quota / account deletion pieces that do not need a server.
final class AccountTests: XCTestCase {
    func testMeResponseWithQuota() throws {
        let json = """
        {"user":{"id":"u1","username":"an","role":"user"},"device":null,
         "storage":{"usedBytes":1073741824,"quotaBytes":5368709120},
         "settings":{"segmentIntervalSec":20,"qualityModes":{},"storageBackend":"local"}}
        """
        let r = try JSONDecoder().decode(MeResponse.self, from: Data(json.utf8))
        XCTAssertEqual(r.storage?.usedBytes, 1_073_741_824)
        XCTAssertEqual(r.storage?.quotaBytes, 5_368_709_120)
    }

    func testMeResponseUnlimitedAndOlderServer() throws {
        let unlimited = #"{"user":{"id":"u","username":"a","role":"admin"},"storage":{"usedBytes":5,"quotaBytes":null},"settings":{"segmentIntervalSec":20,"qualityModes":{},"storageBackend":"local"}}"#
        XCTAssertNil(try JSONDecoder().decode(MeResponse.self, from: Data(unlimited.utf8)).storage?.quotaBytes)
        let old = #"{"user":{"id":"u","username":"a","role":"user"},"settings":{"segmentIntervalSec":20,"qualityModes":{},"storageBackend":"local"}}"#
        XCTAssertNil(try JSONDecoder().decode(MeResponse.self, from: Data(old.utf8)).storage)
    }

    func testDeleteAccountResponseDecodesAsOK() throws {
        XCTAssertNoThrow(try JSONDecoder().decode(OKResponse.self, from: Data(#"{"deleted":true}"#.utf8)))
    }

    func testQuotaErrorKeepsServerMessage() {
        let e = APIError.http(status: 413, code: "QUOTA_EXCEEDED", message: "Đã dùng hết dung lượng lưu trữ (5.00 GB / 5.00 GB).")
        XCTAssertEqual(e.code, "QUOTA_EXCEEDED")
        XCTAssertFalse(e.isRetryable)
        XCTAssertTrue(e.localizedDescription.contains("Đã dùng hết dung lượng"))
    }

    func testUsernameRuleMatchesServer() {
        XCTAssertTrue(LoginView.validUsername("an.nguyen_1"))
        XCTAssertTrue(LoginView.validUsername("abc"))
        XCTAssertFalse(LoginView.validUsername("ab"))
        XCTAssertFalse(LoginView.validUsername("_abc"))
        XCTAssertFalse(LoginView.validUsername("nguyễn"))
        XCTAssertFalse(LoginView.validUsername("a b c"))
        XCTAssertEqual(LoginView.minPassword, 4)
    }
}
