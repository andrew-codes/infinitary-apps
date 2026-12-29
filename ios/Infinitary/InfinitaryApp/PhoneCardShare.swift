import SwiftUI
import UIKit
import InfinitaryKit

/// The card whose Share sheet or From the link sheet is open (docs/card-links.md, "Sharing from the app").
struct PhoneShareOpening: Identifiable, Equatable {
    let cardID: String
    /// The card has no reply field of its own, as a past card: Use in my reply puts the quote in the message box.
    let quotesInMessageBox: Bool
    var id: String { cardID }

    init(_ card: PhoneCard) {
        cardID = card.id
        quotesInMessageBox = card.isPast || !card.takesReplies
    }
}

/// Use in my reply on a card with a reply field of its own: the quote waits for that card's pane to take it.
struct PhoneCardQuote: Equatable {
    let cardID: String
    let text: String
    let id = UUID()
}

/// The card's menu and, on a shared card, the count of what came in from its link, at the end of the card's head.
/// The count shows on any card that has one while the computer lists card-link-input, even with sharing turned off, as on
/// the Mac; the menu shows on every card, open or past, while the computer shares cards and sharing is not turned off.
struct PhoneCardShareControls: View {
    let card: PhoneCard
    let session: ReadOnlySession
    @Environment(PhoneMessageContext.self) private var messageContext
    @State private var menuOpen = false

    var body: some View {
        if card.panelEntryID == nil {
            if let count = session.cardLinkCounts[card.id] {
                let words = PhoneCardLinks.countWords(votes: count.votes, notes: count.notes)
                Button { messageContext.linkInput = PhoneShareOpening(card) } label: {
                    Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(PhoneMessages.cardLinkInputOpen(counts: words))
                .accessibilityIdentifier("card-link-input")
            }
            if session.offersCardShare { menu }
        }
    }

    private var menu: some View {
        Button { menuOpen = true } label: {
            Label(PhoneMessages.cardShareMenu(), systemImage: "ellipsis")
                .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityIdentifier("card-menu")
        .popover(isPresented: $menuOpen, arrowEdge: .bottom) {
            PhoneCardShareMenuList(card: card, session: session) { menuOpen = false }
                .presentationCompactAdaptation(.popover)
        }
    }
}

/// The card's menu once open: it asks the computer whether the card can be shared now, as the Mac's CardShareMenu.tsx.
struct PhoneCardShareMenuList: View {
    let card: PhoneCard
    let session: ReadOnlySession
    let close: () -> Void
    @Environment(PhoneMessageContext.self) private var messageContext
    @State private var menu: PhoneCardShareMenu = .reading

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch menu {
            case .reading: row(PhoneMessages.cardShareReading(), id: "card-share-reading")
            case .notOffered: row(PhoneMessages.cardShareNotOffered(), id: "card-share-not-offered")
            case .closed: row(PhoneMessages.cardShareClosed(), id: "card-share-closed")
            case .share(let link):
                Button {
                    close()
                    messageContext.share = PhoneShareOpening(card)
                } label: { label(PhoneMessages.cardShareOpen()) }
                    .buttonStyle(PhoneRowStyle()).accessibilityIdentifier("card-share")
                if let link {
                    Rectangle().fill(PhoneTheme.line).frame(height: 1)
                    Button {
                        UIPasteboard.general.string = link
                        close()
                    } label: { label(PhoneMessages.cardShareCopyLink()) }
                        .buttonStyle(PhoneRowStyle()).accessibilityIdentifier("card-copy-link")
                }
            }
        }
        .frame(minWidth: 220)
        .font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
        .onKeyPress(.escape) { close(); return .handled }
        .task { menu = PhoneCardShareMenu(await session.cardShareState(card.id)) }
    }

    private func label(_ words: String) -> some View {
        Text(words).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, PhoneTheme.space4).contentShape(Rectangle())
    }

    private func row(_ words: String, id: String) -> some View {
        label(words).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier(id)
    }
}

/// What Share and From the link reach from the keyboard: the shown card's sheets.
struct PhoneShareActions: Equatable {
    let share: Bool
    let linkInput: Bool
    let home: PhoneHomeMenus
}

extension FocusedValues {
    @Entry var phoneShare: PhoneShareActions?
}

/// Share card as a link and From the link in the View menu that holding Command on an iPad lists, with no key of their
/// own, as Report this card (docs/keyboard.md, "A new feature").
struct PhoneShareCommands: Commands {
    @FocusedValue(\.phoneShare) private var share

    var body: some Commands {
        CommandGroup(after: .sidebar) {
            Button(PhoneMessages.commandCardsShare()) { share?.home.share() }.disabled(share?.share != true)
            Button(PhoneMessages.commandCardsLinkInput()) { share?.home.linkInput() }.disabled(share?.linkInput != true)
        }
    }
}
