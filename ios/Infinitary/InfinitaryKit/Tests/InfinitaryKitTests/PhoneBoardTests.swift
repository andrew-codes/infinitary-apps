import Foundation
import Testing
@testable import InfinitaryKit

/// INF-1517, the captain's picks: Home loses its Minimized menu, so a card put aside on the Mac is reached from the
/// phone's Tasks, placed by the Mac's own rule (`presentTask` and `presentBoard`, src/shared/taskWaiting.ts).
struct PhoneBoardTests {
    private func task(_ id: String, key: String, title: String, status: String, activity: String? = nil) -> [String: Any] {
        var row: [String: Any] = [
            "id": id, "key": key, "projectId": "proj-harbour", "parentId": NSNull(), "kind": "work", "title": title,
            "status": status, "createdAt": 1_793_000_000_000, "startPolicy": "when-ready", "blockedBy": [],
            "waitingCardId": NSNull(),
        ]
        if let activity { row["activity"] = activity }
        return row
    }

    private func board(_ tasks: [[String: Any]]) throws -> PhoneBoard {
        let json: [String: Any] = ["seq": 41, "tasks": tasks, "projects": [["id": "proj-harbour", "name": "Harbour"]]]
        return try JSONDecoder().decode(PhoneBoard.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func card(_ id: String, title: String, task: String?, minimized: Bool, awaiting: String? = nil) throws -> PhoneCard {
        var value: [String: PhoneJSON] = [
            "id": .string(id), "title": .string(title), "author": .string(task == nil ? "firstmate" : "crewmate"),
            "body": .string("<p>\(title).</p>"), "actions": .array([]),
        ]
        if let task { value["taskId"] = .string(task) }
        if minimized { value["minimized"] = .bool(true) }
        if let awaiting { value["awaiting"] = .string(awaiting) }
        return try PhoneCard(.object(value))
    }

    @Test func aCardPutAsideListsItsTaskUnderWaitingOnYou() throws {
        let raw = try board([
            task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "active", activity: "idle"),
            task("t-buoys", key: "INF-13", title: "Count the buoys", status: "open"),
        ])
        let cards = [try card("c-chart", title: "The chart is ready", task: "t-chart", minimized: true)]
        let shown = raw.presenting(cards)
        #expect(raw.groups["t-chart"] == .working)
        #expect(shown.groups["t-chart"] == .waiting)
        #expect(shown.groups["t-buoys"] == .queued)
        #expect(shown.tasklessMinimized(cards).isEmpty)
        #expect(PhoneBoard.minimized(of: try #require(shown.tasks.first), in: cards).map(\.id) == ["c-chart"])
    }

    /// INF-17075: a step whose card waits on other work or a tag, and a merge card whose Merge waits on its crewmate's
    /// newer card, ask the captain nothing yet, so neither lists under Waiting on you.
    @Test func aStepHeldOnOtherWorkListsUnderQueuedAndOneThatAsksUnderWaitingOnYou() throws {
        var rows: [[String: Any]] = []
        for step in ["blocked", "ready", "deferred"] {
            var row = task("t-\(step)", key: "INF-3\(rows.count)", title: "Set the harbour scheduler", status: "open")
            row["requiredAction"] = ["cardId": "c-\(step)", "state": step]
            rows.append(row)
        }
        let groups = try board(rows).groups
        #expect(groups["t-blocked"] == .queued)
        #expect(groups["t-ready"] == .waiting)
        #expect(groups["t-deferred"] == .waiting)
    }

    @Test func aHeldMergeCardPutAsideLeavesItsTaskOffWaitingOnYou() throws {
        let raw = try board([task("t-jobs", key: "INF-14", title: "Keep the harbour jobs", status: "active", activity: "idle")])
        let held = try PhoneCard(.object([
            "id": .string("c-jobs-merge"), "title": .string("Keep the harbour jobs"), "author": .string("crewmate"),
            "taskId": .string("t-jobs"), "minimized": .bool(true),
            "body": .string(#"<p class="inf-panel" data-inf-merge-held="[]"><strong>A newer version was pushed after this card went up. Merge returns when this card shows the newer version.</strong></p><p>Kept jobs stay listed where they run.</p>"#),
            "actions": .array([.object(["id": .string("discard"), "label": .string("Discard")])]),
        ]))
        #expect(raw.presenting([held]).groups["t-jobs"] == .working)
        let ready = try card("c-jobs-merge", title: "Keep the harbour jobs", task: "t-jobs", minimized: true)
        #expect(raw.presenting([ready]).groups["t-jobs"] == .waiting)
    }

    /// The captain's approved plan from INF-18780, after INF-18779's report, "consistently crash when i switch to the
    /// tasks tab": Tasks searched every card put aside once for each task, long enough for iOS to end the app, and every
    /// phone check had only small homes. Each list a main screen works out runs on a record of the size that froze.
    /// The limit counts this thread's own processor time, which a busy host does not stretch.
    @MainActor @Test func aRecordOfRealSizeWorksOutEveryMainScreensList() throws {
        let raw = try largeBoard()
        let cards = try largeCards()
        let aside = cards.filter(\.minimized)
        let stack = cards.filter { !$0.minimized }
        func within<T>(_ list: String, _ work: () throws -> T) rethrows -> T {
            let started = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
            let result = try work()
            let spent = Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - started) / 1e9
            #expect(spent < 1, "\(list) spent \(spent) s of processor time")
            return result
        }

        // First, as the app words a pushed card before any screen reads it.
        within("Each card's words") { for card in cards { card.wordAhead() } }

        let tasks = within("The Tasks list") { PhoneTaskList(board: raw, cards: cards) }
        let waiting = try #require(tasks.parts.first { $0.section == .group(.waiting) })
        #expect(waiting.rows.filter { $0.task.minimizedCardId != nil }.count == 11)
        #expect(aside.map(\.worded.heldSearches) == Array(repeating: 1, count: 11))

        let home = PhoneHomeReadings()
        within("Home's stack and project filter") {
            home.settle(board: raw, open: stack, cards: cards, saved: "proj-lighthouse",
                        letThrough: PhoneProjectFocus.LetThrough())
        }
        #expect(home.projectFocus == "proj-lighthouse")
        #expect(home.heldBack == Set(stack.enumerated().filter { $0.offset % 2 == 0 }.map(\.element.id)))

        let widget = within("The widget's record") {
            PhoneGlance.of(computer: PhoneGlance.Computer(pin: "pin", name: "Harbour computer"), board: raw,
                           stack: stack, at: Date(timeIntervalSince1970: 1_793_000_000), colors: nil)
        }
        #expect(widget.cards.map(\.id) == stack.prefix(4).map(\.id))

        let delta = try largeUpdate()
        let next = try #require(within("One task update folded into the board") { raw.applying(delta) })
        #expect(next.tasks.count == 1_715)
        #expect(next.tasks.first { $0.id == "t-1000" }?.title == "Sound the southern entrance")
    }

    /// 1,715 tasks of two projects, most of them done, as a long record holds them.
    private func largeBoard() throws -> PhoneBoard {
        let start = 1_793_000_000_000
        let rows: [[String: Any]] = (0..<1_715).map { n in
            let lighthouse = n % 2 == 1
            var row = task("t-\(n)", key: "\(lighthouse ? "LGT" : "HBR")-\(n)", title: "Chart sounding \(n)",
                           status: n % 100 == 0 ? "open" : n % 10 < 7 ? "done" : n % 10 < 9 ? "open" : "active",
                           activity: n % 20 == 9 ? "running" : nil)
            row["projectId"] = lighthouse ? "proj-lighthouse" : "proj-harbour"
            row["createdAt"] = start + n
            if row["status"] as? String == "done" { row["closedAt"] = start + n }
            return row
        }
        let projects = [("proj-harbour", "HBR", "Harbour"), ("proj-lighthouse", "LGT", "Lighthouse")].map { id, key, name in
            ["id": id, "key": key, "name": name, "repo": ["name": name, "kind": "git"]] as [String: Any]
        }
        let json: [String: Any] = ["seq": 41, "at": start + 1_715, "tasks": rows, "projects": projects]
        return try JSONDecoder().decode(PhoneBoard.self, from: JSONSerialization.data(withJSONObject: json))
    }

    /// 25 open cards: 11 long ones put aside, 448,800 characters between them, and 14 short ones on Home's stack, their
    /// projects taking turns.
    private func largeCards() throws -> [PhoneCard] {
        let line = "<p>The northern entrance was sounded at low water and the chart shows each depth beside its buoy.</p>"
        let long = String(repeating: line, count: 40_800 / line.count)
        let aside = (0..<11).map { n in ("c-\(n)", n * 100, true, long) }
        let open = (0..<14).map { n in ("c-\(n + 11)", 1_200 + n, false, line) }
        return try (aside + open).map { id, at, minimized, body in
            var value: [String: PhoneJSON] = [
                "id": .string(id), "title": .string("Sounding \(at) is ready"), "author": .string("crewmate"),
                "taskId": .string("t-\(at)"), "body": .string(body),
                "actions": .array([.object(["id": .string("ok"), "label": .string("Got it")])]),
                "createdAt": .number(1_793_000_000_000 + Double(at)),
            ]
            if minimized { value["minimized"] = .bool(true) }
            return try PhoneCard(.object(value))
        }
    }

    private func largeUpdate() throws -> PhoneBoardDelta {
        var row = task("t-1000", key: "HBR-1000", title: "Sound the southern entrance", status: "open")
        row["createdAt"] = 1_793_000_001_000
        let json: [String: Any] = [
            "baseSeq": 41, "seq": 42, "upserts": [row], "removed": [], "projects": [],
            "links": ["added": [], "removed": []],
        ]
        return try JSONDecoder().decode(PhoneBoardDelta.self, from: JSONSerialization.data(withJSONObject: json))
    }

    /// INF-1293's mask: while the author still works, putting its card aside does not give the captain the turn.
    @Test func aWorkingAuthorKeepsItsTaskUnderWorking() throws {
        let raw = try board([task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "active", activity: "running")])
        let cards = [try card("c-chart", title: "The chart is ready", task: "t-chart", minimized: true)]
        let shown = raw.presenting(cards)
        #expect(shown.groups["t-chart"] == .working)
        // Its row still brings the card back, as the Mac's Working row does.
        #expect(PhoneBoard.minimized(of: try #require(shown.tasks.first), in: cards).map(\.id) == ["c-chart"])
    }

