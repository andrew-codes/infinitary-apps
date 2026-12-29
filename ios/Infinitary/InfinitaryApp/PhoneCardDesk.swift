import InfinitaryKit
import Observation
import SwiftUI

/// A place in a card's face, in points down its scroller's content: what stood at the view's top, and where the words under
/// the head began. A revision can grow the head, as its first "Revised" line does, so a place among the words moves with
/// them.
struct PhoneReadPlace: Equatable {
    var fromTop: Double
    var wordsTop: Double

    func scroll(wordsTop now: Double) -> Double { fromTop >= wordsTop ? fromTop + now - wordsTop : fromTop }
}

/// What a card's pane keeps across a revision that builds it again (INF-2565): the side it shows, how much of its thread
/// the captain has read, and the offer the face last showed, so the back marks a revision that came while it showed.
/// A Keep that could not finish raises its card again with new passes, which builds the pane again, so the words saying
/// why are kept here too, until the card's next action.
struct PhoneCardSide: Equatable {
    var turned = false
    var readCount: Int?
    var faceOffer: String?
    var refused: String?
}

/// What one card's pane reads and writes of its card besides the card itself, the same object for as long as Home shows
/// (docs/ios.md, "What may run on the main thread"). A closure binding counts as changed at every redraw of the view that
/// makes it, so four of them drew the whole card again whenever anything on Home did.
@MainActor @Observable final class PhoneCardDesk {
    let id: String
    @ObservationIgnored private let session: ReadOnlySession
    /// INF-2565, the captain: "i don't think we should auto flip". A revision gives the card a new offer, so its pane is
    /// built again to draw the new body; the side it shows and the thread it has read live here and outlast that.
    var side = PhoneCardSide()
    /// Where the face was being read, and what it drew (`PhoneCard.faceID`): a revision builds the pane again, whose face
    /// goes back to this place once its body is as tall (`PhoneCardPane.keepPlace`). Unobserved: nothing draws from it.
    @ObservationIgnored var place: (offer: String, read: PhoneReadPlace)?
    /// INF-5608 piece 2: the field's photos, kept here past the pane, so a refused press brings them back to it.
    var photos: [PhonePhoto] = []
    /// How much of the pane is built. The card underneath the deck builds one part at a turn of the run loop, so no turn
    /// takes a frame; every other card is whole.
    var built = PhoneCardPart.whole
    /// Whether the choices stand at the frame's foot (`PhoneCardPane.shapeFrame`). A pane learns it only once its foot is
    /// measured, and moving the foot builds it again, so a card's first pane starts in the shape Home's last card took.
    var pinsFrame: Bool
    /// The card is on top of the deck, and is read there (`PhoneCardStands`).
    private(set) var onTop = false
    private(set) var read = false
    fileprivate func stands(onTop: Bool, read: Bool) {
        if self.onTop != onTop { self.onTop = onTop }
        if self.read != read { self.read = read }
    }
    /// INF-5445 piece 2: the words in the field and the queued notes are the card's draft, which the session shares with
    /// every other screen (docs/ios.md, "Unsent picks on the phone").
    var reply: String {
        get { session.cardDrafts.words[id] ?? "" }
        set { session.cardDrafts.type(id, words: newValue) }
    }
    /// INF-3296's phone piece: the notes waiting for this card's reply.
    var notes: [PhoneJSON] {
        get { session.cardDrafts.notes[id] ?? [] }
        set { session.cardDrafts.note(id, notes: newValue) }
    }

    init(id: String, session: ReadOnlySession, pinsFrame: Bool = true) {
        self.id = id; self.session = session; self.pinsFrame = pinsFrame
    }
}

/// The parts a pane is built in while its card waits underneath the deck, in the order they come.
enum PhoneCardPart: Int, CaseIterable, Comparable {
    case shell, bar, head, body, foot, whole
    static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
}

/// Which card is on top of the deck. Each card's own desk says whether it is on top and read there, so a landing draws the
/// card that came up and no other.
@MainActor final class PhoneCardStands {
    private weak var top: PhoneCardDesk?

