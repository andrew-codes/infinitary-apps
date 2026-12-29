import XCTest

/// The cards-notes part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3296, the captain: "something closer to lavish-axi where a small popover shows when i annotate something. i can
    /// then either queue it as-is, or add a comment along with it. then i can queue multiple things before a final send",
    /// and "when i only annotated a range of text, it should be only the range of text that gets highlighted", built for
    /// the phone. INF-3746, the captain: "the annotation related UI on the ios app is ugly.. all kinds of overflow and not
    /// appearing cohesive", built as direction B, and "pay attention to keeping the focused text input in viewport not
    /// scrolled away". INF-4353, the captain: "this annotate button doesn't work at all.. bug?", on a card the pager moved
    /// to. The captain: "after the "point at" annotation selects an element, we should deactivate annotation, not leaving
    /// it still activated". INF-19245, the captain: "selecting some text in a card and then press annotate no longer works -
    /// doesn't do anything", on words in a boxed row. INF-19379: a note's Cancel leaves none of its words selected.
    /// Data: a first mate card whose body holds two paragraphs, a list, a boxed row and a fold, behind a card shown ahead
    /// of it. Completion: the pager moves to the notes card, whose body drew beside the shown card, and words long-pressed
    /// there open the note editor from the selection's Annotate with nothing on it touched before, and after its Cancel a
    /// long press beside those words opens it again; words long-pressed in the boxed row and in the fold's title each open
    /// it naming them;
    /// Point at, then a tap on the first paragraph, opens the note editor under it inside the card, whose
    /// comment stays in view above the keyboard and queues one note, and Point at is off once it picked; words
    /// long-pressed in the second paragraph open it again from the selection's Annotate, and it queues as-is; on an
    /// iPhone on its side the editor's comment stays in view too; the field counts two notes not sent; one send gives
    /// the computer one captain line holding a paragraph note with its comment and a text note with its range; and a
    /// press on a sent note turns the card to its face with nothing reported stale.
    func testCardNotes() async throws {
        app.launchEnvironment["INFINITARY_TEST_CARD_ROW_PROBE"] = "1"
        try await launchJoined()
        let fixture = try await home("note-card")
        let lead = try XCTUnwrap(fixture["lead"] as? String)
        let leadLine = try XCTUnwrap(fixture["leadLine"] as? String)
        let title = try XCTUnwrap(fixture["title"] as? String)
        let part = try XCTUnwrap(fixture["part"] as? String)
        let words = try XCTUnwrap(fixture["words"] as? String)
        let row = try XCTUnwrap(fixture["row"] as? String)
        let fold = try XCTUnwrap(fixture["fold"] as? String)
        let editor = app.descendants(matching: .any).matching(identifier: "note-editor").firstMatch
        verifyAnnotateAfterPaging(from: lead, line: leadLine, to: title, words: words, editor: editor)
        verifyAnnotateNames(row, picture: "0a-annotate-a-boxed-row", editor: editor)
        verifyAnnotateNames(fold, picture: "0b-annotate-a-fold-title", editor: editor)
        let first = app.webViews.staticTexts[part].firstMatch
        XCTAssertTrue(first.waitForPresence(timeout: 20), app.debugDescription)
        let point = app.buttons["point-at"]
        XCTAssertTrue(point.waitForPresence(timeout: 10), app.debugDescription)
        reveal(point); tapOnPhone(point)
        picture("0-point-at-on")
        reveal(first); tapOnPhone(first)
        XCTAssertTrue(editor.waitForPresence(timeout: 10), "Point at did not open the note editor\n\(app.debugDescription)")
        let comment = keyboardInput("note-comment")
        XCTAssertTrue(comment.waitForPresence(timeout: 10), app.debugDescription)
        let excerpt = app.staticTexts["note-excerpt"]
        XCTAssertTrue(excerpt.label.hasPrefix("The release window"), "The editor names \(excerpt.label)\n\(app.debugDescription)")
        waitForSteadyTarget(editor)
        let card = [app.descendants(matching: .any).matching(identifier: "card-frame").firstMatch, app.scrollViews["card-scroll"].firstMatch]
            .first { $0.exists }
        let cardFrame = try XCTUnwrap(card, app.debugDescription).frame
        XCTAssertTrue(cardFrame.insetBy(dx: -0.5, dy: 0).minX <= editor.frame.minX && editor.frame.maxX <= cardFrame.maxX + 0.5,
                      "The editor \(editor.frame) runs past the card \(cardFrame)")
        XCTAssertGreaterThanOrEqual(editor.frame.minY, first.frame.maxY - 0.5, "The editor \(editor.frame) covers its part \(first.frame)")
        XCTAssertFalse(app.popovers.firstMatch.exists, app.debugDescription)
        focusForPhoneTyping(comment, in: app, overWebContent: true)
        var failures: [String] = []
        keyboardViewportProbe("note comment under its part", comment, into: &failures)
        let said = "Say which check this waits for."
        comment.typeText(said)
        picture("1-editor-with-a-comment")
        tapOnPhone(app.buttons["note-queue"])
        XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
        let count = app.staticTexts["queued-notes-count"]
        XCTAssertTrue(count.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(count.label, "1 note not sent")
        XCTAssertFalse(point.isSelected, "Point at stayed on after its pick\n\(app.debugDescription)")
        picture("1a-point-at-off-after-its-pick")
        let second = app.webViews.staticTexts[words].firstMatch
        XCTAssertTrue(second.waitForPresence(timeout: 10), app.debugDescription)
        reveal(second)
        second.press(forDuration: 1.2)
        XCTAssertTrue(openAnnotateFromSelection(), "The selection offers no Annotate\n\(app.debugDescription)")
        XCTAssertTrue(editor.waitForPresence(timeout: 10), "Annotate did not open the note editor\n\(app.debugDescription)")
        picture("2-editor-on-selected-words")
        tapOnPhone(app.buttons["note-queue"])
        XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
        let two = NSPredicate { _, _ in count.exists && count.label == "2 notes not sent" }
        XCTAssertEqual(waitForPhonePredicate(two, object: nil, timeout: 10), .completed, app.debugDescription)
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "queued-note").count, 2)
        // On an iPhone on its side the editor takes the card's foot, and its comment stays in view above the keyboard.
        if phoneTurnedLayout(app) == .onItsSide {
            turnForProbe(.landscapeLeft)
            XCTAssertEqual(phoneShownLayout(app), .onItsSide, "Turned, the app shows the layout read before the turn")
            reveal(point); tapOnPhone(point)
            reveal(first); tapOnPhone(first)
            XCTAssertTrue(editor.waitForPresence(timeout: 10), "Point at did not open the note editor on its side\n\(app.debugDescription)")
            focusForPhoneTyping(comment, in: app, overWebContent: true)
            keyboardViewportProbe("note comment, on its side", comment, into: &failures)
            waitForSteadyTarget(editor)
            // On its side the card may scroll instead of holding a fixed frame; whichever shows bounds what can be seen.
            let side = try XCTUnwrap([app.descendants(matching: .any).matching(identifier: "card-frame").firstMatch,
                                      app.scrollViews["card-scroll"].firstMatch].first { $0.exists }, app.debugDescription)
            XCTAssertTrue(side.frame.insetBy(dx: -0.5, dy: -0.5).contains(editor.frame),
                          "The editor \(editor.frame) runs past the card \(side.frame) on its side")
            XCTAssertTrue(excerpt.exists, app.debugDescription)
            try await dismissKeyboardForProbe()
            let cancel = app.buttons["note-cancel"]
            XCTAssertTrue(waitForPhonePress(cancel), app.debugDescription)
            tapOnPhone(cancel)
            XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
            turnForProbe(.portrait)
        }
        finishKeyboardChecks(failures)
        let send = app.buttons["send-reply"]
        reveal(send)
        // The queued notes in both themes, for the release note's hero pair.
        try await appearances("3-two-notes-queued", showing: count)
        tapOnPhone(send)
        // On the card's back the sent line names each note. The back draws the thread the computer pushed, so once both
        // show the computer's own line is read once: the part with its comment, the words with their range.
        let sent = app.buttons.matching(identifier: "thread-note")
        let ready = NSPredicate { _, _ in sent.count == 2 }
        XCTAssertEqual(waitForPhonePredicate(ready, object: nil, timeout: 20), .completed, app.debugDescription)
        XCTAssertFalse(count.exists, "The sent notes still show as not sent\n\(app.debugDescription)")
        picture("4-notes-in-the-thread")
        let thread = try await home("note-thread", method: "GET")
        let lines = try XCTUnwrap(thread["messages"] as? [[String: Any]])
        let notes = try XCTUnwrap(lines.last { ($0["who"] as? String) == "captain" }?["notes"] as? [[String: Any]])
        XCTAssertEqual(notes.count, 2, "The reply did not carry both notes: \(notes)")
        let whole = notes.first { $0["span"] == nil }
        let ranged = notes.first { $0["span"] != nil }
        XCTAssertEqual(whole?["comment"] as? String, said)
        XCTAssertEqual(whole?["kind"] as? String, "paragraph")
        XCTAssertEqual(ranged?["comment"] as? String, "")
        let excerptWords = try XCTUnwrap(ranged?["excerpt"] as? String)
        XCTAssertFalse(excerptWords.isEmpty)
        XCTAssertTrue(words.contains(excerptWords), "The text note's words \(excerptWords) are not in the paragraph")
        let back = app.descendants(matching: .any).matching(identifier: "card-back").firstMatch
        tapOnPhone(sent.element(boundBy: 0))
        XCTAssertTrue(back.waitForAbsence(timeout: 10), "The note did not turn the card to its face\n\(app.debugDescription)")
        XCTAssertFalse(app.staticTexts["thread-note-status"].exists, app.debugDescription)
        XCTAssertTrue(waitForPhonePress(first), "The noted paragraph is not in view\n\(app.debugDescription)")
        picture("5-note-revealed-on-the-face")
    }

    /// INF-4353: the pager moves from the card shown first to the notes card, whose body drew beside it with no pane
    /// listening. Words long-pressed there, before Point at, any note or any other touch on that card, open the note editor
    /// from the selection's Annotate.
    private func verifyAnnotateAfterPaging(from lead: String, line: String, to title: String, words: String, editor: XCUIElement) {
        XCTAssertTrue(cardHeading(lead).waitForPresence(timeout: 10), "\(lead) is not the card shown first\n\(app.debugDescription)")
        waitForShownBodyRevealed()
        // INF-6042: the first long press in a card body sets up UIKit's keyboard tracking and opens its keyboard
        // connection, once per launch, on the main thread; a tap does neither. On a busy runner that setup held the main
        // thread 0.57 s, against 0.02 s on a quiet one, so the notes card's selection began after its 1.2 s hold had
        // ended and no menu came. A long press on the shown card's words pays it here, and a tap beside its selection
        // clears it. XCTest waits for the main thread to idle before each action, so the notes card's press starts
        // with that setup done, and nothing on the notes card is touched before it.
        let shownLine = app.webViews.staticTexts[line].firstMatch
        XCTAssertTrue(shownLine.waitForPresence(timeout: 20), app.debugDescription)
        reveal(shownLine)
        shownLine.press(forDuration: 1.2)
        tapOnPhone(shownLine.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.5)), steady: shownLine)
        let menuItem = app.menuItems.firstMatch, annotate = app.buttons["Annotate"]
        let menuGone = NSPredicate { _, _ in !menuItem.exists && !annotate.exists }
        XCTAssertEqual(waitForPhonePredicate(menuGone, object: nil, timeout: 10), .completed,
                       "The shown card's selection menu stayed\n\(app.debugDescription)")
        let probe = app.descendants(matching: .any).matching(identifier: "card-row-probe").firstMatch
        let beside = NSPredicate { _, _ in probe.exists && probe.label.hasPrefix("beside drawn") }
        XCTAssertEqual(waitForPhonePredicate(beside, object: nil, timeout: 30), .completed,
                       "The notes card's body never drew beside the shown card: \(probe.label)")
        chromeBackOnPhone(in: app)
        tapOnPhone(app.buttons["next-card"])
        let titles = app.staticTexts.matching(identifier: "card-title")
        let settled = NSPredicate { _, _ in titles.count == 1 && titles.firstMatch.label == title }
        XCTAssertEqual(waitForPhonePredicate(settled, object: nil, timeout: 10), .completed,
                       "The pager never settled on \(title)\n\(app.debugDescription)")
        XCTAssertTrue(probe.label.contains("arrived drawn"), "\(title) arrived before its body drew: \(probe.label)")
        waitForShownBodyRevealed()
        let selected = app.webViews.staticTexts[words].firstMatch
        XCTAssertTrue(selected.waitForPresence(timeout: 20), app.debugDescription)
        reveal(selected)
        selected.press(forDuration: 1.2)
        XCTAssertTrue(openAnnotateFromSelection(), "The selection offers no Annotate\n\(app.debugDescription)")
        XCTAssertTrue(editor.waitForPresence(timeout: 10),
                      "Annotate on a card the pager moved to did not open the note editor\n\(app.debugDescription)")
        picture("0-annotate-after-paging")
        let cancel = app.buttons["note-cancel"]
        XCTAssertTrue(waitForPhonePress(cancel), app.debugDescription)
        tapOnPhone(cancel)
        XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
        // INF-19379: a word Cancel left selected took the next long press beside it, which then opened no menu.
        picture("0c-cancelled-note-leaves-no-selection")
        selected.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).press(forDuration: 1.2)
        XCTAssertTrue(openAnnotateFromSelection(),
                      "A long press beside a cancelled note's words offers no Annotate\n\(app.debugDescription)")
        XCTAssertTrue(editor.waitForPresence(timeout: 10),
                      "Annotate beside a cancelled note's words did not open the note editor\n\(app.debugDescription)")
        XCTAssertTrue(waitForPhonePress(cancel), app.debugDescription)
        tapOnPhone(cancel)
        XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// INF-19245: words long-pressed outside any paragraph or list item open the note editor naming words of theirs.
    private func verifyAnnotateNames(_ words: String, picture name: String, editor: XCUIElement) {
        // A fold's title reads as a control, not static text, and the page's own groups repeat the words they hold.
        let text = app.webViews.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS %@ AND elementType != %d", words, XCUIElement.ElementType.other.rawValue)).firstMatch
        XCTAssertTrue(text.waitForPresence(timeout: 10), "The card never shows \(words)\n\(app.debugDescription)")
        reveal(text)
        // Near its start: a fold's title is as wide as the card, and its words may end before its middle.
        text.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)).press(forDuration: 1.2)
        XCTAssertTrue(openAnnotateFromSelection(), "The selection in \(words) offers no Annotate\n\(app.debugDescription)")
        XCTAssertTrue(editor.waitForPresence(timeout: 10), "Annotate on \(words) did not open the note editor\n\(app.debugDescription)")
        let excerpt = app.staticTexts["note-excerpt"].label
        XCTAssertFalse(excerpt.isEmpty, app.debugDescription)
        XCTAssertTrue(words.contains(excerpt), "The editor names \(excerpt), not words of \(words)")
        picture(name)
        let cancel = app.buttons["note-cancel"]
        reveal(cancel)
        XCTAssertTrue(waitForPhonePress(cancel), app.debugDescription)
        tapOnPhone(cancel)
        XCTAssertTrue(editor.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// Chooses Annotate in the selection's menu, past its next-page arrow when the menu is narrower than its items.
    private func openAnnotateFromSelection() -> Bool {
        for _ in 0..<4 {
            for item in [app.menuItems["Annotate"], app.buttons["Annotate"]] where item.waitForPresence(timeout: 2) {
                tapOnPhone(item)
                return true
            }
            let more = app.buttons.matching(NSPredicate(format: "label IN %@", ["Forward", "Show more items", "more"])).firstMatch
            guard more.exists else { return false }
            tapOnPhone(more)
        }
        return false
    }
}
