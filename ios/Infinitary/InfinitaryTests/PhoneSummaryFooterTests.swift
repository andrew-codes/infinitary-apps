import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// The crew summary's footer is one row that never wraps (INF-2528). A branch name longer than the row made the whole
/// summary wider than its sheet or its long press's preview, which then cut off both of its sides. The model's name now
/// gives way first, no narrower than its label, then the branch ends in an ellipsis, as the Mac's preview does. A pull
/// request's number is never what gives way (INF-17238).
/// Hosts the shipped summary for a joined computer that has not answered, so it draws the board row it was given.
@MainActor final class PhoneSummaryFooterTests: XCTestCase {
    /// A branch name of the crew's own shape, longer than the row.
    static let branch = "inf/continue-key-reminder-for-controls-inside-a-030e"

    /// The task as the board row carries it: its branch, its model and its checks running for 3h 02m, or what the test
    /// puts in their place.
    private func task(_ facts: [String: Any] = [:], delivery: [String: Any] = [:]) throws -> PhoneTask {
        let now = Date().timeIntervalSince1970 * 1000
        let row: [String: Any] = [
            "id": "t-4608", "key": "INF-4608", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Continue: Key reminder for controls inside a panel's page", "status": "active", "activity": "running",
            "workPosture": ["state": "active", "reason": "turn"], "createdAt": now - 4 * 3_600_000, "blockedBy": [],
            "model": "anthropic/claude-opus-5-5", "modelLabel": "Claude Opus 5.5", "tier": "high",
            "delivery": ["mode": "queue-pr", "changeLabel": Self.branch, "headSha": "c0ffee1", "ci": "pending",
                         "ciAt": now - 60_000, "ciStartedAt": now - (3 * 60 + 2) * 60_000].merging(delivery) { $1 },
        ].merging(facts) { $1 }
        return try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row))
    }

    /// The summary as a long press's preview at its widest hosts it, the narrowest it is drawn on an iPhone or an iPad.
    private func preview(_ task: PhoneTask) throws -> UIHostingController<some View> {
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: "footer", deviceID: "footer", name: "Mac"),
                                      phone: try PhoneIdentity.loadOrCreate())
        return UIHostingController(rootView: PhoneCrewSummary(session: session, task: task, tasks: [task], preview: true)
            .font(PhoneFont.body))
    }

    func testALongBranchKeepsTheSummaryInsideItsWidth() throws {
        let shown = try task()
        let footer = try XCTUnwrap(PhoneTaskFacts(shown, modelName: { _ in shown.modelLabel ?? "" }).delivery?.change)
        XCTAssertEqual(footer.label, Self.branch, "The task reaches the footer with its branch")
        let width = PhoneCrewSummary.hoverWidth
        let host = try preview(shown)
        let drawn = host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
        let pixel = 1 / max(1, host.traitCollection.displayScale)
        XCTAssertLessThanOrEqual(drawn.width, width + pixel, "The summary is drawn \(drawn.width) points wide in a \(width)-point preview")
    }

    /// Checks that failed after 3h 02m, beside a long model name and the level with the longest name in English. The same
    /// footer without its model has room for the number and the checks whole.
    func testAPullRequestsNumberStaysWholeBesideFailedChecks() throws {
        let finished = Date().timeIntervalSince1970 * 1000 - 60_000
        let failed: [String: Any] = ["changeLabel": "#612", "prNumber": 612, "ci": "red",
                                     "ciStartedAt": finished - (3 * 60 + 2) * 60_000, "ciFinishedAt": finished]
        let whole = try drawnChange(task(["model": NSNull()], delivery: failed), "without a model")
        let words = UIHostingController(rootView: Text("failed after 3h 02m").font(PhoneFont.summary))
            .sizeThatFits(in: CGSize(width: 1000, height: 100)).width
        XCTAssertGreaterThan(whole, words, "Without a model the footer draws the number before its checks' words")
        let drawn = try drawnChange(task(["tier": "premium"], delivery: failed), "beside a model")
        XCTAssertEqual(drawn, whole, accuracy: 0.5, "#612 and its checks are drawn \(drawn) of their \(whole) points wide beside a model")
    }

    /// How wide the preview draws the footer's change with its checks, the last thing on its last line, read from its
    /// picture: a test in the app gets no accessibility elements from SwiftUI, which would give each part's frame.
    private func drawnChange(_ task: PhoneTask, _ name: String) throws -> CGFloat {
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.frame = CGRect(x: 0, y: 0, width: PhoneCrewSummary.hoverWidth, height: 600)
        window.rootViewController = try preview(task)
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        window.layoutIfNeeded()
        let picture = window.picture()
        let attachment = XCTAttachment(image: picture.image)
        attachment.name = "footer-\(name)"; attachment.lifetime = .keepAlways; add(attachment)

        let pixel = 1 / picture.scale
        let blank = try picture.brightness(x: 0, y: 0)
        func inked(_ x: CGFloat, _ y: CGFloat) throws -> Bool { try abs(picture.brightness(x: x, y: y) - blank) > 0.1 }
        let columns = Array(stride(from: pixel / 2, to: window.bounds.width, by: pixel))
        let lines = Array(stride(from: pixel / 2, to: window.bounds.height, by: pixel))
        let bottom = try XCTUnwrap(lines.lastIndex { y in try columns.contains { try inked($0, y) } }, "The preview draws nothing")
        let above = try lines[..<bottom].lastIndex { y in try !columns.contains { try inked($0, y) } } ?? 0
        let drawn = try columns.filter { x in try lines[above...bottom].contains { try inked(x, $0) } }
        // The two cells stand `space4` apart, wider than any gap inside the change's own.
        let first = drawn.indices.dropFirst().last { drawn[$0] - drawn[$0 - 1] > PhoneTheme.space4 - 3 } ?? 0
        return drawn[drawn.count - 1] - drawn[first] + pixel
    }
}