    @Test func aCardWithNoTaskGetsItsOwnRowAndAShownCardNone() throws {
        let raw = try board([])
        let cards = [
            try card("c-note", title: "Your phone is reading your Mac", task: nil, minimized: true),
            try card("c-open", title: "Keep the harbour note", task: nil, minimized: false),
        ]
        #expect(raw.presenting(cards).tasklessMinimized(cards).map(\.title) == ["Your phone is reading your Mac"])
    }

    // INF-3588, the captain's report on INF-3586: a task's row should show its latest available card, and open the task
    // only when no card is up. The row follows the Mac's `openTask` order (src/renderer/src/plugins/point/openTask.ts).
    private func row(_ id: String, kind: String = "work", status: String, waiting: String? = nil, step: String? = nil,
                     away: String? = nil) throws -> PhoneTask {
        var row = task(id, key: "INF-21", title: "Explain the harbour launch window", status: status, activity: "idle")
        row["kind"] = kind
        if let waiting { row["waitingCardId"] = waiting }
        if let away { row["awayCardId"] = away }
        if let step { row["requiredAction"] = ["state": step] }
        return try #require(try board([row]).tasks.first)
    }

    private func shown(_ id: String, task: String, at: Double, actions: Bool = false, by author: String = "crewmate",
                       extra: [String: PhoneJSON] = [:]) throws -> PhoneCard {
        var value: [String: PhoneJSON] = [
            "id": .string(id), "title": .string(id), "author": .string(author), "taskId": .string(task),
            "body": .string("<p>The harbour launch window opens at the morning tide.</p>"), "status": .string("ready"),
            "createdAt": .number(at),
            "actions": .array(actions ? [.object(["id": .string("merge"), "label": .string("Merge"), "default": .bool(true)])] : []),
        ]
        if author == "firstmate" { value["meta"] = .string("firstmate"); value["taskId"] = nil }
        value.merge(extra) { _, new in new }
        return try PhoneCard(.object(value))
    }

