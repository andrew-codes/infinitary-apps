import Foundation
import Testing
@testable import InfinitaryKit

/// INF-16976's approved plan, part 2: the Tasks tab's Your asks draws "part 1's rows from the same read", and "the
/// project filter, tag row and search narrow it as they narrow Tasks", search "also matching the words". These replay
/// the Mac board's own reading of one answer (`boardAsksOf`), which scripts/generate-phone-scene.ts records.
struct PhoneAskListTests {
    private struct Fixture: Decodable {
        let now: Double
        let board: PhoneBoard
        let asks: PhoneTaskAsks
        let readings: [Reading]
    }
    private struct Reading: Decodable {
        let name: String
        let query: String
        let project: String?
        let tag: String?
        let open: [String]
        let rows: [Row]
    }
    private struct Row: Decodable {
        let id: String; let words: String; let done: Int; let total: Int; let lines: [Line]
    }
    /// A task's line, or the fold's, which has `fold`, its count.
    private struct Line: Decodable, Equatable {
        var key: String?; var mark: String?; var priority: String?; var note: String?; var folded: Bool?
        var fold: Int?; var open: Bool?; var keys: String?
    }

    @Test func yourAsksReadsAsTheMacsBoard() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneAskList.generated", withExtension: "json", subdirectory: "Fixtures"))
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        #expect(fixture.readings.count == 11)
        for reading in fixture.readings {
            let list = PhoneAskList(read: fixture.asks, board: fixture.board, query: reading.query, tag: reading.tag,
                                    project: reading.project, open: Set(reading.open), now: fixture.now)
            #expect(list.rows.map(\.id) == reading.rows.map(\.id), "\(reading.name): the asks that show, newest first")
            for (row, want) in zip(list.rows, reading.rows) {
                #expect(row.words == want.words, "\(reading.name) \(want.id): its words")
                #expect(row.done == want.done, "\(reading.name) \(want.id): its done count")
                #expect(row.total == want.total, "\(reading.name) \(want.id): its count of tasks")
                func line(_ line: PhoneAskList.TaskLine) -> Line {
                    Line(key: line.task.key, mark: line.status.mark, priority: PhoneTaskList.priority(line.task)?.rawValue, note: line.note, folded: line.folded)
                }
                let fold = row.fold.map { [Line(fold: $0.count, open: $0.open, keys: $0.keys)] } ?? []
                #expect(row.own.map(line) + fold + row.folded.map(line) == want.lines, "\(reading.name) \(want.id): its lines")
            }
        }
    }

    /// Formal verification, bounded check. The rule, from the plan's words: "each task of an ask's own work shows once
    /// under it - on a line of its own while it is open or merged but not yet in your app, else counted in the one done
    /// fold, which lists it once when opened". Every ask of one to three tasks, each in one of eight states, with its fold
    /// closed and open; the Mac's rows pass the same check (`boardAsks.test.ts`).
    @Test func eachTaskOfAnAskShowsOnceForEveryAskOfUpToThreeTasks() throws {
        // A state's row on the recorded board, its release fact, and whether it keeps a line of its own.
        let states: [(name: String, key: String, fact: [String: Any]?, own: Bool)] = [
            ("backlog", "INF-3104", nil, true), ("queued", "INF-3102", nil, true), ("working", "INF-3106", nil, true),
            ("finished", "INF-3103", nil, false),
            ("merged-in-app", "INF-3108", ["kind": "build", "holds": true, "version": "1", "lacking": []], false),
            ("merged-not-in-app", "INF-3108", ["kind": "build", "holds": false, "version": "1", "lacking": []], true),
            ("merged-tag", "INF-3108", ["kind": "tag", "tag": "v1"], false),
            ("merged-unread", "INF-3108", nil, false),
        ]
        let url = try #require(Bundle.module.url(forResource: "PhoneAskList.generated", withExtension: "json", subdirectory: "Fixtures"))
        let fixture = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        var board = try #require(fixture["board"] as? [String: Any])
        let recorded = try #require(board["tasks"] as? [[String: Any]])
        var tasks: [[String: Any]] = [], releases: [String: Any] = [:], owns: [String: Bool] = [:]
        for place in 0..<3 {
            for state in states {
                var task = try #require(recorded.first { $0["key"] as? String == state.key })
                let id = "\(state.name)-\(place)"
                task["id"] = id; tasks.append(task); releases[id] = state.fact; owns[id] = state.own
            }
        }
        board["tasks"] = tasks
        var combos: [[String]] = [], last: [[String]] = [[]]
        for place in 0..<3 {
            last = last.flatMap { combo in states.map { combo + ["\($0.name)-\(place)"] } }
            combos += last
        }
        #expect(combos.count == 8 + 64 + 512)
        let asks = combos.map { ["id": $0.joined(separator: ","), "at": 1, "words": "words", "taskIds": $0] as [String: Any] }
        func decoded<Value: Decodable>(_ value: Any) throws -> Value {
            try JSONDecoder().decode(Value.self, from: JSONSerialization.data(withJSONObject: value))
        }
        let read: PhoneTaskAsks = try decoded(["seq": 1, "asks": asks, "tasks": [], "releases": releases] as [String: Any])
        let whole: PhoneBoard = try decoded(board)
        for open in [false, true] {
            let list = PhoneAskList(read: read, board: whole, open: open ? Set(read.asks.map(\.id)) : [])
            #expect(list.rows.map(\.id) == read.asks.map(\.id))
            for (row, combo) in zip(list.rows, combos) {
                let own = combo.filter { owns[$0] == true }.sorted(), folded = combo.filter { owns[$0] == false }.sorted()
                #expect(row.own.map(\.task.id).sorted() == own, "\(combo): lines of their own")
                #expect(row.fold?.count == (folded.isEmpty ? nil : folded.count), "\(combo): the done line's count")
                #expect(row.folded.map(\.task.id).sorted() == (open ? folded : []), "\(combo): under the done line")
            }
        }
    }

    /// A first mate's computer that numbers each answer of Your asks; the sample home answers every other read.
    private final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket, changes: [String]
        private let counted = NSLock()
        private var answers = 0
        var asked: Int { counted.withLock { answers } }
        init(changes: [String]) { self.changes = changes; socket = home.connect() }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                say(["t": "welcome", "epoch": "asks", "seq": 0, "catchUp": "reload", "access": "full",
                     "protocolVersion": PhoneContract.version, "changes": changes])
            } else if frame["channel"] as? String == PhoneRequest.asks.rawValue {
                let seq = counted.withLock { answers += 1; return answers }
                say(["t": "result", "id": frame["id"] ?? 0, "ok": true,
                     "value": ["seq": seq, "at": 1797616361012, "asks": [], "tasks": [], "releases": [:]] as [String: Any]])
            } else { try await socket.send(message) }
        }
        func say(_ frame: [String: Any]) {
            socket.deliver(String(decoding: (try? JSONSerialization.data(withJSONObject: frame)) ?? Data(), as: UTF8.self))
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { socket.sendPing(pongReceiveHandler: pongReceiveHandler) }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    @MainActor private func session(_ computer: Computer) -> ReadOnlySession {
        ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                        phone: nil, sampleHome: nil, dialer: { computer })
    }

    @MainActor private func until(_ what: String, _ holds: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !holds() {
            try #require(ContinuousClock.now < deadline, "Never: \(what)")
            try await Task.sleep(for: .milliseconds(1))
        }
    }

    /// The plan: "drawn from the same home read"; a release fact moves with no board push, so the computer says so.
    @MainActor @Test func yourAsksIsReadAgainWhenTheComputerSaysItMoved() async throws {
        let computer = Computer(changes: [PhoneContract.taskAsksRead])
        let session = session(computer)
        session.start()
        defer { session.stop() }
        // Contact and the first board each ask for the list again, so both are in before it is followed: the computer's
        // word is then all that can bring a second answer.
        try await until("contact, with the board read") { session.contact == "in-reach" && session.board != nil }
        let following = Task { await session.asks.follow(session) }
        defer { following.cancel() }
        try await until("the first answer") { session.asks.answer?.seq == 1 }
        #expect(session.asks.offered)
        computer.say(["t": "push", "seq": 1, "channel": "inf:event", "payload": ["type": "task_asks"]])
        try await until("the answer after the computer's word") { session.asks.answer?.seq == 2 }
    }

    /// The plan: "A home without the read shows no switch", and is never asked for what it lacks.
    @MainActor @Test func aComputerWithoutTheReadOffersNoSwitchAndIsNotAsked() async throws {
        let computer = Computer(changes: [])
        let session = session(computer)
        session.start()
        let following = Task { await session.asks.follow(session) }
        defer { following.cancel(); session.stop() }
        var reads = 0
        // Followed after Your asks, so each of its reads comes behind one of theirs.
        let after = Task { await session.follow(poll: .milliseconds(100)) { reads += 1 } }
        defer { after.cancel() }
        try await until("the reads after contact") { reads > 2 }
        #expect(!session.asks.offered)
        #expect(computer.asked == 0)
    }
}
