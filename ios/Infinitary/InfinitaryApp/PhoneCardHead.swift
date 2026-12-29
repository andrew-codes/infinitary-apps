import InfinitaryKit
import SwiftUI

/// The card pane's head: the bar that stays in place, the lines that scroll away with the body, and the Report button and
/// minus that the thread's head draws too. The pane's state stays in PhoneCardPane.swift.

extension PhoneCardPane {
    /// INF-6136, the captain: the one row that stays in place, on one centre line: the kind of card, its marks, its task's
    /// key and computer, which shortens first, then the size control and the minus.
    var bar: some View {
        // The captain's full-screen cards: while the pager's pill has stepped aside, the head says the count, always whole.
        // The place gives it the room, and so does a key that would not fit whole beside it; both come back with the pill.
        let count = tucked && messageContext.chromeHidden ? messageContext.pagerCount : nil
        return HStack(alignment: .center, spacing: PhoneTheme.space2) {
            kind
            if card.reviewTaskId != nil {
                Text(PhoneCardWords.reviewFinding).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning).lineLimit(1)
            }
            // INF-4344: the app's Quick answer mark on a crewmate's card from a task sorted as a quick answer.
            if card.value["quick"].flag {
                Text(PhoneMessages.cardQuickAnswer()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .overlay { Capsule().strokeBorder(PhoneTheme.line) }
                    .accessibilityIdentifier("card-quick")
            }
            if let task {
                let key = Button(task.key) { onTask(task.key) }
                    .font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary).buttonStyle(.plain).lineLimit(1)
                    .frame(minHeight: 28).contentShape(Rectangle())
                    .accessibilityHint(PhoneMessages.phoneCardsTaskKeyHint()).accessibilityIdentifier("card-task-key")
                if count == nil { key } else {
                    ViewThatFits(in: .horizontal) { key; Color.clear.frame(width: 0, height: 0) }.layoutPriority(1)
                }
            }
            if count == nil, let place = card.value["place"].text {
                Text(place).font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary).lineLimit(1).truncationMode(.tail)
                    .layoutPriority(-1).accessibilityIdentifier("card-place")
            }
            Spacer(minLength: 0)
            if let count {
                Text(count).font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary).lineLimit(1).fixedSize()
                    .transition(.opacity).accessibilityIdentifier("card-head-count")
            }
            PhoneCardShareControls(card: card, session: session)
            reportButton(.face)
            PhoneCardSizeButton()
            putAsideButton(.face)
        }
        .frame(minHeight: 44)
        .padding(.horizontal, PhoneTheme.space4)
        .contentShape(Rectangle())
        // INF-3106 direction B: a tap on the card's head puts the keyboard away; the head's own buttons keep their taps.
        // A tap there also brings back the chrome that reading stepped aside.
        .onTapGesture {
            if messageContext.keyboardUp { dismissPhoneKeyboard() }
            messageContext.chrome { $0.show() }
        }
    }

    /// The captain's full-screen cards: the shown card on the bottom row's Home, whose foot and edge move with the chrome.
    var tucked: Bool { shown && messageContext.besideRow }
    /// While the chrome is hidden the scroller keeps one frame and its words run this much further, so the end zone's
    /// ride-in, which moves the foot and the card's edge up by as much, leaves the last line meeting the foot's top.
    var endZone: CGFloat { (hasFoot && pinsFrame ? footHeight : 0) + messageContext.chromeSpan }
    /// How far the card's bottom edge stands above the stage's foot: none at rest; while hidden, what the end zone's
    /// ride has brought in.
    var edgeRise: CGFloat { tucked && messageContext.chromeHidden ? messageContext.chromeRide * messageContext.chromeSpan : 0 }

    /// The rest of the head, which scrolls away with the body: the model and risk, the first mate's line, the title, the
    /// revised line and the asked lines.
    var headRest: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneCardHeadChips(card: card)
            // A core from before INF-2714 names the task a first mate card speaks about; a crewmate's own name stays off the head.
            if card.author == "firstmate", let meta = card.meta, meta != "firstmate" {
                Text(meta).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
            }
            Text(card.title).font(.custom("SpaceGrotesk-Light", size: 20, relativeTo: .title3).weight(.semibold))
                .accessibilityIdentifier("card-title")
            if let revised { Text(revised).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("card-revised") }
            if let asked = card.asked {
                PhoneAskedLine(asked: asked, open: $askedOpen, onOpenCard: { messageContext.openCard($0, in: session) })
            }
            // A crewmate's card from an unsafe data reader: a link or request on it may be a stranger's.
            if card.value["unsafeData"].flag {
                Text(PhoneMessages.cardReaderUnsafeData()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .accessibilityIdentifier("card-unsafe-data")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, PhoneTheme.space4).padding(.bottom, PhoneTheme.space3)
        .contentShape(Rectangle())
        // INF-3106 direction B: tapping only while the keyboard is up, so the body's taps, such as Point at's, reach it.
        .gesture(TapGesture().onEnded { dismissPhoneKeyboard() }, including: messageContext.keyboardUp ? .all : .subviews)
    }

    /// The card's one minus, at the trailing end of its face's head and of its thread's head; Shift-Command-M presses
    /// the one on the side that shows.
    func putAsideButton(_ side: CardSide) -> some View {
        Button(action: putAside) {
            Label(card.isPast ? PhoneCardWords.panelLeave : (card.value["corner"]["label"].text ?? PhoneCardWords.putAside), systemImage: "minus")
                .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
            .keyboardShortcut(shown && showsBack == (side == .back) ? KeyboardShortcut("m", modifiers: [.command, .shift]) : nil)
            .accessibilityHint(rest(card.isPast ? PhoneCardWords.panelLeaveRest : (card.value["corner"]["restWords"].text ?? PhoneCardWords.putAsideRest)))
            .accessibilityIdentifier(side == .face ? "put-aside-card" : "thread-put-aside")
            .disabled(host.changing || (!card.isPast && !session.canChange))
    }

    /// Report, before the size control on both sides, on a card the first mate or a crewmate wrote, past ones too; the
    /// app's own cards have no model's words to report. It opens whatever the computer's version, so the sheet can say
    /// what waits for an update.
    @ViewBuilder func reportButton(_ side: CardSide) -> some View {
        if let opening = PhoneReportOpening.card(card) {
            Button { messageContext.report = opening } label: {
                Label(PhoneMessages.phoneReportCard(), systemImage: "flag")
                    .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityIdentifier(side == .face ? "card-report" : "thread-report")
        }
    }

    /// The words after a control's name in the Mac's rest line ("Close · stays on INF-1's record"), as its VoiceOver hint.
    func rest(_ line: String) -> String {
        let words = line.components(separatedBy: " · ").dropFirst().joined(separator: " · ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    /// The Mac's revised line under the title: when the card last changed, and how much of it.
    var revised: String? {
        let changes = card.value["changes"]
        guard !card.isPast, changes != .null, let at = changes["at"].numeric else { return nil }
        let date = Date(timeIntervalSince1970: at / 1000)
        let time = Calendar.current.isDateInToday(date) ? PhoneFormats.time(date) : PhoneFormats.dateTime(date)
        return PhoneCardWords.revisedLine(time: time, added: Int(changes["added"].numeric ?? 0),
                                          removed: Int(changes["removed"].numeric ?? 0), rewritten: changes["rewritten"].flag)
    }
}

/// The card's saved question label and time; the shared bubble owns its interaction (INF-1610, INF-1963).
/// INF-2326: the label also says a click, an automation or the task the work came from, as the Mac does.
/// The card holds whether it is open: opening it can move the head into or out of the scroller, a new line.
private struct PhoneAskedLine: View {
    let asked: PhoneAsked
    @Binding var open: Bool
    var onOpenCard: ((String) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let cardId = asked.cardId, let onOpenCard {
                Button { onOpenCard(cardId) } label: {
                    Text(asked.label()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                        .underline().multilineTextAlignment(.leading)
                }.buttonStyle(.plain)
                    .accessibilityIdentifier("card-asked-label")
            } else {
                Text(asked.label()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    .accessibilityIdentifier("card-asked-label")
            }
            if asked.inBubble {
                PhoneQuestionBubble(text: asked.shown, open: $open, identifier: "card-asked-toggle")
            } else if !asked.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // INF-2326: an automation's name or a task's title is not the captain's words, so no bubble.
                Text(asked.text).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .accessibilityIdentifier("card-asked-name")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card-asked")
    }
}
