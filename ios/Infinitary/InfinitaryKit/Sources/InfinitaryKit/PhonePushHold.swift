import Foundation

/// The computer's pushes that wait while a card moves under a finger or on its way off the deck (INF-17652's approved plan:
/// "hold pushes that change cards while a card moves, at most 0.9 seconds, applied in order, never answers to the phone's
/// own requests"; docs/ios.md, "What may run on the main thread"). The pushes are numbered one after another, so once one
/// waits, every push behind it waits too. Android's `PhonePushHold` keeps the same rules.
struct PhonePushHold<Frame> {
    enum Kind {
        /// A push that changes a card or its thread.
        case cards
        /// Any other push.
        case push
        /// A read of the whole card list or board, which holds what the pushes before it changed: applied after them, since
        /// an older push applied on top of it would take the newer list back.
        case wholeRead
        /// Every other frame, the answers to the phone's own requests among them.
        case other
    }

    static var atMost: Duration { .milliseconds(900) }

    var moving = false
    private(set) var waiting: [Frame] = []
    /// When the first push waiting must be applied, whether or not the card still moves.
    private(set) var due: ContinuousClock.Instant?

    /// What to apply now that `frame` arrived, in order; a frame left out waits.
    mutating func takes(_ frame: Frame, _ kind: Kind, at now: ContinuousClock.Instant) -> [Frame] {
        switch kind {
        case .other: return [frame]
        case .wholeRead: return drain() + [frame]
        case .cards, .push:
            let ready = letGo(at: now)
            var holds = !waiting.isEmpty
            if case .cards = kind { holds = holds || moving }
            guard holds else { return ready + [frame] }
            if waiting.isEmpty { due = now + Self.atMost }
            waiting.append(frame)
            return ready
        }
    }

    /// The pushes to apply once the card rests or the first of them has waited its longest.
    mutating func letGo(at now: ContinuousClock.Instant) -> [Frame] {
        guard let due, !moving || now >= due else { return [] }
        return drain()
    }

    mutating func drain() -> [Frame] {
        defer { waiting = []; due = nil }
        return waiting
    }
}
