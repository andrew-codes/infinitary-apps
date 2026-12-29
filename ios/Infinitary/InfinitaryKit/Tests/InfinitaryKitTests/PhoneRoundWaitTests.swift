import Foundation
import Testing
@testable import InfinitaryKit

/// Outside request #1955: a phone that refused its board after the other first reads brought the computer In reach
/// dialed again at once, round after round, and never showed its catch-up. Android's `PhoneSessionTest` holds the same.
@MainActor @Suite struct PhoneRoundWaitTests {
    /// The sample home's end of one connection, saying it hears `shown`, and answering the board, with `refusesBoard`,
    /// without its seq or projects, which fails the frame as a board the phone cannot read does.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket, refusesBoard: Bool
        private let lock = NSLock()
        private var detailIDs: [String] = []
        var details: [String] { lock.withLock { detailIDs } }
        private var refused = false, shown = false
        var sentShown: Bool { lock.withLock { shown } }
        var sentRefusal: Bool { lock.withLock { refused } }
        init(refusesBoard: Bool) { self.refusesBoard = refusesBoard; socket = home.connect() }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                try say(["t": "welcome", "epoch": UUID().uuidString, "seq": 0, "catchUp": "reload", "access": "full",
                         "protocolVersion": PhoneContract.version, "changes": [PhoneContract.catchUpShown]])
            } else if frame["t"] as? String == "shown" {
                lock.withLock { shown = true }
            } else if refusesBoard, frame["channel"] as? String == PhoneRequest.board.rawValue {
                try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": ["tasks": [Any]()]])
                lock.withLock { refused = true }
            } else {
                if frame["channel"] as? String == PhoneRequest.detail.rawValue, let id = (frame["args"] as? [String])?.first {
                    lock.withLock { detailIDs.append(id) }
                }
                try await socket.send(message)
            }
        }
        private func say(_ frame: [String: Any]) throws {
            socket.deliver(String(decoding: try JSONSerialization.data(withJSONObject: frame), as: UTF8.self))
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { socket.sendPing(pongReceiveHandler: pongReceiveHandler) }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    private func until(_ what: String, _ done: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !done() {
            try #require(ContinuousClock.now < deadline, "Waited too long for \(what)")
            try await Task.sleep(for: .milliseconds(1))
        }
    }

    /// docs/view.md: a folded delta cancels no independent invalidation.
    @Test func pushesDuringTheRead() throws {
        struct Example: Decodable { let during: [String]; let again: Bool }
        let url = try #require(Bundle.module.url(forResource: "ReadOrder", withExtension: "json", subdirectory: "Fixtures"))
        let channel = PhoneRequest.board.rawValue
        var order = ReadOrder()
        for example in try JSONDecoder().decode([Example].self, from: Data(contentsOf: url)) {
            for step in example.during {
                switch step {
                case "invalidate": order.invalidate(channel)
                case "folded": order.folded(channel)
                case "gap": order.gap(channel)
                default: Issue.record("Unexpected read step: \(step)")
                }
            }
            let again = order.finish(channel)
            #expect(again == example.again)
            let twice = order.finish(channel)
            #expect(!twice)
        }
    }

    /// docs/view.md: two readers of the same task share a welcome, not another task's answer or a later poll.
    @Test func aWelcomeRefreshesEachHeldReadOnce() async throws {
        var computers: [Computer] = []
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: {
            let computer = Computer(refusesBoard: false)
            computers.append(computer)
            return computer
        })
        var received: [String] = []
        func open(_ id: String) -> Task<Void, Never> {
            Task { @MainActor in
                await session.follow {
                    if let task: PhoneTask = try? await session.request(.detail, args: [id]) { received.append(task.id) }
                }
            }
        }
        session.start()
        defer { session.stop() }
        try await until("the first board") { session.readsCurrent }
        let readers = [open("sample-1"), open("sample-1"), open("sample-2")]
        defer { for reader in readers { reader.cancel() } }
        try await until("open records") { received.count == 3 }
        received.removeAll()
        computers[0].cancel(with: .goingAway, reason: nil)
        try await until("the second computer's records") { received.count == 3 }
        #expect(computers[1].details.sorted() == ["sample-1", "sample-2"])
        #expect(received.sorted() == ["sample-1", "sample-1", "sample-2"])
        readers[2].cancel()
        await readers[2].value
        computers[1].cancel(with: .goingAway, reason: nil)
        try await until("only the two open records") { received.count == 5 }
        #expect(computers[2].details == ["sample-1"])
    }

    /// A connection whose board was refused waits the first failed round's 2 s or more before the next dial; one whose
    /// catch-up showed dials again at once when it ends.
    @Test func aConnectionWhoseCatchUpNeverShowedWaitsBeforeTheNextRound() async throws {
        var refuses = true
        var computers: [Computer] = []
        var dialedAt: [ContinuousClock.Instant] = []
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: {
            dialedAt.append(.now)
            let computer = Computer(refusesBoard: refuses)
            computers.append(computer)
            return computer
        })
        session.start()
        defer { session.stop() }

        try await until("the first board refused") { computers.first?.sentRefusal == true }
        refuses = false
        try await until("the second dial") { computers.count >= 2 }
        #expect(computers[0].sentShown == false)
        #expect(dialedAt[0].duration(to: dialedAt[1]) >= ReadOnlySession.wait(after: 1, random: 1))

        try await until("the second catch-up shown") { computers[1].sentShown }
        let ended = ContinuousClock.now
        computers[1].cancel(with: .goingAway, reason: nil)
        try await until("the third dial") { computers.count >= 3 }
        #expect(ended.duration(to: dialedAt[2]) < ReadOnlySession.wait(after: 1, random: 1))
    }
}
