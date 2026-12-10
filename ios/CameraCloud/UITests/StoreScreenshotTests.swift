import XCTest

/// App Store screenshots in one language (SHOT_LANG = vi | en), on a simulator or a phone, with the kept
/// demo account (QA_USER / QA_PASSWORD from the environment — never committed).
/// Tabs are found by position and buttons by either language, so the same test serves both.
final class StoreScreenshotTests: XCTestCase {
    let app = XCUIApplication()
    let env = ProcessInfo.processInfo.environment
    lazy var lang = env["SHOT_LANG"].flatMap { $0.isEmpty ? nil : $0 } ?? "vi"

    override func setUp() { continueAfterFailure = false }

    func pause(_ s: TimeInterval) { _ = XCTWaiter.wait(for: [expectation(description: "pause")], timeout: s) }

    func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "\(lang)-\(name)"; shot.lifetime = .keepAlways; add(shot)
    }

    func tab(_ i: Int) {
        let b = app.tabBars.buttons.element(boundBy: i)
        XCTAssertTrue(b.waitForExistence(timeout: 10), "tab \(i)"); b.tap()
    }

    func button(_ labels: [String], prefix: Bool = false) -> XCUIElement {
        let f = prefix ? "label BEGINSWITH %@" : "label == %@"
        let ps = labels.map { NSPredicate(format: f, $0) }
        return app.buttons.matching(NSCompoundPredicate(orPredicateWithSubpredicates: ps)).firstMatch
    }

    func testStoreScreenshots() throws {
        let user = try XCTUnwrap(env["QA_USER"].flatMap { $0.isEmpty ? nil : $0 }, "QA_USER")
        let password = try XCTUnwrap(env["QA_PASSWORD"].flatMap { $0.isEmpty ? nil : $0 }, "QA_PASSWORD")
        app.launchArguments = ["-AppleLanguages", "(\(lang))", "-AppleLocale", lang == "vi" ? "vi_VN" : "en_US"]
        app.launch()

        // Start from the sign-in screen.
        if app.tabBars.firstMatch.waitForExistence(timeout: 8) {
            tab(3)
            let out = button(["Đăng xuất", "Sign out"])
            for _ in 0..<8 where !out.isHittable { app.swipeUp() }
            out.tap()
            let confirm = app.sheets.buttons.matching(NSPredicate(format: "label IN %@", ["Đăng xuất", "Sign out"])).firstMatch
            if confirm.waitForExistence(timeout: 3) { confirm.tap() } else { button(["Đăng xuất", "Sign out"]).tap() }
        }
        let name = app.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 15))
        name.tap(); name.typeText(user)
        let reveal = button(["Hiện mật khẩu", "Show password"])
        reveal.tap(); pause(1)
        let pw = app.textFields.element(boundBy: 1)
        pw.tap(); pw.typeText(password)
        button(["Ẩn mật khẩu", "Hide password"]).tap()
        app.staticTexts["Camera Cloud"].tap(); pause(1)
        snap("01-dang-nhap")
        button(["Đăng nhập", "Sign in"], prefix: true).tap()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 20), "signed in")

        tab(0); pause(4); snap("02-quay")   // black on a simulator (no camera)

        tab(1); pause(6)
        app.swipeDown(); pause(5)
        snap("03-thu-vien")
        let pass = app.staticTexts["PASS_1080P_60"].firstMatch
        for _ in 0..<6 where !pass.isHittable { app.swipeUp(); pause(1) }
        if pass.isHittable {
            pass.tap(); pause(10)
            snap("04-chi-tiet")
            app.navigationBars.buttons.firstMatch.tap(); pause(2)
        }

        tab(2); pause(5); snap("05-tai-len")

        tab(3); pause(5)
        let storage = app.descendants(matching: .any).matching(identifier: "settings.storage").firstMatch
        for _ in 0..<8 where !storage.isHittable { app.swipeUp(); pause(1) }
        snap("06-cai-dat")
    }
}
