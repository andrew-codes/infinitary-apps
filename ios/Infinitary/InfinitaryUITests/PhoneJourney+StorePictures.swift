import XCTest

/// The App Store's pictures (docs/ios.md, "The pictures"): no part runs this test; the sample part's pass at the store's
/// sizes runs it alone (`PHONE_STORE_TEST` in scripts/phone-test-plan.ts), and scripts/app-store-pictures.ts puts the
/// launch video's words above each screen it keeps.
extension PhoneJourney {
    /// The phone app's screens behind the launch-style pictures, in dark appearance and, on an iPad, on its side. Data:
    /// the launch video's made-up work on the test home, which names itself Mac mini (tests/helpers/phoneLaunchWorld.ts).
    /// Completion: each picture's screen shows what its picture says, and is kept under the picture's name.
    func testStorePictures() async throws {
        try await launchFresh()
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        _ = try await home("display-dark", budget: displayBudget)
        app.activate()
        let paste = app.buttons["paste-link"]
        if pad { turnPhone(to: .landscapeLeft, in: app, moving: paste) }
        XCTAssertTrue(paste.waitForPresence(timeout: 10), app.debugDescription)
        try await still(paste)
        picture("store-close")

        _ = try await home("launch-world", budget: 300)
        try await join()
        if pad { XCTAssertTrue(phoneSidebar(app).waitForPresence(timeout: 10), app.debugDescription) }

        // The first mate and its crew, after the launch video's ask.
        _ = try await home("launch-stage", body: "hero")
        let landing = app.buttons["crew-task-launch-landing"]
        XCTAssertTrue(landing.waitForPresence(timeout: 30), app.debugDescription)
        let reply = app.descendants(matching: .any)["last-turn-reply"]
        XCTAssertTrue(reply.waitForPresence(timeout: 10), app.debugDescription)
        // On an iPad the sidebar beside the stage shows the running club's panel; Activity there lists the test home's setup.
        if pad {
            side("Panels")
            XCTAssertTrue(app.webViews.staticTexts["Club miles"].waitForPresence(timeout: 60), app.debugDescription)
        }
        // The crew orbits the first mate, so the screen holds still around the reply under it.
        try await still(reply)
        picture("store-hero")

        // Tasks: three waiting on the captain and the eight launch tasks at work.
        if pad { side("Tasks") } else { tab("Tasks") }
        let working = app.buttons["task-launch-landing"]
        XCTAssertTrue(working.waitForPresence(timeout: 10), app.debugDescription)
        try await still(working)
        picture("store-crew")
        if !pad { tab("Home") }

        // The deck: the plan card first, two more behind it.
        _ = try await home("launch-stage", body: "deck")
        let plan = cardHeading("Plan: a weekend playtest of the demo")
        XCTAssertTrue(plan.waitForPresence(timeout: 20), app.debugDescription)
        bodyShows("Twenty players try the demo")
        try await still(plan)
        picture("store-deck")

        // The returns merge card, with its risk, its proof and its map.
        _ = try await home("launch-stage", body: "rigor")
        let returns = cardHeading("Shoppers can return an order within 30 days")
        XCTAssertTrue(returns.waitForPresence(timeout: 20), app.debugDescription)
        bodyShows("Shoppers who ordered the wrong seeds")
        // The card scrolls down to its proof and its map.
        reveal(app.webViews.staticTexts["What this change moves on the map"].firstMatch)
        let scroll = app.scrollViews["card-scroll"].firstMatch
        scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8))
            .press(forDuration: 0.05, thenDragTo: scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)))
        try await still(returns)
        picture("store-rigor")

        // The Monday sales report an automation brought back.
        _ = try await home("launch-stage", body: "automation")
        let report = cardHeading("Monday morning sales report")
        XCTAssertTrue(report.waitForPresence(timeout: 20), app.debugDescription)
        bodyShows("on the week before")
        try await still(report)
        picture("store-automation")

        // The running club's panel.
        if pad { side("Panels") } else { tab("Panels") }
        let runs = app.buttons["panel-header-weekly-runs"]
        XCTAssertTrue(runs.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Club miles"].waitForPresence(timeout: 60), app.debugDescription)
        try await still(runs)
        picture("store-panels")
        if !pad { tab("Home") }

        // Three computers' crews, and one crewmate's summary naming its computer and model.
        _ = try await home("launch-stage", body: "vendor")
        if pad { side("Tasks") }
        let social = app.buttons["crew-task-launch-social"]
        XCTAssertTrue(social.waitForPresence(timeout: 30), app.debugDescription)
        // The scene is wider than a phone and centers on this computer, so a slow drag brings the Linux VPS's
        // formation, where the social crewmate orbits, to the middle of the screen.
        let scene = app.scrollViews["crew-scene"].firstMatch
        let linux = app.buttons.matching(NSPredicate(format: "label == %@", "Linux VPS")).firstMatch
        XCTAssertTrue(linux.waitForPresence(timeout: 30), app.debugDescription)
        let shift = linux.frame.midX - scene.frame.midX
        if abs(shift) > 20 {
            let start = scene.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08))
            start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: -shift, dy: 0)), withVelocity: .slow,
                        thenHoldForDuration: 0.5)
        }
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in social.isHittable }, object: nil, timeout: 60), .completed,
                       app.debugDescription)
        tapOnPhone(social, orbiting: true)
        let preview = app.otherElements["crew-preview"]
        XCTAssertTrue(preview.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(preview.staticTexts["Write three social posts"].waitForPresence(timeout: 10), app.debugDescription)
        try await still(preview)
        picture("store-vendor")
    }

    /// The wide layout's sidebar choice, as an iPad on its side shows it beside the stage.
    private func side(_ name: String) {
        let choice = phoneSidebarRail(name, in: phoneSidebar(app))
        XCTAssertTrue(choice.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(choice)
    }

    /// The shown card's body has drawn its words, so its picture never catches a body still loading.
    private func bodyShows(_ words: String) {
        waitForShownBodyRevealed()
        let text = app.webViews.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        XCTAssertTrue(text.waitForPresence(timeout: 30), app.debugDescription)
    }

    /// The screen holds still around `element` before its picture, so no picture catches a view moving in.
    private func still(_ element: XCUIElement) async throws {
        waitForSteadyTarget(element)
    }
}
