import InfinitaryKit
import SwiftUI

/// The Tasks tab's switch, Tasks and Your asks, pinned above the list so a long list never scrolls it away. A computer
/// without Your asks' read draws the list alone (docs/ios.md, "Your asks").
struct PhoneTasksSwitch: ViewModifier {
    let offered: Bool
    @Binding var asks: Bool

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            if offered {
                PhoneSegmentedControl(name: PhoneMessages.shellConversationShow(),
                                      choices: [PhoneMessages.phoneTabTasks(), PhoneMessages.nowPanelBoardViewAsks()],
                                      selected: asks ? 1 : 0) { asks = $0 == 1 }
                    .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space2)
                    .frame(maxWidth: PhoneColumn.width).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("tasks-show")
            }
            content
        }
    }
}

/// Your asks: each message of the captain's that started work, newest first, with its tasks under it, as the Mac's task
/// board lists them (`PhoneAskList`). Named views rather than properties of `PhoneTasks`, whose body is already deep
/// (docs/ios.md, "The main thread's stack").
struct PhoneAskRows: View {
    /// Nothing until the computer's answer and the board's closed rows are both read.
    let list: PhoneAskList?
    let narrowed: Bool
    let titleLines: (PhoneTask) -> Int
    let toggle: (String) -> Void
    let open: (PhoneTask) -> Void

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            if let list {
                if list.isEmpty {
                    Text(narrowed ? PhoneMessages.phoneTasksNoMatch() : PhoneMessages.nowPanelBoardEmptyAsks())
                        .foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("asks-empty")
                }
                ForEach(list.rows) { row in
                    PhoneAskRow(row: row, last: row.id == list.rows.last?.id, titleLines: titleLines, toggle: toggle, open: open)
                }
            }
        }.accessibilityElement(children: .contain).accessibilityIdentifier("asks-list")
    }
}

private struct PhoneAskRow: View {
    let row: PhoneAskList.Row
    let last: Bool
    let titleLines: (PhoneTask) -> Int
    let toggle: (String) -> Void
    let open: (PhoneTask) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                    Text(PhoneMessages.nowPanelBoardAskedAt(when: PhoneFormats.since(Date(timeIntervalSince1970: row.at / 1000))))
                        .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    Spacer(minLength: PhoneTheme.space2)
                    Text(PhoneMessages.nowPanelBoardAskDone(done: row.done.formatted(.number.locale(PhoneFormats.locale)),
                                                            total: row.total.formatted(.number.locale(PhoneFormats.locale))))
                        .font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                }
                Text(row.words).font(PhoneFont.body).foregroundStyle(PhoneTheme.text).lineLimit(3)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("ask-\(row.id)")
                .padding(.bottom, 4)
            ForEach(row.own) { PhoneAskTask(line: $0, titleLines: titleLines, open: open) }
            if let fold = row.fold { PhoneAskFold(id: row.id, fold: fold, toggle: toggle) }
            ForEach(row.folded) { PhoneAskTask(line: $0, titleLines: titleLines, open: open) }
        }
        .padding(.top, PhoneTheme.space3).padding(.bottom, PhoneTheme.space2)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(PhoneTheme.line).frame(height: 1) } }
    }
}

private struct PhoneAskTask: View {
    let line: PhoneAskList.TaskLine
    let titleLines: (PhoneTask) -> Int
    let open: (PhoneTask) -> Void

    var body: some View {
        let task = line.task
        let said = PhoneWords.row(key: task.key, title: task.shortTitle ?? task.title)
        let priority = PhoneTaskList.priority(task)
        Button { open(task) } label: {
            HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space3) {
                PhoneTaskMark(status: line.status).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                    .frame(width: 12)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                        if let priority {
                            PhoneTaskPriorityMark(level: priority).accessibilityHidden(true)
                                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                        }
                        (Text(said[0]).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                            + Text(said[1]).font(PhoneFont.body)
                            .foregroundStyle(task.group == .waiting ? PhoneTheme.text : PhoneTheme.secondary))
                            .lineLimit(titleLines(task))
                    }
                    Text(line.note).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.padding(.vertical, PhoneTheme.space2).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier("ask-task-\(task.id)")
            .accessibilityLabel([task.key, task.title, line.note, priority?.word].compactMap(\.self).joined(separator: ", "))
    }
}

/// An ask's done work, folded into one line a tap opens and closes; closed, it names what it holds.
private struct PhoneAskFold: View {
    let id: String
    let fold: PhoneAskList.Fold
    let toggle: (String) -> Void

    var body: some View {
        Button { toggle(id) } label: {
            HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                Text(PhoneMessages.nowPanelBoardAskFold(count: fold.count)).font(PhoneFont.mono)
                    .foregroundStyle(PhoneTheme.secondary).fixedSize()
                if !fold.open { Text(fold.keys).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted).lineLimit(1) }
                Spacer(minLength: PhoneTheme.space2)
                Image(systemName: fold.open ? "chevron.down" : "chevron.forward")
                    .font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary).accessibilityHidden(true)
            }.padding(.leading, 12 + PhoneTheme.space3).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier("ask-fold-\(id)")
            .accessibilityLabel(PhoneMessages.nowPanelBoardAskFold(count: fold.count))
            .accessibilityValue(fold.open ? PhoneMessages.phoneTasksGroupExpanded() : PhoneMessages.phoneTasksGroupCollapsed())
    }
}
