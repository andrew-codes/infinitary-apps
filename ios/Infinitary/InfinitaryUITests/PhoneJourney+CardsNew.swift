import XCTest

/// INF-7399, from a report of an iPhone Duo whose "N new" went round its new cards without end, skipping some, with its
/// count never falling. Data: four new first mate cards on an emptied stack (`new-cards-fixture`), put up three times.
/// Completion: with the computer taking each sighting, three presses show the other three cards in order as the count
/// falls to none; with the computer refusing every sighting (`refuse-seen`), three presses show each of the other three
/// once, and then "N new" goes away rather than going round; once the computer takes sightings again and the phone is
/// back in its reach, the phone sends the refused sightings again and the computer holds all four cards seen; with a first
/// card whose body waits for a typeface the home holds until a press has left it, "N new" shows the other three, comes
/// back to it once and goes away.
extension PhoneJourney {
    func testNewCardsWalk() async throws {
        app.launchEnvironment["INFINITARY_TEST_CARD_ROW_PROBE"] = "1"
        try await launchJoined()
        let fresh = app.buttons["card-new"]
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch

        let taken = try await newCards(round: 1)
        XCTAssertEqual(fresh.label, "3 new")
        try badgeStandsEvenly(fresh)
        try await pressNew(taken, counts: ["2 new", "1 new", nil], fresh: fresh)
        XCTAssertEqual(pager.label, "4 of 4")
        try await waitForSeen(Set(taken), "The computer took every sighting")
        picture("cards-new-taken")

        _ = try await home("refuse-seen", body: #"{"refuse":true}"#)
        let refused = try await newCards(round: 2)
        XCTAssertEqual(fresh.label, "3 new")
        // Each card's sighting is refused, so all four stay new and the shown one is never counted.
        try await pressNew(refused, counts: ["3 new", "3 new", nil], fresh: fresh)
        XCTAssertEqual(pager.label, "4 of 4")
        XCTAssertFalse(app.buttons["card-new"].exists, "N new went round again after showing each new card once")
        let marked = try await seenTitles()
        XCTAssertEqual(marked.intersection(refused), [], "The computer took a sighting it refused")
        picture("cards-new-refused")

        _ = try await home("refuse-seen", body: #"{"refuse":false}"#)
        _ = try await home("offline")
        outOfReach("the test home went offline")
        _ = try await home("online")
        reach("Live")
        try await waitForSeen(Set(refused), "Back in reach, the phone sent each refused sighting again")
        picture("cards-new-sent-again")

        // The captain's pick on the review: a card passed before its body drew was never read, so once N new has shown
        // every new card it comes back to that one, then goes away.
        _ = try await home("hold-card-action", body: #"{"channel":"inf:cards:typeface"}"#)
        let passed = try await newCards(round: 3, slowFirst: true)
        try await pressNew(Array(passed.prefix(2)), counts: ["3 new"], fresh: fresh)
        // The passed card now stands beside the shown one, and the next press waits for the bodies there to draw.
        _ = try await home("release-card-action")
        try await pressNew(Array(passed.dropFirst()), counts: ["2 new", "1 new"], fresh: fresh)
        let early = try await seenTitles()
        XCTAssertFalse(early.contains(passed[0]), "The slow first card drew before the press left it")
        try await pressNew([passed[3], passed[0]], counts: [nil], fresh: fresh)
        XCTAssertFalse(app.buttons["card-new"].exists, "N new stayed after coming back to the card it passed")
        try await waitForSeen(Set(passed), "Back on the passed card, the phone marked it seen")
        picture("cards-new-passed-returned")
    }

    /// The person's report on an iPhone: "spacing next to the new badge in the bottom left pill is not right". The badge
    /// stood 25 points from the drawn arrow before it and 4 from the pill's end after it. As the screen draws them, both
    /// are the 14 it has above and below, give or take 2. An open Duo draws no pill.
    private func badgeStandsEvenly(_ fresh: XCUIElement) throws {
        guard app.frame.width < 500 else { return }
        waitForSteadyTarget(fresh)
        let image = try XCTUnwrap(XCUIScreen.main.screenshot().image.cgImage), raster = try XCTUnwrap(SRGBRaster(image))
        let scale = CGFloat(image.width) / app.frame.width, badge = fresh.frame
        let left = Int(badge.minX * scale), right = Int(badge.maxX * scale), row = Int(badge.midY * scale)
        // The pill's own fill, two points past the badge, where nothing is drawn.
        let fill = raster.color(x: right + Int(2 * scale), y: row)
        let drawn = { (x: Int) in zip(raster.color(x: x, y: row), fill).contains { abs($0 - $1) > 8 } }
        // The next arrow's point is its last pixel on the badge's middle row.
        let arrow = try XCTUnwrap((0..<(left - 1)).last(where: drawn)), end = try XCTUnwrap(((right + Int(2 * scale))..<image.width).first(where: drawn))
        let before = CGFloat(left - 1 - arrow) / scale, after = CGFloat(end - right) / scale
        XCTAssertEqual(before, 14, accuracy: 2, "The space between the next arrow and the badge")
        XCTAssertEqual(after, 14, accuracy: 2, "The space between the badge and the pill's end")
    }

    /// Puts up four new cards and waits for the first, shown and, unless its body is slow, drawn, with the others counted.
    private func newCards(round: Int, slowFirst: Bool = false) async throws -> [String] {
        let fixture = try await home("new-cards-fixture", body: "{\"round\":\(round),\"slowFirst\":\(slowFirst)}")
        let titles = try XCTUnwrap(fixture["titles"] as? [String])
        XCTAssertTrue(cardHeading(titles[0]).waitForPresence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.buttons["card-new"].waitForPresence(timeout: 10), app.debugDescription)
        if !slowFirst { try await waitForSighted(titles[0]) }
        return titles
    }

    /// Presses "N new" once for each card after the first, waiting each time for the card it shows to draw at rest,
    /// which the home reads as that card's sighting arriving, and reads the count that card leaves; nil is no count.
    /// Each press waits for the bodies beside the shown card to draw first: a body still loading there when the press
    /// shows it can stay undrawn for longer than these waits, a fault outside "N new" (INF-7511).
    private func pressNew(_ titles: [String], counts: [String?], fresh: XCUIElement) async throws {
        let headings = app.staticTexts.matching(identifier: "card-title")
        let probe = app.descendants(matching: .any).matching(identifier: "card-row-probe").firstMatch
        let besideDrawn = NSPredicate { _, _ in probe.exists && probe.label.hasPrefix("beside drawn") }
        for (title, count) in zip(titles.dropFirst(), counts) {
            XCTAssertTrue(fresh.waitForPresence(timeout: 10), "N new went away before \(title) showed")
            XCTAssertEqual(waitForPhonePredicate(besideDrawn, object: nil, timeout: 30), .completed,
                           "The bodies beside the shown card never drew before \(title)'s press: \(probe.label)")
            tapOnPhone(fresh)
            let atRest = NSPredicate { _, _ in headings.count == 1 && headings.firstMatch.label == title }
            XCTAssertEqual(waitForPhonePredicate(atRest, object: nil, timeout: 10), .completed,
                           "N new showed \(headings.allElementsBoundByIndex.map(\.label)), not \(title)")
            try await waitForSighted(title)
            let settled = NSPredicate { _, _ in (fresh.exists ? fresh.label : nil) == count }
            XCTAssertEqual(waitForPhonePredicate(settled, object: nil, timeout: 10), .completed,
                           "On \(title) the count read \(fresh.exists ? fresh.label : "nothing"), not \(count ?? "nothing")")
        }
    }

    private func seenTitles() async throws -> Set<String> {
        Set(try await home("new-cards-state", method: "GET")["seen"] as? [String] ?? [])
    }

    private func waitForSighted(_ title: String) async throws {
        let sighted = try await readPhoneUntil(10, read: {
            try await home("new-cards-state", method: "GET")["sighted"] as? [String] ?? []
        }) { $0.contains(title) }
        XCTAssertTrue(sighted.contains(title), "\(title) never drew while shown at rest: the home has sightings of \(sighted.sorted()) only")
    }

    private func waitForSeen(_ titles: Set<String>, _ message: String) async throws {
        let seen = try await readPhoneUntil(20, read: { try await seenTitles() }) { titles.isSubset(of: $0) }
        XCTAssertTrue(titles.isSubset(of: seen), "\(message): seen \(seen.sorted()), wanted \(titles.sorted())")
    }
}
