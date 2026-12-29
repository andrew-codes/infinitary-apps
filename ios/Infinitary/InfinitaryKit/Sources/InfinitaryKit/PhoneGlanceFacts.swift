@_exported import InfinitaryGlance
import Foundation

/// INF-7417: the widget's record made from what Home shows (docs/ios.md, "The Home Screen widget").
extension PhoneGlance {
    /// The record for `computer` from its board and its open stack. The counts are `PhoneProjectFocus.pills(board)`'s
    /// totals, every project on the computer whatever the phone's project focus, so they match the Filter's All
    /// projects; the cards are the open stack in Home's order, minimized ones left out as Home leaves them out, and
    /// answered or author-ended ones too: Home keeps such a card until it is put aside, but it waits on nothing of the
    /// captain's (`PhoneConversation.waiting`). The working tasks are the ones the working count counts, working now by
    /// their row's ember mark (`PhoneProjectFocus.light`), the most recently written first: an idle one, a checks wait
    /// included, and one resting at Working's end, waiting on others or put off by you, are left out of both.
    public static func of(computer: Computer, board: PhoneBoard, stack: [PhoneCard], at: Date, colors: Colors?) -> PhoneGlance {
        of(computer: computer, board: board, tally: PhoneProjectFocus.tally(board), stack: stack, at: at, colors: colors)
    }

    /// The record from a board already read once for Home (`PhoneProjectFocus.tally`), which reads it at every push.
    static func of(computer: Computer?, board: PhoneBoard, tally: PhoneProjectFocus.Tally, stack: [PhoneCard], at: Date,
                   colors: Colors?) -> PhoneGlance {
        let pills = tally.pills
        let projects = Dictionary(board.projects.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        let waiting = stack.filter { !$0.isPast && $0.value["ended"] == .null }
        let shown = waiting.prefix(cardLimit)
        // Only the shown cards' tasks are looked up, the first row of each id as the board lists it.
        var wanted = Set(shown.compactMap(\.taskID))
        var tasks: [String: (key: String, project: String)] = [:]
        for task in board.tasks where !wanted.isEmpty && wanted.remove(task.id) != nil {
            tasks[task.id] = (task.key, task.projectId)
            if wanted.isEmpty { break }
        }
        let cards = shown.map { card -> Card in
            let task = card.taskID.flatMap { tasks[$0] }
            return Card(id: card.id, task: card.taskID, key: task?.key, title: card.title, ask: ask(card),
                        project: task.flatMap { projects[$0.project] })
        }
        // Tasks written at the same moment keep the board's order, so the widget's rows hold still between writes.
        let rows = board.tasks
        func written(_ index: Int) -> Double { rows[index].updatedAt ?? rows[index].createdAt }
        let working = tally.workingNow
            .sorted { a, b in written(a) != written(b) ? written(a) > written(b) : a < b }
            .prefix(taskLimit).map { Task(id: rows[$0].id, key: rows[$0].key, title: rows[$0].title) }
        return PhoneGlance(computer: computer, at: at.timeIntervalSince1970, waiting: pills.waiting, working: pills.working,
                           open: waiting.count, cards: Array(cards), tasks: working, colors: colors)
    }

    /// What a card asks: a merge, a choice among its buttons, or nothing but to be read.
    static func ask(_ card: PhoneCard) -> Ask {
        if card.actions.contains(where: { $0["effect"]["kind"].text == "merge" }) { return .merge }
        return card.actions.isEmpty ? .note : .decision
    }
}
