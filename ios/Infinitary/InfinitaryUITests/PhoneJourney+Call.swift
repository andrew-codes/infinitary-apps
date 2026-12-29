import XCTest

/// The call part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// Calls on the phone, from the approved call plan: the person's phone and tablet "start the same call with the home
    /// computer's first mate, using the live voice model picked on the home computer", and it "should feel like a phone
    /// call with the first mate", which knows "what card I'm looking at".
    /// Data: the disposable home with Grok Voice picked, whose voice is the stand-in for xAI's realtime address
    /// (tests/helpers/phoneCall.ts), and two first mate cards. The simulator has no microphone to speak into, so the app
    /// sends its own steady test tone as the captain's speech (PhoneCallSound.swift); what the voice says is fixed, so
    /// this shows what the phone and its computer send and draw, never what a real voice says or how a room sounds.
    /// Completion: the voice hears the tone, reads the card in front and brings forward the card it picks; the words, the
    /// mute, the spoken message and each end show on the phone; and no call is left open at the voice.
    func testCallTheFirstMate() async throws {
        app.launchEnvironment["INFINITARY_TEST_CALL_SPEECH"] = "tone"
        try await launchJoined()
        let added = try await home("call-card")
        let other = try XCTUnwrap(added["title"] as? String)
        let first = "Your phone is reading your Mac"
        showCard(first)

        // With no voice picked on the computer, the line says where to pick one and nothing is opened.
        _ = try await home("call-voice-unpicked")
        try await appearances("call-start", showing: callStart)
        tapOnPhone(callStart)
        callProblem("Pick a live voice model on Test Mac mini first, in Settings → Intelligence.")
        picture("call-no-voice")
        _ = try await home("call-voice-picked")

        // The call comes on with the card in front, and the voice hears the phone.
        tapOnPhone(app.buttons["call-problem-action"])
        callIsOn()
        XCTAssertFalse(app.staticTexts["call-problem"].exists, "Trying again takes the line away")
        XCTAssertFalse(callStart.exists, "One call at a time: the Call button is gone while one is on")
        try await callReads("The voice knows the card in front and hears the phone") {
            $0.opened == 1 && $0.instructions.contains(cardInFront(first)) && $0.loud > 0
        }

        try await callTurnFills()
        try await callVoiceIsCut()

        // Another card in front is the one the voice knows now.
        showCard(other)
        try await callReads("The voice knows the card now in front") { $0.instructions.contains(cardInFront(other)) && !$0.instructions.contains(cardInFront(first)) }

        try await voiceGoesTo(first)
        try await voiceGoesTo(other)

        try await muteAndOpen()
        try await callElsewhere()

        try await callPresses(other)
        try await callAsksTwice()

        // End closes the phone's sound and the voice, and says nothing about it.
        tapOnPhone(app.buttons["call-end"])
        callIsOver()
        XCTAssertFalse(app.staticTexts["call-problem"].exists, "Ending a call is no problem to report")
        try await callReads("The voice is closed") { $0.closed == 1 }
        try await callIsRemembered()

        try await callEndsItself()
        try await callFromKeys()
        try await callFromAnEmptyHome()
        try await callInArabicAtTwiceTheTextSize()
        try await callWithoutTheMicrophone()
        try await callNotOffered()
    }

    /// INF-15922's approved plan, "one bubble and one line per exchange": the bubble opens with the spoken mark, fills as
    /// the words are written out, keeps the words added after the first part and settles to the whole request, and its line
    /// says Working and then the answer. The request and the answer are on the computer's record by then, and add no round.
    private func callTurnFills() async throws {
        _ = try await home("call-takes", body: "turn-1")
        callYou("Said on a call", exactly: true)
        picture("call-turn-heard")
        try await callWrites("Show me the necks", item: "turn-1")
        callYou("Show me the necks")
        try await callWrites("Show me the next.", item: "turn-1", settled: true)
        callYou("Show me the next.")
        _ = try await home("call-ask", body: "Show me the next.")
        callLine("Working")
        _ = try await readPhoneUntil(45, interval: 1, read: { try await self.home("call-held", method: "GET")["held"] as? Int }, until: { $0 == 1 })
        try await callWrites("important card", item: "turn-2", settled: true)
        callYou("Show me the next. important card")
        // Taken as soon as they read as added: words that arrive draw at once, with no fade to wait for.
        picture("call-turn-added")
        _ = try await home("call-finish", body: "Show me the next important card.")
        callYou("Said on a call, Show me the next important card.", exactly: true)
        _ = try await home("call-answer")
        callLine("The next important card is in front of you.", timeout: 45)
        callYou("Said on a call, Show me the next important card.", exactly: true)
        callPicture("call-turn-answered")
    }

    /// The same plan: while words arrive a line keeps its newest in sight, and the voice's words show as they are heard and
    /// stop at the last one played when the captain cuts in.
    private func callVoiceIsCut() async throws {
        let long = "And is there anything about the harbour, the release or the footer that I should look at before lunch today?"
        _ = try await home("call-talk-over")
        try await callWrites(long, item: "turn-3")
        callYou(long)
        try await appearances("call-turn-arriving", showing: app.staticTexts["card-title"])
        try await callWrites(long, item: "turn-3", settled: true)
        let reply = "All calm here. Three tasks are running, two are done since breakfast, and nothing waits on you but the release card."
        _ = try await home("call-say", body: callJSON(["words": reply, "seconds": 8]))
        let line = app.descendants(matching: .any).matching(identifier: "last-turn-reply").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label BEGINSWITH %@", "All calm here."), object: line, timeout: 10), .completed, app.debugDescription)
        _ = try await home("call-talk-over")
        // The words stand still once the phone heard of the cut: two looks a second apart read the same.
        var before: String?
        let cut = try await readPhoneUntil(10, interval: 1, read: { line.label }, until: { now in
            defer { before = now }
            return now == before
        })
        XCTAssertTrue(reply.hasPrefix(cut) && cut.count < reply.count, "The line stops where the captain cut in: \(cut)")
        try await appearances("call-live", showing: app.staticTexts["card-title"])
    }

    /// The plan's rule 9: "the pressed button's row sits under the bubble that asked for it", in the one round a card up leaves.
    private func callPresses(_ card: String) async throws {
        try await callWrites("Use it, please.", item: "turn-4", settled: true)
        callYou("Use it, please.")
        _ = try await home("call-press", body: "ok")
        let row = app.descendants(matching: .any).matching(identifier: "last-turn-press-card").firstMatch
        XCTAssertTrue(row.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(row.label.contains(card), row.label)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "last-turn-press-you").firstMatch.label.contains("Use it"), app.debugDescription)
        callYou("Use it, please.")
        callPicture("call-turn-press")
    }

    /// Two requests said before the first was answered stand in one bubble, which becomes the recorded message as it is.
    private func callAsksTwice() async throws {
        // Words said while the pressed turn is open join its bubble, and only the home knows when it closed.
        let open = try await readPhoneUntil(20, interval: 1, read: { try await self.home("call-state", method: "GET")["turnOpen"] as? Bool }, until: { $0 == false })
        XCTAssertEqual(open, false, "The pressed turn still takes words")
        try await callWrites("Name it North Harbour", item: "turn-5", settled: true)
        _ = try await home("call-ask", body: "Name it North Harbour")
        callYou("Said on a call, Name it North Harbour", exactly: true)
        _ = try await home("call-ask", body: "and tell the crew")
        callYou("Said on a call, Name it North Harbour and tell the crew", exactly: true)
        _ = try await readPhoneUntil(45, interval: 1, read: { try await self.home("call-held", method: "GET")["held"] as? Int }, until: { $0 == 1 })
        _ = try await home("call-answer")
        callLine("It is North Harbour, and the crew knows.", timeout: 45)
        callPicture("call-spoken-message")
    }

    /// The plan's rule 8: after the call too, on the strip and in the Conversation, a turn's spoken messages are one bubble.
    private func callIsRemembered() async throws {
        let focused = focusBoxForLastTurn()
        callYou("Said on a call, Name it North Harbour and tell the crew", exactly: true)
        callLine("It is North Harbour, and the crew knows.")
        tapOnPhone(app.buttons["last-turn-reply"])
        let bubbles = app.staticTexts.matching(identifier: "conversation-you")
        func bubble(_ words: String) -> XCUIElement { bubbles.matching(NSPredicate(format: "label == %@", words)).firstMatch }
        XCTAssertTrue(bubble("Name it North Harbour and tell the crew").waitForPresence(timeout: 20), app.debugDescription)
        picture("call-conversation")
        app.descendants(matching: .any).matching(identifier: "conversation-scroll").firstMatch.swipeDown()
        XCTAssertTrue(bubble("Show me the next important card.").waitForPresence(timeout: 10), app.debugDescription)
        for part in ["Name it North Harbour", "and tell the crew", "Show me the next."] {
            XCTAssertFalse(bubble(part).exists, "\(part) stands beside the one bubble of its turn")
        }
        tapOnPhone(app.buttons["close-conversation"])
        XCTAssertTrue(bubbles.firstMatch.waitForAbsence(timeout: 10), app.debugDescription)
        // iOS may give the box its keyboard back as the sheet leaves.
        if focused, app.keyboards.firstMatch.waitForPresence(timeout: 3) { try await dismissKeyboardForProbe() }
    }

    /// "A phone whose home sends no turn snapshots keeps today's captions": what was heard in the bubble, what is said on the
    /// line, until the recorded round takes their place; words written after the request they became are not drawn again.
    private func callThroughAnOlderHome() async throws {
        try await callWrites("Which card needs me first?", item: "turn-1", settled: true)
        callYou("Said on a call, Which card needs me first?", exactly: true)
        _ = try await home("call-say", body: callJSON(["words": "The harbour card does."]))
        callLine("The harbour card does.")
        callPicture("call-older-home")
        _ = try await home("call-ask", body: "Name it North Harbour")
        // The recorded round took the caption's place, so beside a card it waits for the box's focus.
        let focused = focusBoxForLastTurn()
        callYou("Said on a call, Name it North Harbour", exactly: true, timeout: 30)
        // Words are late only while their request is unanswered; after its answer they are something new.
        _ = try await readPhoneUntil(45, interval: 1, read: { try await self.home("call-held", method: "GET")["held"] as? Int }, until: { $0 == 1 })
        try await callWrites("Name it North Harbour, please", item: "turn-2", settled: true)
        _ = try await callState()
        callYou("Said on a call, Name it North Harbour", exactly: true)
        _ = try await home("call-ask", body: "and tell the crew")
        _ = try await home("call-answer")
        callLine("It is North Harbour, and the crew knows.", timeout: 45)
        if focused { try await dismissKeyboardForProbe() }
    }

    private func callJSON(_ fields: [String: Any]) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
    }

    /// The provider writes out what the captain said in `item`; until it is `settled` the words may still change.
    private func callWrites(_ words: String, item: String, settled: Bool = false) async throws {
        _ = try await home(settled ? "call-heard" : "call-writes", body: callJSON(["words": words, "item": item]))
    }

    /// The newest round's bubble, by all it says to a screen reader.
    private func callYou(_ words: String, exactly: Bool = false, timeout: TimeInterval = 10) {
        let bubble = app.descendants(matching: .any).matching(identifier: "last-turn-you").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: exactly ? "label == %@" : "label CONTAINS %@", words), object: bubble, timeout: timeout),
                       .completed, "The bubble never read \(words): \(app.debugDescription)")
    }

    /// A picture once the newest bubble holds still: its words read as changed before their cross-fade has drawn them.
    private func callPicture(_ name: String) {
        let bubble = app.descendants(matching: .any).matching(identifier: "last-turn-you").firstMatch
        var last: Data?
        let still = NSPredicate { _, _ in
            let now = bubble.exists ? bubble.screenshot().pngRepresentation : nil
            defer { last = now }
            return now != nil && now == last
        }
        XCTAssertEqual(waitForPhonePredicate(still, object: nil, timeout: 10), .completed, "The bubble never held still for \(name)")
        picture(name)
    }

    /// The first mate's line of the newest round.
    private func callLine(_ words: String, timeout: TimeInterval = 10) {
        let line = app.descendants(matching: .any).matching(identifier: "last-turn-reply").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label BEGINSWITH %@", words), object: line, timeout: timeout),
                       .completed, "The line never read \(words): \(app.debugDescription)")
    }

    private var callStart: XCUIElement { app.buttons["call-start"] }
    /// Mute reads as a switch, on while the microphone is shut.
    private var callMute: XCUIElement { app.switches["call-mute"] }
    private var callRow: XCUIElement { app.descendants(matching: .any).matching(identifier: "call-row").firstMatch }

    /// The row in the message box counts the call's time, so the voice has answered and the sound is open.
    private func callIsOn() {
        XCTAssertTrue(app.staticTexts["call-time"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(callRow.exists, app.debugDescription)
    }

    /// The phone is connected, so Call is there. Settings reads Live through a short drop, so it does not show this.
    private func callIsOffered() {
        XCTAssertTrue(callStart.waitForPresence(timeout: 30), app.debugDescription)
    }

    private func callIsOver() {
        XCTAssertTrue(callRow.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(callStart.waitForPresence(timeout: 10), "The Call button is back")
    }

    private func callProblem(_ words: String) {
        let line = app.staticTexts["call-problem"]
        XCTAssertTrue(line.waitForPresence(timeout: 35), app.debugDescription)
        XCTAssertEqual(line.label, words)
        XCTAssertTrue(callRow.waitForAbsence(timeout: 10), "A call is still on under \(words)")
    }

    /// Mute sends the voice no more speech until the microphone is opened again.
    private func muteAndOpen() async throws {
        let mute = callMute
        tapOnPhone(mute)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: mute, timeout: 10), .completed, "Mute reads as on")
        XCTAssertEqual(app.staticTexts["call-words"].label, "Muted")
        picture("call-muted")
        // A second of silence follows the last speech, then nothing: two looks a second apart read the same count.
        var before = -1
        try await callReads("A muted phone stops sending") { now in
            defer { before = now.pieces }
            return now.pieces == before
        }
        let muted = try await callState()
        tapOnPhone(mute)
        try await callReads("The voice hears the phone again") { $0.loud > muted.loud }
    }

    /// Where the message box is out of sight, the chip carries the call.
    private func callElsewhere() async throws {
        tab("Tasks")
        let chip = app.descendants(matching: .any).matching(identifier: "call-chip").firstMatch
        XCTAssertTrue(chip.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts["call-time"].exists, "The chip counts the call's time")
        XCTAssertTrue(app.buttons["call-end"].isHittable && callMute.isHittable, "The chip ends and mutes the call")
        try await appearances("call-elsewhere", showing: app.buttons["tab-tasks"])
        tab("Home")
        XCTAssertTrue(chip.waitForAbsence(timeout: 10), "Home's own row stands for the call")
        XCTAssertTrue(callRow.waitForPresence(timeout: 10), app.debugDescription)
    }

    /// Each end the captain did not ask for says so, and closes the voice: the voice's own, leaving the app, and a lost
    /// connection.
    private func callEndsItself() async throws {
        _ = try await home("call-without-turns")
        tapOnPhone(callStart)
        callIsOn()
        try await callThroughAnOlderHome()
        _ = try await home("call-with-turns")
        _ = try await home("call-hang-up")
        callProblem("The call dropped.")
        picture("call-dropped")

        tapOnPhone(app.buttons["call-problem-action"])
        callIsOn()
        XCUIDevice.shared.press(.home)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.app.state != .runningForeground }, object: nil, timeout: 10), .completed, "Home leaves the app")
        try await callReads("Leaving the app closes the voice") { $0.opened == 3 && $0.closed == 3 }
        app.activate()
        callProblem("The call ended when you left the app.")
        callIsOffered()

        tapOnPhone(app.buttons["call-problem-action"])
        callIsOn()
        _ = try await home("offline")
        callProblem("The call dropped.")
        _ = try await home("online")
        callIsOffered()
        try await callReads("A lost phone closes the voice") { $0.opened == 4 && $0.closed == 4 }

        // The captain's ask of the dropped call's line: "this banner should have a dismiss button, right?"
        tapOnPhone(app.buttons["call-problem-dismiss"])
        XCTAssertTrue(app.staticTexts["call-problem"].waitForAbsence(timeout: 10), "Dismiss takes the line away")
        callIsOver()
        try await callReads("Dismiss calls nobody") { $0.opened == 4 && $0.closed == 4 }
    }

    /// A keyboard's keys start, mute and end a call (docs/keyboard.md), with focus in no field, from any tab while one is on.
    private func callFromKeys() async throws {
        try await pressPhoneKey("c", modifiers: [.command, .option], in: app)
        callIsOn()
        tab("Tasks")
        try await pressPhoneKey("u", modifiers: [.command, .option], in: app)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: callMute, timeout: 10), .completed, app.debugDescription)
        try await pressPhoneKey("c", modifiers: [.command, .option], in: app)
        XCTAssertTrue(app.staticTexts["call-time"].waitForAbsence(timeout: 10), app.debugDescription)
        tab("Home")
        callIsOver()
        try await callReads("The voice is closed") { $0.opened == 5 && $0.closed == 5 }
    }

    /// With no card up the first mate is in sight, and listens for as long as the call is on, as on the desktop.
    private func callFromAnEmptyHome() async throws {
        _ = try await home("character-fixture")
        let character = app.otherElements["phone-character"]
        func reads(_ state: String) {
            XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == %@", state), object: character, timeout: 20), .completed, "The first mate reads \(character.value ?? ""), not \(state)")
        }
        reads("idle")
        tapOnPhone(callStart)
        callIsOn()
        reads("listening")
        try await callWrites("Never mind", item: "turn-1", settled: true)
        callYou("Never mind")
        try await appearances("call-home", showing: app.buttons["call-end"])
        tapOnPhone(app.buttons["call-end"])
        callIsOver()
        // The plan's rules 8 and 10: words no request took are on no record, so they stay to be read and then go.
        callYou("Never mind")
        let bubble = app.descendants(matching: .any).matching(identifier: "last-turn-you").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in !bubble.exists || !bubble.label.contains("Never mind") }, object: nil, timeout: 30),
                       .completed, app.debugDescription)
        reads("idle")
        try await callReads("The voice is closed") { $0.opened == 6 && $0.closed == 6 }
    }

    /// The same plan's line in a language read from the right and at iOS's Larger Text, whose body is 33 points against
    /// the usual 17: the words' newest end stays in sight at the left, over a start that fades at the right.
    private func callInArabicAtTwiceTheTextSize() async throws {
        try await relaunch(["-AppleLanguages", "(ar)", "-AppleLocale", "ar",
                            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        XCTAssertTrue(callStart.waitForPresence(timeout: 30), app.debugDescription)
        tapOnPhone(callStart)
        callIsOn()
        let long = "وهل هناك أي شيء عن الميناء أو الإصدار أو التذييل يجب أن أنظر إليه قبل الغداء اليوم؟"
        try await callWrites(long, item: "turn-1")
        callYou(long)
        try await appearances("call-turn-arabic-large-arriving", showing: app.buttons["call-end"])
        try await callWrites(long, item: "turn-1", settled: true)
        // Words no request took settle once their call ends.
        tapOnPhone(app.buttons["call-end"])
        callIsOver()
        callYou(long)
        callPicture("call-turn-arabic-large-settled")
        try await callReads("The voice is closed") { $0.opened == 7 && $0.closed == 7 }
        try await relaunch(englishPhone)
    }

    /// A phone that keeps its microphone shut opens no call.
    private func callWithoutTheMicrophone() async throws {
        app.terminate()
        app.launchEnvironment["INFINITARY_TEST_CALL_REFUSED"] = "1"
        try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        XCTAssertTrue(callStart.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(callStart)
        callProblem("Infinitary can’t use the microphone. Allow Microphone for Infinitary in Settings.")
        XCTAssertEqual(app.buttons["call-problem-action"].label, "Open Settings")
        picture("call-no-microphone")
        let state = try await callState()
        XCTAssertEqual(state.opened, 7, "No call reached the voice")
    }

    /// Send turning on for words in the box shows the phone takes changes by now, so Call is not missing only because the
    /// phone is still dialing. Call takes Send's place in an empty box, so Send standing there shows no call is offered.
    private func noCallInTheBox(_ computer: String) {
        let input = app.textFields["message-box"], send = app.buttons["send-message"], words = "Hi"
        focusForPhoneTyping(input, in: app); input.typeText(words)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in send.exists && send.isEnabled }, object: nil, timeout: 20), .completed, app.debugDescription)
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count))
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in send.exists && !send.isEnabled }, object: nil, timeout: 10), .completed, "\(computer) offers none once it takes changes")
        XCTAssertFalse(callStart.exists, "\(computer) offers none once it takes changes")
    }

    /// A computer from before calls, and one that only lets this phone read, offer no call; a computer that takes changes
    /// again offers it again. A phone that is still redialing offers no call either, so each step first waits for what only
    /// that computer's own welcome brings: Send turning on for words in the box, and the line for a phone that only reads.
    private func callNotOffered() async throws {
        _ = try await home("carried-older-home")
        XCTAssertTrue(callStart.waitForAbsence(timeout: 20), "A computer from before calls offers none")
        noCallInTheBox("A computer from before calls")
        try await dismissKeyboardForProbe()
        _ = try await home("read-only")
        let reading = "Your first mate still hears your messages. Buttons come back once Infinitary on this phone is updated."
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.app.staticTexts[reading].exists }, object: nil, timeout: 20), .completed, app.debugDescription)
        XCTAssertFalse(callStart.exists, "Reading only, the phone offers no call")
        picture("call-read-only")
        _ = try await home("within-floor")
        callIsOffered()
    }

    /// SCR-2865's approved plan, part voice-picks-card: the card the voice picks from the cards list comes to the front of
    /// the phone with no touch, and the voice hears which card that is.
    private func voiceGoesTo(_ title: String) async throws {
        _ = try await home("call-go-to", body: title)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), "The voice's go-to never brought \(title) forward: \(app.debugDescription)")
        try await callReads("The voice hears that \(title) came to the front") {
            $0.pressed.contains("The card in front now: \"\(title)\"") && $0.instructions.contains(cardInFront(title))
        }
    }

    private struct CallState {
        let opened: Int, closed: Int, pieces: Int, loud: Int
        let instructions: String, pressed: String
    }

    private func callState() async throws -> CallState {
        let state = try await home("call-state", method: "GET")
        func count(_ key: String) throws -> Int { try XCTUnwrap(state[key] as? Int, "\(state)") }
        return CallState(opened: try count("opened"), closed: try count("closed"), pieces: try count("pieces"), loud: try count("loud"),
                         instructions: try XCTUnwrap(state["instructions"] as? String),
                         pressed: try XCTUnwrap(state["pressed"] as? String))
    }

    /// Reads the computer's side of the call once a second until it holds.
    private func callReads(_ what: String, _ holds: (CallState) -> Bool) async throws {
        let state = try await readPhoneUntil(20, interval: 1, read: { try await callState() }, until: holds)
        XCTAssertTrue(holds(state), "\(what): \(state)")
    }
}

/**
 * The card note's own title line (`cardNoteText` in `src/core/prompts/liveVoiceCall.ts`): the call also gets the cards
 * list, which names every open card, so a title alone in the instructions no longer says which card is in front.
 */
private func cardInFront(_ title: String) -> String { "Title: \"\(title)\"" }
