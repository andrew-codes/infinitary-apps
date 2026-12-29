import XCTest

/// The cards-place part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3124, the captain: "interacting with a thread on a card: currently, it auto scroll down to the latest message
    /// update at the bottom. That disrupts my flow", with direction B and the jump down whenever they read above.
    /// Data: a first mate card whose fourteen-message thread is longer than its back on the iPhone and the iPad, then two new first mate lines.
    /// Completion: the back opens at its foot with no jump down; scrolled to its start it shows a plain arrow; the two
    /// new lines leave the first message where it was and count "↓ 2 new"; the jump goes to the first of them; then, at
    /// its foot, a reply and the stand-in first mate's answer stay in view with no jump down, and still do once the
    /// message box below the card grows by that last turn and shortens the thread from below.
    func testThreadKeepsItsPlace() async throws {
        try await launchJoined()
        let fixture = try await home("place-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let first = try XCTUnwrap(fixture["first"] as? String)
        let count = try XCTUnwrap(fixture["count"] as? Int)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        let cue = app.buttons["thread-cue"]
        XCTAssertTrue(cue.waitForPresence(timeout: 10), app.debugDescription)
        reveal(cue); tapOnPhone(cue)
        let back = app.descendants(matching: .any).matching(identifier: "card-back").firstMatch
        XCTAssertTrue(back.waitForPresence(timeout: 10), app.debugDescription)
        let thread = app.scrollViews["card-thread"]
        let jump = app.buttons["thread-jump"]
        let opening = back.staticTexts[first]
        waitForSteadyTarget(thread)
        XCTAssertFalse(jump.exists, "The thread opened above its foot\n\(app.debugDescription)")
        for _ in 0..<8 where !(opening.exists && opening.isHittable) { thread.swipeDown() }
        waitForSteadyTarget(opening)
        XCTAssertTrue(opening.isHittable, "The thread's first message cannot be reached\n\(app.debugDescription)")
        XCTAssertTrue(jump.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(jump.label, "↓")
        let before = opening.frame
        picture("1-thread-read-from-its-start")
        let more = try await home("place-card-more")
        let added = try XCTUnwrap(more["added"] as? String)
        let label = app.staticTexts["thread-count"]
        let arrived = NSPredicate { _, _ in label.exists && label.label == "THREAD · \(count + 2)" }
        XCTAssertEqual(waitForPhonePredicate(arrived, object: nil, timeout: 20), .completed, app.debugDescription)
        let counted = NSPredicate { _, _ in jump.exists && jump.label == "↓ 2 NEW" }
        XCTAssertEqual(waitForPhonePredicate(counted, object: nil, timeout: 10), .completed, app.debugDescription)
        waitForSteadyTarget(opening)
        XCTAssertEqual(opening.frame.minY, before.minY, accuracy: 1, "A new line moved the thread\n\(app.debugDescription)")
        picture("2-two-new-below")
        tapOnPhone(jump)
        let firstNew = back.staticTexts[added]
        XCTAssertTrue(waitForPhonePress(firstNew), "The jump did not reach the first new line\n\(app.debugDescription)")
        picture("3-at-the-new-lines")
        // At its foot the thread follows: after an exchange the captain's reply and the answer are in view, and no jump
        // down shows. INF-4241 cut a second exchange, which repeated the first.
        let answer = try XCTUnwrap(fixture["replyAnswer"] as? String)
        let reply = app.textFields["card-reply"]
        let send = app.buttons["send-reply"]
        for exchange in [1] {
            XCTAssertFalse(jump.exists, "The thread left its foot before exchange \(exchange)\n\(app.debugDescription)")
            // The answer reaches the thread and the message box's last turn in either order. The home holds the box's
            // read, so the answer is drawn at the foot first and the box grows after it, shortening the thread from below:
            // the order that once left the answer under the thread's lower edge.
            _ = try await home("hold-card-action", body: #"{"channel":"inf:conversation:last-turn"}"#)
            let words = "Exchange \(exchange): go ahead with Thursday."
            reveal(reply); focusForPhoneTyping(reply, in: app); reply.typeText(words)
            reveal(send); tapOnPhone(send)
            // A line just added reads no tap point while the thread scrolls it into view, so each line is first read inside
            // the thread's frame, then as pressable.
            let sent = back.staticTexts[words]
            XCTAssertTrue(waitForInThread(sent, thread), "The reply is not in view\n\(app.debugDescription)")
            XCTAssertTrue(waitForPhonePress(sent), "The reply is not in view\n\(app.debugDescription)")
            let answers = back.staticTexts.matching(NSPredicate(format: "label == %@", answer))
            let answered = NSPredicate { _, _ in answers.count == exchange }
            XCTAssertEqual(waitForPhonePredicate(answered, object: nil, timeout: 30), .completed, app.debugDescription)
            let latest = answers.element(boundBy: exchange - 1)
            XCTAssertTrue(waitForInThread(latest, thread), "Answer \(exchange) is not in view\n\(app.debugDescription)")
            XCTAssertTrue(waitForPhonePress(latest), "Answer \(exchange) is not in view\n\(app.debugDescription)")
            XCTAssertFalse(jump.exists, "Answer \(exchange) was counted, not shown\n\(app.debugDescription)")
            // Beside the card the last turn shows only in a focused box, so the box takes focus before the held read is
            // let go, and the growth the step reads still comes after the answer is drawn.
            focusBoxForLastTurn()
            _ = try await home("card-action-held")
            _ = try await home("release-card-action")
            let lastReply = app.descendants(matching: .any).matching(identifier: "last-turn-reply").firstMatch
            let grown = NSPredicate { _, _ in lastReply.exists && lastReply.label == answer }
            XCTAssertEqual(waitForPhonePredicate(grown, object: nil, timeout: 20), .completed, app.debugDescription)
            XCTAssertTrue(waitForInThread(latest, thread),
                          "Answer \(exchange) left the thread's view as the message box grew\n\(app.debugDescription)")
            XCTAssertFalse(jump.exists, "The message box growing moved the thread off its foot\n\(app.debugDescription)")
        }
        picture("4-following-at-the-foot")
    }

    /// Whether `line` comes to sit wholly inside the thread's own frame, read from frames alone.
    private func waitForInThread(_ line: XCUIElement, _ thread: XCUIElement) -> Bool {
        let inside = NSPredicate { _, _ in
            line.exists && !line.frame.isEmpty && thread.frame.contains(line.frame)
        }
        return waitForPhonePredicate(inside, object: nil, timeout: 10) == .completed
    }
}
