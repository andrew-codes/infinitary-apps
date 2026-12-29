import XCTest

/// The cards-top-bar part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-6136, the captain: "now the header area is sticky and takes a massive vertical space, leaving not much space
    /// for card content, and the bottom action buttons area can't even show. i do appreciate a sticky header but i think
    /// it should limit to only the top bar to provide the minimize button row (whose Y offset seems off too, but
    /// vertically centered on the same line as the text line)".
    /// Data: a crewmate's decision with the tallest head a card draws (task key, place, model, a four-line title and a
    /// revised line), a body several screens long with a required question, three choices and a thread, beside a short
    /// first mate card.
    /// Completion, on an upright iPhone, for both cards, as each first shows and after the thread, a revision and Card, a
    /// choice pressed with the question unanswered, a swipe to the neighbour and back, and a turn onto the side and back:
    /// only a 44-point bar stays in place, the minus's centre sits on its line's centre, the title scrolls away with the
    /// body, and every choice can be pressed at rest or after one scroll to the body's end. Each step's problems are
    /// gathered and reported together, so a failing run names every step that broke.
    func testCardTopBar() async throws {
        try await launchJoined()
        let fixture = try await home("top-bar-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let shortTitle = try XCTUnwrap(fixture["shortTitle"] as? String)
        var problems: [String] = []
        showCard(title)
        waitForShownBodyRevealed()
        problems += topBarProblems("1 first shown")
        // The release note's hero pair: the card at rest, its bar, title and body's start, in both appearances.
        try await appearances("top-bar-hero", showing: app.buttons["put-aside-card"])
        try await verifyCardReport()
        problems += readingFullScreenProblems()

        // The thread, the crewmate's revision while it shows, then Card back to the face.
        let cue = app.buttons["thread-cue"]
        XCTAssertTrue(cue.waitForPresence(timeout: 10), app.debugDescription)
        reveal(cue); tapOnPhone(cue)
        let back = app.descendants(matching: .any).matching(identifier: "card-back").firstMatch
        XCTAssertTrue(back.waitForPresence(timeout: 10), app.debugDescription)
        let revised = try await home("top-bar-card-revise")
        let added = try XCTUnwrap(revised["added"] as? String)
        let cardButton = app.buttons["thread-return"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'updated'"), object: cardButton, timeout: 20), .completed,
                       app.debugDescription)
        tapOnPhone(cardButton)
        XCTAssertTrue(back.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts[added].waitForPresence(timeout: 10), app.debugDescription)
        problems += topBarProblems("2 thread, revision and Card")

        // A choice pressed with the required question unanswered keeps the card and says the question waits.
        let both = app.buttons["card-action-both"]
        reveal(both); tapOnPhone(both)
        XCTAssertTrue(app.staticTexts["card-error"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(cardHeading(title).exists, "The default choice was sent with its required question unanswered")
        problems += topBarProblems("3 choice with the question unanswered")

        // A swipe to the neighbour, whose short card keeps the same bar, and back.
        cardHeading(title).swipeLeft()
        if !cardHeading(shortTitle).waitForPresence(timeout: 10) { cardHeading(title).swipeRight() }
        XCTAssertTrue(cardHeading(shortTitle).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        problems += topBarProblems("4a the short neighbour")
        cardHeading(shortTitle).swipeRight()
        if !cardHeading(title).waitForPresence(timeout: 10) { cardHeading(shortTitle).swipeLeft() }
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        problems += topBarProblems("4b back from the neighbour")

        // On its side and upright again.
        let minus = app.buttons["put-aside-card"]
        turnPhone(to: .landscapeLeft, in: app, moving: minus)
        picture("top-bar-on-its-side")
        turnPhone(to: .portrait, in: app, moving: minus)
        problems += topBarProblems("5 turned on its side and back")

        XCTAssertTrue(problems.isEmpty, problems.joined(separator: "\n"))
    }

    /// INF-14415, the captain's choice "Privately to Infinitary Labs, typed facts only, no words" (docs/sharing.md, "A
    /// report of a model's words"): the crewmate's card offers Report in its bar, whose sheet asks why and lists what
    /// would go, the writer as the computer's preview names it. This test home's build has no address to send reports to,
    /// so with a reason picked Send stays off and the line under it says so; Cancel leaves the card as it was.
    private func verifyCardReport() async throws {
        let flag = app.buttons["card-report"]
        XCTAssertTrue(flag.waitForPresence(timeout: 10), "A crewmate's card offers Report: \(app.debugDescription)")
        XCTAssertEqual(flag.label, "Report this card")
        tapOnPhone(flag)
        let send = app.buttons["report-send"]
        XCTAssertTrue(send.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(send.isEnabled, "Send waits for a reason")
        XCTAssertEqual(app.staticTexts["report-fact-1"].label, "That it was a card")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "That a crewmate wrote it"),
                                             object: app.staticTexts["report-fact-2"], timeout: 10), .completed, app.debugDescription)
        let reason = app.buttons["report-reason-violent"]
        tapOnPhone(reason)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "selected == true"), object: reason, timeout: 10), .completed,
                       app.debugDescription)
        let line = app.staticTexts["report-line"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH %@", "has no address to send reports to."),
                                             object: line, timeout: 10), .completed, app.debugDescription)
        XCTAssertFalse(send.isEnabled, "A computer with no address to send to keeps Send off")
        XCTAssertTrue(app.staticTexts["report-never"].exists, app.debugDescription)
        try await appearances("report-sheet", showing: reason)
        tapOnPhone(app.buttons["report-cancel"])
        XCTAssertTrue(send.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// Drags the card's words up a third of the scroller, which steps the top bar aside, or down a sixth, which brings it
    /// back, and says whether a line in view moved by the finger's travel alone.
    private func fingerHoldsTheLine(scroll: XCUIElement, body: XCUIElement, tabs: XCUIElement, up: Bool) -> [String] {
        let step = up ? "the drag that stepped the top bar aside" : "the drag back that brought the top bar again"
        if up ? !tabs.waitForPresence(timeout: 5) : !tabs.waitForAbsence(timeout: 5) {
            return ["full screen: the top bar was \(up ? "away" : "there") before \(step)"]
        }
        let travel = (scroll.frame.height * (up ? 1.0 / 3 : 1.0 / 6)).rounded()
        // The finger goes down level with the line it measures, one of the words standing whole in the half the drag leaves
        // from, so the line has the travel's room ahead of it and stays in view to be read again.
        let line = body.staticTexts.allElementsBoundByIndex.first { element in
            let frame = element.frame
            return frame.height > 0 && frame.minY > scroll.frame.minY + 8 && frame.maxY < scroll.frame.maxY - 8
                && (up ? frame.midY > scroll.frame.midY : frame.midY < scroll.frame.midY)
        }
        guard let line else { return ["full screen: no line of the words stood in view before \(step)"] }
        let before = line.frame.minY
        dragInCardMargin(scroll, from: line.frame.midY, by: up ? -travel : travel, speed: phoneNoGlideSpeed)
        var problems: [String] = []
        if up ? !tabs.waitForAbsence(timeout: 5) : !tabs.waitForPresence(timeout: 5) {
            problems.append("full screen: \(step) left the top bar as it was")
        }
        // UIKit's pan takes up to its few points of slop from the travel; the bar's height is ten times that.
        let moved = line.frame.minY - before
        if abs(abs(moved) - travel) > 16 || (moved < 0) != up {
            problems.append("full screen: under \(step) a line moved \(moved) points for the finger's \(up ? -travel : travel)")
        }
        return problems
    }

    /// Drags the card's scroller by `travel` points from the height `y`, in the margin beside the words, where a slow
    /// finger's first moments never count as a long press on a word.
    private func dragInCardMargin(_ scroll: XCUIElement, from y: CGFloat, by travel: CGFloat, speed: CGFloat) {
        let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: scroll.frame.minX + 8, dy: y))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: travel)),
                    withVelocity: XCUIGestureVelocity(rawValue: speed), thenHoldForDuration: 0.6)
        waitForSteadyTarget(scroll)
    }

    /// Reads from the top down to the end of the words and says whether the top bar was away until then and back there.
    /// It starts at the top so enough words are always left to step the bar aside, wherever a glide left the card. The last
    /// stretch goes in short drags: a longer one pulls the words far enough past their end that their bounce back counts
    /// as the upward travel that shows the bar, which would hide a broken end rule.
    private func endOfTheWordsProblems(scroll: XCUIElement, body: XCUIElement, tabs: XCUIElement, box: XCUIElement) -> [String] {
        settleCardScroll(scroll, body: body, up: false)
        for _ in 0..<20 {
            let left = body.frame.maxY - scroll.frame.maxY
            if left <= 0 { break }
            let most = scroll.frame.height * 0.6
            // A glide of the faster speed is up to 150 points, which near the end could carry the words to it.
            dragInCardMargin(scroll, from: scroll.frame.minY + scroll.frame.height * 0.8, by: -max(40, min(left, most)),
                             speed: left > most + 150 ? 300 : 60)
        }
        guard body.frame.maxY <= scroll.frame.maxY else { return ["full screen: the drags never reached the end of the words"] }
        var problems: [String] = []
        if tabs.exists { problems.append("full screen: the top bar was back before the end of the words") }
        // The thread's line, the reply and the choices follow the body: longer drags until the last choice shows whole.
        let lastChoice = app.buttons["card-action-both"]
        var still = false
        for _ in 0..<20 where !still && !tabs.exists {
            let before = body.frame.minY
            let left = lastChoice.frame.maxY - scroll.frame.maxY
            dragInCardMargin(scroll, from: scroll.frame.midY, by: -min(max(36, left), 150), speed: left > 36 ? 120 : 60)
            still = abs(body.frame.minY - before) < 1
        }
        // Each drag ends once the card holds still, so the bar and the row are where they stay; waiting here for a bar that
        // never comes would spend the test's whole time and leave this problem unsaid.
        if !tabs.exists || !box.exists || !box.isHittable {
            problems.append("full screen: the end of the words did not bring the top bar and the row back")
        } else if lastChoice.frame.maxY > scroll.frame.maxY {
            problems.append("full screen: as the bars came back, the last choice slipped "
                + "\(lastChoice.frame.maxY - scroll.frame.maxY) points under the card's edge")
        }
        return problems
    }

    /// INF-16351's approved plan, the captain: "allow the cards to be more "full screen" and those persistent elements
    /// become more floating and can disappear when not needed" (`docs/ios.md`, "Reading a card nearly full screen").
    /// On the long card beside its short neighbour, at rest the pager's pill stands at the left of the bottom row with the
    /// message box after it, reading Ask first mate; a slow swipe through the words steps the top bar and that row aside and
    /// shows the count in the card's head, a tap just under the card's edge presses nothing of the foot standing there,
    /// and a short swipe back brings them in. A tap on the head brings them back with a line of the words where it stood,
    /// a drag as the bar leaves and as it returns moves a line by the finger's travel alone (`fingerHoldsTheLine`), the
    /// end of the words brings everything back, and on its side the phone keeps the row. The card is left at its top.
    private func readingFullScreenProblems() -> [String] {
        let tabs = app.descendants(matching: .any).matching(identifier: "phone-tabs").firstMatch
        let pager = app.buttons["card-pager"]
        let box = app.textFields["message-box"]
        let scroll = app.scrollViews["card-scroll"].firstMatch
        let body = app.webViews.matching(identifier: "card-body").firstMatch
        guard tabs.waitForPresence(timeout: 10), pager.waitForPresence(timeout: 10), box.exists, scroll.exists else {
            return ["full screen: no tabs, pager, message box or scroller\n\(app.debugDescription)"]
        }
        var problems: [String] = []
        let say = { (words: String) in problems.append("full screen: \(words)") }
        if pager.frame.midX >= app.frame.midX { say("the pager's pill is not at the row's left") }
        if box.frame.minX <= pager.frame.maxX { say("the message box does not start after the pill") }
        if abs(box.frame.midY - pager.frame.midY) > 8 { say("the pill and the message box do not share a row") }
        if box.placeholderValue != "Ask first mate" { say("the message box reads \(box.placeholderValue ?? "nothing"), not Ask first mate") }
        picture("full-screen 1 at rest")

        scroll.swipeUp(velocity: .slow)
        waitForSteadyTarget(scroll)
        if !tabs.waitForAbsence(timeout: 5) { say("the top bar stayed while the words were read") }
        if box.isHittable { say("the message box stayed while the words were read") }
        let headCount = app.staticTexts["card-head-count"]
        if !headCount.waitForPresence(timeout: 5) { say("the card's head shows no count") }
        // It once read "2 of…" beside the task's key. JetBrains Mono at 12 points is 7.2 points a letter, six letters here.
        else if headCount.frame.width < 43 { say("the head's count is cut short, \(headCount.frame.width) points wide") }
        picture("full-screen 2 reading")
        // The thread's line, read down to stand across the 8 points between the card's edge and the screen's, is out of
        // sight there, where a tap presses nothing.
        let gap = app.frame.maxY - 4
        let threadLine = app.buttons["thread-cue"]
        for _ in 0..<6 where abs(threadLine.frame.midY - gap) > 16 {
            let below = threadLine.frame.midY - gap
            dragInCardMargin(scroll, from: scroll.frame.midY, by: -min(below, scroll.frame.height * 0.4),
                             speed: below > 200 ? 120 : phoneNoGlideSpeed)
        }
        if abs(threadLine.frame.midY - gap) > 16 || tabs.exists {
            say("the thread's line never stood under the card's edge with the bars aside")
        }
        let countBefore = app.staticTexts["card-head-count"].label
        tapOnPhone(app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: scroll.frame.midX, dy: gap)), steady: scroll)
        // A press there would turn the card over a moment after the tap; the card is turned back so the later steps still run.
        let turned = app.buttons["thread-return"]
        if turned.waitForPresence(timeout: 2) {
            say("a tap under the card's edge turned the card over")
            tapOnPhone(turned)
            _ = turned.waitForAbsence(timeout: 5)
        } else if !scroll.exists || app.staticTexts["card-head-count"].label != countBefore || app.sheets.count > 0 || app.alerts.count > 0 {
            say("a tap under the card's edge pressed the hidden foot")
        }

        scroll.swipeDown(velocity: .slow)
        waitForSteadyTarget(scroll)
        if !tabs.waitForPresence(timeout: 5) { say("the top bar did not come back on a swipe back") }
        if !box.waitForPresence(timeout: 5) || !box.isHittable { say("the message box did not come back on a swipe back") }
        picture("full-screen 3 back")
        settleCardScroll(scroll, body: body, up: false)

        // A tap on the card's head brings everything back too.
        scroll.swipeUp(velocity: .slow)
        waitForSteadyTarget(scroll)
        let count = app.staticTexts["card-head-count"]
        if tabs.waitForAbsence(timeout: 5), count.waitForPresence(timeout: 5) {
            // The words being read keep their place on screen while the top bar comes back.
            let line = body.staticTexts.allElementsBoundByIndex.first { $0.frame.minY > scroll.frame.minY + 60 && $0.frame.maxY < scroll.frame.maxY }
            let before = line?.frame.minY
            tapOnPhone(count)
            if !tabs.waitForPresence(timeout: 5) { say("a tap on the card's head did not bring the top bar back") }
            waitForSteadyTarget(scroll)
            if let line, let before, abs(line.frame.minY - before) > 2 {
                say("a line moved from \(before) to \(line.frame.minY) as the top bar came back")
            } else if line == nil { say("no line of the words stood in view to follow") }
        } else {
            say("a second read did not step the top bar aside")
        }
        // The plan's "the words do not move on screen while the edges move": a line under the finger travels as far as
        // the finger, as the drag steps the top bar aside and as a drag back brings it again, rather than the bar's
        // height further.
        problems += fingerHoldsTheLine(scroll: scroll, body: body, tabs: tabs, up: true)
        problems += fingerHoldsTheLine(scroll: scroll, body: body, tabs: tabs, up: false)
        problems += endOfTheWordsProblems(scroll: scroll, body: body, tabs: tabs, box: box)
        picture("full-screen 5 at the end")
        settleCardScroll(scroll, body: body, up: false)

        // On its side the phone keeps the same row: the pill at the left, the box after it.
        turnPhone(to: .landscapeLeft, in: app, moving: pager)
        if pager.waitForPresence(timeout: 10), box.waitForPresence(timeout: 5) {
            if box.frame.minX <= pager.frame.maxX || abs(box.frame.midY - pager.frame.midY) > 8 {
                say("on its side the pill and the box do not share the row")
            }
            picture("full-screen 6 on its side")
        } else {
            say("on its side the pager or the box went missing")
        }
        turnPhone(to: .portrait, in: app, moving: pager)

        // Focused, the box takes the whole row: the pill steps aside, the full placeholder and the photo glyph come back,
        // and a draft stays as the keyboard goes.
        tapOnPhone(box)
        if !pager.waitForAbsence(timeout: 5) { say("the pill stayed beside the focused box") }
        if box.placeholderValue == "Ask first mate" { say("the focused box kept the short placeholder") }
        if !app.buttons["add-photos"].waitForPresence(timeout: 5) { say("the focused box shows no photo glyph") }
        let draft = "A draft beside the card"
        box.typeText(draft)
        picture("full-screen 4 focused")
        let down = app.buttons["hide-keyboard"]
        if down.waitForPresence(timeout: 5) { tapOnPhone(down) }
        if !pager.waitForPresence(timeout: 5) { say("the pill did not come back as the keyboard went") }
        if (box.value as? String) != draft { say("the draft did not stay as the keyboard went") }
        tapOnPhone(box)
        box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: draft.count))
        if down.waitForPresence(timeout: 5) { tapOnPhone(down) }
        _ = pager.waitForPresence(timeout: 5)
        return problems
    }

    /// The shown card's layout after one step: what stays in place, where the minus sits and whether every choice can be
    /// pressed; the card is left scrolled back to its top.
    private func topBarProblems(_ step: String) -> [String] {
        let minus = app.buttons["put-aside-card"]
        let key = app.buttons["card-task-key"]
        let title = app.staticTexts["card-title"]
        let scroll = app.scrollViews["card-scroll"].firstMatch
        let body = app.webViews.matching(identifier: "card-body").firstMatch
        guard minus.waitForPresence(timeout: 10), scroll.exists, title.exists else {
            return ["\(step): no minus, scroller or title\n\(app.debugDescription)"]
        }
        settleCardScroll(scroll, body: body, up: false)
        // The card's frame holds the part that stays and the scroller: named card-frame while its choices stay at its foot,
        // and card-scroll, beside its scroller of that name, while they scroll; a frame holding only its scroller is it.
        let frame = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier == 'card-frame' OR (identifier == 'card-scroll' AND elementType != %d)",
            XCUIElement.ElementType.scrollView.rawValue)).firstMatch
        let card = frame.exists ? frame.frame : scroll.frame
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        let visibleFoot = min(card.maxY, pager.exists ? pager.frame.minY : app.frame.maxY)
        let stays = scroll.frame.minY - card.minY
        let atRest = minus.frame
        // The bar's line: the kind of card leads it on every card; a card drawn before the bar named it has its task's key.
        let kind = app.staticTexts["card-kind"]
        let line = kind.exists ? kind.frame.midY : key.exists ? key.frame.midY : title.frame.midY
        var problems: [String] = []
        let say = { (words: String) in problems.append("\(step): \(words)") }
        if abs(stays - 44) > 1 { say(String(format: "%.1f pt stays in place above the scroller, not 44", stays)) }
        if abs(atRest.midY - line) > 1 { say(String(format: "the minus's centre is %.1f pt from its line's centre", atRest.midY - line)) }
        func pressable(_ button: XCUIElement) -> Bool {
            button.exists && button.isHittable && button.frame.minY >= card.minY - 0.5 && button.frame.maxY <= visibleFoot + 0.5
        }
        let choices = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'card-action-'")).allElementsBoundByIndex
        if choices.isEmpty { say("no choice is drawn") }
        let atRestChoices = Set(choices.filter(pressable).map(\.identifier))
        picture("top-bar \(step) at rest")
        settleCardScroll(scroll, body: body, up: true)
        picture("top-bar \(step) at the end")
        if abs(minus.frame.minY - atRest.minY) > 1 {
            say(String(format: "the minus moved %.1f pt as the body scrolled to its end", minus.frame.minY - atRest.minY))
        }
        let bodyTall = body.exists && body.frame.height > scroll.frame.height
        if bodyTall && title.frame.maxY > scroll.frame.minY + 1 { say("the title stayed in view with the body scrolled to its end") }
        for choice in app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'card-action-'")).allElementsBoundByIndex
            where !atRestChoices.contains(choice.identifier) && !pressable(choice) {
            say("\(choice.identifier) cannot be pressed at rest or at the body's end, at \(choice.frame) in a card to \(visibleFoot)")
        }
        let summary = String(format: "TOP BAR %@: card %@ scroll %@ minus %@ line %.1f -> ", step, "\(card)", "\(scroll.frame)", "\(atRest)", line)
        print(summary + (problems.isEmpty ? "ok" : problems.joined(separator: "; ")))
        settleCardScroll(scroll, body: body, up: false)
        return problems
    }

    /// Swipes the card's scroller to one end, until the body holds still across two swipes in a row. Now and then a swipe
    /// reaches the app and scrolls nothing; read as the end, it left the card short of it with the top bar still aside,
    /// and the minus measured the bar's 54 points too high.
    private func settleCardScroll(_ scroll: XCUIElement, body: XCUIElement, up: Bool) {
        var stillSwipes = 0
        for _ in 0..<12 {
            let before = body.exists ? body.frame.minY : scroll.frame.minY
            up ? scroll.swipeUp() : scroll.swipeDown()
            waitForSteadyTarget(scroll)
            stillSwipes = abs((body.exists ? body.frame.minY : scroll.frame.minY) - before) < 1 ? stillSwipes + 1 : 0
            if stillSwipes == 2 { return }
        }
    }
}
