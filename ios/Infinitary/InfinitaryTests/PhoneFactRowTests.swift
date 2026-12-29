import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-17253: the crew summary's side column held its labels to 66 points, so a longer one broke inside its word,
/// FORTSCHRI over TT for FORTSCHRITT. Each row's label now stands whole on one line beside its value in every language
/// the catalog has, and one the row has no room for at a large text size keeps to that line and ends in an ellipsis.
/// INF-17290: the task record's rows, and those of its open More, held theirs to the same width and take the same row.
/// INF-17318: in the facts under those rows, a value wider than the screen, such as Delivery's in Spanish, ran past its
/// edge with no mark, so its end could not be read. Each fact now wraps inside the row, in every language at every text size.
@MainActor final class PhoneFactRowTests: XCTestCase {
    /// Labels that share one column, by their catalog messages, in the narrowest row they are drawn in at the phone's
    /// own zoom. `share` is nil where the column keeps the row's own.
    private struct Column {
        let name: String
        let messages: [String]
        let width: CGFloat
        var share: CGFloat?
    }
    /// A 375-point iPhone, the narrowest the app runs on, less the record's side padding.
    private static let recordRow: CGFloat = 375 - 32
    private static let columns = [
        // A program's summary shows the most rows, and its long press's preview is the narrowest a summary is drawn.
        Column(name: "summary", messages: ["crewSummaryParts", "crewSummaryRunning", "uiTaskFactsTask", "uiTaskFactsProject",
                                           "uiTaskFactsNow", "uiTaskFactsProgress"], width: PhoneCrewSummary.hoverWidth - 40),
        Column(name: "record", messages: ["phoneRecordPartOf", "phoneRecordWaitsOn", "phoneRecordHoldsUp", "phoneRecordParts", "phoneRecordGoal",
                                          "phoneRecordProject", "recordFactTags", "phoneRecordNow", "phoneRecordProgress"], width: recordRow),
        Column(name: "record's More", messages: ["phoneRecordFactResult", "phoneRecordFactCrewmate", "phoneRecordFactBranch", "recordFactGoesInto",
                                                 "phoneRecordFactDelivery", "phoneRecordFactMerging", "phoneRecordFactRigor", "phoneRecordFactRunsOn",
                                                 "phoneRecordFactComputerChoice"], width: recordRow, share: PhoneRecordMoreFacts.labelShare),
    ]
    private static let gap: CGFloat = 10

    func testEveryLanguagesLabelsStandWholeBesideTheirValues() throws {
        for language in try languages() {
            for column in Self.columns {
                let labels = try labels(column, language)
                let rows = try labels.map { try row($0, among: labels, in: column, at: .large) }
                for (label, row) in zip(labels, rows) {
                    let whole = try alone(label, at: .large)
                    XCTAssertEqual(row.label.lines, 1, "\(language) \(column.name): \(label) stands on one line")
                    XCTAssertFalse(row.label.ellipsis, "\(language) \(column.name): \(label) is cut")
                    XCTAssertGreaterThanOrEqual(row.value, whole.width + Self.gap - 1, "\(language) \(column.name): \(label) runs into its value")
                }
                XCTAssertEqual(Set(rows.map { $0.value.rounded() }).count, 1, "\(language) \(column.name): every value starts at one edge")
            }
        }
    }

    func testALabelWithNoRoomEndsInAnEllipsisShortOfItsValue() throws {
        for language in ["en", "de"] {
            for column in Self.columns {
                let labels = try labels(column, language)
                let rows = try labels.map { try row($0, among: labels, in: column, at: .accessibility3) }
                XCTAssertTrue(rows.contains { $0.label.ellipsis }, "\(language) \(column.name) has a label wider than its room")
                for (label, row) in zip(labels, rows) {
                    let whole = try alone(label, at: .accessibility3)
                    XCTAssertEqual(row.label.lines, 1, "\(language) \(column.name): \(label) stands on one line")
                    XCTAssertTrue(row.label.ellipsis || row.label.width >= whole.width - 1, "\(language) \(column.name): \(label) is cut with no mark")
                    XCTAssertGreaterThanOrEqual(row.value, row.label.width + Self.gap - 1, "\(language) \(column.name): \(label) runs into its value")
                }
            }
        }
    }

