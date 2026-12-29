import XCTest

/// The google part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3454's phone part, the captain's choices where=settings ("A Google row in the phone's Settings, showing who
    /// is signed in, with Sign in and Sign out") and how=catch ("Catch it in the app, with pasting the address as the
    /// fallback, like the computers"). Data: the test home signs in to a stand-in Google, whose page the test approves as
    /// the person's browser would. The simulator shares the test home's loopback address, where the sign-in itself
    /// listens, so the phone cannot catch the return there and asks for the address: this is the pasted way, end to
    /// end; the caught way is PhoneSignInReturnTests on the real listener. Completion: the home keeps the sign-in, the
    /// row names its account, and Sign out removes it there. INF-6342, the captain's choice setup-on-phone ("Bring the
    /// client file setup to the phone itself"): the test home names no client of its own, as a released build, so Set up
    /// comes first; a file Google does not give is refused and nothing is kept, and the pasted client file is kept on the
    /// computer, which then asks Google as that client. INF-7009: a sign-in that left Drive unticked keeps Gmail and
    /// Calendar, its row says so quietly with Sign in again, and signing in again with every box ticked adds Drive to the
    /// computer's sign-in, where the row's line goes back to the date the stand-in's client in Testing stops. INF-7536:
    /// back from Google Cloud, the phone checks again itself and the row says Google takes the client.
    func testGoogleSignInAndOut() async throws {
        try await launchFresh()
        try await join()
        tapOnPhone(app.buttons["phone-settings"], repeatDiscarded: false)
        // The captain's reply on the merge card: Google sits under Integrations, as in the computer's Settings.
        let integrations = app.buttons["phone-settings-integrations"]
        XCTAssertTrue(integrations.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Google: Not signed in"].exists)
        tapOnPhone(integrations, repeatDiscarded: false)
        let setUp = app.buttons["google-set-up"]
        XCTAssertTrue(setUp.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(setUp.label, "Set up")
        waitForSteadyTarget(setUp)
        picture("google-signed-out")

        // The setup comes first: a file that is not Google's is refused, and the computer keeps nothing.
        tapOnPhone(setUp, repeatDiscarded: false)
        let file = app.secureTextFields["google-setup-file"]
        XCTAssertTrue(file.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Set up your own Google connection"].exists)
        XCTAssertTrue(app.buttons["google-setup-page"].exists)
        let keep = app.buttons["google-setup-keep"]
        XCTAssertFalse(keep.isEnabled, "Nothing to keep yet")
        picture("google-setup")
        focusForPhoneTyping(file, in: app)
        file.typeText("client_id=1")
        tapOnPhone(keep, repeatDiscarded: false)
        let problem = app.staticTexts["google-setup-problem"]
        XCTAssertTrue(problem.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(problem.label.hasPrefix("That isn't a Google client file."), problem.label)
        let unkept = try await home("google-state", method: "GET")
        XCTAssertEqual(unkept["kept"] as? Bool, false)
        picture("google-setup-refused")

        // The client file Google gives is kept on the computer, and the sign-in goes on to Google's notice.
        let own = try XCTUnwrap(unkept["own"] as? [String: Any])
        let clientFile = try XCTUnwrap(own["file"] as? String)
        focusForPhoneTyping(file, in: app)
        file.typeText(clientFile)
        tapOnPhone(keep, repeatDiscarded: false)

        // The notice comes next; nothing is asked of the computer until it is accepted.
        let accept = app.buttons["google-accept"]
        XCTAssertTrue(accept.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Before you connect Google"].exists)
        let unasked = try await home("google-state", method: "GET")
        XCTAssertEqual(unasked["pages"] as? Int, 0)
        XCTAssertEqual(unasked["kept"] as? Bool, true)
        picture("google-notice")
        // INF-7009, the captain's answer 2a ("Keep Gmail and Calendar; Drive waits for a new sign-in"): this first
        // sign-in leaves Drive unticked on Google's page.
        _ = try await home("google-without-drive")
        waitForSteadyTarget(accept)
        tapOnPhone(accept, repeatDiscarded: false)

        // The computer's sign-in opened its page for this phone, which cannot listen on its port here.
        let paste = app.textFields["google-paste"]
        XCTAssertTrue(paste.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.staticTexts["google-waiting"].exists)
        let asked = try await home("google-state", method: "GET")
        XCTAssertEqual(asked["pages"] as? Int, 1)
        // Google's page names the person's own client, from the file this phone handed the computer.
        XCTAssertEqual(asked["client"] as? String, try XCTUnwrap(own["id"] as? String))
        picture("google-waiting")
        let approved = try await home("google-approve")
        let address = try XCTUnwrap(approved["address"] as? String)
        let other = try XCTUnwrap(approved["other"] as? String)

        // An address from another sign-in is refused, and the sign-in still waits.
        focusForPhoneTyping(paste, in: app)
        paste.typeText(other)
        tapOnPhone(app.buttons["google-paste-send"], repeatDiscarded: false)
        XCTAssertTrue(app.staticTexts["google-paste-refused"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(paste.exists, "The sign-in still waits for its own return")
        picture("google-paste-refused")

        // The browser's own address signs in there; the row names who it is.
        focusForPhoneTyping(paste, in: app)
        paste.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: other.count) + address)
        tapOnPhone(app.buttons["google-paste-send"], repeatDiscarded: false)
        let account = app.staticTexts["google-account"]
        XCTAssertTrue(account.waitForPresence(timeout: 30), app.debugDescription)
        let kept = try await home("google-state", method: "GET")
        let who = try XCTUnwrap(kept["account"] as? String)
        XCTAssertTrue(account.label.contains(who), account.label)
        XCTAssertEqual(kept["withoutDrive"] as? Bool, true)
        // The row keeps the sign-in and says quietly that Drive, Docs and Sheets were left out, with Sign in again.
        let line = app.staticTexts["google-client-state"]
        let next = app.buttons["google-client-next"]
        XCTAssertTrue(line.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(line.label, "Drive, Docs and Sheets not added")
        XCTAssertTrue(app.staticTexts["google-client-detail"].label.hasPrefix("Your Google sign-in on Test Mac mini leaves out Drive, Docs and Sheets."),
                      app.staticTexts["google-client-detail"].label)
        XCTAssertEqual(next.label, "Sign in again")
        waitForSteadyTarget(next)
        picture("google-signed-in-without-drive")

        // Sign in again with every box ticked: the stand-in's client in Testing brings back the date it stops, a line
        // that outranks the Drive line, so the computer's own sign-in says whether Drive was added.
        _ = try await home("google-every-box")
        tapOnPhone(next, repeatDiscarded: false)
        XCTAssertTrue(accept.waitForPresence(timeout: 10), app.debugDescription)
        waitForSteadyTarget(accept)
        tapOnPhone(accept, repeatDiscarded: false)
        XCTAssertTrue(paste.waitForPresence(timeout: 20), app.debugDescription)
        let again = try await home("google-approve")
        focusForPhoneTyping(paste, in: app)
        paste.typeText(try XCTUnwrap(again["address"] as? String))
        tapOnPhone(app.buttons["google-paste-send"], repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label BEGINSWITH %@", "Stops "), object: line, timeout: 30),
                       .completed, app.debugDescription)
        XCTAssertTrue(account.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(account.label.contains(who), account.label)
        let withDrive = try await home("google-state", method: "GET")
        XCTAssertEqual(withDrive["withoutDrive"] as? Bool, false)
        picture("google-signed-in")

        // INF-7012's approved plan, piece 1: "a row line with a link appears when Google refuses an unmarked client",
        // on the phone as on the computer, and the row keeps its sign-in. The phone reads its computer's rows as
        // Settings opens, so it opens Settings again after each answer from Google.
        func openIntegrationsAgain() {
            let close = app.buttons["close-phone-settings"]
            tapOnPhone(close, repeatDiscarded: false)
            XCTAssertTrue(close.waitForAbsence(timeout: 10), app.debugDescription)
            tapOnPhone(app.buttons["phone-settings"], repeatDiscarded: false)
            XCTAssertTrue(integrations.waitForPresence(timeout: 20), app.debugDescription)
            tapOnPhone(integrations, repeatDiscarded: false)
            XCTAssertTrue(account.waitForPresence(timeout: 20), app.debugDescription)
        }
        // The row draws what it last read until Settings' own read answers, so each wait is for the new words.
        let refused = try await home("google-agent-refused")
        XCTAssertEqual(refused["refused"] as? String, "agent")
        openIntegrationsAgain()
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Mark your client for agents"), object: line, timeout: 20),
                       .completed, app.debugDescription)
        XCTAssertTrue(app.staticTexts["google-client-detail"].label.hasPrefix("Google's Gmail, Calendar and Drive servers only take a client marked"),
                      app.staticTexts["google-client-detail"].label)
        XCTAssertEqual(next.label, "Open Google Cloud")
        XCTAssertTrue(next.isEnabled, "Google Cloud's page reads nothing on the computer")
        XCTAssertTrue(account.label.contains(who), "The row keeps its sign-in")
        waitForSteadyTarget(next)
        picture("google-agent-refused")
        // INF-7536's plan, A4 and A6: the row's button opens Google Cloud outside the app; once the person marks the
        // client there and comes back, the phone asks its computer to check again, and the row says Google takes the
        // client, with no Check now on the computer.
        tapOnPhone(next, repeatDiscarded: false)
        // Bringing the app back before the browser takes the front leaves it behind the browser once that opens.
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 20), "Open Google Cloud opens the browser")
        let marked = try await home("google-agent-marked")
        XCTAssertTrue(marked["refused"] is NSNull, "Google's next answer clears the line")
        app.activate()
        let cleared = app.staticTexts["google-client-cleared"]
        XCTAssertTrue(cleared.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertEqual(cleared.label, "Google now takes your client.")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Set up again"), object: next, timeout: 20),
                       .completed, "The client's own line comes back: \(app.debugDescription)")

        // The careful review of INF-7536's plan, A5 and A6: Google often applies Enable a while after the person comes
        // back, so the return check still finds Calendar off and the row waits; the computer's own follow-up check then
        // sees it on, and the phone's row says so with no Check now.
        let off = try await home("google-calendar-off")
        XCTAssertEqual(off["off"] as? [String], ["calendar"])
        openIntegrationsAgain()
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Turn on Calendar"), object: line, timeout: 20),
                       .completed, app.debugDescription)
        XCTAssertEqual(next.label, "Turn on in Google Cloud")
        waitForSteadyTarget(next)
        picture("google-service-off")
        tapOnPhone(next, repeatDiscarded: false)
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 20), "Turn on in Google Cloud opens the browser")
        app.activate()
        let detail = app.staticTexts["google-client-detail"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label BEGINSWITH %@", "Google has not switched it on yet"),
                                             object: detail, timeout: 30), .completed, app.debugDescription)
        picture("google-service-waiting")
        let on = try await home("google-calendar-on")
        XCTAssertEqual(on["off"] as? [String], [])
        XCTAssertTrue(cleared.waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertEqual(cleared.label, "Calendar is on.")
        picture("google-service-cleared")

        // INF-14501's approved plan, part 2: another Google account is its own row, set up with the client its own
        // person made; signing it out asks first, saying the other accounts' saved content goes too, and leaves the
        // first row signed in.
        let second = try await home("google-second-account")
        let secondWho = try XCTUnwrap(second["account"] as? String)
        let add = app.buttons["google-add-account"]
        XCTAssertTrue(add.waitForPresence(timeout: 20), app.debugDescription)
        waitForSteadyTarget(add)
        tapOnPhone(add, repeatDiscarded: false)
        XCTAssertTrue(file.waitForPresence(timeout: 10), app.debugDescription)
        focusForPhoneTyping(file, in: app)
        file.typeText(try XCTUnwrap(second["file"] as? String))
        tapOnPhone(keep, repeatDiscarded: false)
        XCTAssertTrue(accept.waitForPresence(timeout: 10), app.debugDescription)
        waitForSteadyTarget(accept)
        tapOnPhone(accept, repeatDiscarded: false)
        XCTAssertTrue(paste.waitForPresence(timeout: 20), app.debugDescription)
        let secondApproved = try await home("google-approve")
        focusForPhoneTyping(paste, in: app)
        paste.typeText(try XCTUnwrap(secondApproved["address"] as? String))
        tapOnPhone(app.buttons["google-paste-send"], repeatDiscarded: false)
        // The computer keeps the sign-in on its own time after the paste, so the read waits for it.
        let rows = try await readPhoneUntil(30, read: {
            try await home("google-state", method: "GET")["rows"] as? [[String: Any]] ?? []
        }) { $0.count == 2 }
        XCTAssertEqual(rows.map { $0["account"] as? String }, [who, secondWho])
        let secondId = try XCTUnwrap(rows.last?["id"] as? String)
        let secondRow = app.descendants(matching: .any)["google-row-\(secondId)"]
        XCTAssertTrue(secondRow.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(secondRow.staticTexts["google-account"].label.contains(secondWho), app.debugDescription)
        picture("google-two-accounts")
        let secondOut = secondRow.buttons["google-sign-out"]
        waitForSteadyTarget(secondOut)
        tapOnPhone(secondOut, repeatDiscarded: false)
        let secondConfirm = app.buttons["google-sign-out-confirm"].firstMatch
        XCTAssertTrue(secondConfirm.waitForPresence(timeout: 10), app.debugDescription)
        // XCTest refuses an identifier this long, so the line is matched by its label.
        let othersLine = "Removing \(secondWho) also deletes the Google content your first mate and crew read through your other Google accounts."
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", othersLine)).firstMatch.exists,
                      app.debugDescription)
        picture("google-remove-others")
        tapOnPhone(secondConfirm, repeatDiscarded: false)
        XCTAssertTrue(secondRow.waitForAbsence(timeout: 20), app.debugDescription)
        let first = try await home("google-state", method: "GET")
        XCTAssertEqual((first["rows"] as? [[String: Any]])?.map { $0["account"] as? String }, [who])
        XCTAssertTrue(account.label.contains(who), account.label)

        let signOut = app.buttons["google-sign-out"]
        waitForSteadyTarget(signOut)
        tapOnPhone(signOut, repeatDiscarded: false)
        let confirm = app.buttons["google-sign-out-confirm"].firstMatch
        XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(confirm, repeatDiscarded: false)
        // Removing Google forgets the person's own client too (docs/integrations.md), so the row offers Set up again.
        XCTAssertTrue(setUp.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(setUp.label, "Set up")
        let signedOut = try await home("google-state", method: "GET")
        XCTAssertTrue(signedOut["account"] is NSNull)
        XCTAssertEqual(signedOut["kept"] as? Bool, false)
    }
}