    @Test func aRowShowsItsNewestCardOnTheStackWhenNoDecisionWaits() throws {
        let task = try row("t-harbour", status: "active")
        let cards = [
            try shown("c-plan", task: "t-harbour", at: 1_793_000_001_000),
            try shown("c-answer", task: "t-harbour", at: 1_793_000_002_000),
            try shown("c-ended", task: "t-harbour", at: 1_793_000_003_000,
                      extra: ["ended": .object(["at": .number(1_793_000_003_500), "line": .string("Merged")])]),
            try shown("c-writing", task: "t-harbour", at: 1_793_000_004_000, extra: ["status": .string("streaming")]),
            try shown("c-answering", task: "t-harbour", at: 1_793_000_005_000, extra: ["awaiting": .string("answer")]),
            try shown("c-other", task: "t-mast", at: 1_793_000_006_000),
        ]
        #expect(PhoneBoard.opening(task, in: cards, canChange: true) == .card("c-answer"))
        // A card the captain replied under stays on the stack while its author answers, and shows as the newest.
        let replied = try shown("c-replied", task: "t-harbour", at: 1_793_000_007_000,
                                extra: ["awaiting": .string("answer"), "sentBackAt": .number(1_793_000_007_500)])
        #expect(PhoneBoard.opening(task, in: cards + [replied], canChange: true) == .card("c-replied"))
        #expect(PhoneBoard.opening(task, in: Array(cards[2...]), canChange: true) == .record)
    }

