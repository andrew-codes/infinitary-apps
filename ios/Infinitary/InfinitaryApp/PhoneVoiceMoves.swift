import InfinitaryKit
import SwiftUI

/// A call's voice moving through this phone's cards (docs/live-voice.md, "From a phone"): each move runs as the
/// captain's own chevron, "N new", minus, card turn, scroll or record tab does here, and says what it came to, with the
/// card in front once the move landed. A move this phone has no view for is refused in English words the voice hears.
extension PhoneCards {
    /// How long a move's answer waits for its card to come forward, as the Mac's window waits for a go-to's.
    static var voiceLandWait: Duration { .seconds(2) }

    /// The card in front, by the id the computer knows; a panel's own card is this phone's alone.
    var voiceFront: String? { card.flatMap { $0.panelEntryID == nil ? $0.id : nil } }

    func voiceMove(_ move: PhoneVoiceMove) async -> PhoneVoiceMoved {
        typealias No = PhoneVoiceMoveRefusal
        switch move.move {
        case "cards.next", "cards.previous":
            guard visibleStack.count > 1 else { return .refused(No.noOtherCard) }
            let delta = move.move == "cards.next" ? 1 : -1
            let next = visibleStack[PhoneCardRing.index(visibleIndex + delta, count: visibleStack.count)].id
            if past == nil && messageContext.cardsVisible { page(delta) } else { past = nil; messageContext.showOnHome = next }
            return await landed { voiceFront == next }
        case "cards.next-new":
            guard let next = unshown.first?.id else { return .refused(No.noNewCard) }
            showNew(); messageContext.showOnHome = next
            return await landed { voiceFront == next }
        case "cards.go-to":
            return await goTo(move)
        case "message.scroll-card-down", "message.scroll-card-up":
            guard let front = voiceFront, voiceHooks.card == front, let scroll = voiceHooks.scroll else { return .refused(No.noCard) }
            messageContext.showOnHome = front
            return scroll(move.move == "message.scroll-card-down" ? 1 : -1) ? .ran(card: front) : .refused(No.scrollsNoFurther)
        case "cards.maximize":
            guard let front = voiceFront else { return .refused(No.noCard) }
            guard messageContext.cardSizeOffered, let appearance else { return .refused(No.fullSize) }
            messageContext.showOnHome = front
            appearance.cardMaximized.toggle()
            return .ran(card: front)
        case "cards.thread":
            guard let front = card, voiceFront != nil else { return .refused(No.noCard) }
            guard PhoneCardPane.hasBack(front, PhoneCardPane.messages(front, session)) else { return .refused(No.noThread) }
            messageContext.showOnHome = front.id
            desks.desk(front.id, session).side.turned.toggle()
            return .ran(card: front.id)
        case "cards.minimize":
            guard let front = voiceFront, voiceHooks.card == front, let putAside = voiceHooks.putAside else { return .refused(No.noCard) }
            messageContext.showOnHome = front
            putAside()
            return await landed { voiceFront != front }
        case "cards.minimize-all":
            // The voice only brings cards back, as on the Mac: it never puts every card aside.
            let aside = session.cards.filter { $0.minimized && !$0.isPast }.map(\.id)
            guard !aside.isEmpty else { return .refused(No.nothingPutAside) }
            for id in aside { Task { try? await session.change(.bringBack(card: id), .minimize, [.string(id), .bool(false)]) } }
            return await landed { !session.cards.contains { aside.contains($0.id) && $0.minimized } }
        case "cards.show-browser":
            return voiceFront == nil ? .refused(No.noCard) : .refused(No.noBrowserTab)
        case "cards.next-tab", "cards.previous-tab":
            return recordTab { record in
                let at = record.tabs.firstIndex(of: record.tab) ?? 0
                let step = move.move == "cards.next-tab" ? 1 : -1
                return record.tabs[(at + step + record.tabs.count) % record.tabs.count]
            }
        default:
            guard move.move.hasPrefix("cards.show-") else { return .refused(No.noCard) }
            let asked = String(move.move.dropFirst("cards.show-".count))
            return recordTab { record in record.tabs.contains(asked) ? asked : nil }
        }
    }

    /// Opens the record of the card's task at the tab `pick` chooses from its tabs and the one shown, which is Info
    /// unless that task's record is already open.
    private func recordTab(_ pick: (PhoneMessageContext.RecordShown) -> String?) -> PhoneVoiceMoved {
        typealias No = PhoneVoiceMoveRefusal
        guard let front = card, voiceFront != nil else { return .refused(No.noCard) }
        guard let id = front.taskID, let task = session.board?.tasks.first(where: { $0.id == id }) else {
            return .refused(No.noTask)
        }
        let tabs = PhoneRecord.tabs(task).map(\.id)
        let shown = messageContext.recordShown.flatMap { $0.task == id ? $0 : nil }
            ?? PhoneMessageContext.RecordShown(task: id, tabs: tabs.isEmpty ? ["info"] : tabs, tab: "info")
        guard let tab = pick(shown) else { return .refused(No.noTab) }
        messageContext.voiceTab = .init(task: id, tab: tab)
        messageContext.openTask = task.key
        return .ran(card: front.id)
    }

    /// Brings forward the card the call named, by its id, wherever it stands, as the Mac's window does: put aside it
    /// comes back, held back by the project focus it is let through.
    private func goTo(_ move: PhoneVoiceMove) async -> PhoneVoiceMoved {
        typealias No = PhoneVoiceMoveRefusal
        guard move.cardID != nil || !(move.card ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .refused(No.sayWhichCard)
        }
        let open = session.cards.filter { !$0.isPast && $0.value["ended"] == .null }
        guard let id = PhoneVoiceMoves.goTo(move, among: open.map { ($0.id, $0.title) }),
              let target = open.first(where: { $0.id == id }) else {
            return .refused(No.notOnThisScreen(move.card ?? move.cardID ?? ""))
        }
        if target.awaiting != nil && target.sentBackAt == nil { return .refused(No.waitsOnItsAuthor(target.title)) }
        let from = target.minimized ? "aside" : stack.contains(where: { $0.id == id }) ? nil : "held-back"
        messageContext.openCard(id, in: session)
        let ran = await landed { voiceFront == id }
        guard case .ran(let card, _) = ran else { return ran }
        return .ran(card: card, from: from)
    }

    /// Waits for a move to land, up to `voiceLandWait`, then answers with the card in front.
    private func landed(_ done: () -> Bool) async -> PhoneVoiceMoved {
        let clock = ContinuousClock()
        let until = clock.now + Self.voiceLandWait
        while !done() && clock.now < until { try? await Task.sleep(for: .milliseconds(50)) }
        return .ran(card: voiceFront)
    }
}
