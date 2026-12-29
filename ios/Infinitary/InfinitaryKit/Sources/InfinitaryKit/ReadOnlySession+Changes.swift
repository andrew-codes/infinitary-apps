import Foundation

/// The captain's own changes: each shows at once and is accepted, refused or left unconfirmed (docs/ios.md).
extension ReadOnlySession {
    // MARK: INF-2553, the captain's direction B: every tap shows at once and settles on the home's evidence.

    /// Sends a card change and shows it at once. A refusal takes it back with the home's words in `changeNotice` and
    /// runs `restore`; a lost result keeps it shown until a snapshot read after reconnecting settles it. Nothing is
    /// queued or sent again.
    @discardableResult
    public func change(_ kind: PhoneIntent.Kind, _ channel: PhoneCardRequest, _ args: [PhoneJSON],
                       restore: (@MainActor () -> Void)? = nil) async throws -> PhoneJSON {
        let id = begin(kind, restore)
        do {
            let result = try await ask(channel, args)
            if let refusal = result["refusal"].text { refuse(id, refusal); throw PhoneRequestError(refusal) }
            accept(id)
            if channel == .act { noteUsage(.cardAnswered) }
            return result
        } catch { settle(id, after: error); throw error }
    }

    /// The same for a message, a start, an interrupt or a steer, each answered as accepted or not.
    public func change(_ kind: PhoneIntent.Kind, _ channel: PhoneRequest, args: [Any],
                       restore: (@MainActor () -> Void)? = nil) async throws {
        let id = begin(kind, restore)
        do {
            let answer: PhoneAnswer = try await request(channel, args: args)
            if !answer.ok {
                let words = answer.text ?? PhoneMessages.phoneSessionChangeFailed(computer: mac.name)
                refuse(id, words); throw PhoneError.refused(words)
            }
            accept(id)
            if channel == .converse { noteUsage(.messageSent) }
        } catch { settle(id, after: error); throw error }
    }

    /// Takes back the newest message (INF-6763's plan, part 3): the strip reads it Reverted at the tap, and settles on
    /// the last turn the computer sends next. A refusal takes the mark back with the phone's words for it.
    public func takeBack(ask: String) async {
        guard canTakeBack else { return }
        let id = begin(.takeBack(ask: ask), nil)
        do {
            let result: PhoneTakeBackResult = try await request(.takeBack, args: [["askId": ask]])
            guard result.holds else { refuse(id, PhoneMessages.refuseNoMessageToRevert()); return }
            accept(id)
            readTurn()
        } catch { settle(id, after: error) }
    }

    /// A message that replaces the newest one (`replaces` on `inf:converse`): the computer takes that one back as it
    /// keeps this one, so the strip shows both at the tap, and a refusal takes both back.
    public func replace(_ ask: String, with send: PhoneIntent.Kind, args: [Any],
                        restore: (@MainActor () -> Void)? = nil) async throws {
        let mark = begin(.takeBack(ask: ask), nil)
        do {
            try await change(send, .converse, args: args, restore: restore)
            accept(mark)
        } catch {
            if ledger.intent(mark)?.state == .sent {
                if case PhoneError.unconfirmed = error { ledger.lose(mark, welcome: welcomes) }
                else if error is CancellationError { ledger.lose(mark, welcome: welcomes) }
                else { ledger.drop(mark); refold() }
            }
            throw error
        }
    }

    /// A record's task or transcript as the screens show it, with the pending intents drawn over it.
    public func shown(_ task: PhoneTask) -> PhoneTask { PhoneIntentFold.task(task, ledger.intents) }
    public func shown(_ crew: PhoneCrew) -> PhoneCrew { PhoneIntentFold.crew(crew, ledger.intents) }

    /// A message to the first mate is on its way: the last turn shows it, marked sending.
    public var messageSending: Bool { ledger.intents.contains { if case .send = $0.kind { true } else { false } } }

    /// How long an accepted change may wait for the snapshot that shows it.
    static let acceptedWait: Duration = .seconds(15)

    private func begin(_ kind: PhoneIntent.Kind, _ restore: (@MainActor () -> Void)?) -> Int {
        let id = ledger.add(kind)
        if let restore { restorers[id] = restore }
        changeNotice = nil
        if let place = ledger.intent(id)?.place { takenBack[place] = nil }
        refold()
        return id
    }

    /// The home accepted it. The snapshot that holds the change retires it; one that never comes lets it go quietly.
    func accept(_ id: Int) {
        ledger.accept(id)
        guard ledger.intent(id)?.state == .accepted else { restorers.removeValue(forKey: id); return }
        // Ids are never reused, so a reconnect in between leaves the wait to end as it would have.
        Task { [weak self] in
            try? await Task.sleep(for: Self.acceptedWait)
            guard let self, self.ledger.intent(id)?.state == .accepted else { return }
            self.ledger.drop(id); self.restorers.removeValue(forKey: id); self.refold()
        }
    }

    private func settle(_ id: Int, after error: Error) {
        guard ledger.intent(id)?.state == .sent else { return }
        switch error {
        case PhoneError.unconfirmed, is CancellationError: ledger.lose(id, welcome: welcomes)
        case PhoneError.unavailable: refuse(id, changeRefusal ?? error.localizedDescription)
        default: refuse(id, error.localizedDescription)
        }
    }

    private func refuse(_ id: Int, _ words: String) {
        guard let intent = ledger.drop(id) else { return }
        restorers.removeValue(forKey: id)?()
        say(words, at: intent)
        refold()
    }

    func say(_ words: String, at intent: PhoneIntent) {
        changeNotice = PhoneChangeNotice(words: words, place: intent.place)
        if let place = intent.place { takenBack[place] = words }
    }

    /// `save-unconfirmed`: the change is made, but the computer's disk did not confirm its save.
    func saySaveUnconfirmed() { changeNotice = PhoneChangeNotice(words: PhoneMessages.recordNotOnDisk()) }

    /// The upright pill showed the notice, so its place's line has nothing left unseen to say.
    public func noticeShown(_ change: PhoneChangeNotice) {
        guard changeNotice == change, let place = change.place else { return }
        takenBack[place] = nil
    }
}
