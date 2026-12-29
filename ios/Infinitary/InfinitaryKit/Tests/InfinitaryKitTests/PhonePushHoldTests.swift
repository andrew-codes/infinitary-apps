import Foundation
import Testing
@testable import InfinitaryKit

/// INF-17652's approved plan: "hold pushes that change cards while a card moves, at most 0.9 seconds, applied in order,
/// never answers to the phone's own requests", on the real kit code.
@MainActor @Suite struct PhonePushHoldTests {
    private enum Step: CaseIterable { case cardPush, otherPush, wholeRead, answer, moves, rests, wait }

    /// Rule: whatever order pushes, answers, a card's moves and rests and time come in, each push is applied once, in the
    /// order sent, at most 0.9 seconds after it arrived; one that changes a card is never applied while a card moves unless
    /// a push has waited that long or the whole list was read; and an answer is applied as it arrives.
    /// Every order of up to 6 steps, time passing half the longest wait at a step.
    @Test func pushesWaitForAMovingCardAndKeepTheirOrder() {
        struct Frame { let id: Int; let step: Step; let at: ContinuousClock.Instant }
        let start = ContinuousClock.now
        var cases = 0
        func check(_ steps: [Step]) {
            var hold = PhonePushHold<Frame>(), now = start, applied: [Int] = [], pushes: [Int] = []
            func fail(_ why: String) { Issue.record("\(steps): \(why)") }
            func apply(_ ready: [Frame]) {
                let longest = ready.first.map { now - $0.at } ?? .zero
                let read = ready.last?.step == .wholeRead
                for frame in ready {
                    if now - frame.at > .milliseconds(900) { fail("frame \(frame.id) waited \(now - frame.at)") }
                    if frame.step == .cardPush, hold.moving, !read, longest < .milliseconds(900) { fail("a card changed mid-move") }
                    if frame.step == .cardPush || frame.step == .otherPush { applied.append(frame.id) }
                }
            }
            for (id, step) in (steps + [.rests]).enumerated() {
                let frame = Frame(id: id, step: step, at: now)
                switch step {
                case .cardPush, .otherPush:
                    pushes.append(id)
                    apply(hold.takes(frame, step == .cardPush ? .cards : .push, at: now))
                case .wholeRead:
                    let ready = hold.takes(frame, .wholeRead, at: now)
                    apply(ready)
                    if ready.last?.id != id || applied != pushes { fail("the read was not applied after every push before it") }
                case .answer:
                    if hold.takes(frame, .other, at: now).map(\.id) != [id] { fail("an answer did not go at once, alone") }
                case .moves: hold.moving = true
                case .rests: hold.moving = false; apply(hold.letGo(at: now))
                case .wait:
                    now += .milliseconds(450)
                    if let due = hold.due, due <= now { apply(hold.letGo(at: due)) }
                }
            }
            if applied != pushes { fail("applied \(applied), sent \(pushes)") }
            cases += 1
        }
        func grow(_ steps: [Step]) {
            check(steps)
            if steps.count < 6 { for step in Step.allCases { grow(steps + [step]) } }
        }
        grow([])
        #expect(cases == 137_257)
    }

    /// A first mate's computer that says what the test tells it, and answers each read as the sample home does.
    private final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket
        private var seq = 0
        init() { socket = home.connect() }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                say(["t": "welcome", "epoch": "moving", "seq": 0, "catchUp": "reload", "access": "full",
                     "protocolVersion": PhoneContract.version, "changes": [String]()])
            } else { try await socket.send(message) }
        }
        func push(_ channel: String, _ payload: PhoneJSON) throws {
            seq += 1
            say(["t": "push", "seq": seq, "channel": channel, "payload": try payload.foundation])
        }
        private func say(_ frame: [String: Any]) {
            socket.deliver(String(decoding: (try? JSONSerialization.data(withJSONObject: frame)) ?? Data(), as: UTF8.self))
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { socket.sendPing(pongReceiveHandler: pongReceiveHandler) }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    private func until(_ what: String, _ done: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !done() {
            try #require(ContinuousClock.now < deadline, "Never saw: \(what)")
            try await Task.sleep(for: .milliseconds(1))
        }
    }

    /// The session's own half: a card that arrives while one moves shows once it rests, or once it has waited its longest,
    /// and the phone's own read answers meanwhile.
    @Test func theSessionShowsAnArrivalOnceTheCardRests() async throws {
        let computer = Computer()
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        session.start()
        defer { session.stop() }
        try await until("the first cards") { session.contact == "in-reach" && !session.cards.isEmpty }
        let first = session.cards.map(\.value)
        func card(_ id: String) throws -> PhoneJSON {
            guard case .object(var fields) = first[0] else { throw PhoneError.invalidReply }
            fields["id"] = .string(id)
            return .object(fields)
        }
        let shown = first.compactMap { $0["id"].text }

        session.cardsMove(true)
        try computer.push("inf:cards", .array(first + [try card("mid-swipe")]))
        // An answer sent after the push has come back, so the push was read before it.
        _ = try await session.ask(.thread, [.string(shown[0])])
        #expect(session.cards.map(\.id) == shown, "A card arrived mid-swipe")
        session.cardsMove(false)
        try await until("the arrival once the card rests") { session.cards.map(\.id) == shown + ["mid-swipe"] }

        // The finger stays on the card: the arrival still shows.
        session.cardsMove(true)
        try computer.push("inf:cards", .array(first))
        try await until("the change under a finger that never lifts") { session.cards.map(\.id) == shown }
    }
}
