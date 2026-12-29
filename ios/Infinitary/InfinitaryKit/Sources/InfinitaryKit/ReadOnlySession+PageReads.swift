import Foundation

/// What a card's page and a panel's page read from the computer, each read waiting until it is in reach.
extension ReadOnlySession {
    /// INF-5531 piece 2: a crewmate card's page whose body reads live hears each push a panel's page hears, and each
    /// reload, until `stopHearingReads` with the returned id.
    public func hearReads(push: @escaping (String, PhoneJSON) -> Void, resync: @escaping () -> Void) -> UUID {
        let id = UUID()
        readPages[id] = (push, resync)
        return id
    }
    public func stopHearingReads(_ id: UUID) { readPages[id] = nil }

    /// INF-3830 piece 2: one of the asks a panel's page makes, on a channel the generated list allows. A read waits for
    /// the computer to be in reach and asks again after a reconnect, so a panel out of reach keeps what it last drew; a
    /// change is sent once and never repeated.
    public func panelAsk(_ channel: PhonePanelRequest, _ args: [PhoneJSON]) async throws -> PhoneJSON {
        guard servesPanels else { throw PhoneError.unavailable }
        let ask = { () async throws -> PhoneJSON in
            let answer = try await self.invoke(channel.rawValue, changes: channel.changes, args: args.map { try $0.foundation })
            try Task.checkCancellation()
            do { return try JSONDecoder().decode(PhoneJSON.self, from: answer) }
            catch { throw channel.changes ? PhoneError.unconfirmed : PhoneError.invalidReply }
        }
        if channel.changes { return try await ask() }
        var asked = -1
        while true {
            try await inReach(after: asked)
            asked = reaches
            do { return try await ask() }
            catch PhoneError.unavailable { continue }
        }
    }

    /// INF-1059: a card's own file (a picture, typeface or part of a recording) waits for contact rather than failing
    /// for good. The stage draws a card from the first cards read while the other first reads are still out, and a
    /// reconnect or a trip to the background fails every ask in flight; such an ask is sent again once in reach.
    public func read(_ channel: PhoneCardRequest, _ args: [PhoneJSON]) async throws -> PhoneJSON {
        guard !channel.changes else { return try await ask(channel, args) }
        var asked = -1
        while true {
            try await inReach(after: asked)
            asked = reaches
            do { return try await ask(channel, args) }
            catch PhoneError.unavailable { continue }
        }
    }

    /// Returns once contact is in-reach on a reach other than `asked`; throws if cancelled or this phone was removed.
    private func inReach(after asked: Int) async throws {
        while contact != "in-reach" || reaches == asked {
            if removed { throw PhoneError.unavailable }
            let id = UUID()
            try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                    if Task.isCancelled { continuation.resume(throwing: CancellationError()) } else { reachWaiters[id] = continuation }
                }
            } onCancel: {
                Task { @MainActor in self.reachWaiters.removeValue(forKey: id)?.resume(throwing: CancellationError()) }
            }
        }
    }

    func wakeReachWaiters() {
        let waiters = reachWaiters; reachWaiters = [:]
        for continuation in waiters.values { continuation.resume() }
    }
}