    @Test func aRowShowsTheDecisionItWaitsOnBeforeANewerCard() throws {
        let task = try row("t-harbour", status: "open", waiting: "c-merge", step: "ready")
        let cards = [
            try shown("c-merge", task: "t-harbour", at: 1_793_000_001_000, actions: true),
            try shown("c-answer", task: "t-harbour", at: 1_793_000_002_000),
        ]
        #expect(PhoneBoard.opening(task, in: cards, canChange: true) == .card("c-merge"))
        #expect(PhoneBoard.opening(task, in: cards, canChange: false) == .card("c-merge"))
    }

    @Test func aRowShowsTheCardsItBringsBackAndOutOfReachOpensTheRecord() throws {
        let task = try row("t-harbour", status: "open", waiting: "c-merge")
        let cards = [
            try shown("c-merge", task: "t-harbour", at: 1_793_000_001_000, actions: true, extra: ["minimized": .bool(true)]),
            try shown("c-answer", task: "t-harbour", at: 1_793_000_002_000, extra: ["minimized": .bool(true)]),
        ]
        let back = Set(PhoneBoard.minimized(of: task, in: cards).map(\.id))
        #expect(back == ["c-merge", "c-answer"])
        #expect(PhoneBoard.opening(task, in: cards, back: back, canChange: true) == .card("c-merge"))
        // Out of reach, the phone brings nothing back, so nothing of the task is on the stack to show.
        #expect(PhoneBoard.opening(task, in: cards, canChange: false) == .record)
    }

    @Test func aStepPutOffShowsItsCardAgainOnlyWhenThePhoneCanChange() throws {
        let task = try row("t-harbour", status: "open", step: "deferred")
        let cards = [try shown("c-answer", task: "t-harbour", at: 1_793_000_002_000)]
        #expect(PhoneBoard.opening(task, in: cards, canChange: true) == .showCard)
        #expect(PhoneBoard.opening(task, in: cards, canChange: false) == .card("c-answer"))
        #expect(PhoneBoard.opening(try row("t-harbour", status: "open", step: "blocked"), in: [], canChange: true) == .record)
    }