    /// `leaves` says the card that was on top is off the deck: its pane goes in this same update, and is told only after,
    /// since one told now would draw once more on its way out.
    func stand(_ desk: PhoneCardDesk?, visible: Bool, leaves: (String) -> Bool) {
        if let old = top, old !== desk {
            if leaves(old.id) {
                Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .milliseconds(50))
                    if self?.top !== old { old.stands(onTop: false, read: false) }
                }
            } else { old.stands(onTop: false, read: false) }
        }
        top = desk
        desk?.stands(onTop: true, read: visible)
    }
}

/// What a call's voice reaches on the shown card's own pane: its scroller and its minus (`PhoneCards.voiceMove`). Only
/// the shown pane fills it, naming its card, so a move never reaches a card beside the shown one.
@MainActor final class PhoneVoiceHooks {
    var card: String?
    var scroll: ((Int) -> Bool)?
    var putAside: (() -> Void)?
}

/// Where the card's scroller stands, in its content offset's terms, for a voice move that scrolls it.
struct PhoneVoiceScroll: Equatable {
    var offset: CGFloat = 0
    var top: CGFloat = 0
    var end: CGFloat = 0
    var room: CGFloat = 0
}

/// Every card's desk, made the first time Home draws the card. A desk stays after its card leaves, since a press the
/// computer refuses brings the card back with the photos it held.
@MainActor final class PhoneCardDesks {
    private var desks: [String: PhoneCardDesk] = [:]
    /// The desk of the card Home showed last, whose shape the next card's pane starts in.
    private weak var last: PhoneCardDesk?

    func shows(_ id: String?) { if let id, let desk = desks[id] { last = desk } }

    func desk(_ id: String, _ session: ReadOnlySession) -> PhoneCardDesk {
        if let desk = desks[id] { return desk }
        let desk = PhoneCardDesk(id: id, session: session, pinsFrame: last?.pinsFrame ?? true)
        desks[id] = desk
        return desk
    }

    /// Every pane is whole again, as the row draws them.
    func finish() {
        for desk in desks.values where desk.built != .whole { desk.built = .whole }
    }

    /// A card off the stack comes back on its face.
    func turnBack(except ids: Set<String>) {
        for (id, desk) in desks where !ids.contains(id) { desk.side = PhoneCardSide(); desk.place = nil }
    }
}

/// The pane as Home's row places it, drawn again only for another card or place. The pane itself is never `Equatable`: its
/// face, bar and foot each take the whole pane, so SwiftUI would pass over them too when only the pane's own state changed,
/// and leave the card at an old height.
struct PhoneCardPlaced: View, @MainActor Equatable {
    let pane: PhoneCardPane

    var body: some View { pane }

    /// Whether the pane would draw the same card in the same place. Its callbacks are left out: each reads only the card
    /// and what stays the same for as long as Home shows. What else the pane draws, it observes itself.
    static func == (placed: Self, other: Self) -> Bool {
        let a = placed.pane, b = other.pane
        return a.placed == b.placed && a.inDeck == b.inDeck && a.replyLeaves == b.replyLeaves && a.session === b.session
            && a.desk === b.desk && a.bodies === b.bodies && a.deckBridge === b.deckBridge && a.voice === b.voice && a.card == b.card
    }
}

/// A card in the deck, which answers no alignment asked from outside it: the deck lines cards up by their top edges, and the
/// question otherwise went down through every view in each card at every layout of Home.
struct PhoneCardOwnLines: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(proposal) ?? .zero
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: proposal)
    }
    func explicitAlignment(of guide: HorizontalAlignment, in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews,
                           cache: inout ()) -> CGFloat? { nil }
    func explicitAlignment(of guide: VerticalAlignment, in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews,
                           cache: inout ()) -> CGFloat? { nil }
}

/// Hears each time the app's root (`app`), the workspace (`workspace`), the card stage (`cards`), the shown card's pane
/// (`card`) or another card's (`next`) draws again, each time a card's pane (`made`) or a web view (`web`) is made, and when
/// a finger takes the deck (`touch`), it rests (`landed`) and its next card is prepared (`prepare` to `prepared`), which
/// the timed run and a test count.
@MainActor enum PhoneDraws {
    static var heard: ((String) -> Void)?
    static func drew(_ view: String) { heard?(view) }
}
