import XCTest

/// The cards-share part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-14427, the captain's ask that the iPhone and iPad share a card and read what came in from its link as the Mac
    /// does (docs/card-links.md, "Sharing from the app").
    /// Data: a first mate's decision whose body names a file path and a door password and asks how often a reading
    /// group meets (tests/helpers/phoneShareCard.ts); the test home's share service stand-in takes the copy, and a
    /// viewer, Ana, votes Every week and leaves a note through the link page's own protocol.
    /// INF-15953, the captain's answer that a sharer's first week keeps 7 days and lists 14 and 30 days unavailable with
    /// when they open: the test home has made no link yet, so its week has not started.
    /// INF-19366, the captain's ask for a preview where the link is posted: the sheet shows its picture and title, Create
    /// link pressed before the picture with a typed name is drawn leaves a title with that name at the share service, and the switch turned
    /// off takes it away at Update link.
    /// Completion: the card's menu opens Share, whose sheet shows the finished page and the path among the private
    /// details, and the password by the name before it, with its words and a switch to show them;
    /// a word typed in Hide words is listed as hidden; Link lasts lists 14 and 30 days, held off, as opening after the
    /// first week; Create link hands the link to the system's share sheet and the computer holds one open link; after the
    /// vote the card's count reads "1 vote · 1 note" and its body draws 1 beside Every week; From the link names Ana as
    /// not checked with her note, and Use in my reply puts the quote in the card's reply field, unsent; Remove takes the
    /// note away and the count reads "1 vote · 0 notes"; hiding another word on the shared card and pressing Update link
    /// sends the computer's link a second version; End link leaves no link open.
    func testCardShare() async throws {
        try await launchJoined()
        let fixture = try await home("share-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let path = try XCTUnwrap(fixture["path"] as? String)
        let named = try XCTUnwrap(fixture["named"] as? String)
        let note = try XCTUnwrap(fixture["note"] as? String)
        showCard(title)
        waitForShownBodyRevealed()

        let menu = app.buttons["card-menu"]
        XCTAssertTrue(menu.waitForPresence(timeout: 20), "The card offers no menu\n\(app.debugDescription)")
        XCTAssertEqual(menu.label, "Card menu")
        try await appearances("share-bar", showing: menu)

        // Share from the card's menu: the sheet shows the finished page and the path it found.
        openShare(menu)
        let detail = app.staticTexts.matching(identifier: "share-detail").firstMatch
        XCTAssertTrue(detail.waitForPresence(timeout: 30), "The Share sheet lists no private detail\n\(app.debugDescription)")
        XCTAssertEqual(detail.label, path)
        XCTAssertTrue(app.staticTexts["Possible password or key · 1 time"].exists, app.debugDescription)
        XCTAssertTrue(app.staticTexts.matching(identifier: "share-detail").matching(NSPredicate(format: "label == %@", named)).firstMatch.exists,
                      app.debugDescription)
        XCTAssertTrue(app.switches["Show \(named) on the page"].exists, app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any)["share-preview"].firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        try await appearances("share-sheet", showing: detail)

        // A word typed in Hide words and sent with Return is listed among the hidden words.
        hideWord("group")

        // Link lasts lists the lengths past the first week's 7 days, held off and saying when they open.
        showLaterDays()

        // Preview in posts and chats shows the picture and the title a post would show for the link.
        let posted = app.staticTexts["share-posts-title"]
        XCTAssertTrue(posted.waitForPresence(timeout: 20), "The Share sheet shows no preview for posts\n\(app.debugDescription)")
        XCTAssertTrue(app.images["share-posts-picture"].exists, app.debugDescription)
        let postTitle = posted.label
        XCTAssertTrue(postTitle.hasSuffix("wants your input"), "The preview's title is \(postTitle)")
        try await appearances("share-posts", showing: posted)

        // Create link hands the link to the system's share sheet, a popover from the button on the iPad. It is pressed
        // after a name is typed and before the picture with it is drawn, and the link's preview still carries the name.
        let create = app.buttons["share-create"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == true"), object: create, timeout: 20), .completed,
                       app.debugDescription)
        let nameField = app.textFields["share-name"]
        let scroll = app.scrollViews.containing(.any, identifier: "share-sheet").firstMatch
        for _ in 0..<6 where !nameField.isHittable { scroll.swipeDown(velocity: .slow) }
        focusForPhoneTyping(nameField, in: app)
        _ = try await home("share-previews-hold")
        nameField.typeText("Sam\n")
        // The app gives the picture three seconds from the press, less than the tap's outcome can take to arrive.
        var drawn: Result<PhoneHomeReply, Error>?
        tapOnPhone(create) { drawn = Result { try askPhoneHome("share-previews-draw", since: 0) } }
        let drawing = try XCTUnwrap(drawn).get()
        _ = waitForPhonePredicate(NSPredicate { _, _ in drawing.value != nil }, object: nil, timeout: 40)
        _ = try drawing.answer()
        let activity = app.otherElements["ActivityListView"]
        XCTAssertTrue(activity.waitForPresence(timeout: 30), "Create link brought up no share sheet\n\(app.debugDescription)")
        // The share sheet has no close of its own and goes at a touch outside it (phoneShareDismissPoint): a drag across
        // Share's margin, since a drag down it scrolls Share on the iPad.
        let window = app.windows.firstMatch
        let outside = phoneShareDismissPoint(window: window.frame, sheet: app.otherElements["share-sheet"].frame,
                                             popover: activity.frame)
        let margin = window.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: outside.x - window.frame.minX, dy: outside.y - window.frame.minY))
        dragOutsidePopoverOnPhone(margin, by: CGVector(dx: -20, dy: 0))
        XCTAssertTrue(activity.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["share-close"].exists, "The tap that closed the system's share sheet closed Share too\n\(app.debugDescription)")
        XCTAssertTrue(app.staticTexts["share-link-url"].waitForPresence(timeout: 10), app.debugDescription)
        let opened = try await home("share-card-links", method: "GET")
        XCTAssertEqual(opened["open"] as? Int, 1, "The computer holds no open link after Create link")
        XCTAssertEqual(opened["versions"] as? [Int], [1])
        XCTAssertEqual(opened["posts"] as? [String], ["Sam wants your input"], "Create link pressed after typing a name left another preview")
        // The title as shared holds the hidden word's place, so a Create link that dropped Hide words fails here.
        let titles = opened["titles"] as? [String] ?? []
        XCTAssertEqual(titles.count, 1, "The computer's link has no title: \(opened)")
        XCTAssertFalse(titles.contains { $0.contains("group") }, "Create link shared the hidden word: \(titles)")
        XCTAssertTrue(titles.allSatisfy { $0.contains("How often") }, "Create link shared another title: \(titles)")

        // The name is the preview's title, so another name typed on the shared card alone lets Update link send it, while
        // the field still holds the keyboard.
        let update = app.buttons["share-update"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == false"), object: update, timeout: 20), .completed,
                       "Update link has something to send right after Create link\n\(app.debugDescription)")
        for _ in 0..<6 where !nameField.isHittable { scroll.swipeDown(velocity: .slow) }
        focusForPhoneTyping(nameField, in: app)
        nameField.typeText(" Lee")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == true"), object: update, timeout: 20), .completed,
                       "Update link stayed off after another name was typed\n\(app.debugDescription)")
        nameField.typeText("\n")
        tapOnPhone(app.buttons["share-close"])
        XCTAssertTrue(create.waitForAbsence(timeout: 10), app.debugDescription)

        // A viewer votes Every week and leaves a note: the count and the body follow.
        let voted = try await home("share-card-vote")
        XCTAssertEqual(voted["votes"] as? Int, 1)
        XCTAssertEqual(voted["notes"] as? Int, 1)
        // The count shows only once the computer's counts reach the phone, and reading a missing element's label fails
        // the test at once, so the wait for its words starts after it is there.
        let count = app.buttons["card-link-input"]
        XCTAssertTrue(count.waitForPresence(timeout: 30), "The card shows no count after the vote\n\(app.debugDescription)")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "From the link: 1 vote · 1 note"), object: count, timeout: 30),
                       .completed, "The card's count did not follow the vote\n\(app.debugDescription)")
        waitForShownBodyRevealed()
        // WebKit reads the count drawn inside an option's label as part of that option, so the option VoiceOver reads
        // carries it: "Every week 1" once the vote is drawn, "Every week" before.
        let weekly = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Every week 1")).firstMatch
        XCTAssertTrue(weekly.waitForPresence(timeout: 20), "The body draws no vote count beside Every week\n\(app.debugDescription)")

        // From the link names the viewer as not checked, with her note.
        tapOnPhone(count)
        let row = app.descendants(matching: .any).matching(identifier: "link-input-note").firstMatch
        XCTAssertTrue(row.waitForPresence(timeout: 20), "From the link lists no note\n\(app.debugDescription)")
        let voter = app.staticTexts.matching(identifier: "link-input-voter").firstMatch
        XCTAssertEqual(voter.label.replacingOccurrences(of: "\u{2068}", with: "").replacingOccurrences(of: "\u{2069}", with: ""),
                       "Ana (name not checked)")
        XCTAssertEqual(app.staticTexts.matching(identifier: "link-input-text").firstMatch.label, note)
        try await appearances("link-input-sheet", showing: voter)

        // Use in my reply puts the quote in the card's reply field, unsent.
        tapOnPhone(app.buttons["link-input-use"].firstMatch)
        XCTAssertTrue(row.waitForAbsence(timeout: 10), app.debugDescription)
        let reply = app.textFields["card-reply"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == %@", "A viewer of the link, Ana (name not checked), wrote:\n> \(note)"),
                                             object: reply, timeout: 10), .completed,
                       "The reply holds \(reply.value as? String ?? "nothing")\n\(app.debugDescription)")

        // Remove takes the note away, on the sheet and in the card's count.
        tapOnPhone(count)
        XCTAssertTrue(row.waitForPresence(timeout: 20), "From the link lost the note before Remove\n\(app.debugDescription)")
        tapOnPhone(app.buttons["link-input-remove"].firstMatch)
        XCTAssertTrue(row.waitForAbsence(timeout: 20), "Remove left the note\n\(app.debugDescription)")
        tapOnPhone(app.buttons["link-input-close"])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "From the link: 1 vote · 0 notes"), object: count, timeout: 30),
                       .completed, "The card's count did not follow Remove\n\(app.debugDescription)")

        // Hiding another word on the shared card lets Update link send it: the computer's link holds a second version.
        openShare(menu)
        let end = app.buttons["share-end"]
        XCTAssertTrue(end.waitForPresence(timeout: 30), app.debugDescription)
        hideWord("reads")
        turnPostsOff()
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == true"), object: update, timeout: 20), .completed,
                       "Update link stayed off after a word was hidden\n\(app.debugDescription)")
        tapOnPhone(update)
        try await waitForVersions([2], "Update link")
        let updated = try await home("share-card-links", method: "GET")
        XCTAssertEqual(updated["posts"] as? [String], [], "Update link with the switch off left a readable preview")
        XCTAssertTrue(app.staticTexts["share-posts-says"].waitForPresence(timeout: 20), app.debugDescription)

        // End link leaves no link open. The sheet holds End link off while Update link's answer is on its way.
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "enabled == true"), object: end, timeout: 30), .completed,
                       "End link stayed off after Update link\n\(app.debugDescription)")
        tapOnPhone(end)
        XCTAssertTrue(app.buttons["share-create"].waitForPresence(timeout: 20), "End link left the link\n\(app.debugDescription)")
        let ended = try await home("share-card-links", method: "GET")
        XCTAssertEqual(ended["open"] as? Int, 0, "The computer still holds an open link after End link")
        tapOnPhone(app.buttons["share-close"])
    }

    /// The computer's one open link for the card, waited for until it holds `versions`.
    private func waitForVersions(_ versions: [Int], _ after: String) async throws {
        let links = try await readPhoneUntil(30, read: {
            try await home("share-card-links", method: "GET")
        }) { $0["versions"] as? [Int] == versions }
        XCTAssertEqual(links["open"] as? Int, 1, "\(after) left no open link")
        XCTAssertEqual(links["versions"] as? [Int], versions, "\(after) left the link at \(links)")
    }

    /// Types `word` into the Share sheet's Hide words and sends it with Return, then waits for it among the hidden words.
    /// The field sits below the page's preview, so the sheet is scrolled up until a tap can reach it.
    private func hideWord(_ word: String) {
        let field = app.textFields["share-hide-field"]
        XCTAssertTrue(field.waitForPresence(timeout: 20), "The Share sheet has no Hide words\n\(app.debugDescription)")
        let scroll = app.scrollViews.containing(.any, identifier: "share-sheet").firstMatch
        for _ in 0..<6 where !field.isHittable { scroll.swipeUp(velocity: .slow) }
        focusForPhoneTyping(field, in: app)
        field.typeText("\(word)\n")
        let hidden = app.staticTexts.matching(NSPredicate(format: "identifier == %@ AND label == %@", "share-hidden-word", word)).firstMatch
        XCTAssertTrue(hidden.waitForPresence(timeout: 20), "Hide words did not list \(word)\n\(app.debugDescription)")
    }

    /// Turns Preview in posts and chats off and waits for the line saying Update link takes the link's preview away.
    private func turnPostsOff() {
        let toggle = app.switches["share-posts-switch"]
        XCTAssertTrue(toggle.waitForPresence(timeout: 20), "The Share sheet has no preview switch\n\(app.debugDescription)")
        let scroll = app.scrollViews.containing(.any, identifier: "share-sheet").firstMatch
        for _ in 0..<6 where !toggle.isHittable { scroll.swipeUp(velocity: .slow) }
        // The row's words take no touch; the switch itself sits at its trailing end.
        let knob = toggle.switches.firstMatch
        toggleOnPhone(knob.exists ? knob : toggle)
        XCTAssertTrue(app.staticTexts["share-posts-owed"].waitForPresence(timeout: 20),
                      "The sheet does not say Update link takes the preview away\n\(app.debugDescription)")
        XCTAssertFalse(app.staticTexts["share-posts-says"].exists,
                       "The sheet says what is not true until Update link\n\(app.debugDescription)")
    }

    /// Opens Link lasts, finds 14 and 30 days held off as opening after the first week, photographs the menu and closes it
    /// by picking the 7 days already chosen. A tap at a fixed share of the window's height lands in the iPhone's status
    /// bar, which never reaches the menu.
    private func showLaterDays() {
        let days = app.buttons["share-days"]
        XCTAssertTrue(days.waitForPresence(timeout: 20), "The Share sheet has no Link lasts\n\(app.debugDescription)")
        tapOnPhone(days)
        let later = [14, 30].map { app.buttons["\($0) days, after your first week"] }
        for length in later {
            XCTAssertTrue(length.waitForPresence(timeout: 10), "Link lasts does not list \(length)\n\(app.debugDescription)")
            XCTAssertFalse(length.isEnabled, "Link lasts lets \(length.label) be picked in the first week")
        }
        picture("share-days")
        let chosen = app.buttons.matching(NSPredicate(format: "label == %@ AND selected == true", "7 days")).firstMatch
        XCTAssertTrue(chosen.waitForPresence(timeout: 10), "Link lasts does not mark 7 days chosen\n\(app.debugDescription)")
        tapOnPhone(chosen)
        XCTAssertTrue(later[0].waitForAbsence(timeout: 10), "Link lasts stayed open after 7 days was picked\n\(app.debugDescription)")
    }

    /// The card's menu, then Share once the computer says the card can be shared.
    private func openShare(_ menu: XCUIElement) {
        tapOnPhone(menu)
        let share = app.buttons["card-share"]
        XCTAssertTrue(share.waitForPresence(timeout: 20), "The menu offers no Share\n\(app.debugDescription)")
        tapOnPhone(share)
        XCTAssertTrue(app.buttons["share-close"].waitForPresence(timeout: 10), app.debugDescription)
    }
}

/// Where a touch closes the system's share sheet and leaves the card's Share sheet open, in window points. The system's
/// sheet goes at a touch outside it: on the iPhone it rises from the bottom over the window's lower half, on the iPad it is
/// a popover beside Create link inside Share's centred sheet. A tap outside both closed Share with the popover in phone run
/// 50639366578, so on the iPad the touch lands in Share's left margin (24 points, PhoneTheme.space5) beside the popover. On
/// the iPhone, where the system's sheet spans the window, it lands on the left margin above the sheet's top, or
/// mid-height when the sheet starts near the top.
func phoneShareDismissPoint(window: CGRect, sheet: CGRect, popover: CGRect) -> CGPoint {
    let x = max(sheet.minX, window.minX) + 12
    if x < popover.minX, sheet.minX >= window.minX {
        let shown = sheet.intersection(window)
        return CGPoint(x: x, y: min(max(popover.midY, shown.minY), shown.maxY))
    }
    let sheetTop = popover.minY - window.minY
    return CGPoint(x: x, y: window.minY + (sheetTop > window.height * 0.2 ? sheetTop / 2 : window.height / 2))
}
