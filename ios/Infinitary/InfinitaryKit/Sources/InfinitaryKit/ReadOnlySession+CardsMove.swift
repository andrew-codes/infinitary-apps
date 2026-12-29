import Foundation

extension ReadOnlySession {
    /// Home says a card started to move under a finger or came to rest: the pushes that change cards wait meanwhile.
    public func cardsMove(_ on: Bool) {
        guard on != moving.moving else { return }
        moving.moving = on
        if !on { lookAtHeld?() }
    }

    enum Arrival: Sendable {
        case message(URLSessionWebSocketTask.Message)
        /// A card came to rest, or a push has waited its longest.
        case lookAtHeld(at: ContinuousClock.Instant)
    }
}

extension PhoneFrame {
    /// What this frame is to a moving card; `reads` names the channel each answer still on its way was asked on.
    func holdKind(reads: [Int: String]) -> PhonePushHold<PhoneFrame>.Kind {
        if let channel = pushChannel { return Self.cardPushes.contains(channel) ? .cards : .push }
        guard let id = frame["id"] as? Int, let read = reads[id] else { return .other }
        return read == PhoneContract.cards || read == PhoneRequest.board.rawValue ? .wholeRead : .other
    }

    private static let cardPushes: Set<String> = ["inf:cards", "inf:cards:thread", "inf:card-links", "inf:card-link-input"]
}
