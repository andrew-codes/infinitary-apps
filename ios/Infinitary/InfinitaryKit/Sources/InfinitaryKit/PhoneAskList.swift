import Foundation

/// Your asks as the computer reads it (`taskAsksSchema`, src/shared/taskAsks.ts; docs/task-board.md, "Your asks"): each
/// followed message of the captain's whose own work holds a task the board lists, newest first.
public struct PhoneTaskAsks: Decodable, Sendable {
    public struct Ask: Decodable, Sendable {
        public let id: String
        public let at: Double
        /// Its words, which the computer cuts at a length and marks `cut`.
        public let words: String
        public let cut: Bool?
        public let taskIds: [String]
    }
    /// Where a merged task stands in a release: `build` where the project holds the app the computer runs, `tag` elsewhere.
    public struct Release: Decodable, Sendable {
        public let kind: String
        public let holds: Bool?
        public let version: String?
        public let lacking: [String]?
        public let tag: String?

        /// Whether the change is not in the captain's app yet (the Mac's `awaitingEffect`).
        var awaited: Bool { kind == "build" && holds == false }

        /// The Mac's `releaseWordsOf`; a kind only a newer computer knows says nothing.
        var words: String {
            switch kind {
            case "tag": return tag.map { PhoneMessages.nowPanelBoardReleaseTag(tag: $0) } ?? PhoneMessages.nowPanelBoardReleaseNone()
            case "build":
                if awaited { return PhoneMessages.nowPanelBoardReleaseNotInApp(version: version ?? "") }
                let names = lacking ?? []
                return names.isEmpty ? PhoneMessages.nowPanelBoardReleaseInApp()
                    : PhoneMessages.nowPanelBoardReleaseNotOn(names: names.joined(separator: ", "))
            default: return ""
            }
        }
    }
    public let seq: Double
    public let asks: [Ask]
    /// The rows of kept work the board no longer lists.
    public let tasks: [PhoneTask]
    public let releases: [String: Release]
}

/// The Tasks tab's Your asks, the Mac board's own rows (`boardAsksOf`, src/panels/now/boardAsks.ts): open work keeps a
/// line of its own, done work folds into one line, and a merged task not yet in the captain's app keeps its line.
/// `PhoneAskListTests` replays the Mac's own reading of the same rows.
public struct PhoneAskList: Sendable {
    public struct TaskLine: Identifiable, Sendable {
        /// The line's handle: its ask's id and its task's, since one task may sit under two asks.
        public let id: String
        public let task: PhoneTask
        public let status: PhoneTaskFacts.Status
        /// Under the title: the task's state, what it waits for and where that stops, then its release.
        public let note: String
        /// A done task the open fold shows.
        public let folded: Bool
    }
    public struct Fold: Sendable {
        public let count: Int
        public let open: Bool
        /// What the closed fold names: the one task's key and title, or every key.
        public let keys: String
    }
    public struct Row: Identifiable, Sendable {
        public let id: String
        public let at: Double
        public let words: String
        public let done: Int
        public let total: Int
        public let own: [TaskLine]
        public let fold: Fold?
        /// The fold's tasks while it is open, the newest closed first.
        public let folded: [TaskLine]
    }

    public let rows: [Row]
    public var isEmpty: Bool { rows.isEmpty }

    /// `tag` is the pressed tag as the Tasks list holds it (`PhoneTaskList.tag`), and `open` the asks whose fold is open.
    public init(read: PhoneTaskAsks, board: PhoneBoard, query: String = "", tag: String? = nil, project focus: String? = nil,
                open: Set<String> = [], now: Double = Date().timeIntervalSince1970 * 1000) {
        let wanted = Set(read.asks.flatMap(\.taskIds))
        var byID: [String: PhoneTask] = [:]
        for task in read.tasks { byID[task.id] = task }
        for task in board.tasks where wanted.contains(task.id) { byID[task.id] = task }
        let words = PhoneTaskList.fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        func says(_ text: String) -> Bool { PhoneTaskList.fold(text).contains(words) }
        func passes(_ task: PhoneTask) -> Bool {
            (focus == nil || task.projectId == focus) && PhoneTaskList.carries(task, tag)
        }
        func line(_ ask: PhoneTaskAsks.Ask, _ task: PhoneTask, folded: Bool) -> TaskLine {
            let status = PhoneTaskFacts.status(task, now: now, namesWaitEnd: true)
            let note = [status.label, read.releases[task.id]?.words ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
            return TaskLine(id: "\(ask.id):\(task.id)", task: task, status: status, note: note, folded: folded)
        }
        let newestFirst = read.asks.enumerated().sorted { a, b in
            a.element.at != b.element.at ? a.element.at > b.element.at : a.offset < b.offset
        }
        rows = newestFirst.compactMap { _, ask in
            let tasks = ask.taskIds.compactMap { byID[$0] }.filter { $0.status != "dropped" }
            let passing = tasks.filter(passes)
            if passing.isEmpty { return nil }
            if !words.isEmpty, !says(ask.words), !passing.contains(where: { says($0.title) || says($0.shortTitle ?? "") || says($0.key) }) { return nil }
            func folds(_ task: PhoneTask) -> Bool { task.group == .landed && read.releases[task.id]?.awaited != true }
            // What waits on the captain first, then work moving, queued and the backlog, each oldest first.
            func order(_ task: PhoneTask) -> Int {
                switch task.group {
                case .waiting: 0
                case .working: 1
                case .queued: 2
                case .backlog: 3
                case .landed, nil: 4
                }
            }
            let own = tasks.filter { !folds($0) }.enumerated().sorted { a, b in
                let (x, y) = (order(a.element), order(b.element))
                if x != y { return x < y }
                let (p, q) = (a.element.createdAt, b.element.createdAt)
                return p != q ? p < q : a.offset < b.offset
            }.map(\.element)
            let finished = tasks.filter(folds).enumerated().sorted { a, b in
                let (p, q) = (a.element.closedAt ?? 0, b.element.closedAt ?? 0)
                return p != q ? p > q : a.offset < b.offset
            }.map(\.element)
            let opened = open.contains(ask.id)
            let keys = finished.count == 1 ? "\(finished[0].key) \(finished[0].title)" : finished.map(\.key).joined(separator: ", ")
            return Row(id: ask.id, at: ask.at, words: ask.cut == true ? "\(ask.words)…" : ask.words,
                       done: tasks.count(where: { $0.status == "done" }), total: tasks.count,
                       own: own.map { line(ask, $0, folded: false) },
                       fold: finished.isEmpty ? nil : Fold(count: finished.count, open: opened, keys: keys),
                       folded: opened ? finished.map { line(ask, $0, folded: true) } : [])
        }
    }
}
