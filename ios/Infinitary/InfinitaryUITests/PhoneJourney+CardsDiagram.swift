import XCTest

/// The cards-diagram part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3881, the captain: "the diagram part needs the ability to full screen like picture views. don't let scroll
    /// zoom it because that breaks the card scroll flow ... also take care of the same on phone", built as the approved
    /// plan's piece 3. Data: a first mate card holding the Advanced architecture map part filled with this project's own
    /// map files, with words under it so the card is taller than the screen.
    /// Completion: one finger dragged up from the map in the card scrolls the card and opens nothing; a tap on the map
    /// opens the Card diagram cover with the live map, where a pinch enlarges a box, a drag moves it, Fit fits it again,
    /// a tap chooses the box, a tap on the chosen box goes into it, and turning the phone keeps the box on the screen;
    /// Done closes the cover and the card's map stands where the cover left it.
    func testCardDiagramCover() async throws {
        try await launchJoined()
        let fixture = try await home("map-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let part = try XCTUnwrap(fixture["part"] as? String)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        let body = app.webViews.matching(identifier: "card-body").firstMatch
        let box = body.staticTexts[part].firstMatch
        XCTAssertTrue(box.waitForPresence(timeout: 20), app.debugDescription)
        reveal(box)
        waitForSteadyTarget(box)
        picture("0-map-in-card")

        let before = box.frame
        let start = box.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        // INF-6501: the card scrolls only for the movement its main thread reads while the finger is still down, and
        // XCTest moves and lifts the finger on its own clock whatever that thread is doing. In phone run 45338955599 the
        // thread stopped from touch-down until after a one-second drag had lifted, and read its first touch 1.5 s after
        // touch-down, so the card never moved. At 50 points a second the finger moves for almost five seconds and rests a
        // second before the lift, so a thread stopped for over two seconds still reads more than 80 points of it, as a task
        // row's long press outlasts the same stop (INF-6075).
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -240)),
                    withVelocity: XCUIGestureVelocity(rawValue: 50), thenHoldForDuration: 1)
        waitForSteadyTarget(box)
        XCTAssertLessThan(box.frame.minY, before.minY - 80, "A drag on the map scrolls the card: \(before) to \(box.frame)")
        XCTAssertEqual(box.frame.width, before.width, accuracy: 1, "A drag on the map in the card leaves the map's size alone")
        XCTAssertFalse(app.navigationBars["Card diagram"].exists, "A drag on the map opens nothing")

        reveal(box)
        tapOnPhone(box)
        XCTAssertTrue(app.navigationBars["Card diagram"].waitForPresence(timeout: 10), app.debugDescription)
        let cover = app.webViews.matching(identifier: "card-diagram").firstMatch
        XCTAssertTrue(cover.waitForPresence(timeout: 10), app.debugDescription)
        let inner = cover.staticTexts[part].firstMatch
        XCTAssertTrue(inner.waitForPresence(timeout: 20), app.debugDescription)
        waitForSteadyTarget(inner)
        let fitted = inner.frame
        XCTAssertTrue(cover.frame.contains(fitted), "The cover opens fitted: \(fitted) in \(cover.frame)")
        picture("1-cover-fitted")
        let fittedDrawing = drawing(of: cover)

        cover.pinch(withScale: 2, velocity: 1)
        XCTAssertTrue(framed(inner) { $0.width > fitted.width * 1.3 }, "A pinch enlarges the map: \(inner.frame)")
        picture("2-cover-pinched")
        let middle = cover.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        // The screen reader's frames of the map's words stop following the map once it moves (the simulator's WebKit
        // keeps them where they last stood), so the drag and Fit are read from the drawing itself.
        let pinched = drawing(of: cover)
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 100, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertTrue(waitForPhonePredicate(NSPredicate { _, _ in self.drawing(of: cover) != pinched }, object: nil,
                                            timeout: 10) == .completed, "A drag moves the map")
        picture("2-cover-dragged")
        let fit = cover.buttons["Fit"].firstMatch
        XCTAssertTrue(fit.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(fit)
        XCTAssertTrue(waitForPhonePredicate(NSPredicate { _, _ in self.drawing(of: cover) == fittedDrawing }, object: nil,
                                            timeout: 10) == .completed, "Fit draws the map as it opened")

        // A tap chooses a box, which the status line names; a tap on the chosen box goes into it. The map stands as it
        // opened, so the box is where it was drawn then.
        let spot = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: fitted.midX, dy: fitted.midY))
        tapOnPhone(spot)
        let chosen = cover.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(part):")).firstMatch
        XCTAssertTrue(chosen.waitForPresence(timeout: 10), "A tap chooses \(part)\n\(app.debugDescription)")
        waitForStill(cover)
        picture("3-cover-chosen")
        tapOnPhone(spot)
        let trail = cover.buttons.matching(NSPredicate(format: "label == %@", part)).firstMatch
        XCTAssertTrue(trail.waitForPresence(timeout: 10), "A tap on the chosen box goes into \(part)\n\(app.debugDescription)")
        XCTAssertTrue(chosen.waitForAbsence(timeout: 10), "Inside a box nothing is chosen yet")
        waitForStill(cover)
        picture("4-cover-inside")

        if phoneTurnedLayout(app) == .onItsSide {
            let anyBox = cover.staticTexts.element(boundBy: 0)
            turnPhone(to: .landscapeLeft, in: app, moving: anyBox)
            XCTAssertEqual(phoneShownLayout(app), .onItsSide, "Turned, the app shows the layout read before the turn")
            XCTAssertTrue(framed(anyBox) { cover.frame.contains($0) }, "Turning refits the map: \(anyBox.frame) in \(cover.frame)")
            // The same view in both themes supplies the release note's hero pair.
            waitForStill(cover)
            picture("5-cover-on-its-side-light")
            let light = drawing(of: cover)
            _ = try await home("appearance-dark", budget: displayBudget)
            XCTAssertTrue(waitForPhonePredicate(NSPredicate { _, _ in self.drawing(of: cover) != light }, object: nil,
                                                timeout: 10) == .completed, "The cover follows the phone into dark")
            waitForStill(cover)
            picture("5-cover-on-its-side-dark")
            _ = try await home("appearance-light", budget: displayBudget)
            turnPhone(to: .portrait, in: app, moving: anyBox)
        }

        tapOnPhone(app.navigationBars["Card diagram"].buttons["Done"])
        XCTAssertTrue(cover.waitForAbsence(timeout: 10), app.debugDescription)
        let handed = body.buttons.matching(NSPredicate(format: "label == %@", part)).firstMatch
        XCTAssertTrue(handed.waitForPresence(timeout: 10), "The card's map goes into \(part) too\n\(app.debugDescription)")
        reveal(handed)
        picture("6-card-after-cover")
        try await verifyCompareDrag()
    }

    /// INF-16998's approved plan: a finger dragged sideways on a Before and After pair moves its line, and the card's
    /// stage claims `pan-y` so a finger dragged up from the pair scrolls the card and leaves the line where it was.
    /// Data: a first mate card holding one pair with words under it, whose own script writes where the line stands.
    /// Completion: the sideways drag moves the line toward where the finger rests; the drag up moves the pair up the
    /// screen, the words still say where the sideways drag left the line, and no picture viewer opened; a finger then held
    /// still on the pair for 1.5 s opens the picture viewer.
    private func verifyCompareDrag() async throws {
        let fixture = try await home("compare-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let pair = try XCTUnwrap(fixture["pair"] as? String)
        let line = try XCTUnwrap(fixture["line"] as? String)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        let body = app.webViews.matching(identifier: "card-body").firstMatch
        let stage = body.descendants(matching: .any).matching(NSPredicate(format: "label == %@", pair)).firstMatch
        XCTAssertTrue(stage.waitForPresence(timeout: 20), "The card draws its pair as one picture\n\(app.debugDescription)")
        XCTAssertTrue(body.staticTexts[line].waitForPresence(timeout: 10), app.debugDescription)
        reveal(stage)
        waitForSteadyTarget(stage)
        picture("7-compare-in-card")

        // Slow, with a rest before the lift, as the map's drag above, so a stalled main thread still reads the movement.
        let middle = stage.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.05, thenDragTo: stage.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)),
                     withVelocity: XCUIGestureVelocity(rawValue: 50), thenHoldForDuration: 1)
        let moved = body.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Line at ")).firstMatch
        let rightward = NSPredicate { _, _ in
            Int(moved.label.dropFirst("Line at ".count)).map { $0 > 65 } ?? false
        }
        XCTAssertEqual(waitForPhonePredicate(rightward, object: nil, timeout: 10), .completed,
                       "A sideways drag moves the line: \(moved.label)\n\(app.debugDescription)")
        let after = moved.label
        picture("8-compare-dragged")

        waitForSteadyTarget(stage)
        let before = stage.frame
        let start = stage.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.7))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -200)),
                    withVelocity: XCUIGestureVelocity(rawValue: 50), thenHoldForDuration: 1)
        waitForSteadyTarget(stage)
        XCTAssertLessThan(stage.frame.minY, before.minY - 60, "A drag up on the pair scrolls the card: \(before) to \(stage.frame)")
        XCTAssertEqual(moved.label, after, "A drag up on the pair leaves the line where it was")
        XCTAssertFalse(app.webViews["card-picture"].exists, "A drag on the pair opens no picture viewer\n\(app.debugDescription)")
        picture("9-compare-scrolled")

        // INF-1337 on the pair: a finger held 1.5 s, past WebKit's long press, opens the viewer, as a held picture does.
        reveal(stage)
        waitForSteadyTarget(stage)
        stage.press(forDuration: 1.5)
        XCTAssertTrue(app.webViews["card-picture"].waitForPresence(timeout: 10),
                      "A held press on the pair opened no viewer\n\(app.debugDescription)")
        picture("10-compare-held-viewer")
        tapOnPhone(app.buttons["Done"])
        XCTAssertTrue(app.webViews["card-picture"].waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// The map as the cover draws it, above its own bar, whose words and buttons a press can change.
    private func drawing(of cover: XCUIElement) -> Data? {
        let shot = cover.screenshot().image
        guard let whole = shot.cgImage else { return nil }
        let scale = CGFloat(whole.height) / shot.size.height
        let map = CGRect(x: 0, y: 0, width: CGFloat(whole.width), height: (shot.size.height - 180) * scale)
        return whole.cropping(to: map).map { UIImage(cgImage: $0).pngData() } ?? nil
    }

    private func waitForStill(_ cover: XCUIElement) {
        var last: Data?
        _ = waitForPhonePredicate(NSPredicate { _, _ in
            let now = self.drawing(of: cover)
            defer { last = now }
            return now != nil && now == last
        }, object: nil, timeout: 10)
    }

    private func framed(_ element: XCUIElement, timeout: TimeInterval = 10, _ test: @escaping (CGRect) -> Bool) -> Bool {
        waitForPhonePredicate(NSPredicate { _, _ in element.exists && test(element.frame) }, object: nil, timeout: timeout) == .completed
    }
}
