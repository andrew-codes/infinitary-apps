import XCTest

/// The card-questions part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// The desktop's question stepper on the phone (docs/keyboard.md, "Moving between a card's questions"), built from the
    /// captain's ask for "a quick way for people to jump between decisions" on a decision card, with keys to "switch
    /// between decisions, and change their options all using keyboards smoothly". Data: the phone home's `question-card`,
    /// a decision asking three questions, each after a section of reading, so the last starts below the card's room.
    /// Completion: the footer's count reads 3 to answer, the questions being required, between a previous and a next arrow; the previous arrow from no
    /// question goes round to the last question and brings it into the card's view, the next arrow from there goes round
    /// to the first; once the first is answered a tap on the count brings the next unanswered question, the second; from
    /// a keyboard ⌘J goes on to the third with its focus, so the number key 1 picks its first option, and ⇧⌘J twice goes
    /// back to the first. It fails when a step leaves its question outside the card's view or a key leaves focus behind.
    func testCardQuestionSteps() async throws {
        try await launchJoined()
        let fixture = try await home("question-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let questions = try XCTUnwrap(fixture["questions"] as? [String])
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        let count = app.buttons["card-answers"]
        let previous = app.buttons["card-question-previous"]
        let next = app.buttons["card-question-next"]
        XCTAssertTrue(count.waitForPresence(timeout: 20), app.debugDescription)
        waitForCount("3 to answer")
        XCTAssertTrue(previous.exists && next.exists, app.debugDescription)
        let legends = questions.map { app.webViews.staticTexts[$0].firstMatch }
        XCTAssertTrue(legends[2].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(inCardView(legends[2]), "The last question already showed, so no step could prove it moved")
        picture("card-questions-footer")
        tapOnPhone(previous)
        waitInView(legends[2], "the previous arrow from no question")
        try await appearances("card-questions-stepped", showing: previous)
        tapOnPhone(next)
        waitInView(legends[0], "the next arrow from the last question")
        // WebKit offers the radio only through its label's words, so a tap on them picks it.
        let tuesday = app.webViews.staticTexts["Tuesday"].firstMatch
        XCTAssertTrue(tuesday.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(tuesday)
        waitForCount("2 to answer")
        tapOnPhone(count)
        waitInView(legends[1], "the count after the first question was answered")
        try await pressPhoneKey("j", modifiers: .command, in: app)
        waitInView(legends[2], "⌘J from the second question")
        // The number keys are the body page's own, not the app's key commands, so backboardd records no registration
        // for pressPhoneKey to wait on: the key goes once, and the count is what shows the page took it.
        app.typeKey("1", modifierFlags: [])
        waitForCount("1 to answer")
        try await pressPhoneKey("j", modifiers: [.command, .shift], in: app)
        try await pressPhoneKey("j", modifiers: [.command, .shift], in: app)
        waitInView(legends[0], "⇧⌘J twice from the third question")

        // INF-8777's approved plan: even a playable card steps through named questions, but staged settings do not.
        let preview = try await home("preview-question-card")
        let previewTitle = try XCTUnwrap(preview["title"] as? String)
        XCTAssertTrue(cardHeading(previewTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        // INF-8777's approved plan: a playable card counts in a decision's words, its required questions still to answer.
        waitForCount("3 to answer")
        XCTAssertTrue(previous.exists && next.exists, app.debugDescription)
        picture("preview-card-questions-footer")
        tapOnPhone(previous)
        waitInView(legends[2], "the previous arrow on a playable card")
        try await pressPhoneKey("j", modifiers: .command, in: app)
        waitInView(legends[0], "⌘J wraps to the playable card's first question")
        try await pressPhoneKey("j", modifiers: [.command, .shift], in: app)
        waitInView(legends[2], "⇧⌘J returns to the playable card's last question")
        picture("preview-card-questions-stepped")

        let settings = try await home("preview-settings-card")
        let settingsTitle = try XCTUnwrap(settings["title"] as? String)
        XCTAssertTrue(cardHeading(settingsTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        // Its hidden field and staged setting count as picked (INF-8777).
        XCTAssertTrue(app.staticTexts["2 of 2 picked · 1 changed"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(count.exists || previous.exists || next.exists, app.debugDescription)
        // A native shortcut would give the WebView first responder even when there is no question to focus.
        let reply = keyboardInput("card-reply")
        focusForPhoneTyping(reply, in: app)
        let questionChords: [XCUIElement.KeyModifierFlags] = [.command, [.command, .shift]]
        for modifiers in questionChords {
            app.typeKey("j", modifierFlags: modifiers)
            XCTAssertEqual(reply.value(forKey: "hasKeyboardFocus") as? Bool, true, "A settings-only shortcut moved focus out of the reply")
        }
        try await dismissKeyboardForProbe()

        // INF-4425, the captain: "change the pill to "default" in such cases ... and footer says "2 defaults"?". Data: the
        // phone home's `default-card`, one required question and a select the captain may skip with Friday marked.
        // Completion: the select's line reads Default: Friday and the count 1 to answer · 1 default, as on the Mac.
        let defaults = try await home("default-card")
        let defaultTitle = try XCTUnwrap(defaults["title"] as? String)
        let defaultLine = try XCTUnwrap(defaults["defaultLine"] as? String)
        XCTAssertTrue(cardHeading(defaultTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        XCTAssertTrue(app.webViews.staticTexts[defaultLine].firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        waitForCount("1 to answer · 1 default")
        picture("card-questions-default")

        // INF-8777's approved plan: the same card with a drawing of its own asks its questions the same way, so its
        // select still reads Default: Friday and the count 1 to answer · 1 default.
        let previewDefaults = try await home("preview-default-card")
        let previewDefaultTitle = try XCTUnwrap(previewDefaults["title"] as? String)
        XCTAssertTrue(cardHeading(previewDefaultTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        XCTAssertTrue(app.webViews.staticTexts[defaultLine].firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        waitForCount("1 to answer · 1 default")
        picture("preview-card-questions-default")

        // INF-7092's approved plan: Google's question shows its choices as footer buttons in Google's own labels, checked
        // "at phone width with Gmail's four labels". Data: the phone home's `google-question-card`, Gmail's question about
        // a send with the Google stand-in's four choices. Completion: each choice is a button inside the screen's width
        // that a tap can reach, and no two cover each other. It fails when a long label pushes a button off the screen or
        // over another.
        let google = try await home("google-question-card")
        let googleTitle = try XCTUnwrap(google["title"] as? String)
        let googleQuestion = try XCTUnwrap(google["question"] as? String)
        let choices = try XCTUnwrap(google["actions"] as? [String])
        XCTAssertEqual(choices.count, 4, "Gmail's question offers four choices")
        XCTAssertTrue(cardHeading(googleTitle).waitForPresence(timeout: 10), app.debugDescription)
        // The footer's buttons stay disabled until the body is drawn, and the body view may not exist yet when the
        // heading shows, so the step waits for Google's question line in the body itself.
        XCTAssertTrue(app.webViews.staticTexts[googleQuestion].firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        let screen = app.windows.firstMatch.frame
        let buttons = choices.map { app.buttons["card-action-\($0)"].firstMatch }
        // Where the choices outgrow the quarter of the screen the pinned foot may take, they follow the body in the card's
        // scroller (docs/ios.md, "The choices stay at the foot"), and a person scrolls to them, as the step does.
        let scroll = app.scrollViews["card-scroll"].firstMatch
        let inView = { (id: String) in
            let held = scroll.buttons["card-action-\(id)"].firstMatch
            return !held.exists || scroll.frame.insetBy(dx: -0.5, dy: -0.5).contains(held.frame)
        }
        for _ in 0..<8 where !choices.allSatisfy(inView) {
            scroll.swipeUp()
            waitForSteadyTarget(scroll)
        }
        for (id, button) in zip(choices, buttons) {
            XCTAssertTrue(button.waitForPresence(timeout: 10), "No button for \(id)\n\(app.debugDescription)")
            let tappable = NSPredicate { _, _ in button.isEnabled && button.isHittable }
            XCTAssertEqual(waitForPhonePredicate(tappable, object: nil, timeout: 10), .completed,
                           "\(button.label) cannot be tapped")
            XCTAssertTrue(screen.insetBy(dx: -0.5, dy: -0.5).contains(button.frame),
                          "\(button.label) at \(button.frame) runs past the screen \(screen)")
        }
        for (index, one) in buttons.enumerated() {
            for other in buttons[(index + 1)...] {
                XCTAssertFalse(one.frame.insetBy(dx: 0.5, dy: 0.5).intersects(other.frame),
                               "\(one.label) at \(one.frame) covers \(other.label) at \(other.frame)")
            }
        }
        picture("card-questions-google-buttons")

        // INF-7994, the captain: "careful review vs not is an orthogonal choice that should not affect the technical
        // decisions", answered by a tick the app draws on each part's row. Data: the phone home's `plan-careful-card`, a
        // plan of three parts whose approach question offers no careful review, the second part recommended for one.
        // Completion: each approach option and each part's tick shows its words on the phone, and the only words
        // naming careful review are the three ticks'. It fails when the strip draws no tick or an approach offers careful
        // review. INF-7986's plan, the captain's picks "After the plan's questions, before its folded sections" and "Move
        // it down beside the list, after your questions": the opening sentence, the question, the chart's ticks, the one
        // step only the captain can do, then the folded section, top to bottom, the step drawn once, in the body only.
        let plan = try await home("plan-careful-card")
        let planTitle = try XCTUnwrap(plan["title"] as? String)
        let approaches = try XCTUnwrap(plan["approaches"] as? [String])
        let ticks = try XCTUnwrap(plan["ticks"] as? [String])
        XCTAssertTrue(cardHeading(planTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        for words in approaches + ticks {
            XCTAssertTrue(app.webViews.staticTexts[words].firstMatch.waitForPresence(timeout: 10),
                          "No \(words) on the plan card\n\(app.debugDescription)")
        }
        let careful = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "careful review"))
        XCTAssertEqual(careful.allElementsBoundByIndex.map(\.label).sorted(), ticks.sorted(),
                       "Words other than the ticks name careful review\n\(app.debugDescription)")
        let step = try XCTUnwrap(plan["step"] as? String), fold = try XCTUnwrap(plan["fold"] as? String)
        let opening = try XCTUnwrap(plan["opening"] as? String)
        let steps = app.webViews.staticTexts.matching(NSPredicate(format: "label == %@", step))
        XCTAssertTrue(steps.firstMatch.waitForPresence(timeout: 10), "No step on the plan card\n\(app.debugDescription)")
        XCTAssertEqual(steps.count, 1, "The step shows more than once\n\(app.debugDescription)")
        XCTAssertFalse(app.descendants(matching: .any)["card-required-actions"].exists,
                       "The phone draws the plan's steps above its body too\n\(app.debugDescription)")
        // WebKit reports a <summary> as a button on one launch and as static text on the next, so the fold is found by
        // its words whatever its type.
        let folded = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", fold)).firstMatch
        XCTAssertTrue(folded.waitForPresence(timeout: 10), "No folded section on the plan card\n\(app.debugDescription)")
        let order = [opening, approaches[0], ticks[0], step].map { app.webViews.staticTexts[$0].firstMatch.frame.minY }
            + [folded.frame.minY]
        XCTAssertEqual(order, order.sorted(), "Opening, question, ticks, step and fold run out of order: \(order)")
        picture("card-questions-plan-careful")

        // INF-9448 (INF-9424 part 1): batch project-setup card on the phone draws each project row with its tick, note
        // and suggested settings; opening a row changes a setting away from its suggestion, unticking another row skips
        // it, and tapping Add projects sets up only the ticked project with the chosen setting before the batch wake lands.
        let batch = try await home("batch-setup-card")
        let batchTitle = try XCTUnwrap(batch["title"] as? String)
        XCTAssertTrue(cardHeading(batchTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        let alphaLabel = app.webViews.staticTexts["alpha-service"].firstMatch
        let betaLabel = app.webViews.staticTexts["beta-cli"].firstMatch
        XCTAssertTrue(alphaLabel.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(betaLabel.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Main service"].firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        picture("card-questions-batch-setup")
        let alphaSuggested = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH %@", "Suggested")).firstMatch
        XCTAssertTrue(alphaSuggested.waitForPresence(timeout: 10), app.debugDescription)
        reveal(alphaSuggested)
        tapOnPhone(alphaSuggested)
        let quickOption = app.webViews.staticTexts["Quick"].firstMatch
        XCTAssertTrue(quickOption.waitForPresence(timeout: 10),
                      "Expected alpha-service settings to open with Quick rigor\n\(app.debugDescription)")
        reveal(quickOption)
        tapOnPhone(quickOption)
        reveal(betaLabel)
        tapOnPhone(betaLabel)
        let addProjects = app.buttons["card-action-add"]
        waitUntilEnabled(addProjects)
        reveal(addProjects)
        tapOnPhone(addProjects)
        let batchResult = try await readPhoneUntil(20, read: {
            try await home("batch-setup-result", method: "GET")
        }) { $0["done"] as? Bool == true }
        XCTAssertEqual(batchResult["done"] as? Bool, true, "Batch setup never finished: \(batchResult)")
        let addedRepos = try XCTUnwrap(batchResult["repos"] as? [[String: Any]])
        XCTAssertEqual(addedRepos.count, 1, "Expected only the ticked project to be added: \(addedRepos)")
        XCTAssertEqual(addedRepos.first?["name"] as? String, "alpha-service")
        XCTAssertEqual(addedRepos.first?["rigor"] as? String, "quick")
        let rows = try XCTUnwrap(batchResult["rows"] as? [[String: Any]])
        XCTAssertEqual(rows.count, 2, "Expected both batch rows in outcome: \(rows)")
        XCTAssertEqual(rows.first?["name"] as? String, "alpha-service")
        XCTAssertEqual(rows.first?["outcome"] as? String, "added")
        XCTAssertEqual(rows.last?["name"] as? String, "beta-cli")
        XCTAssertEqual(rows.last?["outcome"] as? String, "not-ticked")
    }

    /// The count's first part (3 to answer while required questions wait, INF-4425); later parts follow it after a dot.
    private func waitForCount(_ words: String) {
        let count = app.buttons["card-answers"]
        let read = NSPredicate { _, _ in count.exists && (count.label == words || count.label.hasPrefix(words + " · ")) }
        XCTAssertEqual(waitForPhonePredicate(read, object: nil, timeout: 10), .completed,
                       "The count never read \(words): \(count.exists ? count.label : "missing")")
    }

    /// Wholly inside the card's scroller, which the pinned choices sit under.
    private func inCardView(_ element: XCUIElement) -> Bool {
        let scroll = app.scrollViews["card-scroll"].firstMatch
        return element.exists && scroll.exists && scroll.frame.insetBy(dx: -1, dy: -1).contains(element.frame)
    }

    private func waitInView(_ element: XCUIElement, _ step: String) {
        let shown = NSPredicate { [self] _, _ in inCardView(element) }
        XCTAssertEqual(waitForPhonePredicate(shown, object: nil, timeout: 10), .completed,
                       "After \(step), \(element.label) lay outside the card's view: \(element.frame) in \(app.scrollViews["card-scroll"].firstMatch.frame), its body at \(app.webViews["card-body"].firstMatch.frame)")
    }
}
