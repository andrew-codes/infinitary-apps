import Foundation
import Testing
@testable import InfinitaryKit

/// The TestFlight app "gets the phone hot really quickly" with no animation on screen: every update from the computer woke
/// every panel page nobody saw. A page out of sight is handed nothing then, and once it shows it has missed nothing
/// (docs/ios.md, "Panels"). Android's `PhonePanelHoldTest` runs the same cases.
struct PhonePanelHoldTests {
    private enum Event: CaseIterable { case hide, decide, say, fold, show, push, reload, lose, reach, turn }

    /// A panel's page and the computer it follows, each change there counted, driven as the panels model drives a page.
    private struct Phone {
        let acts: Bool
        var hold = PhonePanelHold()
        var sight = PhonePanelStops.Sight.inView
        var said = false
        var inReach = true
        var computer = 0
        var page = 0
        /// The computer came back in reach and no turn or change of sight has come since.
        var owed = false
        var wrong: String?

        var hears: Bool { PhonePanelHold.hears(sight, said: said) }
        var takesTurns: Bool { PhonePanelHold.takesTurns(sight, actsOutOfSight: acts) }

        mutating func catchUp() {
            owed = false
            switch hold.take(hears: hears, takesTurns: takesTurns, inReach: inReach) {
            case .nothing: break
            case .reread:
                if !inReach { wrong = "read again out of reach" }
                page = computer
            case .pushes(let pushes): pushes.forEach { hear($0) }
            }
        }

        mutating func hear(_ push: PhonePanelPush) {
            guard case .number(let change) = push.payload else { return }
            if Int(change) == page + 1 { page += 1 } else if !owed { wrong = "heard change \(Int(change)) after \(page)" }
        }

        /// Whether the event could happen; false leaves the phone as it was.
        mutating func take(_ event: Event) -> Bool {
            let before = page
            switch event {
            case .hide, .decide, .fold, .show:
                let next: PhonePanelStops.Sight = switch event { case .hide: .hidden; case .decide: .deciding; case .fold: .header; default: .inView }
                guard next != sight, acts || next != .deciding else { return false }
                sight = next
                catchUp()
            case .say:
                guard acts, !said, sight != .hidden else { return false }
                said = true
            case .push:
                guard inReach else { return false }
                computer += 1
                let push = PhonePanelPush(channel: "inf:tasks:delta", payload: .number(Double(computer)))
                if hears { hear(push) } else { hold.miss([push], keep: takesTurns) }
            case .reload:
                guard inReach else { return false }
                computer += 1
                hold.missReload()
                if hears { catchUp() }
            case .lose, .reach:
                guard inReach != (event == .reach) else { return false }
                inReach = event == .reach
                owed = inReach
            case .turn: if hears || PhonePanelHold.handsOver(turn: acts ? 4 : 1, keepsItselfOff: false, in: sight) { catchUp() }
            }
            // Seen, or running for its own code to say whether it shows: every other page is one nobody sees.
            let live = sight == .inView || sight == .deciding && !said
            if live, inReach, !owed, page != computer { wrong = "shows \(page) of \(computer) changes" }
            // A folded panel's header shows what its page says, so its page takes each turn, as one that acts takes a minute's.
            let waitedFor = acts || sight == .header
            if waitedFor, event == .turn, inReach, page != computer { wrong = "out of sight past its turn with \(page) of \(computer) changes" }
            if !live, !waitedFor, page != before { wrong = "woken out of sight" }
            if !live, event == .push, page != before { wrong = "woken out of sight by an update" }
            return true
        }
    }

    @Test(arguments: [false, true]) func aPanelThatShowsHasMissedNothingInAnyOrderOfUpToSevenEvents(acts: Bool) {
        var orders = 0
        var wrong: [String] = []
        func go(_ phone: Phone, _ past: [Event]) {
            guard past.count < 7, wrong.count < 5 else { return }
            for event in Event.allCases {
                var next = phone
                guard next.take(event) else { continue }
                orders += 1
                if let why = next.wrong { wrong.append("\(past + [event]): \(why)"); continue }
                go(next, past + [event])
            }
        }
        go(Phone(acts: acts), [])
        #expect(wrong.isEmpty, "\(wrong.joined(separator: "\n"))")
        #expect(orders > 20_000, "The walk stopped short, after \(orders) orders")
    }

