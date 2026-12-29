import SwiftUI
import InfinitaryKit

/// From the link (docs/card-links.md, "What came in from the link"), as the Mac's LinkInputPanel.tsx: every vote with
/// who cast it and every note with its place on the card, Use in my reply and Remove, then what sits on an earlier
/// version. Every word here was typed by someone with the link and is drawn as plain text; names are never checked.
struct PhoneLinkInputSheet: View {
    let session: ReadOnlySession
    let opening: PhoneShareOpening
    @Environment(\.dismiss) private var dismiss
    @Environment(PhoneMessageContext.self) private var messageContext
    @State private var input: PhoneCardLinkInput?
    @State private var failed = false
    @State private var removing: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: PhoneTheme.space5) {
                    PhoneNoteLine(PhoneMessages.cardLinkInputLead())
                    if failed {
                        PhoneNoteLine(PhoneMessages.cardLinkNoteRemoveFailed(), color: PhoneTheme.danger)
                            .accessibilityIdentifier("link-input-failed")
                    }
                    if let input {
                        if input.empty {
                            PhoneNoteLine(PhoneMessages.cardLinkInputEmpty()).accessibilityIdentifier("link-input-empty")
                        } else {
                            votes(input)
                            notes(input.now, heading: PhoneMessages.shareNotesHeading())
                                .accessibilityIdentifier("link-input-notes")
                            if !input.earlier.isEmpty || !input.earlierVotes.isEmpty {
                                VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                                    PhoneSectionLabel(PhoneMessages.shareEarlierVersion())
                                    ForEach(Array(input.earlierVotes.enumerated()), id: \.offset) { _, vote in voteRow(vote) }
                                    notes(input.earlier, heading: nil)
                                }
                                .accessibilityElement(children: .contain).accessibilityIdentifier("link-input-earlier")
                            }
                        }
                    }
                }
                .padding(PhoneTheme.space5).frame(maxWidth: 560).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .contain).accessibilityIdentifier("link-input-sheet")
            }
            .phoneTitle(PhoneMessages.cardLinkInputTitle())
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(PhoneMessages.shareClose()) { dismiss() }.accessibilityIdentifier("link-input-close")
                }
            }
        }
        .font(PhoneFont.body).foregroundStyle(PhoneTheme.text).tint(PhoneTheme.accent)
        .onKeyPress(.escape) { dismiss(); return .handled }
        .phoneSheetSurface()
        // Read on open, again once the computer is back in reach, and on every change the computer counts.
        .task(id: session.cardLinkCounts[opening.cardID]?.revision) {
            await session.follow {
                if let read = await session.cardLinkInput(opening.cardID) { input = read }
            }
        }
    }

    @ViewBuilder private func votes(_ input: PhoneCardLinkInput) -> some View {
        let questions = input.questions.filter { !$0.options.isEmpty }
        if !questions.isEmpty || !input.buttons.isEmpty {
            VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                PhoneSectionLabel(PhoneMessages.cardLinkInputVotes())
                ForEach(questions, id: \.name) { question in
                    VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                        ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in voteRow(option) }
                    }
                }
                if !input.buttons.isEmpty {
                    Text(PhoneMessages.shareWhatWouldYouDo()).font(PhoneFont.subheadline).foregroundStyle(PhoneTheme.secondary)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Array(input.buttons.enumerated()), id: \.offset) { _, button in voteRow(button) }
                }
            }
            .accessibilityElement(children: .contain).accessibilityIdentifier("link-input-votes")
        }
    }

    private func voteRow(_ vote: PhoneLinkVote) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                Text(vote.label).font(PhoneFont.callout).frame(maxWidth: .infinity, alignment: .leading)
                Text(PhoneCardLinks.number(vote.count)).font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary)
            }
            if !vote.voters.isEmpty {
                Text(PhoneCardLinks.votersWords(vote.voters)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine).accessibilityIdentifier("link-input-vote")
    }

    @ViewBuilder private func notes(_ notes: [PhoneLinkNote], heading: String?) -> some View {
        if !notes.isEmpty {
            VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                if let heading { PhoneSectionLabel(heading) }
                ForEach(notes) { note in noteRow(note) }
            }
            .accessibilityElement(children: .contain)
        }
    }

    private func noteRow(_ note: PhoneLinkNote) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            Text(PhoneCardLinks.placeWords(note)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
            noteText(note)
            if !note.replies.isEmpty {
                VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                    ForEach(note.replies) { reply in noteText(reply) }
                }
                .padding(.leading, PhoneTheme.space3)
                .overlay(alignment: .leading) { Rectangle().fill(PhoneTheme.line).frame(width: 2) }
            }
            HStack(spacing: PhoneTheme.space2) {
                Button(PhoneMessages.cardLinkNoteUse()) { use(note) }.buttonStyle(PhoneChoiceStyle(.secondary))
                    .disabled(removing != nil).accessibilityIdentifier("link-input-use")
                Button(PhoneMessages.cardLinkNoteRemove()) { remove(note) }.buttonStyle(PhoneChoiceStyle(.muted))
                    .disabled(removing != nil).accessibilityIdentifier("link-input-remove")
            }
        }
        .padding(PhoneTheme.space3)
        .overlay { RoundedRectangle(cornerRadius: PhoneTheme.controlRadius, style: .continuous).strokeBorder(PhoneTheme.line) }
        .accessibilityElement(children: .contain).accessibilityIdentifier("link-input-note")
    }

    private func noteText(_ note: PhoneLinkNote) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(PhoneCardLinks.voterWords(note.voter)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                .accessibilityIdentifier("link-input-voter")
            Text(verbatim: note.text).font(PhoneFont.callout).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("link-input-text")
        }
    }

    /// The quote goes after what is typed in the card's own reply field, or in the message box when the card has none.
    private func use(_ note: PhoneLinkNote) {
        let quote = PhoneCardLinks.noteQuote(note)
        if opening.quotesInMessageBox { messageContext.quote = quote }
        else { messageContext.cardQuote = PhoneCardQuote(cardID: opening.cardID, text: quote) }
        dismiss()
    }

    private func remove(_ note: PhoneLinkNote) {
        removing = note.id; failed = false
        Task {
            if await session.removeLinkNote(opening.cardID, note.id) {
                if let read = await session.cardLinkInput(opening.cardID) { input = read }
            } else { failed = true }
            removing = nil
        }
    }
}
