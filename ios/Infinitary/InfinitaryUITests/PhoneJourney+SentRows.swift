import XCTest

/// Each sent picture's own pixel size, by name, as the test home seeded it; one test reads it at a time.
nonisolated(unsafe) private var sentSizes: [String: CGSize] = [:]

/// The sent-rows part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-7521's approved plan, parts 2 and 3 (docs/composer.md, "Pictures you sent" and "Files you sent"), whose
    /// captain said "there's no need to show the user what we told first mate behind the scenes": what the captain sent
    /// shows where they sent it, each picture small and opened large on a press, a paste as a row named Pasted text,
    /// never its words. Data: the disposable test home's first mate card with a reply carrying two pictures and an 11 KB
    /// build log, a past card whose choice carried a picture and the log, a conversation message with words, the two
    /// pictures and the log, and one with a picture alone, and a task's steer with the two pictures and the log; the
    /// pictures are the project's own PNGs. The home holds back, fails or answers gone each picture's read on the test's
    /// word and counts the reads that reached it. Completion: each place shows its words, its pictures and the paste row;
    /// the viewer opens on the pressed picture, keeps a picture whose full read failed drawn from its small copy, says a
    /// gone copy is gone and the row draws it gone once the viewer closes; a picture read late joins in the order sent
    /// without moving the one shown or its zoom; and a read cut off while the computer is away is read again when it is
    /// back.
    func testSentPicturesAndFiles() async throws {
        try await launchJoined()
        let seeded = try await home("sent-rows", budget: 180)
        let names = try XCTUnwrap(seeded["names"] as? [String])
        let (north, south) = (names[0], names[1])
        let sizes = try XCTUnwrap(seeded["sizes"] as? [[Double]])
        sentSizes = [north: CGSize(width: sizes[0][0], height: sizes[0][1]), south: CGSize(width: sizes[1][0], height: sizes[1][1])]
        let alone = try XCTUnwrap(seeded["alone"] as? String)
        let logLine = try XCTUnwrap(seeded["logLine"] as? String)
        try await sentConversation(seeded, north: north, south: south, alone: alone, logLine: logLine)
        try await sentThread(seeded, north: north, south: south, logLine: logLine)
        try await sentPastCard(seeded, north: north)
        try await sentCrewmateTab(seeded, north: north, south: south, logLine: logLine)
    }

    /// The conversation: its message with words shows them above the two pictures and the paste row, and its picture
    /// alone shows no words at all. The second picture, held back, joins the open viewer after the first, which stays
    /// shown; the picture alone, read while the computer goes out of reach, loads once it is back.
    private func sentConversation(_ seeded: [String: Any], north: String, south: String, alone: String,
                                  logLine: String) async throws {
        let words = try XCTUnwrap((seeded["conversation"] as? [String: Any])?["words"] as? String)
        try await sentGate("ask", 2, "hold", which: "words")
        try await sentGate("ask", 1, "hold", which: "alone")
        let open = app.buttons["last-turn-reply"]
        focusBoxForLastTurn()
        XCTAssertTrue(open.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(open)
        let bubble = app.staticTexts.matching(NSPredicate(format: "identifier == 'conversation-you' AND label == %@", words)).firstMatch
        XCTAssertTrue(bubble.waitForPresence(timeout: 10), "The message's own words show above what it sent\n\(app.debugDescription)")
        // The card's reply below sends pictures of the same names, so this message's are found within its round.
        let message = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'conversation-round-'"))
            .containing(NSPredicate(format: "identifier == 'conversation-you' AND label == %@", words)).firstMatch
        waitUntilEnabled(sentTile(north, in: message))
        _ = try await home("sent-reads", body: sentRead("ask", 2, which: "words", atLeast: 1))
        XCTAssertFalse(sentTile(south, in: message).isEnabled, "A picture whose read is held back waits unread")
        sentPasteRow(logLine, in: message)
        // The picture alone shows its row alone: no bubble names it as a picture.
        XCTAssertTrue(sentTile(alone).waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(sentTile(alone).isEnabled, "The picture alone's read is held back")
        // A round the phone holds from its last turn knows no pictures and stands in with the strip's cue until the
        // page's round, which holds them, replaces it. So the test polls until one poll finds all three: the picture's
        // round shows its row, that round has no bubble, and no bubble anywhere names it a picture.
        let aloneRound = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'conversation-round-'"))
            .containing(NSPredicate(format: "identifier BEGINSWITH 'sent-picture-' AND label == %@", alone)).firstMatch
        let named = app.staticTexts.matching(NSPredicate(format: "identifier == 'conversation-you' AND label == 'A picture'"))
        let rowAlone = NSPredicate { _, _ in
            self.sentTile(alone, in: aloneRound).exists && !aloneRound.staticTexts["conversation-you"].exists
                && !named.firstMatch.exists
        }
        XCTAssertEqual(waitForPhonePredicate(rowAlone, object: nil, timeout: 10), .completed,
                       "A picture sent alone shows its row and no words in its place\n\(app.debugDescription)")
        picture("1-conversation-rows")

        // The second picture joins after the first, and the first stays shown.
        tapOnPhone(sentTile(north, in: message))
        sentViewerShows(north)
        XCTAssertFalse(sentPosition("1 of 2").exists, "One picture read, the viewer counts no pages")
        XCTAssertFalse(app.buttons["Next picture"].exists, "One picture read, the viewer offers no paging")
        _ = try await sentGate("ask", 2, "release", which: "words")
        XCTAssertTrue(sentPosition("1 of 2").waitForPresence(timeout: 10), "The second picture joins after the first\n\(app.debugDescription)")
        sentViewerShows(north)
        picture("2-second-picture-joins-after-the-first")
        tapOnPhone(app.buttons["Next picture"])
        sentViewerShows(south)
        XCTAssertTrue(sentPosition("2 of 2").waitForPresence(timeout: 10), app.debugDescription)
        sentViewerDone()

        // The picture alone's read is cut off by the computer going out of reach, and read again once it is back.
        _ = try await home("offline")
        _ = try await sentGate("ask", 1, "release", which: "alone")
        XCTAssertFalse(sentTile(alone).isEnabled, "A read cut off out of reach leaves the picture unread")
        _ = try await home("online")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == true"), object: sentTile(alone), timeout: 30), .completed,
                       "The picture loads once the computer is back in reach\n\(app.debugDescription)")
        let reads = try await home("sent-reads", body: sentRead("ask", 1, which: "alone", atLeast: 2))
        print("Reads of the picture alone that reached the computer: \(reads["reads"] ?? "none")")
        picture("3-picture-read-again-back-in-reach")
        tapOnPhone(app.buttons["close-conversation"])
        XCTAssertTrue(app.buttons["close-conversation"].waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// The card's thread: the reply shows its words, two pictures and the paste row. The viewer opens on the pressed
    /// picture; a full read that fails keeps the picture drawn from its small copy, a gone copy says so in the viewer,
    /// and the row draws it gone only once the viewer closes.
    private func sentThread(_ seeded: [String: Any], north: String, south: String, logLine: String) async throws {
        let thread = try XCTUnwrap(seeded["thread"] as? [String: Any])
        let title = try XCTUnwrap(thread["title"] as? String)
        showCard(title)
        let cue = app.buttons["thread-cue"]
        XCTAssertTrue(cue.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(cue)
        let back = app.descendants(matching: .any).matching(identifier: "card-back").firstMatch
        XCTAssertTrue(back.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(back.staticTexts[try XCTUnwrap(thread["words"] as? String)].waitForPresence(timeout: 10), app.debugDescription)
        waitUntilEnabled(sentTile(north))
        waitUntilEnabled(sentTile(south))
        sentPasteRow(logLine)
        picture("4-thread-rows")

        // The viewer opens on the picture pressed, the second here.
        tapOnPhone(sentTile(south))
        sentViewerShows(south)
        XCTAssertTrue(sentPosition("2 of 2").waitForPresence(timeout: 10), app.debugDescription)
        sentViewerDone()

        // The second picture's copy goes, and the first's full read fails, after the row read both small.
        _ = try await home("sent-gone", body: sentRead("card-message", 2))
        let before = try await sentGate("card-message", 1, "fail")
        tapOnPhone(sentTile(north))
        sentViewerShows(north)
        _ = try await home("sent-reads", body: sentRead("card-message", 1, atLeast: before + 1))
        XCTAssertFalse(sentFull(north), "A picture whose full read failed stays drawn from its small copy\n\(app.debugDescription)")
        picture("5-full-read-failed-keeps-the-small-copy")
        tapOnPhone(app.buttons["Next picture"])
        let goneLabel = "\(south). Its saved copy is gone"
        XCTAssertTrue(app.staticTexts[goneLabel].waitForPresence(timeout: 10), "The viewer says the copy is gone\n\(app.debugDescription)")
        XCTAssertTrue(sentPosition("2 of 2").exists, "The gone picture keeps its page while the viewer is open")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.sentDrawn(south) }, object: nil, timeout: 10), .completed,
                       "The gone picture stays drawn from its small copy beside the words saying it is gone\n\(app.debugDescription)")
        picture("6-viewer-says-the-copy-is-gone")
        sentViewerDone()
        let goneTile = app.descendants(matching: .any).matching(identifier: "sent-picture-gone").firstMatch
        XCTAssertTrue(goneTile.waitForPresence(timeout: 10), "The row draws the picture gone once the viewer closes\n\(app.debugDescription)")
        XCTAssertEqual(goneTile.label, goneLabel)
        XCTAssertTrue(sentTile(north).isEnabled, "The picture whose full read failed keeps its small copy in the row")
        picture("7-row-draws-the-copy-gone")
        _ = try await sentGate("card-message", 1, "release")
        tapOnPhone(app.buttons["thread-return"])
        XCTAssertTrue(back.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// The past card: its choice shows the picture it carried and the paste row.
    private func sentPastCard(_ seeded: [String: Any], north: String) async throws {
        let past = try XCTUnwrap(seeded["past"] as? [String: Any])
        let title = try XCTUnwrap(past["title"] as? String)
        _ = try await home("sent-past", body: try XCTUnwrap(past["id"] as? String))
        // The stage brings the past card forward by itself. Waiting for any shown title let the pager open while that
        // move was still under way, and its menu then never offered the past card.
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 20), app.debugDescription)
        let tile = sentTile(north)
        reveal(tile)
        waitUntilEnabled(tile)
        let paste = app.descendants(matching: .any).matching(identifier: "sent-file-1").firstMatch
        reveal(paste)
        XCTAssertTrue(paste.label.hasPrefix("Pasted text"), "The past card names the paste as Pasted text: \(paste.label)")
        picture("8-past-card-rows")
        tapOnPhone(app.buttons["put-aside-card"])
        XCTAssertTrue(cardHeading(title).waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// The task's Crewmate tab: the steer shows its words, pictures and paste row. With the first picture's read
    /// failing, the second opens alone, drawn in full, and is zoomed. The first's read, tried again once the computer
    /// is back, is held while the viewer is being read, then joins before the second, which stays drawn in full and
    /// zoomed throughout, the count coming in only as 2 of 2. Previous then opens the first.
    private func sentCrewmateTab(_ seeded: [String: Any], north: String, south: String, logLine: String) async throws {
        let task = try XCTUnwrap(seeded["task"] as? [String: Any])
        let steer = try XCTUnwrap((seeded["steer"] as? [String: Any])?["words"] as? String)
        _ = try await sentGate("steer", 1, "fail")
        tab("Tasks")
        let row = app.buttons["task-\(try XCTUnwrap(task["id"] as? String))"]
        XCTAssertTrue(row.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(row)
        let crewmateTab = app.buttons["record-tab-crewmate"]
        XCTAssertTrue(crewmateTab.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(crewmateTab)
        let line = app.descendants(matching: .any).matching(identifier: "crew-line-sent").firstMatch
        XCTAssertTrue(line.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(line.staticTexts[steer].waitForPresence(timeout: 10), app.debugDescription)
        waitUntilEnabled(sentTile(south))
        _ = try await home("sent-reads", body: sentRead("steer", 1, atLeast: 1))
        XCTAssertFalse(sentTile(north).isEnabled, "A picture whose read failed waits unread")
        sentPasteRow(logLine)
        picture("9-crewmate-tab-rows")

        tapOnPhone(sentTile(south))
        sentViewerShows(south)
        XCTAssertFalse(sentPosition("1 of 1").exists || sentPosition("1 of 2").exists, "One picture read, the viewer counts no pages")
        // The zoom is the full picture's: the viewer draws it across its whole width, wider than the small copy.
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.sentFull(south) }, object: nil, timeout: 30), .completed,
                       "The viewer draws the second picture in full\n\(app.debugDescription)")
        let viewer = app.webViews["card-picture"]
        let across = viewer.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Horizontal scroll bar")).firstMatch
        XCTAssertTrue(across.waitForPresence(timeout: 10), app.debugDescription)
        doubleTapOnPhone(viewer)
        let fitted = "Horizontal scroll bar, 1 page"
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in across.exists && across.label != fitted }, object: nil, timeout: 10), .completed,
                       "A double-tap zooms the second picture: \(across.label)")
        let zoomed = across.label
        // The shown view's number and page loads: any switch to another view or reload of this one changes it,
        // however briefly, so a reading that finds it unchanged covers everything since the one before.
        let witness = try XCTUnwrap(viewer.value as? String, "The viewer names its view and loads under the test")
        XCTAssertNotNil(witness.wholeMatch(of: /view \d+, load \d+/), "The viewer's value is its view and loads: \(witness)")

        // The first picture's read is tried again once the computer is back, and held there; the home answers it
        // two seconds after the release, while the viewer is already being read, and it joins before the one shown.
        let failed = try await sentGate("steer", 1, "hold")
        _ = try await home("offline")
        _ = try await home("online")
        _ = try await home("sent-reads", body: sentRead("steer", 1, atLeast: failed + 1))
        for _ in 0..<3 { sentSample(south, zoomed: zoomed, witness: witness, before: true) }
        _ = try await sentGate("steer", 1, "release", afterMs: 2000)
        let samples = sentSampleUntilJoined(south, zoomed: zoomed, witness: witness)
        XCTAssertGreaterThan(samples, 1, "The viewer was read before the first picture joined, not only after")
        print("The open second picture was read \(samples) times across the first picture's arrival")
        picture("10-first-picture-joins-before-the-zoomed-second")
        tapOnPhone(app.buttons["Previous picture"])
        sentViewerShows(north)
        // Another picture is another view, so the value the readings compared is one that changes.
        let first = app.webViews["card-picture"]
        let opened = { (first.value as? String).flatMap { $0.wholeMatch(of: /view \d+, load \d+/) != nil ? $0 : nil } }
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in opened() != nil }, object: nil, timeout: 10), .completed,
                       "The first picture's view names its view and loads: \(String(describing: first.value))")
        XCTAssertNotEqual(opened(), witness, "Opening the first picture shows another view")
        XCTAssertTrue(sentPosition("1 of 2").waitForPresence(timeout: 10), app.debugDescription)
        sentViewerDone()
        tapOnPhone(app.buttons["close-record"])
        XCTAssertTrue(app.buttons["close-record"].waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// Reads the open viewer again and again from the held read's release until its count shows, and once with it;
    /// answers how many readings it took.
    private func sentSampleUntilJoined(_ name: String, zoomed: String, witness: String) -> Int {
        var samples = 0
        let joined = NSPredicate { _, _ in
            let visible = self.sentPosition("2 of 2").exists
            self.sentSample(name, zoomed: zoomed, witness: witness, before: false)
            samples += 1
            return visible
        }
        XCTAssertEqual(waitForPhonePredicate(joined, object: nil, timeout: 30), .completed,
                       "The first picture joins before the second once the computer is back\n\(app.debugDescription)")
        return samples
    }

    /// One reading of the open viewer while a picture joins before the one shown: that picture's caption and image, its
    /// zoom and its view unchanged, and no count before the other picture is read, 2 of 2 at most once it is.
    private func sentSample(_ name: String, zoomed: String, witness: String, before: Bool) {
        let across = app.webViews["card-picture"].otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Horizontal scroll bar")).firstMatch
        XCTAssertTrue(app.staticTexts[name].exists, "The shown picture's caption stays \(name)\n\(app.debugDescription)")
        XCTAssertTrue(sentDrawn(name), "The shown picture stays \(name)\n\(app.debugDescription)")
        XCTAssertEqual(across.exists ? across.label : "no scroll bar", zoomed, "The shown picture keeps its zoom")
        XCTAssertEqual(app.webViews["card-picture"].value as? String, witness,
                       "The shown picture's view is neither swapped nor loaded again")
        let counts = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[0-9]+ of [0-9]+")).allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(counts, before ? [] : counts.isEmpty ? [] : ["2 of 2"], "The viewer counts the shown picture's place only as 2 of 2")
    }

    /// A sent picture's small copy, by the name its row gives it.
    private func sentTile(_ name: String, in scope: XCUIElement? = nil) -> XCUIElement {
        (scope ?? app).buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'sent-picture-' AND label == %@", name)).firstMatch
    }

    private func sentPosition(_ words: String) -> XCUIElement { app.staticTexts[words] }

    /// The paste's row names it Pasted text with its size, and the log it holds never shows.
    private func sentPasteRow(_ logLine: String, in scope: XCUIElement? = nil) {
        let paste = (scope ?? app).descendants(matching: .any).matching(identifier: "sent-file-1").firstMatch
        XCTAssertTrue(paste.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(paste.label.hasPrefix("Pasted text"), "A paste's row reads Pasted text: \(paste.label)")
        let shown = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", logLine))
        XCTAssertEqual(shown.count, 0, "The paste's own words never show beside the message")
    }

    /// The sent pictures' viewer shows this picture: its caption and its image.
    private func sentViewerShows(_ name: String) {
        XCTAssertTrue(app.navigationBars["Pictures you sent"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts[name].waitForPresence(timeout: 10), "The viewer's caption names \(name)\n\(app.debugDescription)")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.sentDrawn(name) }, object: nil, timeout: 10), .completed,
                       "The viewer draws \(name)\n\(app.debugDescription)")
    }

    /// The viewer's picture: its page names every picture alike, so which one it draws shows in its drawn shape.
    private var sentImage: XCUIElement { app.webViews["card-picture"].images["Card picture"] }

    /// Whether the viewer draws this picture: its drawn width to height matches the picture's own, within rounding.
    private func sentDrawn(_ name: String) -> Bool {
        guard let size = sentSizes[name], sentImage.exists else { return false }
        let frame = sentImage.frame
        guard frame.width > 0, frame.height > 0 else { return false }
        return abs(frame.width / frame.height - size.width / size.height) < 0.03 * size.width / size.height
    }

    /// Whether the viewer draws this picture in full: the page never draws a picture wider than its own pixels, so
    /// the full picture fills the viewer's width, or its own, where its small copy, a 60-point-high tile's pixels, is
    /// narrower.
    private func sentFull(_ name: String) -> Bool {
        guard let size = sentSizes[name], sentDrawn(name) else { return false }
        let room = app.webViews["card-picture"].frame.width
        return sentImage.frame.width >= min(room, size.width) - 1
    }

    private func sentViewerDone() {
        let bar = app.navigationBars["Pictures you sent"]
        tapOnPhone(bar.buttons["Done"])
        XCTAssertTrue(bar.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// Holds, fails or lets through a picture's reads on the test home; answers how many had reached it.
    @discardableResult
    private func sentGate(_ kind: String, _ number: Int, _ mode: String, which: String? = nil,
                          afterMs: Int? = nil) async throws -> Int {
        var asked: [String: Any] = ["kind": kind, "number": number, "mode": mode]
        if let which { asked["which"] = which }
        if let afterMs { asked["afterMs"] = afterMs }
        let body = String(decoding: try JSONSerialization.data(withJSONObject: asked), as: UTF8.self)
        return try await home("sent-gate", body: body)["reads"] as? Int ?? 0
    }

    private func sentRead(_ kind: String, _ number: Int, which: String? = nil, atLeast: Int = 0) -> String {
        let which = which.map { #","which":"\#($0)""# } ?? ""
        return #"{"kind":"\#(kind)","number":\#(number),"atLeast":\#(atLeast)\#(which)}"#
    }
}
