import InfinitaryKit
import SwiftUI

/// What the View menu's Report and Share reach on Home.
struct PhoneCardMenus: ViewModifier {
    let home: PhoneHomeMenus

    func body(content: Content) -> some View {
        content
            .focusedSceneValue(\.phoneReport, home.reportActions)
            .focusedSceneValue(\.phoneShare, home.shareActions)
    }
}

/// Report and Share as the menu reaches them. The menu is handed only what it may offer, and a press looks up the card Home
/// shows then: a new value here makes the app build its menus and work out every window's traits again, about 20 ms, and
/// one that held the card was new at each card that came up (docs/ios.md, "What may run on the main thread").
struct PhoneHomeMenus: Equatable {
    let session: ReadOnlySession
    let context: PhoneMessageContext

    static func == (a: Self, b: Self) -> Bool { a.session === b.session && a.context === b.context }

    @MainActor private var card: PhoneCard? {
        guard context.cardsVisible else { return nil }
        return switch context.card {
        case .current(let id): session.cards.first { $0.id == id }
        case .past(let id): session.pastCards.first { $0.id == id }
        case nil: nil
        }
    }

    /// Report from the keyboard reaches what Home shows: the shown card when a model wrote it, and the newest reply on the
    /// strip once it holds a model's words, as the flag and the long press do.
    @MainActor var reportActions: PhoneReportActions? {
        guard context.cardsVisible else { return nil }
        return PhoneReportActions(card: card.flatMap(PhoneReportOpening.card) != nil, reply: offersReply, home: self)
    }
    @MainActor private var offersReply: Bool {
        !session.messageSending && PhoneReportWriter.wrote(session.lastTurn?.reply.map(PhoneConversationRound.Reply.init))
    }
    @MainActor func reportCard() { if let opening = card.flatMap(PhoneReportOpening.card) { context.report = opening } }
    @MainActor func reportReply() { if context.cardsVisible && offersReply { context.report = .reply } }

    /// Share and From the link from the keyboard reach the card Home shows, as its menu and count do: From the link
    /// whenever the card has a count, Share while the computer shares cards. Share opens the Share sheet, which says why
    /// when the card offers no Share or the share service takes no links, as the Mac's shortcut opens the menu that says why.
    @MainActor var shareActions: PhoneShareActions? {
        guard let shared else { return nil }
        let share = session.offersCardShare, input = session.cardLinkCounts[shared.id] != nil
        return share || input ? PhoneShareActions(share: share, linkInput: input, home: self) : nil
    }
    @MainActor private var shared: PhoneCard? { card.flatMap { $0.panelEntryID == nil ? $0 : nil } }
    @MainActor func share() { if session.offersCardShare, let shared { context.share = PhoneShareOpening(shared) } }
    @MainActor func linkInput() {
        if let shared, session.cardLinkCounts[shared.id] != nil { context.linkInput = PhoneShareOpening(shared) }
    }
}