    /// What a panel's page holds once it heard some pushes: the board, which a change moves only from the change before
    /// it, the newest of each other list, each event and thread line in order, and the store keys it was told of.
    private struct Page: Equatable {
        var board = 0
        var newest: [String: PhoneJSON] = [:]
        var lines: [PhoneJSON] = []
        var told: Set<String> = []

        mutating func hear(_ push: PhonePanelPush) {
            switch push.channel {
            case "inf:tasks": board = Int(push.payload.numeric ?? 0)
            case "inf:tasks:delta":
                let change = Int(push.payload.numeric ?? 0)
                board = change == board + 1 ? change : -1
            case "inf:event", "inf:cards:thread": lines.append(push.payload)
            case "inf:plugins:db": told.insert("\(push.payload["key"].text ?? "") \(push.payload["draft"].flag)")
            default: newest[push.channel] = push.payload
            }
        }
    }

    /// The captain's "it freezes the entire UI for a split second" (INF-20378): a panel out of sight is handed only what
    /// it has a use for, and ends with what it would hold had it heard every update as it came.
    @Test func aPanelHandedWhatItMissedHoldsWhatEveryUpdateWouldHaveLeftInAnyOrderOfUpToSix() {
        let kinds = 7
        var orders = 0
        var wrong: [String] = []
        func go(_ hold: PhonePanelHold, _ heard: Page, _ computer: Int, _ past: [PhonePanelPush]) {
            guard past.count < 6, wrong.count < 5 else { return }
            for kind in 0..<kinds {
                let count = Double(past.count + 1)
                var board = computer
                let push: PhonePanelPush
                switch kind {
                case 0: board += 1; push = PhonePanelPush(channel: "inf:tasks", payload: .number(Double(board)))
                case 1: board += 1; push = PhonePanelPush(channel: "inf:tasks:delta", payload: .number(Double(board)))
                case 2: push = PhonePanelPush(channel: "inf:cards", payload: .array([.number(count)]))
                case 3: push = PhonePanelPush(channel: "inf:event", payload: .number(count))
                case 4: push = PhonePanelPush(channel: "inf:shell:preferences", payload: .number(count))
                case 5: push = PhonePanelPush(channel: "inf:plugins:db", payload: .object(["extensionId": .string("tally"), "key": .string("now")]))
                default: push = PhonePanelPush(channel: "inf:plugins:db", payload: .object(["extensionId": .string("tally"), "key": .string("now"), "draft": .bool(true)]))
                }
                var next = hold
                next.miss([push], keep: true)
                var every = heard
                every.hear(push)
                orders += 1
                var ending = next
                var page = Page()
                if case .pushes(let handed) = ending.take(hears: false, takesTurns: true, inReach: true) { handed.forEach { page.hear($0) } }
                if page != every { wrong.append("\((past + [push]).map(\.channel)): holds \(page), not \(every)") }
                go(next, every, board, past + [push])
            }
        }
        go(PhonePanelHold(), Page(), 0, [])
        #expect(wrong.isEmpty, "\(wrong.joined(separator: "\n"))")
        #expect(orders == 137_256)
    }

    private func panel(_ id: String, reads: [String], sql: [String] = []) throws -> PhonePanel {
        let entry: [String: Any] = [
            "id": id, "source": "personal", "by": NSNull(), "title": id, "placement": ["x": "left", "y": "top"], "order": 0,
            "size": "content", "present": true, "ownPresence": true, "moves": false, "running": false, "reads": reads, "sql": sql,
            "panel": NSNull(), "frame": ["version": "0123456789abcdef"], "cardViews": [], "cards": [:], "header": [], "commands": [],
            "server": NSNull(), "error": NSNull(),
        ]
        return try #require(PhonePanelList.decode(.object(["extensions": .array([try PhoneJSON.read(entry)])])).first)
    }

