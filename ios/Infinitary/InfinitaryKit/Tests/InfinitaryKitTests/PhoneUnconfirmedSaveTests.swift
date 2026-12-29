import Foundation
import Testing
@testable import InfinitaryKit

/// INF-19703's ask, "Once the app answers a write as saved ... that write is on disk", and its review: a close that is
/// made while the computer's disk refuses came back as a refusal, so a person did it again. Android's `PhoneSessionTest`
/// holds the same.
@MainActor @Suite struct PhoneUnconfirmedSaveTests {
    /// A first mate's computer whose disk confirms no save; the sample home answers every read.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket
        init() { socket = home.connect() }

        func say(_ frame: [String: Any]) {
            socket.deliver(String(decoding: (try? JSONSerialization.data(withJSONObject: frame)) ?? Data(), as: UTF8.self))
        }
        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["channel"] as? String == PhoneCardRequest.close.rawValue {
                say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "unconfirmed": true, "value": [String: Any]()])
            } else { try await socket.send(message) }
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { socket.sendPing(pongReceiveHandler: pongReceiveHandler) }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    private let undone = "This change is made, but the disk did not confirm it was saved. A power cut could undo it."

    private func joined(_ computer: Computer) async throws -> ReadOnlySession {
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        session.start()
        try await wait("The phone never read the cards") { session.readsCurrent && !session.cards.isEmpty }
        return session
    }

    private func wait(_ why: Comment, until met: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(20)
        while !met() {
            try #require(ContinuousClock.now < deadline, why)
            try await Task.sleep(for: .milliseconds(1))
        }
    }

    @Test func aCloseTheDiskDidNotConfirmStaysMadeAndSaysAPowerCutCouldUndoIt() async throws {
        let session = try await joined(Computer())
        defer { session.stop() }
        let card = try #require(session.cards.first)
        try await session.change(.close(card: card.id, lifecycle: card.lifecycleID, offer: card.offerID), .close, [.string(card.id)])
        #expect(!session.cards.contains { $0.id == card.id })
        #expect(session.changeNotice?.words == undone)
    }

    /// A card's press answers before the work it starts is saved, so the computer pushes that work's refusal by itself.
    @Test func workAPressStartedSaysAPowerCutCouldUndoItOnceTheComputerPushesIt() async throws {
        let computer = Computer()
        let session = try await joined(computer)
        defer { session.stop() }
        #expect(session.changeNotice == nil)
        computer.say(["t": "push", "seq": 1, "channel": "inf:save:unconfirmed", "payload": [String: Any]()])
        try await wait("The phone said nothing about the save") { session.changeNotice?.words == undone }
    }
}
