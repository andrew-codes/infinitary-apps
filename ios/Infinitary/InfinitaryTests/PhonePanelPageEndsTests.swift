import SwiftUI
import WebKit
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// "On my phone - why all these?": iOS had ended the panels' web processes twice while nobody saw them, and every panel
/// offered Retry. Each test ends the shipped panel page's own web process, as iOS does (docs/ios.md, "Panels").
@MainActor final class PhonePanelPageEndsTests: XCTestCase {
    /// The column's own use of a panel's page: a new view for each new page.
    private struct Column: View {
        let host: PanelWebHost
        var body: some View { PanelWebView(host: host, theme: "dark").id(host.generation).frame(height: host.contentHeight) }
    }

    private func panel() throws -> PhonePanel {
        try JSONDecoder().decode(PhonePanel.self, from: JSONSerialization.data(withJSONObject: [
            "id": "mac-ci", "source": "app", "title": "Mac CI", "placement": ["x": "left", "y": "top"], "order": 0,
            "size": "content", "present": true, "ownPresence": false, "moves": false, "reads": [String](), "sql": [String](),
            "frame": ["version": "0123456789abcdef"],
        ] as [String: Any]))
    }

    /// Runs `check` on a panel drawn in view in a window of its own.
    private func withPanel(_ check: (PanelWebHost, UIWindow) async throws -> Void) async throws {
        let file = { (code: String) in PhonePanelFile(data: Data(code.utf8), integrity: PhonePanelFile.pin(Data(code.utf8))) }
        let files = PhonePanelFiles(builtFor: "test", files: ["panel.mjs": file("export default () => null;")])
        let library = PhonePanelLibrary(version: "test", files: ["boot.mjs": file("export {};")])
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: "panel-ends", deviceID: "panel-ends", name: "Mac"),
                                      phone: try PhoneIdentity.loadOrCreate())
        let host = PanelWebHost(panel: try panel(), session: session, collapsed: false,
                                appFiles: { _, _ throws(PhonePanelFailure) in files }, library: { _ throws(PhonePanelFailure) in library })
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: Column(host: host))
        window.makeKeyAndVisible()
        defer { host.close(); window.isHidden = true; window.rootViewController = nil }
        host.setState(collapsed: false, shown: true, active: true)
        try await until("The panel draws") { host.stand == .drawn }
        try await check(host, window)
    }

    private func until(_ what: String, _ done: () -> Bool) async throws {
        let end = Date().addingTimeInterval(30)
        while !done() {
            if Date() > end { XCTFail("\(what): never"); throw CancellationError() }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    private func page(in view: UIView) -> WKWebView? {
        (view as? WKWebView) ?? view.subviews.lazy.compactMap(page(in:)).first
    }

    /// Ends the shown page's web process, then waits until the app has heard of it.
    private func endPage(_ host: PanelWebHost, _ window: UIWindow) async throws {
        let pid = try XCTUnwrap(page(in: window)?.value(forKey: "_webProcessIdentifier") as? NSNumber).int32Value
        XCTAssertGreaterThan(pid, 0, "The page has a web process of its own")
        XCTAssertEqual(kill(pid, SIGKILL), 0)
        try await until("The app hears its page ended") { host.stand != .drawn }
    }

    /// Ends the page out of sight twice, the panel shown again between, as the app's `away` puts it out of sight.
    private func endTwice(away: (PanelWebHost) -> Void) async throws {
        try await withPanel { host, window in
            for time in 1...2 {
                let drawn = host.generation
                away(host)
                try await endPage(host, window)
                XCTAssertEqual(host.stand, .loading, "Ended out of sight, time \(time), it offers no Retry")
                XCTAssertEqual(host.generation, drawn, "Nobody sees it, so it waits to be drawn, time \(time)")
                host.setState(collapsed: false, shown: true, active: true)
                XCTAssertEqual(host.generation, drawn + 1, "Shown again, it draws afresh at once, time \(time)")
                try await until("Its fresh page draws, time \(time)") { host.stand == .drawn }
            }
        }
    }

    func testAPageEndedTwiceOnAnotherTabDrawsAgainWithoutRetry() async throws {
        try await endTwice { $0.setState(collapsed: false, shown: false, active: true) }
    }

    /// INF-19387: a folded panel's header shows its page's words, so a page that ends there draws afresh to say them, once
    /// each time the panel is folded: one that keeps ending waits to be shown, or it would draw in a loop.
    func testAPageEndedTwiceWhileFoldedDrawsAgainWithoutRetry() async throws {
        try await withPanel { host, window in
            for time in 1...2 {
                let drawn = host.generation
                host.setState(collapsed: true, shown: true, active: true)
                try await endPage(host, window)
                XCTAssertEqual(host.stand, .loading, "Ended while folded, it offers no Retry, fold \(time)")
                XCTAssertEqual(host.generation, drawn + 1, "Its header needs its words, so it draws afresh on its own, fold \(time)")
                try await until("Its fresh page draws while folded, fold \(time)") { host.stand == .drawn }
                try await endPage(host, window)
                XCTAssertEqual(host.stand, .loading, "Ended again in the same fold, it offers no Retry, fold \(time)")
                XCTAssertEqual(host.generation, drawn + 1, "It drew afresh once in this fold, so it waits to be shown, fold \(time)")
                host.setState(collapsed: false, shown: true, active: true)
                XCTAssertEqual(host.generation, drawn + 2, "Shown again, it draws afresh at once, fold \(time)")
                try await until("Its fresh page draws, fold \(time)") { host.stand == .drawn }
            }
        }
    }

    func testAPageEndedTwiceWhileTheAppIsAwayDrawsAgainWithoutRetry() async throws {
        try await endTwice { $0.setState(collapsed: false, shown: true, active: false) }
    }

    func testAPageThatEndsInViewDrawsAgainOnceThenOffersRetry() async throws {
        try await withPanel { host, window in
            let drawn = host.generation
            // The page has answered since it showed, so its end is one in view.
            _ = try await page(in: window)?.evaluateJavaScript("1")
            try await endPage(host, window)
            XCTAssertEqual(host.generation, drawn + 1, "The first end in view draws it afresh on its own")
            try await until("Its fresh page draws") { host.stand == .drawn }
            try await endPage(host, window)
            XCTAssertEqual(host.stand, .unresponsive, "The second end in view offers Retry")
            host.retry()
            try await until("Retry draws it") { host.stand == .drawn }
        }
    }
}