    /// The shipped summary of a task whose record was read, since its Progress row waits for that, for a joined computer
    /// that has not answered, so it draws the record it was given.
    func testTheSummarysOwnRowsKeepTheirLabelsWholeAtTheLargestStandardSize() throws {
        let now = Date().timeIntervalSince1970 * 1000
        let row: [String: Any] = [
            "id": "t-1887", "key": "INF-1887", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Show the crewmate's checks on the phone", "status": "active", "activity": "running",
            "workPosture": ["state": "active", "reason": "turn"], "createdAt": now - 4 * 3_600_000, "blockedBy": [],
            "activityLog": [["id": 1, "at": now - 120_000, "kind": "progress", "text": "Reading the phone's task row."]],
            "plan": ["at": now - 60_000, "items": [["label": "Port the facts", "short": "Port", "state": "done"],
                                                    ["label": "Draw the sheet", "short": "Draw", "state": "current"]]],
        ]
        let task = try task(row)
        let drawn = try drawn(PhoneCrewSummary(session: try unanswered(), task: task, tasks: [task], preview: true)
            .font(PhoneFont.body).environment(\.dynamicTypeSize, .xxxLarge), width: PhoneCrewSummary.hoverWidth)
        try assertWhole([PhoneMessages.uiTaskFactsTask(), PhoneMessages.uiTaskFactsNow(), PhoneMessages.uiTaskFactsProgress()], in: drawn, at: .xxxLarge)
    }

