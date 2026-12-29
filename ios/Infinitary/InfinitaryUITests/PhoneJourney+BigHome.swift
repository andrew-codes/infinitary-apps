import XCTest

extension PhoneJourney {
    /// INF-18846, the person's ask: "along with the fix we need to figure out why our testing didn't catch major
    /// problems like this". Every screen opens, and the screens rest under a working crew's updates, on a home of the
    /// size that froze the Tasks tab (docs/ios.md, "The check on a home of real size").
    func testBigHome() async throws {
        let holds = NSTemporaryDirectory() + "big-home-holds-\(UUID().uuidString).jsonl"
        app.launchEnvironment["INFINITARY_TEST_HOLDS"] = holds
        try await launchFresh()

        // Filled before the join, so the app's start reads it once and no screen's reading counts its arrival.
        _ = try await home("empty-cards")
        let seeded = try await home("big-home", budget: 300)
        XCTAssertEqual(seeded["tasks"] as? Int, 1715)
        XCTAssertEqual(seeded["cards"] as? Int, 25)
        XCTAssertEqual(seeded["aside"] as? Int, 11)
        XCTAssertGreaterThanOrEqual(seeded["asideCharacters"] as? Int ?? 0, 448_000)
        try await join()

        var opened: [(screen: String, held: Double)] = []
        func timeOpening(
            _ screen: String, shows shown: XCUIElement, then rest: () async throws -> Void = {}, _ press: () -> Void
        ) async throws {
            let began = Date().timeIntervalSince1970
            press()
            // Far past the limit, so a screen that freezes is read and named rather than only not found.
            XCTAssertTrue(shown.waitForPresence(timeout: 120), "\(screen) did not open")
            try await rest()
            // The screen's later layouts land after its first element, so read once no long hold began in the last second.
            _ = try await readPhoneUntil(10, read: { try mainThreadHolds(holds, since: Date().timeIntervalSince1970 - 1) },
                                         until: { $0.allSatisfy { $0 < 50 } })
            let held = try mainThreadHolds(holds, since: began)
            let worst = held.max() ?? 0
            _ = try await home("big-home-reading", body: "open \(screen): longest hold \(Int(worst)) ms, all holds \(Int(held.reduce(0, +))) ms")
            opened.append((screen, worst))
        }

        let tallied = app.webViews.staticTexts.containing(NSPredicate(format: "label ENDSWITH[c] %@", " tasks")).firstMatch
        let workingRow = app.buttons["task-big-working-0"]
        let asideRow = app.buttons["task-big-card-task-0"]

        try await timeOpening("Tasks", shows: app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH 'group-'")).firstMatch) {
            tab("Tasks")
        }
        // The waiting rows come first; the row of a working task, which no card stands for, opens its record.
        for _ in 0..<12 where !(workingRow.exists && workingRow.isHittable) { app.swipeUp() }
        XCTAssertTrue(workingRow.isHittable, app.debugDescription)
        try await timeOpening("a task", shows: app.staticTexts["task-record-title"]) { tapOnPhone(workingRow) }
        tapOnPhone(app.buttons["close-record"])

        try await timeOpening("Activity", shows: app.staticTexts["activity-text"].firstMatch) { tab("Activity") }
        // Opened once a panel's page has read the computer's board, so the page's first messages are in the reading.
        try await timeOpening("Panels", shows: tallied) { tab("Panels") }
        try await timeOpening("Settings", shows: app.buttons["close-phone-settings"]) { tapOnPhone(settingsButton) }
        tapOnPhone(app.buttons["close-phone-settings"])
        try await timeOpening("Home", shows: app.staticTexts["card-title"].firstMatch) { tab("Home") }

        // A put-aside card's task brings its long card to Home, which is then the card opened.
        tab("Tasks")
        for _ in 0..<12 where !(asideRow.exists && asideRow.isHittable) { app.swipeDown() }
        XCTAssertTrue(asideRow.isHittable, app.debugDescription)
        // The long body is drawn well after its title, and until then a reading of the card at rest reads that drawing
        // instead. Its buttons stand at the end of the body, off the screen, so the card's own drawn marker says when.
        func longBodyDrawn() async throws {
            let began = Date()
            let drawn = app.descendants(matching: .any).matching(identifier: "frame-drawn").firstMatch
            XCTAssertTrue(drawn.waitForPresence(timeout: 120), "The long card's body was never drawn\n\(app.debugDescription)")
            _ = try await home("big-home-reading", body: "the long card was drawn \(Int(Date().timeIntervalSince(began) * 1000)) ms after its title")
        }
        try await timeOpening(
            "a card", shows: cardHeading(try XCTUnwrap(seeded["asideTitle"] as? String)), then: longBodyDrawn
        ) { tapOnPhone(asideRow) }
        picture("big-home-card")

        var resting: [(screen: String, percent: Double)] = []
        let simulator = try XCTUnwrap(ProcessInfo.processInfo.environment["SIMULATOR_UDID"])
        func readAtRest(_ screen: String) async throws {
            let used = try await home("big-home-processors", body: "{\"simulator\":\"\(simulator)\",\"seconds\":20}")
            let percent = try XCTUnwrap((used["percent"] as? NSNumber)?.doubleValue)
            _ = try await home("big-home-reading", body: "updates on \(screen): \(percent)% of one core, \(used)")
            // A reading with no updates arriving would pass an app that redraws everything on each one.
            XCTAssertGreaterThanOrEqual(used["updates"] as? Int ?? 0, 20, "The updates arrived while \(screen) was read")
            resting.append((screen, percent))
        }
        // WebKit goes on painting a long body after it reports it drawn. This window lets that end and records it.
        let settling = try await home("big-home-processors", body: "{\"simulator\":\"\(simulator)\",\"seconds\":20}")
        _ = try await home("big-home-reading", body: "a card before the updates: \(settling)")
        _ = try await home("big-home-updates")
        try await readAtRest("a card")
        tab("Tasks")
        try await readAtRest("Tasks")
        // INF-20376, the person's "it freezes the entire UI for a split second", once a minute with no touch: whole card
        // lists arrive while panels run out of sight, for longer than the minute between the turns that hand them on.
        _ = try await home("big-home-deciding", budget: 180)
        let list = try await home("big-home-lists")
        XCTAssertGreaterThanOrEqual(list["bytes"] as? Int ?? 0, 880_000)
        _ = try await home("big-home-window", body: "{\"seconds\":10}")
        let idle = Date().timeIntervalSince1970
        let arrived = try await home("big-home-window", body: "{\"seconds\":75}", budget: 120)
        XCTAssertGreaterThanOrEqual(arrived["lists"] as? Int ?? 0, 5, "The card lists arrived while the phone lay idle")
        let idleHolds = try mainThreadHolds(holds, since: idle).sorted(by: >)
        let idleWorst = idleHolds.first ?? 0
        let idleLimit = max(Self.idleFloor, 3 * (idleHolds.dropFirst(7).first ?? 0))
        _ = try await home("big-home-reading", body: "idle: longest holds \(idleHolds.prefix(8).map { Int($0) }) ms")
        _ = try await home("big-home-quiet")

        let readings = XCTAttachment(string: (opened.map { "open \($0.screen): \(Int($0.held)) ms" }
            + resting.map { "updates on \($0.screen): \($0.percent)% of one core" }
            + ["idle: \(Int(idleWorst)) ms"]).joined(separator: "\n"))
        readings.name = "big-home-readings"
        readings.lifetime = .keepAlways
        add(readings)
        // Asserted together, after every reading, so one run names each screen past its limit.
        let slow = opened.filter { $0.held > 1_000 }.map { "\($0.screen) held the main thread for \(Int($0.held)) ms" }
        let hot = resting.filter { $0.percent > 35 }.map { "\($0.screen) used \($0.percent)% of one core under the updates" }
        let frozen = idleWorst > idleLimit ? ["the idle phone held the main thread for \(Int(idleWorst)) ms"] : []
        XCTAssertTrue((slow + hot + frozen).isEmpty,
                      "Past the limit of 1,000 ms, 35% or \(Int(idleLimit)) ms idle: \((slow + hot + frozen).joined(separator: "; "))")
    }

    /// A hold is the freeze when it passes this and three times the run's own eighth longest, since a slow runner stretches
    /// every hold and the freeze is one or two far above the rest: without the fix 389 ms over an eighth of 72, with it 240
    /// over 171 on the slowest run.
    private static let idleFloor = 250.0

    /// The main thread's holds that began at or after `since`, in its own processor milliseconds (`PhoneHoldProbe`).
    private func mainThreadHolds(_ file: String, since: TimeInterval) throws -> [Double] {
        try String(contentsOfFile: file, encoding: .utf8).split(separator: "\n").compactMap { line in
            // The last line can be half written while the app still runs.
            guard let hold = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
                  let at = hold["at"] as? Double, at >= since else { return nil }
            return hold["held"] as? Double
        }
    }
}
