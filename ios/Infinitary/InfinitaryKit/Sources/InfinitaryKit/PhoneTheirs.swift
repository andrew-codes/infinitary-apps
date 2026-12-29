/// Someone else's pull request a card is about (INF-16705, docs/delivery-rigor.md "Someone else's pull request"), as the
/// computer stamps it on the card's `theirs`: the chip's words in the card's head and the rest words its hint reads, as
/// the Mac's `ResponseCard` draws them, and whether a press of Review carefully asks first because the author's own
/// Infinitary record already covers the version on offer.
public struct PhoneTheirs: Equatable, Sendable {
    public let handle: String
    public let label: String
    public let rest: String
    public let careful: Bool

    public static func of(_ card: PhoneJSON) -> PhoneTheirs? {
        let theirs = card["theirs"]
        guard let handle = theirs["handle"].text, let host = theirs["host"].text else { return nil }
        let label = theirs["request"].text == "merge"
            ? PhoneMessages.cardTheirMergeRequest(handle: handle)
            : PhoneMessages.cardTheirPullRequest(handle: handle)
        return PhoneTheirs(
            handle: handle, label: label, rest: PhoneMessages.cardTheirRest(handle: handle, host: host),
            careful: theirs["careful"].flag)
    }

    /// The question a press of Review carefully shows first, or nil when the press acts at once.
    public static func carefulQuestion(_ card: PhoneJSON, action: PhoneJSON) -> String? {
        guard action["care"].text == "reviewed", let theirs = of(card), theirs.careful else { return nil }
        return PhoneMessages.cardCarefulConfirm(handle: theirs.handle)
    }
}
