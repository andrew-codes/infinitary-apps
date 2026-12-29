import XCTest

/// The settings-pages part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3563, the approved plan and the captain's choices on it: the phone's Settings shows the computer's
    /// Intelligence (the allowance only), Automation (Pause, Resume, Pause all, and a draft turned on after the
    /// computer's review), Usage (read only), Projects and Runbooks, in the computer's own words, and signing in stays
    /// on the computer.
    /// INF-17153's approved plan adds Community: the runbooks and panels people share, whose Add raises the computer's
    /// consent card here, and the project's own pages, which need no computer.
    /// Data: this part's computer starts with four accounts, the allowance readings of three, two projects, a few weeks
    /// of recorded usage and four automations (tests/helpers/phoneSettings.ts), each written by the app's own writers,
    /// and reads a public list of two runbooks, one of them added, and two panels from its own loopback address.
    /// Completion: each page shows what the computer holds; each change asked here is the computer's own afterwards
    /// (`settings-state`); a new allowance reading reaches the open page; the arrows, Return and Command-[ reach and
    /// leave every page. Escape leaves a page too, but XCTest's typist sends the simulator no key event for it, so
    /// no step here presses it.
    /// Resources: this part's own simulator and test home; no account, sign-in or signing material.
    func testSettingsPages() async throws {
        try await launchFresh()
        try await join()
        let start = try await home("settings-state", method: "GET")
        let rules = try XCTUnwrap(start["rules"] as? [String: [String: Any]])
        let morning = try XCTUnwrap(rules["morning"]?["id"] as? String), weekly = try XCTUnwrap(rules["weekly"]?["id"] as? String)
        let draft = try XCTUnwrap(rules["draft"]?["id"] as? String), once = try XCTUnwrap(rules["once"]?["id"] as? String)
        let books = try XCTUnwrap(start["runbooks"] as? [String: Bool])

        // The list: the computer's sections in the computer's order under First mate, after the computer's own row
        // (INF-14041), each row saying its state in the computer's words.
        tapOnPhone(app.buttons["phone-settings"], repeatDiscarded: false)
        let rows = ["computer", "projects", "intelligence", "runbooks", "usage", "automation", "integrations", "community"]
            .map { app.buttons["phone-settings-\($0)"] }
        for row in rows { XCTAssertTrue(row.waitForPresence(timeout: 20), "\(row)\n\(app.debugDescription)") }
        for (above, below) in zip(rows, rows.dropFirst()) { XCTAssertLessThan(above.frame.maxY, below.frame.minY + 1, "\(above) sits above \(below)") }
        let on = books.values.filter { $0 }.count
        settingsShows(rows[1], "2 projects")
        settingsShows(rows[2], "4 accounts · 1 needs a sign-in")
        settingsShows(rows[3], "\(on) on · \(books.count - on) off")
        settingsShows(rows[4], "19.00M tokens · Last 30 days")
        settingsShows(rows[5], "1 active · 1 paused")
        try await appearances("settings-pages", showing: rows[2])

        try await settingsIntelligence(from: rows[2])
        // Command-Comma on a page moves the open sheet to its list in place (docs/ios.md). A sheet presented afresh
        // would start its ring on Your computer, so the step below reaching Automation proves the sheet was kept.
        waitForSteadyTarget(app.buttons["phone-settings-back"])
        try await pressPhoneKey(",", modifiers: .command, in: app)
        XCTAssertTrue(app.buttons["phone-settings-back"].waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(rows[0].waitForPresence(timeout: 10), app.debugDescription)

        // The ring rests where the last page opened, on Intelligence: three rows down is Automation.
        waitForSteadyTarget(rows[5])
        for _ in 0..<3 { app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: []) }
        app.typeKey("\n", modifierFlags: [])
        try await settingsAutomation(morning: morning, weekly: weekly, draft: draft, once: once)
        try await settingsBackToList()

        tapOnPhone(rows[4], repeatDiscarded: false)
        try await settingsUsage()
        try await settingsBackToList()

        waitForSteadyTarget(rows[1])
        tapOnPhone(rows[1], repeatDiscarded: false)
        try await settingsProjects()
        try await settingsBackToList()

        waitForSteadyTarget(rows[3])
        tapOnPhone(rows[3], repeatDiscarded: false)
        try await settingsRunbooks()

        settingsShows(rows[7], "Runbooks and panels people share")
        waitForSteadyTarget(rows[7])
        tapOnPhone(rows[7], repeatDiscarded: false)
        try await settingsCommunity()
    }

    private func settingsCommunity() async throws {
        let recap = settingsPart("community-item-evening-recap"), clock = settingsPart("community-item-tokyo-clock")
        let addRecap = app.buttons["community-add-evening-recap"], addLost = app.buttons["community-add-lost-clock"]
        XCTAssertTrue(recap.waitForPresence(timeout: 20), app.debugDescription)
        for words in ["Evening recap", "by ana-r · v1.0.0", "Gathers what each task did today into one evening note."] { settingsShows(recap, words) }
        XCTAssertEqual(addRecap.label, "Add Evening recap", "VoiceOver names what Add adds")
        XCTAssertLessThan(recap.frame.minY, clock.frame.minY, "Runbooks come before panels")
        try await appearances("settings-community", showing: recap)

        let field = app.textFields["community-find"]
        tapOnPhone(field, repeatDiscarded: false)
        field.typeText("tokyo clock")
        XCTAssertTrue(recap.waitForAbsence(timeout: 10), "The search leaves out what holds none of its words\n\(app.debugDescription)")
        XCTAssertTrue(clock.exists, app.debugDescription)
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "tokyo clock".count) + "abacus")
        settingsShows(settingsPart("community-none"), "Nothing shared matches “abacus”.")
        picture("settings-community-none")
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "abacus".count) + "\n")
        XCTAssertTrue(recap.waitForPresence(timeout: 10), app.debugDescription)

        // An add the computer refuses says why on its row, and no card goes up.
        settingsScroll(to: addLost)
        waitUntilEnabled(addLost)
        tapOnPhone(addLost, repeatDiscarded: false)
        settingsShows(settingsPart("community-error-lost-clock"), "Its files could not be fetched. Try again later.")
        try await settingsKeeps("shared.asks", "0")

        // Out of reach the rows stay, nothing can be added, and the project's own pages still open.
        _ = try await home("offline")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in !addRecap.isEnabled }, object: nil, timeout: 40), .completed, app.debugDescription)
        settingsShows(settingsPart("community-notice"), "Test Mac mini is out of reach, so nothing can be added now.")
        waitForSteadyTarget(addRecap)
        picture("settings-community-away")
        for link in ["github", "discord", "x"] { XCTAssertTrue(app.buttons["community-\(link)"].isEnabled, "\(link) opens without the computer") }
        _ = try await home("online")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in addRecap.isEnabled }, object: nil, timeout: 40), .completed, app.debugDescription)

        // Add closes Settings on the computer's own consent card, whose Add it adds the runbook there.
        for _ in 0..<6 where !(addRecap.exists && addRecap.isHittable) { app.swipeDown(velocity: .slow) }
        waitForSteadyTarget(addRecap)
        tapOnPhone(addRecap, repeatDiscarded: false)
        XCTAssertTrue(cardHeading("Add Evening recap?").waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(app.buttons["close-phone-settings"].waitForAbsence(timeout: 10), "Settings makes way for the card")
        waitForShownBodyRevealed()
        picture("settings-community-card")
        try await settingsKeeps("shared.asks", "1")
        try await settingsKeeps("shared.added.evening-recap", "false")
        let add = app.buttons["card-action-add"]
        reveal(add)
        tapOnPhone(add, repeatDiscarded: false)
        XCTAssertTrue(cardHeading("Add Evening recap?").waitForAbsence(timeout: 30), app.debugDescription)
        try await settingsHolds("shared.added.evening-recap", "true")
    }

    private func settingsIntelligence(from row: XCUIElement) async throws {
        tapOnPhone(row, repeatDiscarded: false)
        let summary = app.staticTexts["intelligence-summary"]
        XCTAssertTrue(summary.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(summary.label, "4 accounts · 1 needs a sign-in")
        let accounts = ["personal", "work", "team", "metered"].map { settingsPart("intelligence-account-acct_phone_\($0)") }
        for account in accounts { XCTAssertTrue(account.waitForPresence(timeout: 10), "\(account)\n\(app.debugDescription)") }
        for (above, below) in zip(accounts, accounts.dropFirst()) { XCTAssertLessThan(above.frame.minY, below.frame.minY, "The computer's order") }
        settingsShows(accounts[0], "Personal")
        settingsShows(accounts[0], "Plus · ada@example.com")
        let session = settingsPart("intelligence-meter-session")
        XCTAssertTrue(session.label.hasPrefix("session, 74%"), session.label)
        XCTAssertTrue(settingsPart("intelligence-meter-weekly").label.hasPrefix("weekly, 62%"))
        XCTAssertTrue(settingsPart("intelligence-verdict-acct_phone_personal").exists, "The row's one verdict")
        XCTAssertEqual(settingsPart("intelligence-sign-in-acct_phone_work").label, "Sign in on Test Mac mini.")
        // A stale reading keeps its last figure.
        XCTAssertTrue(settingsPart("intelligence-meter-credits").label.hasPrefix("credits, 57%"))
        // The captain's choice: the page shows the allowance only. The computer's own card asking for that sign-in
        // waits on the home screen behind this sheet, so the rows are read, not the whole app.
        XCTAssertEqual(app.switches.count, 0, "Nothing on Intelligence changes an account")
        for account in accounts { XCTAssertEqual(account.buttons.count, 0, "An account's row has nothing to press") }
        settingsShows(settingsPart("intelligence-foot"), "Sign-ins stay on Test Mac mini.")
        // INF-10022: a pay-per-use account with no allowance reader says what it spent this month, its replies with no
        // price counted.
        let month = settingsPart("intelligence-state-acct_phone_metered")
        settingsShows(month, "About $0.0036 this month, estimated · 1 reply had no price")

        let later = try await home("settings-allowance")
        let left = try XCTUnwrap(later["session"] as? Int)
        let follows = NSPredicate { _, _ in session.exists && session.label.hasPrefix("session, \(left)%") }
        XCTAssertEqual(waitForPhonePredicate(follows, object: nil, timeout: 30), .completed, session.label)
        for _ in 0..<3 where month.frame.maxY > app.frame.maxY - 40 { app.swipeUp(velocity: .slow) }
        waitForSteadyTarget(month)
        picture("settings-intelligence")
        try await settingsIntelligenceComputers(first: accounts[0])
    }

    /// INF-16373's approved plan, from the captain's "can we create tabs to organize different machines here?": with a
    /// second computer that runs work, Intelligence picks one computer at a time, the first mate's first, and a
    /// computer waiting for a sign-in or out of reach reads why to VoiceOver, as its tab does on the computer.
    private func settingsIntelligenceComputers(first: XCUIElement) async throws {
        let home = app.buttons["intelligence-computer-home"], other = app.buttons["intelligence-computer-dev_phone_builder"]
        for _ in 0..<4 where !(home.exists && home.isHittable) { app.swipeDown(velocity: .slow) }
        XCTAssertTrue(other.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertLessThan(home.frame.minX, other.frame.minX, "The first mate's computer comes first")
        XCTAssertTrue(home.isSelected, "Intelligence opens on the first mate's computer")
        XCTAssertEqual(home.label, "Test Mac mini: 4 accounts · 1 needs a sign-in")
        // Never reached since its computer started, Builder Mac reads connecting or out of reach.
        XCTAssertTrue(other.label.hasPrefix("Builder Mac: "), other.label)
        let group = settingsPart("intelligence-group-dev_phone_builder")
        XCTAssertFalse(group.exists, "Another computer's accounts wait behind its pick")

        tapOnPhone(other, repeatDiscarded: false)
        XCTAssertTrue(group.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(first.waitForAbsence(timeout: 10), "One computer's accounts show at a time")
        let away = settingsPart("intelligence-away-dev_phone_builder")
        XCTAssertTrue(away.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(other.label, "Builder Mac: \(away.label)", "VoiceOver reads the pick by the group's own away note")
        waitForSteadyTarget(group)
        picture("settings-intelligence-computers")

        // From a keyboard the pick is the page's first stop, and the left arrow steps it back to the first mate's computer.
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.leftArrow.rawValue, modifierFlags: [])
        XCTAssertTrue(first.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(group.waitForAbsence(timeout: 10), app.debugDescription)
    }

    private func settingsAutomation(morning: String, weekly: String, draft: String, once: String) async throws {
        let pauseAll = app.buttons["automation-pause-all"]
        XCTAssertTrue(pauseAll.waitForPresence(timeout: 10), app.debugDescription)
        // Each row: its name, its schedule, then its next run under its term, or its state alone when it has none.
        let rows = [
            (morning, ["Morning summary", "Every day at 8:00 AM", "Next run"]),
            (weekly, ["Check for outdated packages", "Mondays at 9:30 AM", "Paused"]),
            (draft, ["Friday wrap-up", "Fridays at 4:00 PM", "Draft"]),
            (once, ["Release notes reminder", "Once, ", "Done"]),
        ]
        for (id, words) in rows { for said in words { settingsShows(app.buttons["automation-rule-\(id)"], said) } }
        XCTAssertTrue(app.buttons["automation-pause-\(morning)"].exists)
        XCTAssertTrue(app.buttons["automation-resume-\(weekly)"].exists)
        XCTAssertTrue(app.buttons["automation-review-\(draft)"].exists)
        for action in ["pause", "resume", "review"] { XCTAssertFalse(app.buttons["automation-\(action)-\(once)"].exists, "A finished rule has nothing to do") }
        settingsShows(settingsPart("automation-foot"), "Test Mac mini")
        try await appearances("settings-automation", showing: pauseAll)

        // Down rests on the first rule, Down again on its Pause, and Return presses it.
        waitForSteadyTarget(pauseAll)
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey("\n", modifierFlags: [])
        XCTAssertTrue(app.buttons["automation-resume-\(morning)"].waitForPresence(timeout: 20), app.debugDescription)
        try await settingsKeeps("rules.morning.state", "paused")

        tapOnPhone(app.buttons["automation-resume-\(weekly)"], repeatDiscarded: false)
        XCTAssertTrue(app.buttons["automation-pause-\(weekly)"].waitForPresence(timeout: 20), app.debugDescription)
        try await settingsKeeps("rules.weekly.state", "enabled")

        waitForSteadyTarget(pauseAll)
        tapOnPhone(pauseAll, repeatDiscarded: false)
        let confirm = app.buttons["automation-pause-all-confirm"].firstMatch
        XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
        try await settingsKeeps("rules.weekly.state", "enabled")
        waitForSteadyTarget(confirm)
        tapOnPhone(confirm, repeatDiscarded: false)
        XCTAssertTrue(app.buttons["automation-resume-\(weekly)"].waitForPresence(timeout: 20), app.debugDescription)
        try await settingsKeeps("rules.weekly.state", "paused")
        try await settingsKeeps("rules.morning.state", "paused")

        let state = app.staticTexts["rule-state"], name = app.staticTexts["phone-settings-page-name"]
        waitForSteadyTarget(app.buttons["automation-rule-\(morning)"])
        tapOnPhone(app.buttons["automation-rule-\(morning)"], repeatDiscarded: false)
        XCTAssertTrue(state.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(state.label, "Paused")
        XCTAssertEqual(name.label, "Morning summary")
        XCTAssertTrue(settingsFact("Project", "Website").waitForPresence(timeout: 10), app.debugDescription)
        let prompt = settingsPart("rule-prompt")
        XCTAssertTrue(prompt.waitForPresence(timeout: 20), app.debugDescription)
        settingsShows(prompt, "Summarize what changed in the project since yesterday. It is ")
        XCTAssertFalse(settingsEveryWord(prompt).contains("{{"), "The prompt names its time, as the first mate gets it")
        XCTAssertTrue(app.buttons["rule-resume"].exists)
        XCTAssertTrue(settingsPart("rule-history-empty").waitForPresence(timeout: 20), app.debugDescription)
        picture("settings-rule")
        try await pressPhoneKey("[", modifiers: .command, in: app)
        XCTAssertTrue(pauseAll.waitForPresence(timeout: 10), app.debugDescription)

        waitForSteadyTarget(app.buttons["automation-rule-\(once)"])
        tapOnPhone(app.buttons["automation-rule-\(once)"], repeatDiscarded: false)
        XCTAssertTrue(state.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(state.label, "Done")
        XCTAssertEqual(name.label, "Release notes reminder")
        // It ran at its one time, so its prompt names that time, with nothing left to fill in.
        let ran = settingsPart("rule-prompt")
        settingsShows(ran, "Remind me to send the release notes. It is ")
        XCTAssertFalse(settingsEveryWord(ran).contains("{{"), settingsEveryWord(ran))
        let sent = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "rule-run-prompt-")).firstMatch
        XCTAssertTrue(sent.waitForPresence(timeout: 20), app.debugDescription)
        let run = app.descendants(matching: .any).matching(NSPredicate(format: "identifier MATCHES %@", "rule-run-[0-9]+")).firstMatch
        XCTAssertFalse(settingsEveryWord(run).contains("Remind me to send the release notes."), "The prompt stays folded until asked for")
        waitForSteadyTarget(sent)
        tapOnPhone(sent, repeatDiscarded: false)
        settingsShows(run, "Remind me to send the release notes. It is ")
        XCTAssertFalse(settingsEveryWord(run).contains("{{"))
        picture("settings-rule-ran")
        try await pressPhoneKey("[", modifiers: .command, in: app)
        XCTAssertTrue(pauseAll.waitForPresence(timeout: 10), app.debugDescription)

        // A draft turns on only from the computer's review: Down rests on Back, Down again on Turn on, Return presses it.
        waitForSteadyTarget(app.buttons["automation-review-\(draft)"])
        tapOnPhone(app.buttons["automation-review-\(draft)"], repeatDiscarded: false)
        let turnOn = app.buttons["review-turn-on"]
        XCTAssertTrue(turnOn.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(name.label, "Turn on this automation?")
        XCTAssertEqual(app.staticTexts["review-rule"].label, "Friday wrap-up")
        XCTAssertTrue(settingsFact("Next runs").waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.buttons["review-back"].exists)
        waitUntilEnabled(turnOn)
        try await settingsKeeps("rules.draft.state", "draft")
        waitForSteadyTarget(turnOn)
        picture("settings-review")
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey("\n", modifierFlags: [])
        XCTAssertTrue(app.buttons["automation-pause-\(draft)"].waitForPresence(timeout: 20), app.debugDescription)
        try await settingsKeeps("rules.draft.state", "enabled")
        // Making, changing and deleting a rule stay on the computer.
        for words in ["New automation", "Edit", "Delete"] { XCTAssertFalse(app.buttons[words].exists, words) }
    }

    private func settingsUsage() async throws {
        let total = settingsPart("usage-total")
        XCTAssertTrue(total.waitForPresence(timeout: 10), app.debugDescription)
        settingsShows(total, "19.00M")
        settingsShows(settingsPart("usage-where-firstmate"), "First mate")
        settingsShows(settingsPart("usage-milestone"), "8 tasks finished")
        XCTAssertEqual(app.switches.count, 0, "Usage only shows")
        waitForSteadyTarget(total)
        picture("settings-usage")
        let unit = app.segmentedControls["usage-unit"]
        tapOnPhone(unit.buttons["Estimated $"], repeatDiscarded: false)
        settingsShows(total, "$29.54")
        // Down rests on the period; the right arrow moves it one along.
        let period = app.segmentedControls["usage-period"]
        XCTAssertTrue(period.buttons["Last 30 days"].isSelected)
        waitForSteadyTarget(total)
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.rightArrow.rawValue, modifierFlags: [])
        let all = period.buttons["All recorded time"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in all.isSelected }, object: nil, timeout: 20), .completed, app.debugDescription)
        settingsShows(total, "$29.54")
    }

    private func settingsProjects() async throws {
        let website = app.buttons["project-phone-website"]
        XCTAssertTrue(website.waitForPresence(timeout: 10), app.debugDescription)
        settingsShows(website, "Website")
        settingsShows(app.buttons["project-phone-app"], "Field notes")
        settingsShows(settingsPart("projects-foot"), "Test Mac mini")
        waitForSteadyTarget(website)
        picture("settings-projects")
        tapOnPhone(website, repeatDiscarded: false)
        let rigor = app.segmentedControls["project-rigor"]
        XCTAssertTrue(rigor.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(rigor.buttons["Default"].isSelected)
        XCTAssertEqual(app.staticTexts["phone-settings-page-name"].label, "Website")
        waitForSteadyTarget(rigor)
        picture("settings-project")

        // Every project starts at Ask me for its decision cards (the approved plan for issue #287). Down rests on each
        // place changes can go, on Ask before merging, on the merge notes' info mark and their switch, which Return
        // turns off (the approved plan for issue #1391), then on Decision cards, where the right arrow chooses
        // Recommend defaults; one more Down rests on Rigor, where it chooses Careful. The places are counted from the
        // page, since the computer offers batched pull requests only while that runbook is on.
        let cards = app.segmentedControls["project-decision-cards"]
        XCTAssertTrue(cards.buttons["Ask me"].isSelected, app.debugDescription)
        let places = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "project-delivery-")).count
        let notes = app.switches["project-merge-notes"]
        XCTAssertEqual(notes.value as? String, "1", "Merge notes start on")
        for _ in 0..<(places + 3) { app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: []) }
        app.typeKey("\n", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in notes.value as? String == "0" }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.mergeNotes", "false")
        let explains = app.buttons["project-merge-notes-info"]
        tapOnPhone(explains, repeatDiscarded: false)
        let explained = app.staticTexts["project-merge-notes-words"]
        XCTAssertTrue(explained.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(explained.label.contains("On, work that merges on its own"), explained.label)
        XCTAssertTrue(explained.label.contains("Off, it leaves none"), explained.label)
        picture("settings-project-merge-notes")
        // Across the words under Decision cards, clear of the explanation on both devices: a drag down would scroll the page.
        dragOutsidePopoverOnPhone(cards.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1.5)), by: CGVector(dx: -20, dy: 0))
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in !explained.exists }, object: nil, timeout: 10), .completed, app.debugDescription)
        waitUntilEnabled(cards)
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.rightArrow.rawValue, modifierFlags: [])
        let recommend = cards.buttons["Recommend defaults"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in recommend.isSelected }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.decisionCards", "recommend")

        waitUntilEnabled(rigor)
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.rightArrow.rawValue, modifierFlags: [])
        let careful = rigor.buttons["Careful"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in careful.isSelected }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.rigor", "reviewed")

        // Every control of a project waits while one of its changes waits for the computer's answer, and ignores a tap
        // until then. Careful can show before that answer: the computer broadcasts the change first, and the reading
        // the broadcast starts can come back first. So each tap after a change waits for its control to take input.
        let asks = app.switches["project-asks"]
        XCTAssertEqual(asks.value as? String, "1", "It asks before merging")
        waitUntilEnabled(asks)
        toggleOnPhone(asks, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in asks.value as? String == "0" }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.autonomy", "true")

        let local = app.buttons["project-delivery-local-only"]
        waitUntilEnabled(local)
        tapOnPhone(local, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in local.isSelected }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.delivery", "local-only")

        // A cost limit of its own starts at the app's amount; a typed one is kept as typed.
        let cost = app.segmentedControls["project-cost"], own = cost.buttons["Own amount"]
        waitUntilEnabled(own)
        tapOnPhone(own, repeatDiscarded: false)
        let amount = app.textFields["project-cost-amount"]
        XCTAssertTrue(amount.waitForPresence(timeout: 20), app.debugDescription)
        let save = app.buttons["project-cost-save"]
        XCTAssertFalse(save.isEnabled, "Nothing to save until the amount changes")
        focusForPhoneTyping(amount, in: app)
        amount.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4) + "75")
        waitUntilEnabled(save)
        tapOnPhone(save, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in !save.isEnabled }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("projects.phone-website.costLimit.usd", "75")
        XCTAssertFalse(settingsPart("phone-settings-problem").exists, "Every change went through")

        try await pressPhoneKey("[", modifiers: .command, in: app)
        XCTAssertTrue(website.waitForPresence(timeout: 10), app.debugDescription)
    }

    private func settingsRunbooks() async throws {
        let first = app.switches["runbook-sequences"], second = app.switches["runbook-delivery"]
        XCTAssertTrue(second.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(second.value as? String, "1")
        settingsShows(settingsPart("runbooks-foot"), "Test Mac mini")
        waitForSteadyTarget(second)
        picture("settings-runbooks")
        toggleOnPhone(second, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in second.value as? String == "0" }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("runbooks.delivery", "false")
        // Down rests on the first runbook, and Return turns its switch.
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey("\n", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in first.value as? String == "0" }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("runbooks.sequences", "false")
        // A runbook's switch waits for its own change's answer as a project's controls do.
        waitUntilEnabled(first)
        app.typeKey("\n", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in first.value as? String == "1" }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("runbooks.sequences", "true")
        try await settingsAddedRunbook()
        try await settingsProjectRunbooks()
        try await settingsBackToList()
    }

    /// INF-17153's approved plan, part "updates-and-withdrawals": a runbook added from Community names its author and
    /// version and says a newer one is listed. Update puts the update's card up on the phone, Update it brings the new
    /// version in, and Remove asks once before the computer removes it.
    private func settingsAddedRunbook() async throws {
        let book = app.switches["runbook-standup-notes"], remove = app.buttons["runbook-remove-standup-notes"]
        let update = app.buttons["runbook-update-standup-notes"]
        settingsScroll(to: remove)
        settingsShows(settingsPart("runbook-from-standup-notes"), "By ana-r")
        settingsShows(settingsPart("runbook-from-standup-notes"), "version 1.0.0")
        XCTAssertTrue(update.exists, app.debugDescription)
        waitForSteadyTarget(remove)
        picture("settings-runbooks-added")
        tapOnPhone(update, repeatDiscarded: false)
        XCTAssertTrue(app.staticTexts["Its card is waiting for your answer."].waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(app.buttons["close-phone-settings"])
        XCTAssertTrue(app.buttons["close-phone-settings"].waitForAbsence(timeout: 10))
        let card = "Update Standup notes?", take = app.buttons["card-action-add"]
        XCTAssertTrue(app.staticTexts["card-title"].waitForPresence(timeout: 20), app.debugDescription)
        showCard(card)
        waitForShownBodyRevealed()
        picture("settings-runbook-update-card")
        try await settingsKeeps("runbookVersions.standup-notes", "1.0.0")
        reveal(take)
        waitUntilEnabled(take)
        tapOnPhone(take, repeatDiscarded: false)
        XCTAssertTrue(cardHeading(card).waitForAbsence(timeout: 20), app.debugDescription)
        let version = try await readPhoneUntil(20, read: {
            (try await home("settings-state", method: "GET")["runbookVersions"] as? [String: String])?["standup-notes"]
        }) { $0 == "1.1.0" }
        XCTAssertEqual(version, "1.1.0")

        tapOnPhone(app.buttons["phone-settings"], repeatDiscarded: false)
        let books = app.buttons["phone-settings-runbooks"]
        XCTAssertTrue(books.waitForPresence(timeout: 20), app.debugDescription)
        waitForSteadyTarget(books)
        tapOnPhone(books, repeatDiscarded: false)
        settingsScroll(to: remove)
        settingsShows(settingsPart("runbook-from-standup-notes"), "version 1.1.0")
        XCTAssertTrue(update.waitForAbsence(timeout: 10), app.debugDescription)
        waitForSteadyTarget(remove)
        tapOnPhone(remove, repeatDiscarded: false)
        let question = app.alerts.firstMatch
        XCTAssertTrue(question.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(question.buttons["Keep"], repeatDiscarded: false)
        XCTAssertTrue(question.waitForAbsence(timeout: 10), app.debugDescription)
        try await settingsKeeps("runbooks.standup-notes", "true")
        waitForSteadyTarget(remove)
        tapOnPhone(remove, repeatDiscarded: false)
        XCTAssertTrue(question.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(question.buttons["Remove"], repeatDiscarded: false)
        XCTAssertTrue(book.waitForAbsence(timeout: 20), app.debugDescription)
        try await settingsKeeps("runbooks.standup-notes", "nil")
    }

    private func settingsScroll(to element: XCUIElement) {
        for _ in 0..<12 where !element.exists || element.frame.maxY > app.frame.maxY - 40 { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(element.waitForPresence(timeout: 10), app.debugDescription)
    }

    /// INF-14675's approved plan, part 1, done-when 7: From your projects lists the runbooks the website's own files
    /// bring, one only offered, off, and one whose change waits for Apply.
    private func settingsProjectRunbooks() async throws {
        let release = "release@phone-website", review = "review@phone-website"
        let apply = app.buttons["runbook-apply-\(release)"], offered = app.switches["runbook-\(review)"]
        settingsScroll(to: offered)
        XCTAssertEqual(offered.value as? String, "0")
        XCTAssertEqual(app.switches["runbook-\(release)"].value as? String, "1")
        settingsShows(settingsPart("runbook-from-\(release)"), "From Website at")
        waitForSteadyTarget(apply)
        picture("settings-runbooks-projects")
        try await settingsKeeps("runbookChanges.release", "waiting")
        tapOnPhone(apply, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in !apply.exists }, object: nil, timeout: 20), .completed, app.debugDescription)
        try await settingsKeeps("runbookChanges.release", "none")
    }

    private func settingsBackToList() async throws {
        let back = app.buttons["phone-settings-back"]
        XCTAssertTrue(back.waitForPresence(timeout: 10), app.debugDescription)
        waitForSteadyTarget(back)
        try await pressPhoneKey("[", modifiers: .command, in: app)
        XCTAssertTrue(phoneSettingsSides.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(back.waitForAbsence(timeout: 10), "Back leaves the page once its transition finishes")
    }

    private func settingsPart(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// A page's fact by its term, and its value when one is given: a fact reads as its term, then its value.
    private func settingsFact(_ term: String, _ value: String? = nil) -> XCUIElement {
        let says = value.map { NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", term, $0) }
            ?? NSPredicate(format: "label BEGINSWITH %@", term)
        return app.descendants(matching: .any).matching(says).firstMatch
    }

    private func settingsEveryWord(_ element: XCUIElement) -> String {
        guard element.exists else { return "" }
        return ([element.label] + element.descendants(matching: .staticText).allElementsBoundByIndex.map(\.label)).joined(separator: "\n")
    }

    private func settingsShows(_ element: XCUIElement, _ words: String, file: StaticString = #filePath, line: UInt = #line) {
        let says = NSPredicate { _, _ in self.settingsEveryWord(element).contains(words) }
        XCTAssertEqual(waitForPhonePredicate(says, object: nil, timeout: 20), .completed,
                       "\(words) is not in \(settingsEveryWord(element))\n\(app.debugDescription)", file: file, line: line)
    }

    /// What the computer holds at a dotted path of `settings-state`, read once after the page showed the change.
    private func settingsKeeps(_ path: String, _ expected: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let kept = try await settingsHeld(path)
        XCTAssertEqual(kept, expected, path, file: file, line: line)
    }

    /// As `settingsKeeps`, for a change the computer finishes after the phone has shown its answer.
    private func settingsHolds(_ path: String, _ expected: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let kept = try await readPhoneUntil(30, read: { try await settingsHeld(path) }, until: { $0 == expected })
        XCTAssertEqual(kept, expected, path, file: file, line: line)
    }

    private func settingsHeld(_ path: String) async throws -> String {
        var value: Any? = try await home("settings-state", method: "GET")
        for key in path.split(separator: ".") { value = (value as? [String: Any])?[String(key)] }
        if let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() { return number.boolValue ? "true" : "false" }
        if let number = value as? NSNumber { return number.stringValue }
        if let words = value as? String { return words }
        return String(describing: value)
    }
}