    /// A minute of a working crew's updates, as many of each as the captain's computer sends (INF-20377), and how many
    /// of each one panel out of sight is handed in its turn.
    @Test(arguments: [
        ("automation", ["automation.list", "automation.kept"], [String](), ["inf:event": 30, "inf:plugins:db": 1]),
        ("board", ["tasks.board"], [], ["inf:cards": 1, "inf:tasks": 1, "inf:tasks:delta": 49, "inf:plugins:db": 1]),
        ("tally", [], ["tasks"], ["inf:event": 30, "inf:quota": 1, "inf:plugins:db": 1]),
        ("machines", ["computers.resources"], [], ["inf:computers:resources": 1, "inf:plugins:db": 1]),
        ("notes", [], [], ["inf:plugins:db": 1]),
    ]) func onePanelsTurnHandsItOnlyWhatItsOwnReadsAndStoreHear(id: String, reads: [String], sql: [String], turn: [String: Int]) throws {
        let panel = try panel(id, reads: reads, sql: sql)
        var minute: [PhonePanelPush] = []
        for n in 0..<70 {
            minute.append(PhonePanelPush(channel: "inf:tasks:delta", payload: .number(Double(n))))
            if n == 20 { minute.append(PhonePanelPush(channel: "inf:tasks", payload: .string("whole board"))) }
            if n < 30 { minute.append(PhonePanelPush(channel: "inf:event", payload: .number(Double(n)))) }
            if n < 5 { minute.append(PhonePanelPush(channel: "inf:cards", payload: .array([.string("list \(n + 1)")]))) }
            if n < 6 { minute.append(PhonePanelPush(channel: "inf:computers:resources", payload: .number(Double(n)))) }
            if n < 2 {
                minute.append(PhonePanelPush(channel: "inf:quota", payload: .number(Double(n))))
                for owner in [id, "another"] {
                    minute.append(PhonePanelPush(channel: "inf:plugins:db", payload: .object(["extensionId": .string(owner), "key": .string("now")])))
                }
            }
        }
        var hold = PhonePanelHold()
        for push in minute where panel.hears(push) { hold.miss([push], keep: true) }
        guard case .pushes(let handed) = hold.take(hears: false, takesTurns: true, inReach: true) else { Issue.record("Nothing was handed over"); return }
        #expect(Dictionary(grouping: handed, by: \.channel).mapValues(\.count) == turn)
        #expect(handed.filter { $0.channel == "inf:cards" }.allSatisfy { $0.payload == .array([.string("list 5")]) })
    }

    /// A page is handed its pushes in the order they came, however long each takes to write, and none once it closed.
    @Test @MainActor func aPageHearsItsPushesInOrderAndNothingOnceItClosed() async throws {
        var heard: [String] = []
        let handover = PhonePanelHandover { heard.append($0) }
        let long = PhoneJSON.array((0..<20_000).map { .string("sounding \($0)") })
        await withCheckedContinuation { done in
            handover.pushes([PhonePanelPush(channel: "inf:cards", payload: long)])
            handover.then { heard.append("read again") }
            handover.pushes([PhonePanelPush(channel: "inf:event", payload: .number(1)), PhonePanelPush(channel: "inf:event", payload: .string("a \"b\""))])
            handover.then { done.resume() }
        }
        #expect(heard.count == 3)
        let first = try JSONDecoder().decode(PhoneJSON.self, from: Data(heard[0].utf8))
        #expect(first == .array([.object(["channel": .string("inf:cards"), "payload": long])]))
        #expect(heard[1] == "read again")
        let last = try JSONDecoder().decode(PhoneJSON.self, from: Data(heard[2].utf8))
        #expect(last.list.map { $0["payload"] } == [.number(1), .string("a \"b\"")])

        heard = []
        await withCheckedContinuation { done in
            handover.pushes([PhonePanelPush(channel: "inf:cards", payload: long)])
            handover.clear()
            handover.pushes([PhonePanelPush(channel: "inf:event", payload: .number(2))])
            handover.then { done.resume() }
        }
        #expect(heard.count == 1)
        #expect(heard.first?.contains("inf:event") == true)
    }
}