    /// The shipped record of a task that was read, in a window as wide as the narrowest iPhone, since `ImageRenderer`
    /// leaves out what scrolls.
    func testTheRecordsOwnRowsKeepTheirLabelsWholeAtTheLargestStandardSize() throws {
        let now = Date().timeIntervalSince1970 * 1000
        let task = try task([
            "id": "t-1887", "key": "INF-1887", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Show the crewmate's checks on the phone", "goal": "Show the crewmate's checks on the phone",
            "status": "active", "activity": "running", "workPosture": ["state": "active", "reason": "turn"],
            "createdAt": now - 4 * 3_600_000, "blockedBy": ["INF-1802"], "blocks": ["INF-1911"], "children": ["total": 3, "closed": 1],
            "repo": ["name": "infinitary", "branch": "inf/phone-checks"], "said": ["at": now - 60_000, "text": "Drawing the sheet's fact strip."],
            "activityLog": [["id": 1, "at": now - 120_000, "kind": "progress", "text": "Reading the phone's task row."]],
            "plan": ["at": now - 60_000, "items": [["label": "Port the facts", "short": "Port", "state": "done"],
                                                    ["label": "Draw the sheet", "short": "Draw", "state": "current"]]],
        ])
        let texts = DrawnTexts()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: Self.recordRow + 32, height: 1400)
        window.rootViewController = UIHostingController(rootView: PhoneTaskRecord(session: try unanswered(), initial: task, leave: {})
            .environment(PhoneMessageContext()).font(PhoneFont.body).environment(\.dynamicTypeSize, .xxxLarge).textRenderer(texts))
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        let picture = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        XCTAssertNotNil(picture.cgImage)
        try assertWhole([PhoneMessages.phoneRecordWaitsOn(), PhoneMessages.phoneRecordHoldsUp(), PhoneMessages.phoneRecordParts(), PhoneMessages.phoneRecordGoal(),
                         PhoneMessages.phoneRecordProject(), PhoneMessages.phoneRecordNow(), PhoneMessages.phoneRecordProgress()], in: texts.drawn, at: .xxxLarge)
    }

    /// The rows More opens on, for a task whose computer the first mate chose: Computer choice is the longest label.
    func testTheRecordsOpenMoreKeepsItsLabelsWhole() throws {
        let task = try task([
            "id": "t-1887", "key": "INF-1887", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Show the crewmate's checks on the phone", "status": "active", "createdAt": Date().timeIntervalSince1970 * 1000, "blockedBy": [],
            "assignee": "crewmate 12", "repo": ["name": "infinitary", "branch": "inf/phone-checks", "into": "main"],
            "runsOn": ["label": "Atlas", "source": "task", "reason": "It has the iPhone simulators."],
        ])
        let more = try XCTUnwrap(PhoneRecord.more(task))
        XCTAssertTrue(more.facts.map(\.term).contains(PhoneMessages.phoneRecordFactComputerChoice()))
        let drawn = try drawn(PhoneRecordMoreFacts(more: more).font(PhoneFont.body).environment(\.dynamicTypeSize, .xLarge), width: Self.recordRow)
        try assertWhole(more.facts.map(\.term), in: drawn, at: .xLarge)
    }

    /// The strip's longest catalog words, a pull request's label and the Delivery value, in the strip's own row.
    func testEveryLanguagesFactsWrapInsideTheRowAtEveryTextSize() throws {
        for language in try languages() {
            let words = try words(language)
            func say(_ message: String) -> String { words.localizedString(forKey: message, value: nil, table: nil) }
            let delivery = say("phoneRecordDeliveryBatched") + " · " + String(format: say("phoneRecordDeliveryRigor"), say("feedCareStandard"))
            for size in DynamicTypeSize.allCases {
                try assertInside(PhoneRecordFactStrip.cells {
                    PhoneFactCell(label: say("phoneTaskFactsChangePull")) { Text(verbatim: "#1417") }
                    PhoneFactCell(label: say("phoneRecordDelivery")) { Text(verbatim: delivery) }
                }, at: size, "\(language) at \(size)")
            }
        }
    }

    /// The shipped strip of a task with every fact it can show, its change a branch with a crewmate's long name.
    func testTheRecordsOwnFactsWrapInsideTheRowAtEveryTextSize() throws {
        let now = Date().timeIntervalSince1970 * 1000
        let task = try task([
            "id": "t-1887", "key": "INF-1887", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Show the crewmate's checks on the phone", "status": "active", "createdAt": now - 4 * 3_600_000, "blockedBy": [],
            "model": "anthropic-claude/claude-opus-5-6", "tier": "premium", "reasoning": ["level": "xhigh", "lower": "capped"],
            "delivery": ["mode": "queue-pr", "changeLabel": "inf/show-the-crewmates-checks-on-the-phone-7c1e",
                         "prUrl": "https://example.com/compare/main...inf/show-the-crewmates-checks-on-the-phone-7c1e",
                         "headSha": "fb4c258283f9602ecf1179b776ea018993acf56d", "ci": "red", "ciAt": now - 60_000,
                         "ciStartedAt": now - 900_000, "ciFinishedAt": now - 60_000,
                         "checks": ["headSha": "fb4c258283f9602ecf1179b776ea018993acf56d", "complete": true, "items": [
                             ["name": "Code checks (Linux)", "state": "failure"], ["name": "Unit tests (Linux)", "state": "success"],
                             ["name": "Build (Linux)", "state": "success"], ["name": "Journeys", "state": "skipped"]]],
                         "reviewVerdict": "findings", "reviewRisk": "medium"],
            "policies": ["delivery": ["value": "queue-pr", "source": "project"], "autonomy": ["value": false, "source": "project"],
                         "rigor": ["value": "standard", "source": "project"]],
            "runsOn": ["label": "Studio MacBook Pro (2)", "source": "task", "reason": "It has the iPhone simulators."],
        ])
        let facts = PhoneTaskFacts(task, modelName: { _ in "Claude Opus 5.6" })
        XCTAssertNotNil(facts.reason, "The strip has its footnote")
        XCTAssertNotNil(facts.delivery?.change, "The strip has its branch")
        XCTAssertNotNil(facts.delivery?.checks, "The strip has its checks")
        XCTAssertNotNil(facts.delivery?.review, "The strip has its review")
        for size in DynamicTypeSize.allCases {
            try assertInside(PhoneRecordFactStrip(task: task, facts: facts, now: now), at: size, "\(size)")
        }
    }

    /// Facts drawn in the narrowest iPhone's row are no wider than it, and none loses its end.
    private func assertInside(_ facts: some View, at size: DynamicTypeSize, _ named: String) throws {
        var width: CGFloat?
        let texts = try drawn(facts.font(PhoneFont.summary).onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .fixedSize(horizontal: false, vertical: true).environment(\.dynamicTypeSize, size), width: Self.recordRow)
        XCTAssertFalse(texts.isEmpty, "\(named): the facts are drawn")
        XCTAssertLessThanOrEqual(try XCTUnwrap(width, "\(named): the facts are laid out"), Self.recordRow + 0.5, "\(named): the facts run past the row")
        XCTAssertFalse(texts.contains(where: \.ellipsis), "\(named): a fact is cut")
    }

    private func languages() throws -> [String] {
        let languages = Bundle.module.localizations.filter { $0 != "Base" }
        XCTAssertGreaterThan(languages.count, 1, "The catalog's languages reach the app")
        return languages
    }

    private func words(_ language: String) throws -> Bundle {
        try XCTUnwrap(Bundle.module.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)), "\(language)'s words")
    }

    private func task(_ row: [String: Any]) throws -> PhoneTask {
        try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row))
    }

    /// A joined computer that has not answered.
    private func unanswered() throws -> ReadOnlySession {
        ReadOnlySession(mac: JoinedMac(addresses: [], pin: "labels", deviceID: "labels", name: "Mac"), phone: try PhoneIdentity.loadOrCreate())
    }

    private func assertWhole(_ labels: [String], in drawn: [DrawnText], at size: DynamicTypeSize) throws {
        for label in labels {
            let whole = try alone(label, at: size)
            XCTAssertTrue(drawn.contains { $0.lines == 1 && !$0.ellipsis && abs($0.width - whole.width) < 0.1 }, "\(label) is drawn whole on one line")
        }
    }

    private func labels(_ column: Column, _ language: String) throws -> [String] {
        let words = try words(language)
        return column.messages.map { words.localizedString(forKey: $0, value: nil, table: nil) }
    }

    /// One of a column's rows: its label as drawn, and where its value starts.
    private func row(_ label: String, among labels: [String], in column: Column, at size: DynamicTypeSize) throws -> (label: DrawnText, value: CGFloat) {
        var start: CGFloat?
        let value = Text(verbatim: "INF-1887").textRenderer(DrawnTexts())
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named("row")).minX } action: { start = $0 }
        let row = column.share.map { PhoneFactRow(label: label, among: labels, share: $0) { value } } ?? PhoneFactRow(label: label, among: labels) { value }
        let drawn = try drawn(row.font(PhoneFont.summary).coordinateSpace(.named("row")).environment(\.dynamicTypeSize, size), width: column.width)
        return (try XCTUnwrap(drawn.last, "The row draws \(label)"), try XCTUnwrap(start, "The row places \(label)'s value"))
    }

    /// A label drawn with all the room it wants.
    private func alone(_ label: String, at size: DynamicTypeSize) throws -> DrawnText {
        try XCTUnwrap(drawn(PhoneFactLabel(text: label).environment(\.dynamicTypeSize, size), width: 2000).last, "\(label) is drawn")
    }

    /// Every text of `view` as drawn this wide. The renderer first draws a view at its own size, so a text's last drawing
    /// is the one in the picture.
    private func drawn(_ view: some View, width: CGFloat) throws -> [DrawnText] {
        let texts = DrawnTexts()
        let picture = ImageRenderer(content: view.frame(width: width, alignment: .leading).textRenderer(texts))
        XCTAssertNotNil(picture.cgImage)
        return texts.drawn
    }
}

private struct DrawnText {
    let lines: Int
    /// SwiftUI had no room for the whole text and ended it in an ellipsis.
    let ellipsis: Bool
    let width: CGFloat
}

/// Draws each text unchanged and keeps what it drew. Unchecked, since `ImageRenderer` draws on the main actor, where the
/// tests read it.
private final class DrawnTexts: TextRenderer, @unchecked Sendable {
    private(set) var drawn: [DrawnText] = []

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        drawn.append(DrawnText(lines: layout.count, ellipsis: layout.isTruncated, width: layout.map(\.typographicBounds.width).max() ?? 0))
        for line in layout { context.draw(line) }
    }
}
