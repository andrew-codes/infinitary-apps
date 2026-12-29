import XCTest

/// The panels-folded part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-19387, the captain's "why custom panels on the phone don't render their text labels in the collapsed state? Build
    /// it for iPhone and Android". Data: the test home's real core serves two stand-in panels of the captain's own
    /// (`panel-folded-seed`, tests/fixtures/phone-panels): Survey decides for itself whether it shows and has a title-row
    /// button, and Runners does nothing out of sight; each page reads its panel's store and gives its header short parts.
    /// Completion: open, neither header has words; collapsed, each reads its own, whole and in order, and follows a write on
    /// the computer without being opened; collapsed since before the app started, each still reads them, at the largest text
    /// size and in Arabic too, with no words over the title, the buttons or the screen's edge; a line takes the title's place
    /// with its age after it; out of reach the words leave, so an old state never passes as current, and in reach they return.
    func testFoldedPanels() async throws {
        try await launchJoined()
        _ = try await home("panel-folded-seed")
        try await openPanels()
        for (panel, drawn) in [("phone-survey", "The survey has 14 answers so far"), ("phone-runners", "The machines answer")] {
            XCTAssertTrue(app.webViews.staticTexts[drawn].waitForPresence(timeout: 60), app.debugDescription)
            XCTAssertFalse(foldedWords(panel).exists, "An open panel's header is its title alone")
        }
        picture("panels-folded-open")
        for panel in ["phone-survey", "phone-runners"] { tapOnPhone(foldedTitle(panel), repeatDiscarded: false) }
        reads("phone-survey", "2 to review, 14 answers, NPS 61")
        reads("phone-runners", "CPU 5/12, RAM 40/64, 3 queued, mini resting")
        try await appearances("panels-folded-words", showing: foldedTitle("phone-survey"))
        keepsApart("as it is")
        let said = try voiceOverSays()
        for words in ["2 to review, 14 answers, NPS 61", "CPU 5/12, RAM 40/64, 3 queued, mini resting"] {
            XCTAssertTrue(said.contains { $0.contains(words) }, "VoiceOver never said \"\(words)\", it said \(said)")
        }
        XCTAssertFalse(said.contains { $0.contains("The machines answer") || $0.contains("answers so far") },
                       "Collapsed, the panel's body is out of VoiceOver's reach, which said \(said)")

        // A collapsed panel's page is handed what it missed four times a minute.
        _ = try await home("panel-folded-later")
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")

        // Collapsed before the app started, as on the captain's phone, and never opened since.
        try await relaunchFolded(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")
        picture("panels-folded-large-text")
        keepsApart("at the largest text size")
        try await relaunchFolded(["-AppleLanguages", "(ar)", "-AppleLocale", "ar"])
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")
        picture("panels-folded-arabic")
        keepsApart("in Arabic")
        XCTAssertLessThan(foldedWords("phone-survey").frame.midX, foldedTitle("phone-survey").frame.midX,
                          "Right to left, the words stand to the left of the title")

        try await relaunchFolded([])
        _ = try await home("panel-folded-ended")
        reads("phone-runners", "CI Every check passed on main, 7m")
        XCTAssertTrue(foldedTitle("phone-runners").label.contains("RUNNERS"), "The line's row is still named by its panel")
        picture("panels-folded-line")
        keepsApart("with a line")

        // The computer goes out of reach: 45 seconds after it was last heard, both headers are their titles alone.
        _ = try await home("offline")
        for panel in ["phone-survey", "phone-runners"] {
            XCTAssertTrue(foldedWords(panel).waitForAbsence(timeout: 60), "Out of reach, \(panel) still says \(foldedWords(panel).label)")
        }
        picture("panels-folded-out-of-reach")
        let line = app.otherElements["reach-line"]
        XCTAssertTrue(line.waitForPresence(timeout: 10), app.debugDescription)
        opensSurvey("under the out-of-reach line")
        tapOnPhone(foldedTitle("phone-survey"), repeatDiscarded: false)
        _ = try await home("panel-folded-later")
        _ = try await home("online")
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")

        XCTAssertTrue(line.waitForAbsence(timeout: 20), app.debugDescription)
        opensSurvey("after the line left")
    }

    private func foldedTitle(_ panel: String) -> XCUIElement { app.buttons["panel-header-\(panel)"] }

    private func foldedWords(_ panel: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "panel-summary-\(panel)").firstMatch
    }

    private func openPanels() async throws {
        XCTAssertTrue(app.buttons["tab-panels"].waitForPresence(timeout: 30), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(foldedTitle("phone-survey").waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(foldedTitle("phone-runners").waitForPresence(timeout: 30), app.debugDescription)
    }

    /// Opens the app afresh with `arguments` on Panels, both panels still collapsed.
    private func relaunchFolded(_ arguments: [String]) async throws {
        app.terminate()
        app.launchArguments = arguments
        try await launchPhoneApp(app)
        try await openPanels()
        for panel in ["phone-survey", "phone-runners"] {
            XCTAssertEqual(foldedTitle(panel).value as? String, "folded", "\(panel) stays collapsed across a relaunch")
        }
    }

    /// The header's words as a screen reader is given them: every part, those the row has no room for included.
    private func reads(_ panel: String, _ words: String) {
        let said = NSPredicate(format: "label == %@", words)
        let shown = app.descendants(matching: .any).matching(identifier: "panel-summary-\(panel)").matching(said).firstMatch
        XCTAssertTrue(shown.waitForPresence(timeout: 40),
                      "\(panel) never read \"\(words)\", it reads \(foldedWords(panel).exists ? foldedWords(panel).label : "its title alone")")
    }

    /// What VoiceOver says at each stop after its first, to the end of the screen. XCTest's own tree cannot answer this: on
    /// iOS 27 it lists views hidden from VoiceOver too.
    private func voiceOverSays() throws -> [String] {
        guard #available(iOS 27.0, *) else { XCTFail("XCTest drives VoiceOver from iOS 27"); return [] }
        let voiceOver = XCUIDevice.shared.voiceOverService
        try voiceOver.enable()
        defer { try? voiceOver.disable() }
        var said: [String] = []
        while said.count < 40 {
            let next = try voiceOver.moveForward().utterance
            // At the last stop VoiceOver stays there and says it again.
            if next == said.last { break }
            said.append(next)
        }
        return said
    }

    /// Opened after the out-of-reach line moved the column over a collapsed panel, its header gives its words back to the
    /// body, which is drawn where the page tells VoiceOver it is. WebKit gave the place from before the move until
    /// something drew the page again.
    private func opensSurvey(_ when: String) {
        tapOnPhone(foldedTitle("phone-survey"), repeatDiscarded: false)
        let body = app.webViews.staticTexts["The survey has 15 answers so far"]
        XCTAssertTrue(body.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(foldedWords("phone-survey").waitForAbsence(timeout: 5), "An open panel's header is its title alone")
        waitForPanelDrawing(true, in: self.bodyRoom, "Opened \(when), the panel's body is drawn")
        // The words' box begins at the title's foot; the line's own height, about 23 points, is how far off a stale place is.
        var (said, room) = (CGRect.null, CGRect.null)
        _ = waitForPhonePredicate(NSPredicate { _, _ in
            (said, room) = (body.frame, self.bodyRoom)
            return abs(said.minY - room.minY) < 10
        }, object: nil, timeout: 5)
        XCTAssertLessThan(abs(said.minY - room.minY), 10, "Opened \(when), the body says it is at \(said) and is drawn in \(room)")
    }

    /// Where the first panel's body shows, from its title's foot to the next panel's title.
    private var bodyRoom: CGRect {
        let title = foldedTitle("phone-survey").frame, next = foldedTitle("phone-runners").frame
        return CGRect(x: title.minX, y: title.maxY, width: 200, height: max(0, next.minY - title.maxY))
    }

    /// No header's words stand over its title or its buttons, over the other header or past the screen's edge.
    private func keepsApart(_ how: String) {
        let button = app.buttons["panel-button-phone-survey-answers"]
        XCTAssertTrue(button.exists, "A button that puts up a card stays while the panel is collapsed")
        let title = foldedTitle("phone-survey").frame, words = foldedWords("phone-survey").frame
        let next = foldedTitle("phone-runners").frame, nextWords = foldedWords("phone-runners").frame
        let screen = app.windows.firstMatch.frame
        print("FOLDED PANELS \(how): survey title \(title) words \(words) button \(button.frame), runners title \(next) words \(nextWords), screen \(screen)")
        for (words, titles) in [(words, title), (nextWords, next)] {
            XCTAssertGreaterThan(words.width, 1, "The words are drawn \(how)")
            XCTAssertTrue(words.intersection(titles).isEmpty, "The words stand over the title \(how): \(words) on \(titles)")
            XCTAssertTrue(screen.insetBy(dx: -0.5, dy: 0).contains(words), "The words run past the screen \(how): \(words) in \(screen)")
        }
        XCTAssertTrue(words.intersection(button.frame).isEmpty, "The words stand over the button \(how): \(words) on \(button.frame)")
        XCTAssertLessThanOrEqual(max(title.maxY, words.maxY), min(next.minY, nextWords.minY) + 0.5, "The two headers stand apart \(how)")
    }
}