    /// INF-16580, the captain's "dismiss the plan card and let it come back when critique is done"; its plan: opening the
    /// card early from its task on a phone shows it. Its row asks the computer's show-card move, which brings it forward.
    /// Only the card its task names comes forward: another task's card held for its close-out stays held, as on the Mac.
    @Test func aPlanAwayForItsCritiqueComesForwardFromItsRow() throws {
        var harbour = task("t-harbour", key: "INF-21", title: "Explain the harbour launch window", status: "active", activity: "idle")
        harbour["awayCardId"] = "c-plan"
        let chart = task("t-chart", key: "INF-22", title: "Chart the northern entrance", status: "active", activity: "running")
        let tasks = try board([harbour, chart])
        let task = try #require(tasks.tasks.first { $0.id == "t-harbour" })
        let cards = [
            try shown("c-plan", task: "t-harbour", at: 1_793_000_001_000, actions: true, extra: ["awaiting": .string("close-out")]),
            try shown("c-note", task: "t-harbour", at: 1_793_000_000_000),
            try shown("c-chart", task: "t-chart", at: 1_793_000_002_000, actions: true, extra: ["awaiting": .string("close-out")]),
        ]
        #expect(cards.filter { $0.comesForward(on: tasks) }.map(\.id) == ["c-plan"])
        #expect(PhoneBoard.opening(task, in: cards, canChange: true) == .showCard)
        // Out of reach, the move cannot run, so the row shows what is on the stack.
        #expect(PhoneBoard.opening(task, in: cards, canChange: false) == .card("c-note"))
    }

    /// The ask, an "advise" button "somewhat similar to critique": a finding card away for its advice comes forward early
    /// from the task it asks about, whose row is all that names it once the review closed and left the board.
    @Test func aFindingAwayForItsAdviceComesForwardFromTheTaskItAsksAbout() throws {
        var harbour = task("t-harbour", key: "INF-21", title: "Post the tide board", status: "active", activity: "idle")
        harbour["awayCardId"] = "c-finding"
        let tasks = try board([harbour])
        let cards = [
            try shown("c-finding", task: "t-review", at: 1_793_000_001_000, actions: true, extra: ["awaiting": .string("close-out")]),
            try shown("c-other", task: "t-review", at: 1_793_000_002_000, actions: true, extra: ["awaiting": .string("close-out")]),
        ]
        #expect(cards.filter { $0.comesForward(on: tasks) }.map(\.id) == ["c-finding"])
    }

    /// INF-2928 piece 1, the captain's pick, until INF-2941: a first mate question's card names no task, so its row opens
    /// the record, where Dismiss is.
    @Test func aFirstMateQuestionOpensItsRecord() throws {
        let task = try row("t-question", kind: "decision", status: "open", waiting: "harbour-review-day")
        let cards = [try shown("harbour-review-day", task: "t-question", at: 1_793_000_001_000, actions: true, by: "firstmate")]
        #expect(PhoneBoard.opening(task, in: cards, canChange: true) == .record)
    }

