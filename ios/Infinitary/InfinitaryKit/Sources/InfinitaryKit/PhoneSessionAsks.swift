import Observation

/// The session's Your asks (docs/ios.md, "Your asks"): whether the computer has the read, its last answer, and when to
/// read again.
@MainActor @Observable public final class PhoneSessionAsks {
    /// Whether the computer has the read, which gives the Tasks tab its switch.
    public private(set) var offered = false
    /// The last answer, kept while Your asks is away so it draws at once on return.
    public private(set) var answer: PhoneTaskAsks?
    /// Moves when the computer says the answer changed with no board push saying so.
    @ObservationIgnored private var moved = 0

    init() {}

    func welcomed(_ changes: some Sequence<String>) {
        let offers = changes.contains(PhoneContract.taskAsksRead)
        if offers != offered { offered = offers }
    }

    func heard(_ event: String) { if event == "task_asks" { moved += 1 } }

    func clear() { answer = nil }

    /// Reads the answer while its caller shows it: at each reach, then at most every two seconds while the board or the
    /// computer's own word says it moved, which is as often as the computer builds a new answer.
    public func follow(_ session: ReadOnlySession) async {
        var answered: [Int]?
        await session.follow(poll: .seconds(2)) { [weak session] in
            guard let session, self.offered else { return }
            let current = [session.reaches, session.syncedBoard?.seq ?? -1, self.moved]
            guard current != answered, let next = try? await session.request(.asks, as: PhoneTaskAsks.self) else { return }
            answered = current
            if self.answer?.seq != next.seq { self.answer = next }
        }
    }
}
