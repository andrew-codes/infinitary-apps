import XCTest

/// The cards-swipe part (scripts/phone-test-plan.ts): INF-9611 Swipe to decide on iPhone and iPad.
/// Result: Settings -> Appearance shows Swipe to decide off by default (keeping row paging when off), persists
/// locally across relaunch, and with it on Home draws a deck where throwing right presses the main choice with
/// 4-second Undo, throwing left presses one non-danger other button or opens the popover menu for 2+ other buttons
/// or a red choice, a tap elsewhere closes the menu without sending, onMac and unanswered required questions resist
/// without sending, and a note thrown left is put aside — verified against the real test home's received actions. The
/// card that comes up after a throw is the card drawn under it, going round past the last, and a diagram opened during the
/// hold stays open past its end; a card arriving while a throw's menu is parked waits, and a held card changed on the
/// computer comes back with a not-sent line and sends nothing (INF-11143). A plan card's Critique tap reaches the
/// computer as a critique and takes the card off the deck unanswered until the critique ends (#426, INF-16580), and a Review finding
/// card's Advise tap does the same as advice; each of the two, and a merge card's Review carefully, reaches the computer
/// with the model picked on its menu. A note whose body has not drawn takes neither
/// a tap nor a throw toward its button until the body draws, and one whose body stopped keeps both (INF-14163). At a large
/// text size, an open Discard question keeps its buttons in view as a new card's count takes a row from the card.
extension PhoneJourney {
    func testCardsSwipeToDecide() async throws {
        try await launchJoined()
        let fixture = try await home("swipe-decide-fixture")
        let direct = try XCTUnwrap(fixture["direct"] as? String)
        let menu = try XCTUnwrap(fixture["menu"] as? String)
        let red = try XCTUnwrap(fixture["red"] as? String)
        let onMac = try XCTUnwrap(fixture["onMac"] as? String)
        let question = try XCTUnwrap(fixture["question"] as? String)
        let note = try XCTUnwrap(fixture["note"] as? String)

        // 1. Switch starts off by default: row swipe still pages without answering anything.
        showCard(direct)
        waitForShownBodyRevealed()
        swipeRowLeft(from: cardHeading(direct))
        XCTAssertTrue(cardHeading(menu).waitForPresence(timeout: 10), "Switch off: sideways swipe must still page the row")
        let afterRowSwipe = try await swipeHomeState()
        XCTAssertTrue(afterRowSwipe.pastActions.isEmpty, "Switch off: row swipe must answer no card: \(afterRowSwipe.pastActions)")

        // 2. Settings -> Appearance: Swipe to decide starts off; turn it on via tap, verify keyboard toggle, and verify persistence across relaunch.
        tapOnPhone(app.buttons["phone-settings"])
        showThisPhoneSide()
        let appearanceRow = app.buttons["phone-settings-appearance"]
        XCTAssertTrue(appearanceRow.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(appearanceRow)
        let toggle = app.switches["phone-swipe-to-decide"].firstMatch
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(toggle.value as? String, "0", "Swipe to decide must start off by default")
        waitForSteadyTarget(phoneThemeTiles)
        // Down past Language reaches Swipe to decide; Space turns it on, Return turns it off, and toggleOnPhone turns it back on.
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(" ", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Space must turn Swipe to decide on from keyboard focus")
        app.typeKey("\n", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: toggle, timeout: 10),
                       .completed, "Return must turn Swipe to decide off from keyboard focus")
        toggleOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn on")
        picture("swipe-settings-on")
        // Toggle off and back on while scrolled onto the row so swipe-settings-off captures the switch itself.
        toggleOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn off")
        picture("swipe-settings-off")
        toggleOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn back on")
        closeComputerDetails()

        // Relaunch to verify local persistence without sending anything to the computer.
        app.terminate()
        try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        tapOnPhone(app.buttons["phone-settings"])
        showThisPhoneSide()
        XCTAssertTrue(appearanceRow.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(appearanceRow)
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(toggle.value as? String, "1", "Swipe to decide must persist locally across relaunch")
        closeComputerDetails()

        // 3. Deck on Home: throw right on `direct`, see Undo capsule, tap Undo -> wait past the 4s hold window and verify home received nothing.
        showCard(direct)
        waitForShownBodyRevealed()
        picture("swipe-deck")
        _ = try await home("capture-start")
        throwCard(right: true, from: cardHeading(direct))
        let undo = app.buttons["swipe-undo"].firstMatch
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Throw right must show the Undo capsule: \(app.debugDescription)")
        XCTAssertTrue(waitForPhonePress(undo, timeout: 10), "Undo capsule must be hittable: \(app.debugDescription)")
        // PhoneSwipeUndoCapsule's draining ring animates on TimelineView for the 4s hold, so skip steady-pixel wait.
        tapOnPhone(undo, orbiting: true)
        XCTAssertTrue(cardHeading(direct).waitForPresence(timeout: 10), "Undo must return the card to the deck")
        try await staysTrue(4.5, "swipe-direct did not stay open and unanswered past Undo") {
            let state = try await swipeHomeState()
            return state.openIds.contains("swipe-direct") && state.pastActions["swipe-direct"] == nil
        }
        let afterUndo = try await swipeHomeState()
        XCTAssertTrue(afterUndo.openIds.contains("swipe-direct"), "Undone card must remain open on the home after hold window")
        XCTAssertNil(afterUndo.pastActions["swipe-direct"], "Undo must send nothing to the home even after 4 seconds")

        // 4. Throw left on `direct` (`not-now`) -> enters Undo hold; verify home receives `not-now` once sent.
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(direct))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Direct left throw must enter Undo hold")

        // 5. Multi-button card (`menu`): throw left opens popover menu (with next card visible beneath);
        //    tap elsewhere closes without sending `menu`; throw left again and pick `defer` -> let 4s hold expire.
        showCard(menu)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(menu))
        let deferRow = app.buttons["swipe-menu-row-defer"].firstMatch
        let abandonRow = app.buttons["swipe-menu-row-abandon"].firstMatch
        XCTAssertTrue(deferRow.waitForPresence(timeout: 10), "Multi-button left throw must open the popover menu: \(app.debugDescription)")
        XCTAssertFalse(undo.exists, "Undo capsule must be absent once the menu opens")
        try await waitForHomeAction("swipe-direct", expectedActionID: "not-now")
        XCTAssertTrue(abandonRow.exists, "Menu must include the card's no row")
        XCTAssertLessThan(deferRow.frame.minY, abandonRow.frame.minY, "Card's no must sit lowest, nearest the thumb")
        picture("swipe-menu-open")

        // Drag outside the popover, on the empty stage below the cards, to dismiss without sending.
        dragOutsidePopoverOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.6)))
        XCTAssertTrue(deferRow.waitForAbsence(timeout: 10), "Outside tap must close the menu")
        XCTAssertTrue(cardHeading(menu).waitForPresence(timeout: 10), "Closing the menu must keep the card on Home")
        waitForSteadyTarget(cardHeading(menu))
        let afterMenuDismiss = try await swipeHomeState()
        XCTAssertNil(afterMenuDismiss.pastActions["swipe-menu"], "Dismissing the menu must send nothing")

        // Throw left again and pick Save and defer (after 300ms wake delay).
        throwCard(right: false, from: cardHeading(menu))
        XCTAssertTrue(deferRow.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(waitForPhonePress(deferRow), "The menu row never started taking presses")
        tapOnPhone(deferRow)
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Picking a menu row must enter Undo hold")
        XCTAssertTrue(waitForPhonePress(undo, timeout: 10), "Undo capsule must be hittable: \(app.debugDescription)")
        picture("swipe-undo-capsule")
        try await waitForHomeAction("swipe-menu", expectedActionID: "defer")

        // 6. Red-only other button (`red`): throw left opens a 1-row red menu instead of pressing directly.
        showCard(red)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(red))
        let discardRow = app.buttons["swipe-menu-row-discard"].firstMatch
        XCTAssertTrue(discardRow.waitForPresence(timeout: 10), "Red-only other button must open a one-row menu: \(app.debugDescription)")
        picture("swipe-menu-red")
        dragOutsidePopoverOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.6)))
        XCTAssertTrue(discardRow.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(cardHeading(red).waitForPresence(timeout: 10), "Dismissing red menu must keep the card")
        waitForSteadyTarget(cardHeading(red))
        let afterRedDismiss = try await swipeHomeState()
        XCTAssertNil(afterRedDismiss.pastActions["swipe-red"], "Red throw alone and dismissed red menu must send nothing")

        // 7. onMac main button (`onMac`): throw right resists and sends nothing.
        showCard(onMac)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(onMac))
        try await staysTrue(0.5, "A resisted throw offered Undo") { !undo.exists }
        XCTAssertFalse(undo.exists, "onMac throw right must resist and never open Undo")
        XCTAssertTrue(cardHeading(onMac).exists, "onMac card must stay on Home after resisted throw")
        let afterOnMac = try await swipeHomeState()
        XCTAssertNil(afterOnMac.pastActions["swipe-onmac"], "Resisted onMac throw must send nothing")

        // 8. Required question (`question`): throw right resists (no Undo, card stays, nothing sent); answering enables throw right.
        showCard(question)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(question))
        try await staysTrue(0.5, "A resisted throw offered Undo") { !undo.exists }
        XCTAssertFalse(undo.exists, "Unanswered required question must resist and never open Undo")
        XCTAssertTrue(cardHeading(question).exists, "Unanswered required question card must stay on Home")
        picture("swipe-guard-resisted")
        let afterQuestionResist = try await swipeHomeState()
        XCTAssertNil(afterQuestionResist.pastActions["swipe-question"], "Resisted required question must send nothing")

        let option = app.webViews.matching(identifier: "card-body").firstMatch.staticTexts["Every 15 minutes"].firstMatch
        XCTAssertTrue(option.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(option)
        waitForAnsweredPhoneForm(in: app)
        throwCard(right: true, from: cardHeading(question))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Answered required question must allow right throw")
        try await waitForHomeAction("swipe-question", expectedActionID: "apply-interval")
        _ = try await home("capture-stop")

        // 9. Note (`note`): throw left puts aside and home records it minimized.
        showCard(note)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(note))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Left throw on a note must put it aside with Undo")
        try await waitForHomeMinimized("swipe-note")

        try await verifySwipeDeckOrder()
        try await verifySwipeHeldDeck()
        try await verifyStripRewriteKeepsTheChoice()
        try await verifyDiscardQuestion()
        try await verifyPlanCritiqueTap()
        try await verifyFindingAdviseTap()
        try await verifyReviewCarefullyPick()
        try await verifyNoteWaitsForItsBody()
        try await verifyQuestionStaysInViewAsACardArrives(readFirst: false)
        // Reading steps nothing aside on an iPad.
        if UIDevice.current.userInterfaceIdiom != .pad { try await verifyQuestionStaysInViewAsACardArrives(readFirst: true) }
    }

    /// #1316: a menu pick and a footer tap ask the same question before a merge card can discard.
    private func verifyDiscardQuestion() async throws {
        let fixture = try await home("swipe-discard-fixture")
        let title = try XCTUnwrap(fixture["title"] as? String)
        showCard(title)
        waitForShownBodyRevealed()
        picture("merge-choices")
        throwCard(right: false, from: cardHeading(title))
        let row = app.buttons["swipe-menu-row-discard"].firstMatch
        XCTAssertTrue(waitForPhonePress(row, timeout: 10), app.debugDescription)
        tapOnPhone(row)
        let cancel = app.buttons["card-discard-cancel"].firstMatch
        XCTAssertTrue(cancel.waitForPresence(timeout: 10), app.debugDescription)
        picture("merge-discard")
        tapOnPhone(cancel)
        let unchanged = try await swipeHomeState()
        XCTAssertTrue(unchanged.openIds.contains("buoy-merge"))
        // The computer rewriting only the card's checks line leaves the question open.
        tapOnPhone(app.buttons["card-action-discard"].firstMatch)
        XCTAssertTrue(cancel.waitForPresence(timeout: 10), app.debugDescription)
        _ = try await home("swipe-strip-rewrite")
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH ' of 2'"), object: pager, timeout: 10),
                       .completed, "The rewritten checks line must reach the phone while the question is open: \(pager.label)")
        XCTAssertTrue(cancel.exists, "A rewritten checks line must leave the Discard question open: \(app.debugDescription)")
        tapOnPhone(cancel)
        tapOnPhone(app.buttons["card-action-discard"].firstMatch)
        let confirm = app.buttons["card-discard-confirm"].firstMatch
        XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(confirm)
        try await waitForHomeAction("buoy-merge", expectedActionID: "discard")
    }

    /// INF-11143, the captain: "after i actually release the first card, it's not the previously revealed card that shows
    /// up underneath", and "i click on the diagram, instead of opening the diagram it would jump to another card". The
    /// card that comes up after a throw is the card drawn under it, the next in stack order going round, never an unread
    /// card elsewhere (the captain's answer to the plan's next-card question), and nothing changes it when a hold ends.
    private func verifySwipeDeckOrder() async throws {
        let fixture = try await home("swipe-deck-order-fixture")
        let first = try XCTUnwrap(fixture["first"] as? String)
        let diagramCard = try XCTUnwrap(fixture["diagram"] as? String)
        let third = try XCTUnwrap(fixture["third"] as? String)
        let fourth = try XCTUnwrap(fixture["fourth"] as? String)
        let last = try XCTUnwrap(fixture["last"] as? String)
        let diagramLabel = try XCTUnwrap(fixture["diagramLabel"] as? String)
        let undo = app.buttons["swipe-undo"].firstMatch

        // 10. The diagram card, earlier in the stack, is still unread: throwing the third card brings up the fourth, the
        //     card drawn under it, and the hold's end changes nothing.
        showCard(third)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(third))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Throw right must enter the Undo hold: \(app.debugDescription)")
        XCTAssertTrue(cardHeading(fourth).waitForPresence(timeout: 10), "The card drawn under the third card must come up")
        XCTAssertFalse(cardHeading(diagramCard).exists, "An unread card elsewhere must wait for N new, not come up")
        try await waitForHomeAction("order-third", expectedActionID: "book")
        XCTAssertTrue(cardHeading(fourth).exists, "The end of the hold must not change the shown card")

        // 11. With every card read, throwing the last card brings up the first, going round; a second throw within the
        //     4-second hold brings up the diagram card, the card drawn under the first.
        showCard(first)
        waitForShownBodyRevealed()
        showCard(diagramCard)
        waitForShownBodyRevealed()
        showCard(last)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(last))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 10), "Throwing the last card must bring up the first")
        throwCard(right: true, from: cardHeading(first))
        XCTAssertTrue(cardHeading(diagramCard).waitForPresence(timeout: 10),
                      "A second throw within the hold must bring up the card drawn under it")
        XCTAssertFalse(cardHeading(last).exists, "The card sent first must not come back on top")

        // 12. A diagram tapped during the hold opens and stays open past the hold's end, over the same card.
        let diagram = app.webViews.images[diagramLabel].firstMatch
        XCTAssertTrue(diagram.waitForPresence(timeout: 10), app.debugDescription)
        reveal(diagram); tapOnPhone(diagram)
        let viewer = app.webViews["card-picture"]
        XCTAssertTrue(viewer.waitForPresence(timeout: 10), "A tapped diagram must open: \(app.debugDescription)")
        try await waitForHomeAction("order-first", expectedActionID: "log")
        XCTAssertTrue(viewer.exists, "The end of the hold must leave the diagram open")
        picture("swipe-diagram-after-hold")
        tapOnPhone(app.buttons["Done"])
        XCTAssertTrue(viewer.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(cardHeading(diagramCard).waitForPresence(timeout: 10), "Closing the diagram must show the same card")
        try await waitForHomeAction("order-last", expectedActionID: "sign")
        let after = try await swipeHomeState()
        XCTAssertNil(after.pastActions["order-diagram"], "The diagram card must stay unanswered")

        // 13. A tapped choice flies its card off the deck, the card drawn under it (the fourth, the one card left besides
        //     it) comes up, and its press goes once.
        let confirm = app.buttons["card-action-confirm-plan"].firstMatch
        XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(confirm)
        XCTAssertTrue(cardHeading(fourth).waitForPresence(timeout: 10), "A tapped choice must bring up the card drawn under it")
        XCTAssertFalse(cardHeading(diagramCard).exists, "A tapped choice must take its card off the deck")
        try await waitForHomeAction("order-diagram", expectedActionID: "confirm-plan")
        let afterTap = try await swipeHomeState()
        XCTAssertNil(afterTap.pastActions["order-fourth"], "The card that came up must stay unanswered")
    }

    /// INF-11143's two moments while the deck is held: a card arriving while a throw's menu is parked leaves the card drawn
    /// underneath to come up (the captain: "it's sometimes another card that would appear on top of that previously
    /// revealed card"), and a card changed on the computer during the 4-second hold comes back with words saying why and
    /// sends nothing (the captain: "the 4s rollback timer etc interfering with the card logic").
    private func verifySwipeHeldDeck() async throws {
        let fixture = try await home("swipe-held-deck-fixture")
        let first = try XCTUnwrap(fixture["first"] as? String)
        let middle = try XCTUnwrap(fixture["middle"] as? String)
        let menuCard = try XCTUnwrap(fixture["menu"] as? String)
        let arrival = try XCTUnwrap(fixture["arrival"] as? String)
        let undo = app.buttons["swipe-undo"].firstMatch

        // 14. A left throw parks the last card with its menu, and the first card, going round, is drawn underneath. A new
        //     card arrives at the end of the stack meanwhile; picking a row brings up the first card, never the arrival.
        showCard(first)
        waitForShownBodyRevealed()
        showCard(menuCard)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(menuCard))
        let deferRow = app.buttons["swipe-menu-row-defer"].firstMatch
        XCTAssertTrue(deferRow.waitForPresence(timeout: 10), "Multi-button left throw must open the popover menu: \(app.debugDescription)")
        _ = try await home("swipe-held-arrival")
        // The count reading one more card is the phone's own sign that the arrival reached it.
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH ' of 4'"), object: pager, timeout: 10),
                       .completed, "The arrival must reach the phone while the menu is parked: \(pager.label)")
        XCTAssertTrue(deferRow.exists, "A card arriving must leave the parked menu open")
        XCTAssertTrue(cardHeading(menuCard).exists, "A card arriving must leave the parked card shown")
        XCTAssertFalse(cardHeading(arrival).exists, "A card arriving must not come up over the parked card")
        XCTAssertTrue(waitForPhonePress(deferRow), "The menu row never started taking presses")
        tapOnPhone(deferRow)
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Picking a menu row must enter the Undo hold")
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 10),
                      "The card drawn underneath before the arrival must come up")
        XCTAssertFalse(cardHeading(arrival).exists, "The arrival must wait for N new, not come up")
        try await waitForHomeAction("held-menu", expectedActionID: "defer")
        XCTAssertTrue(cardHeading(first).exists, "The end of the hold must not change the shown card")
        XCTAssertFalse(cardHeading(arrival).exists, "The end of the hold must not bring up the arrival")

        // 15. The first card thrown right is held; when it changes on the computer within the hold it comes back on top,
        //     the pager says why, and nothing is sent, even after the hold's length.
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(first))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Throw right must enter the Undo hold: \(app.debugDescription)")
        XCTAssertTrue(cardHeading(middle).waitForPresence(timeout: 10), "The card drawn under the first must come up")
        _ = try await home("swipe-held-change")
        let notSent = app.staticTexts["swipe-not-sent"].firstMatch
        XCTAssertTrue(notSent.waitForPresence(timeout: 10), "A held card that changed must say why it was not sent: \(app.debugDescription)")
        XCTAssertEqual(notSent.label, "Not sent: the card changed")
        XCTAssertFalse(undo.exists, "A dropped hold must take its Undo away")
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 10), "A held card that changed must come back on top")
        picture("swipe-not-sent-changed")
        try await staysTrue(4.5, "held-first did not stay open and unanswered past Undo") {
            let state = try await swipeHomeState()
            return state.openIds.contains("held-first") && state.pastActions["held-first"] == nil
        }
        XCTAssertTrue(cardHeading(first).exists, "The card that came back must stay shown")
        let afterChange = try await swipeHomeState()
        XCTAssertNil(afterChange.pastActions["held-first"], "A held card that changed must send nothing")
        XCTAssertTrue(afterChange.openIds.contains("held-first"), "A held card that changed must stay open on the home")
    }

    /// The captain: "the first time i swiped it, it came back by itself after a few seconds. and i had to swipe again". The
    /// computer rewrites only a merge card's checks line while its thrown choice is held, and the choice still goes.
    private func verifyStripRewriteKeepsTheChoice() async throws {
        let fixture = try await home("swipe-strip-fixture")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let behind = try XCTUnwrap(fixture["behind"] as? String)
        showCard(title)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(title))
        XCTAssertTrue(app.buttons["swipe-undo"].firstMatch.waitForPresence(timeout: 10), "The throw must enter the Undo hold: \(app.debugDescription)")
        _ = try await home("swipe-strip-rewrite")
        try await waitForHomeAction("strip-merge", expectedActionID: "not-now")
        // Undo hides the count that shows an arrival, so the computer's own times say the rewrite had time to reach the phone.
        let lead = try await home("swipe-decide-state", method: "GET")["stripLeadMs"] as? Int ?? -1
        XCTAssertGreaterThanOrEqual(lead, 1_000, "The rewrite must reach the phone inside the hold; it was sent \(lead) ms before the choice came")
        XCTAssertFalse(app.staticTexts["swipe-not-sent"].exists, "A rewritten checks line must not drop the choice")
        XCTAssertTrue(cardHeading(behind).exists, "The card behind must stay shown: \(app.debugDescription)")
        XCTAssertFalse(cardHeading(title).exists, "The swiped card must not come back")
        picture("swipe-strip-rewritten")
    }

    /// #426, "Critique on plan cards": a ready plan card shows Critique beside its default; a tap sends the critique
    /// to the computer and takes the card off the deck, unanswered, so the card behind it comes up (INF-16580: "dismiss
    /// the plan card and let it come back when critique is done"); once the critique ends the plan is back, and a throw
    /// right still presses Approve and build.
    private func verifyPlanCritiqueTap() async throws {
        let fixture = try await home("swipe-plan-fixture")
        let plan = try XCTUnwrap(fixture["plan"] as? String)
        let behind = try XCTUnwrap(fixture["behind"] as? String)

        // 16. The plan's footer offers Critique beside its default, and a tap on it takes the card off the deck,
        //     answered by nothing, and brings up the card behind it.
        showCard(plan)
        waitForShownBodyRevealed()
        let critique = app.buttons["card-action-critique"].firstMatch
        let approve = app.buttons["card-action-approve"].firstMatch
        XCTAssertTrue(critique.waitForPresence(timeout: 10), "A ready plan card must offer Critique: \(app.debugDescription)")
        XCTAssertTrue(approve.exists, app.debugDescription)
        picture("swipe-plan-critique")
        try pickReviewModel("critique", from: fixture, picturing: "swipe-plan-critique")
        XCTAssertEqual(critique.label, "Critique with Mock model", "The button must name the model picked on it")
        picture("swipe-plan-critique-picked")
        reveal(critique); tapOnPhone(critique)
        try await waitForPlanCritique()
        XCTAssertTrue(cardHeading(behind).waitForPresence(timeout: 10), "A Critique tap must bring up the card behind the plan: \(app.debugDescription)")
        XCTAssertFalse(app.buttons["swipe-undo"].exists, "A Critique tap answers nothing, so it has no Undo")
        let afterTap = try await swipeHomeState()
        XCTAssertNil(afterTap.pastActions["swipe-plan"], "A Critique tap must not answer the card")
        XCTAssertTrue(afterTap.openIds.contains("swipe-plan"), "A Critique tap must leave the card open on the computer")
        picture("swipe-plan-critique-sent")
        try await waitForReviewPick("critique", from: fixture)

        // 17. Once the critique ends the plan is back, and a throw right presses the plan's default, never Critique. The
        //     throw waits for the last of the press's redraws: each is a new body, which gives a throw no answers until it
        //     is drawn, and one landing while the throw is held drops the send as a changed card.
        try await waitForCritiqueEnded(plan)
        throwCard(right: true, from: cardHeading(plan))
        try await waitForHomeAction("swipe-plan", expectedActionID: "approve")
    }

    /// The ask, an "advise" button on review finding cards "somewhat similar to critique": a tap sends the advice to the
    /// computer, answers nothing and takes the card off the deck; once the advice ends the finding is back with its line.
    private func verifyFindingAdviseTap() async throws {
        let fixture = try await home("swipe-finding-fixture")
        let finding = try XCTUnwrap(fixture["finding"] as? String)
        let behind = try XCTUnwrap(fixture["behind"] as? String)
        showCard(finding)
        waitForShownBodyRevealed()
        let advise = app.buttons["card-action-advise"].firstMatch
        XCTAssertTrue(advise.waitForPresence(timeout: 10), "A Review finding card must offer Advise: \(app.debugDescription)")
        picture("swipe-finding-advise")
        try pickReviewModel("advise", from: fixture, opening: .hold)
        XCTAssertEqual(advise.label, "Advise with Mock model", "The button must name the model picked on it")
        reveal(advise); tapOnPhone(advise)
        let pressed = try await readPhoneUntil(10, read: { try await home("swipe-finding-advice", method: "GET") }) { $0["advice"] as? String != nil }
        XCTAssertNotNil(pressed["advice"] as? String, "The computer must receive the Advise tap as advice on the finding")
        XCTAssertTrue(cardHeading(behind).waitForPresence(timeout: 10), "An Advise tap must bring up the card behind the finding: \(app.debugDescription)")
        XCTAssertFalse(app.buttons["swipe-undo"].exists, "An Advise tap answers nothing, so it has no Undo")
        let afterTap = try await swipeHomeState()
        XCTAssertNil(afterTap.pastActions["swipe-finding"], "An Advise tap must not answer the card")
        XCTAssertTrue(afterTap.openIds.contains("swipe-finding"), "An Advise tap must leave the card open on the computer")
        picture("swipe-finding-advise-sent")
        try await waitForReviewPick("advise", from: fixture)

        let ended = try await readPhoneUntil(20, read: { try await home("swipe-finding-advice", method: "GET") }) { ($0["advice"] as? String).map { $0 != "running" } == true }
        guard let state = ended["advice"] as? String, state != "running", let line = ended["line"] as? String else {
            XCTFail("The finding's advice must end on the computer: \(ended)")
            return
        }
        showCard(finding)
        waitForShownBodyRevealed()
        XCTAssertTrue(app.webViews.matching(identifier: "card-body").firstMatch.staticTexts[line].waitForPresence(timeout: 10),
                      "The finding must be back with its Advice line \"\(line)\": \(app.debugDescription)")
        picture("swipe-finding-advise-back")
    }

    /// The ask, "i want these critique, advise and review carefully button to all have a dropdown that can allow the user to
    /// specify what model to use", and their question how to remove a pick: Review carefully takes a pick, Auto clears it, and a press
    /// carries the one picked last.
    private func verifyReviewCarefullyPick() async throws {
        let fixture = try await home("swipe-careful-fixture")
        showCard(try XCTUnwrap(fixture["title"] as? String))
        waitForShownBodyRevealed()
        let careful = app.buttons["card-action-review-carefully"].firstMatch
        XCTAssertTrue(careful.waitForPresence(timeout: 10), app.debugDescription)
        try pickReviewModel("review-carefully", from: fixture)
        XCTAssertEqual(careful.label, "Review carefully with Mock model", "The button must name the model picked on it")
        picture("swipe-careful-picked")

        tapOnPhone(app.buttons["review-model-review-carefully"].firstMatch)
        let auto = app.buttons["review-model-auto"].firstMatch
        XCTAssertTrue(waitForPhonePress(auto, timeout: 10), "The menu must offer Auto: \(app.debugDescription)")
        tapOnPhone(auto)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == 'Review carefully'"), object: careful, timeout: 10),
                       .completed, "Auto must clear the pick: \(careful.label)")

        if UIDevice.current.userInterfaceIdiom == .pad {
            // docs/keyboard.md: "On an iPad ⌥⌘2 opens the model menu of the shown card's Critique, Advise or Review
            // carefully, where the arrows move, Return picks and Escape closes". Auto is the first row, so Down and Return
            // clear the pick. The open menu takes these keys only from an attached keyboard (`pressKeyThroughHome`).
            try pickReviewModel("review-carefully", from: fixture, opening: .keys)
            app.typeKey("2", modifierFlags: [.command, .option])
            XCTAssertTrue(waitForPhonePress(auto, timeout: 10), "Option-Command-2 must open the menu again: \(app.debugDescription)")
            waitForSteadyTarget(auto)
            try await pressKeyThroughHome("escape")
            XCTAssertTrue(auto.waitForAbsence(timeout: 10), "Escape must close the menu: \(app.debugDescription)")
            XCTAssertEqual(careful.label, "Review carefully with Mock model", "Escape must leave the pick as it was")
            app.typeKey("2", modifierFlags: [.command, .option])
            XCTAssertTrue(waitForPhonePress(auto, timeout: 10), "Option-Command-2 must open the menu after Escape: \(app.debugDescription)")
            waitForSteadyTarget(auto)
            try await pressKeyThroughHome("down")
            try await pressKeyThroughHome("return")
            XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == 'Review carefully'"), object: careful, timeout: 10),
                           .completed, "Down and Return must pick Auto from the keys: \(app.debugDescription)")
        }

        try pickReviewModel("review-carefully", from: fixture)
        reveal(careful); tapOnPhone(careful)
        try await waitForReviewPick("review-carefully", from: fixture)
        try await waitForHomeAction("swipe-careful", expectedActionID: "review-carefully")
    }

    private enum MenuOpening { case chevron, hold, keys }

    /// Picks the computer's model on a review button's menu, opened from its chevron, by holding its words or, on an iPad,
    /// with Option-Command-2, and waits until the button names it.
    private func pickReviewModel(_ action: String, from fixture: [String: Any], opening: MenuOpening = .chevron, picturing name: String? = nil) throws {
        let words = app.buttons["card-action-\(action)"].firstMatch
        let chevron = app.buttons["review-model-\(action)"].firstMatch
        XCTAssertTrue(chevron.waitForPresence(timeout: 10), "\(action) must carry a model menu: \(app.debugDescription)")
        reveal(opening == .hold ? words : chevron)
        switch opening {
        case .chevron: tapOnPhone(chevron)
        case .hold: words.press(forDuration: 1.2)
        case .keys: app.typeKey("2", modifierFlags: [.command, .option])
        }
        let level = app.buttons[try XCTUnwrap(fixture["levelRow"] as? String)].firstMatch
        XCTAssertTrue(waitForPhonePress(level, timeout: 10), "The menu must list the computer's levels: \(app.debugDescription)")
        if let name {
            waitForSteadyTarget(level)
            picture("\(name)-menu")
        }
        tapOnPhone(level)
        let model = app.buttons[try XCTUnwrap(fixture["modelRow"] as? String)].firstMatch
        XCTAssertTrue(waitForPhonePress(model, timeout: 10), "The level must list its models: \(app.debugDescription)")
        if let name {
            waitForSteadyTarget(model)
            picture("\(name)-level")
        }
        tapOnPhone(model)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH %@", try XCTUnwrap(fixture["model"] as? String)), object: words, timeout: 10),
                       .completed, "A pick must show in the button: \(words.label)")
    }

    /// The computer took the button's press with the model picked on it.
    private func waitForReviewPick(_ action: String, from fixture: [String: Any]) async throws {
        let taken = try await readPhoneUntil(10, read: { try await home("swipe-review-presses", method: "GET") }) { $0[action] != nil }
        XCTAssertEqual((taken[action] as? [String: Any])?["model"] as? String, try XCTUnwrap(fixture["modelKey"] as? String),
                       "The \(action) press must carry the picked model: \(taken)")
    }

    /// Waits until the plan's critique has ended on the computer, which then draws the card no more and puts it back on
    /// the deck, and the phone shows that last version: its revealed body reads the Critique line the computer ended on.
    /// A press draws the card again as the critique starts and again as it runs or fails to start
    /// (`src/core/orchestrator/planCritiques.ts`).
    private func waitForCritiqueEnded(_ plan: String) async throws {
        let reading = try await readPhoneUntil(20, read: {
            try await home("swipe-plan-critique", method: "GET")
        }) { ($0["critique"] as? String).map { $0 != "running" } == true }
        guard let state = reading["critique"] as? String, state != "running", let line = reading["line"] as? String else {
            XCTFail("The plan's critique must end on the computer before the throw: \(reading)")
            return
        }
        showCard(plan)
        waitForShownBodyRevealed()
        let body = app.webViews.matching(identifier: "card-body").firstMatch
        XCTAssertTrue(body.staticTexts[line].waitForPresence(timeout: 10),
                      "The phone must show the plan card's last version, whose Critique line reads \"\(line)\": \(app.debugDescription)")
    }

    /// INF-14163: "a live note's Done or Got it takes no press until the card's body is revealed at its drawn height". A
    /// throw sends only what a tap could (INF-9611), so it waits as the button does; a body that stopped has nothing left
    /// to wait for, so its note can still be closed.
    private func verifyNoteWaitsForItsBody() async throws {
        let undo = app.buttons["swipe-undo"].firstMatch
        let gotIt = app.buttons["note-done"].firstMatch
        let body = app.webViews.matching(identifier: "card-body").firstMatch

        // 18. Both bodies wait for their typeface, which the home holds: the note's button takes no tap and a throw right
        //     comes back, while the minus, which reads nothing from the body, stays live.
        _ = try await home("hold-card-action", body: #"{"channel":"inf:cards:typeface"}"#)
        let fixture = try await home("late-font-cards")
        let decision = try XCTUnwrap(fixture["decision"] as? String)
        let note = try XCTUnwrap(fixture["note"] as? String)
        _ = try await home("card-action-held")
        let raised = try await swipeHomeState()
        let noteID = try XCTUnwrap(raised.openIds.first { $0.hasSuffix("late-font-note") }, "\(raised.openIds)")
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH ' of 2'"), object: pager, timeout: 10),
                       .completed, "Both cards must reach the phone: \(pager.label)")
        // showCard waits for the shown body's reveal, which is held, so the chevron brings the note up.
        if !cardHeading(note).exists { tapOnPhone(app.buttons["next-card"]) }
        XCTAssertTrue(cardHeading(note).waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(gotIt.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(body.descendants(matching: .any).firstMatch.exists, "The held typeface must keep the note's body undrawn")
        let drawn = app.descendants(matching: .any).matching(identifier: "frame-drawn").firstMatch
        XCTAssertFalse(drawn.exists, "The held body cannot report readiness")
        picture("swipe-note-undrawn")
        let lit = gotIt.isEnabled
        tapOnPhone(gotIt.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)), steady: gotIt)
        try await staysTrue(0.5, "The undrawn card left the computer") {
            try await swipeHomeState().openIds == raised.openIds
        }
        let afterTap = try await swipeHomeState()
        XCTAssertEqual(afterTap.openIds, raised.openIds, "A tap before the note's body drew must send nothing")
        XCTAssertFalse(lit, "A note's button must be disabled until its body draws")
        XCTAssertTrue(app.buttons["put-aside-card"].isEnabled, "An undrawn note can still be put aside")
        throwCard(right: true, from: cardHeading(note))
        try await staysTrue(0.5, "A resisted throw offered Undo") { !undo.exists }
        XCTAssertFalse(undo.exists, "A throw right before the note's body drew must resist and never open Undo")
        XCTAssertTrue(cardHeading(note).exists, "An undrawn note must stay on Home after its throw resists")
        XCTAssertFalse(body.descendants(matching: .any).firstMatch.exists, "The note's body must stay undrawn through both presses")

        // 19. Once the typeface arrives the body draws, the button lights, and its tap closes the note alone.
        _ = try await home("release-card-action")
        waitForShownBodyRevealed()
        waitUntilEnabled(gotIt)
        XCTAssertTrue(drawn.waitForPresence(timeout: 10), "The revealed note must report readiness")
        picture("swipe-note-drawn")
        tapOnPhone(gotIt)
        XCTAssertTrue(cardHeading(decision).waitForPresence(timeout: 10), "The note's tap must bring up the card left besides it")
        try await waitForHomeToClose(noteID)

        // 20. A note whose body never draws offers Retry, its button stays lit, and a throw right still closes it.
        let stoppedNote = try await home("swipe-stopped-note-fixture")
        let stopped = try XCTUnwrap(stoppedNote["title"] as? String)
        XCTAssertTrue(cardHeading(stopped).waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["retry-card"].waitForPresence(timeout: 20), "A looping body must offer Retry: \(app.debugDescription)")
        waitUntilEnabled(gotIt)
        XCTAssertTrue(drawn.waitForPresence(timeout: 10), "A stopped note still accepts its button")
        picture("swipe-note-stopped")
        let beforeThrow = try await swipeHomeState()
        XCTAssertTrue(beforeThrow.openIds.contains("swipe-stopped-note"), "\(beforeThrow.openIds)")
        throwCard(right: true, from: cardHeading(stopped))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "A throw right on a stopped note must enter the Undo hold")
        try await waitForHomeToClose("swipe-stopped-note")
    }

    /// The fix's ask: an open question on a card, such as Discard, "keeps its buttons in view while the card changes". At a
    /// large text size the pager fits beside the message box until it counts a new card, then takes a row of its own from
    /// the card. With `readFirst` the question opens while reading has stepped the top bar and the bottom row aside on an
    /// iPhone, and a tap on the card's head brings them back, which could leave a blank as tall as the row under the buttons.
    private func verifyQuestionStaysInViewAsACardArrives(readFirst: Bool) async throws {
        let iPad = UIDevice.current.userInterfaceIdiom == .pad
        try await relaunch(englishPhone + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        let fixture = try await home("swipe-discard-tall-fixture")
        let title = try XCTUnwrap(fixture["title"] as? String)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 20), app.debugDescription)
        waitForShownBodyRevealed()
        let discard = app.buttons["card-action-discard"].firstMatch
        let card = app.scrollViews["card-scroll"].firstMatch
        if readFirst { readDown(to: discard, in: card) } else { reveal(discard) }
        tapOnPhone(discard)
        let cancel = app.buttons["card-discard-cancel"].firstMatch
        XCTAssertTrue(cancel.waitForPresence(timeout: 10), app.debugDescription)
        chromeBackOnPhone(in: app)
        waitForSteadyTarget(cancel)
        func inView() -> Bool { phoneCardReadingBounds(card, app: app).insetBy(dx: -1, dy: -1).contains(cancel.frame) }
        XCTAssertTrue(inView(), "The question opens with Cancel \(cancel.frame) in the card \(card.frame)")
        let before = card.frame
        let name = readFirst ? "large-text-question-read-first" : "large-text-question"
        picture("\(name)-before")
        // The card ends 12 points under the buttons, and the scroll may rest as much again past that end.
        if !iPad { XCTAssertLessThan(before.maxY - cancel.frame.maxY, 30, "A blank stands under Cancel \(cancel.frame) in the card \(before)") }

        _ = try await home("swipe-strip-rewrite")
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label ENDSWITH ' of 2'"), object: pager, timeout: 10),
                       .completed, "The new card must be counted while the question is open: \(pager.label)")
        XCTAssertTrue(app.buttons["card-new"].waitForPresence(timeout: 10), "The arriving card must count as new: \(app.debugDescription)")
        waitForSteadyTarget(cancel)
        picture("\(name)-after")
        // An iPad has room for the count beside its box, so only the iPhone's card loses a row.
        if !iPad {
            XCTAssertLessThan(card.frame.maxY, before.maxY - 20, "The pager must take a row from the card, or this shows nothing")
        }
        XCTAssertTrue(inView(), "Cancel \(cancel.frame) must stay in view in the card \(card.frame)")
        tapOnPhone(cancel)
        XCTAssertTrue(cancel.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// Reads the card down in slow drags until `button` shows, which steps the top bar and the bottom row aside. A flick
    /// carries this card to its end, which brings them back.
    private func readDown(to button: XCUIElement, in card: XCUIElement) {
        for _ in 0..<3 {
            waitForSteadyTarget(button)
            if button.isHittable, button.frame.midY < app.frame.maxY - 16 { break }
            let start = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).withOffset(CGVector(dx: 0, dy: 200))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -350)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertTrue(app.staticTexts["card-head-count"].waitForPresence(timeout: 5), "Reading must step the row aside: \(app.debugDescription)")
    }

    /// Waits until the computer records the plan's critique, which only a Critique press starts.
    private func waitForPlanCritique() async throws {
        let reading = try await readPhoneUntil(10, read: {
            try await home("swipe-plan-critique", method: "GET")
        }) { $0["critique"] as? String != nil }
        XCTAssertNotNil(reading["critique"] as? String, "The computer must receive the Critique tap as a critique of the plan")
    }

    private struct SwipeHomeState {
        let openIds: [String]
        let minimizedIds: [String]
        let pastActions: [String: String]
    }

    private func swipeHomeState() async throws -> SwipeHomeState {
        let raw = try await home("swipe-decide-state", method: "GET")
        let openIds = raw["openIds"] as? [String] ?? []
        let minimizedIds = raw["minimizedIds"] as? [String] ?? []
        let past = raw["pastActions"] as? [String: [String: Any]] ?? [:]
        var actions: [String: String] = [:]
        for (id, entry) in past {
            if let actionId = entry["actionId"] as? String { actions[id] = actionId }
        }
        return SwipeHomeState(openIds: openIds, minimizedIds: minimizedIds, pastActions: actions)
    }

    private func waitForHomeAction(_ cardID: String, expectedActionID: String) async throws {
        let state = try await readPhoneUntil(10, read: { try await swipeHomeState() }) {
            $0.pastActions[cardID] == expectedActionID
        }
        XCTAssertTrue(state.pastActions[cardID] == expectedActionID, "Expected home to receive action '\(expectedActionID)' for \(cardID), got \(state.pastActions)")
    }

    private func waitForHomeMinimized(_ cardID: String) async throws {
        let state = try await readPhoneUntil(10, read: { try await swipeHomeState() }) {
            $0.minimizedIds.contains(cardID)
        }
        XCTAssertTrue(state.minimizedIds.contains(cardID), "Expected home to minimize \(cardID), got minimizedIds=\(state.minimizedIds)")
    }

    /// Waits until the computer holds the card neither open nor put aside, so a note's throw that only put it aside fails.
    private func waitForHomeToClose(_ cardID: String) async throws {
        let state = try await readPhoneUntil(10, read: { try await swipeHomeState() }) {
            !$0.openIds.contains(cardID) && !$0.minimizedIds.contains(cardID)
        }
        XCTAssertTrue(!state.openIds.contains(cardID) && !state.minimizedIds.contains(cardID), "Expected the home to close \(cardID), got open \(state.openIds), aside \(state.minimizedIds)")
    }

    /// Drags the shown card past the 40% / 160 pt decide line toward right (`right: true`) or left (`right: false`).
    /// Uses 150 pt/s and a brief hold before lift so SpringBoard's gesture-decision delay (INF-6231) never trims the drag
    /// short of the decide line on a busy simulator.
    private func throwCard(right: Bool, from title: XCUIElement) {
        let startX: CGFloat = right ? 0.15 : 0.85
        let endX: CGFloat = right ? 0.90 : 0.10
        title.coordinate(withNormalizedOffset: CGVector(dx: startX, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: title.coordinate(withNormalizedOffset: CGVector(dx: endX, dy: 0.5)),
                   withVelocity: XCUIGestureVelocity(rawValue: 150), thenHoldForDuration: 0.2)
    }
}