    // INF-1854: re-reading a whole 1,227-row board on every task change stalled the phone's scene each couple of
    // seconds. A delta folds onto the board held, as the Mac's applyTaskBoardDelta does; only a gap re-reads.
    private func delta(base: Int, seq: Int, upserts: [[String: Any]], removed: [String],
                       added: [[String: String]] = [], unlinked: [[String: String]] = []) throws -> PhoneBoardDelta {
        let json: [String: Any] = ["baseSeq": base, "seq": seq, "at": 1_793_000_100_000, "upserts": upserts, "removed": removed,
                                   "projects": [["id": "proj-harbour", "name": "Harbour"]], "links": ["added": added, "removed": unlinked]]
        return try JSONDecoder().decode(PhoneBoardDelta.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func aDeltaOnItsBaseGivesTheNextBoard() throws {
        var later = task("t-tide", key: "INF-14", title: "Read the tide table", status: "open")
        later["createdAt"] = 1_793_000_000_500
        let held = try board([
            task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "active", activity: "idle"),
            task("t-buoys", key: "INF-13", title: "Count the buoys", status: "open"),
        ])
        let next = try #require(held.applying(delta(
            base: 41, seq: 42,
            upserts: [later, task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "active", activity: "running")],
            removed: ["t-buoys"], added: [["fromId": "t-chart", "toId": "t-tide", "type": "blocks"]])))
        #expect(next.seq == 42)
        #expect(next.tasks.map(\.id) == ["t-chart", "t-tide"])
        #expect(next.tasks.first?.activity == "running")
        #expect(next.groups["t-chart"] == .working)
        #expect(next.links?.map(\.toId) == ["t-tide"])
        let unlinked = try #require(next.applying(delta(base: 42, seq: 43, upserts: [], removed: [],
                                                        unlinked: [["fromId": "t-chart", "toId": "t-tide", "type": "blocks"]])))
        #expect(unlinked.links?.isEmpty == true)
    }

    @Test func aDeltaPastAGapAsksForTheWholeBoardAndAnOldOneChangesNothing() throws {
        let held = try board([task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "open")])
        #expect(held.applying(try delta(base: 43, seq: 44, upserts: [], removed: ["t-chart"])) == nil)
        let stale = try #require(held.applying(delta(base: 40, seq: 41, upserts: [], removed: ["t-chart"])))
        #expect(stale.seq == 41 && stale.tasks.map(\.id) == ["t-chart"])
    }

    /// INF-2773: a reopen reads a run of deltas and folds them with one sort; the board is the one applying each in
    /// turn gives, through an upsert after a removal, a task removed after its upsert, a link added then taken away,
    /// an older delta passed over, and a later gap that asks for the whole board.
    @Test func aRunOfDeltasGivesTheBoardThatApplyingEachInTurnGives() throws {
        func at(_ row: [String: Any], _ createdAt: Double) -> [String: Any] { var row = row; row["createdAt"] = createdAt; return row }
        let held = try board([
            task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "active", activity: "idle"),
            at(task("t-buoys", key: "INF-13", title: "Count the buoys", status: "open"), 1_793_000_000_200),
        ])
        let run = [
            try delta(base: 40, seq: 41, upserts: [], removed: ["t-chart"]),
            try delta(base: 41, seq: 42, upserts: [at(task("t-tide", key: "INF-14", title: "Read the tide table", status: "queued"), 1_793_000_000_100)],
                      removed: ["t-buoys"], added: [["fromId": "t-chart", "toId": "t-tide", "type": "blocks"]]),
            try delta(base: 42, seq: 43, upserts: [at(task("t-buoys", key: "INF-13", title: "Count the buoys", status: "active", activity: "running"), 1_793_000_000_200)],
                      removed: [], added: [["fromId": "t-buoys", "toId": "t-tide", "type": "blocks"]]),
            try delta(base: 43, seq: 44, upserts: [at(task("t-mast", key: "INF-15", title: "Step the mast", status: "queued"), 1_793_000_000_100)],
                      removed: ["t-tide"], unlinked: [["fromId": "t-chart", "toId": "t-tide", "type": "blocks"]]),
            try delta(base: 44, seq: 45, upserts: [task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "done")], removed: []),
        ]
        let stepped = try run.reduce(held) { board, next in try #require(board.applying(next)) }
        let folded = try #require(held.applying(run: run))
        #expect(folded.seq == stepped.seq)
        #expect(folded.tasks.map(\.id) == stepped.tasks.map(\.id))
        #expect(folded.tasks.map(\.status) == stepped.tasks.map(\.status))
        #expect(folded.links?.map { "\($0.fromId) \($0.toId)" } == stepped.links?.map { "\($0.fromId) \($0.toId)" })
        #expect(folded.tasks.map(\.id) == ["t-chart", "t-mast", "t-buoys"])
        #expect(held.applying(run: run + [try delta(base: 47, seq: 48, upserts: [], removed: [])]) == nil)
        #expect(held.applying(run: [try delta(base: 39, seq: 40, upserts: [], removed: ["t-chart"])])?.tasks.count == 2)
    }

    /// INF-3764: a board read without its closed rows names the Done rows it left out; a delta that brings one or
    /// removes one takes it off that list, and Done counts the rows it left out until they are read.
    @Test func aBoardWithoutItsClosedRowsCountsTheDoneRowsItLeftOut() throws {
        var done = task("t-anchor", key: "INF-11", title: "Set the anchor", status: "done")
        done["closedAt"] = 1_793_000_000_400
        let json: [String: Any] = [
            "seq": 41, "tasks": [done, task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "open")],
            "projects": [["id": "proj-harbour", "name": "Harbour"]],
            "closedLeftOut": ["done": ["proj-harbour": ["t-a", "t-b"]]],
        ]
        let held = try JSONDecoder().decode(PhoneBoard.self, from: JSONSerialization.data(withJSONObject: json))
        #expect(held.leftOutDone == 2)
        let landed = try #require(PhoneTaskList(board: held, cards: []).parts.first { $0.section == .group(.landed) })
        #expect(landed.count == landed.rows.count + 2)
        let searched = PhoneTaskList(board: held, cards: [], query: "anchor").parts.first { $0.section == .group(.landed) }
        #expect(searched?.count == searched?.rows.count)

        var brought = task("t-a", key: "INF-9", title: "Sound the channel", status: "done")
        brought["closedAt"] = 1_793_000_000_300
        let next = try #require(held.applying(delta(base: 41, seq: 42, upserts: [brought], removed: [])))
        #expect(next.closedLeftOut?.done["proj-harbour"] == ["t-b"])
        let emptied = try #require(next.applying(run: [try delta(base: 42, seq: 43, upserts: [], removed: ["t-b"])]))
        #expect(emptied.leftOutDone == 0)
    }

    // INF-6620 piece 5: tags on the phone, as the Mac's Tasks panel and task record read them (docs/task-tags.md).
    private func tagged(_ tasks: [[String: Any]], projectTags: [String]) throws -> PhoneBoard {
        let tags = projectTags.map { ["id": "tag-\($0)", "name": $0] }
        let json: [String: Any] = ["seq": 41, "tasks": tasks, "projects": [["id": "proj-harbour", "name": "Harbour", "tags": tags]]]
        return try JSONDecoder().decode(PhoneBoard.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func carrying(_ row: [String: Any], _ names: [String]) -> [String: Any] {
        var row = row
        row["tags"] = names.map { ["id": "tag-\($0)", "name": $0] }
        return row
    }

    /// A card put aside with no task carries no tag: it counts under No tag and lists only under All tags or No tag.
    @Test func aCardPutAsideWithNoTaskListsOnlyUnderAllTagsOrNoTag() throws {
        let raw = try tagged([
            carrying(task("t-buoys", key: "INF-13", title: "Count the buoys", status: "open"), ["bug"]),
            task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "open"),
        ], projectTags: ["bug", "idea"])
        let cards = [try card("c-note", title: "Your phone is reading your Mac", task: nil, minimized: true)]
        func aside(_ tag: String?) -> [String] {
            PhoneTaskList(board: raw, cards: cards, tag: tag).parts.flatMap { $0.aside.map(\.title) }
        }
        let chips = PhoneTaskList(board: raw, cards: cards).tagChips
        #expect(chips.map(\.handle) == ["all", "tag-bug", "tag-idea", "none"])
        #expect(chips.map(\.count) == [nil, 1, 0, 2])
        #expect(aside(nil) == ["Your phone is reading your Mac"])
        #expect(aside(PhoneTaskList.noTag) == ["Your phone is reading your Mac"])
        #expect(aside("tag-bug") == [])
    }

    /// The record's Tags row: the carried names, No tags once the project has tags, and no row while it has none.
    @Test func theRecordsTagsRowNamesTheTagsOrNoTags() throws {
        let raw = try tagged([
            carrying(task("t-buoys", key: "INF-13", title: "Count the buoys", status: "open"), ["bug", "idea"]),
            task("t-chart", key: "INF-12", title: "Chart the northern entrance", status: "open"),
        ], projectTags: ["bug", "idea"])
        let buoys = try #require(raw.tasks.first { $0.id == "t-buoys" })
        let chart = try #require(raw.tasks.first { $0.id == "t-chart" })
        #expect(PhoneRecord.tagsFact(buoys, board: raw) == "bug, idea")
        #expect(PhoneRecord.tagsFact(chart, board: raw) == PhoneMessages.recordTagsNone())
        #expect(PhoneRecord.tagsFact(chart, board: try board([])) == nil)
    }
}
