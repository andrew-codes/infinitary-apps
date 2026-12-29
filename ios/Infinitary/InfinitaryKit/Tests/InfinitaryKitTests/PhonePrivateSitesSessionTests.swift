import Foundation
import Testing
@testable import InfinitaryKit

/// Outside request #660 (the captain's answer: plain http opens to names on the Private sites list): the phone reads the
/// list once the computer is in reach, follows its push and reads it again on a reload, so a card's body and thread
/// link what the computer links. Android's PhonePrivateSitesTest reads the same.
@MainActor @Suite struct PhonePrivateSitesSessionTests {
    /// A first mate's computer whose Private sites list holds `sites`; the sample home answers every other read.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket
        private let sites: [String]
        private(set) var listReads = 0
        init(sites: [String] = ["macbook"]) { self.sites = sites; socket = home.connect() }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                say(["t": "welcome", "epoch": "sites", "seq": 0, "catchUp": "reload", "access": "full",
                     "protocolVersion": PhoneContract.version, "changes": []])
            } else if frame["channel"] as? String == PhoneRequest.privateSites.rawValue {
                listReads += 1
                say(["t": "result", "id": frame["id"] ?? 0, "ok": true,
                     "value": ["available": true, "sites": sites]])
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

    @Test func aReachReadsTheListAndItsPushReplacesIt() async throws {
        let computer = Computer()
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        #expect(session.privateSites == [])
        session.start()
        defer { session.stop() }
        var deadline = ContinuousClock.now + .seconds(20)
        while session.privateSites != ["macbook"] {
            try #require(ContinuousClock.now < deadline, "The phone never read the list")
            try await Task.sleep(for: .milliseconds(1))
        }
        #expect(computer.listReads == 1)

        // The captain adds a suffix in Settings on a computer: the home pushes the whole list, numbered after the welcome.
        computer.say(["t": "push", "seq": 1, "channel": "inf:browser:private-sites",
                      "payload": ["available": true, "sites": ["macbook", ".tail1234.ts.net"]]])
        deadline = ContinuousClock.now + .seconds(20)
        while session.privateSites != ["macbook", ".tail1234.ts.net"] {
            try #require(ContinuousClock.now < deadline, "The list stayed \(session.privateSites)")
            try await Task.sleep(for: .milliseconds(1))
        }
        // Removing every site empties it, so plain http opens only to loopback names again.
        computer.say(["t": "push", "seq": 2, "channel": "inf:browser:private-sites", "payload": ["available": true, "sites": []]])
        deadline = ContinuousClock.now + .seconds(20)
        while !session.privateSites.isEmpty {
            try #require(ContinuousClock.now < deadline, "The list stayed \(session.privateSites)")
            try await Task.sleep(for: .milliseconds(1))
        }
        #expect(computer.listReads == 1)
    }

    /// A name removed while the phone was out of reach must not keep opening: a reload reads the list again.
    @Test func aReloadReadsTheListAgain() async throws {
        let first = Computer(sites: ["macbook"]), second = Computer(sites: ["studio"])
        let dials = Dials([first, second])
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { dials.next() })
        session.start()
        defer { session.stop() }
        var deadline = ContinuousClock.now + .seconds(20)
        while session.privateSites != ["macbook"] {
            try #require(ContinuousClock.now < deadline, "The phone never read the list")
            try await Task.sleep(for: .milliseconds(1))
        }
        // The computer goes away; the phone dials again, and the next computer's reload welcome reads its list.
        first.cancel(with: .goingAway, reason: nil)
        deadline = ContinuousClock.now + .seconds(60)
        while session.privateSites != ["studio"] {
            try #require(ContinuousClock.now < deadline, "The list stayed \(session.privateSites)")
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(second.listReads == 1)
    }

    /// The computers the phone dials, in order; the last answers every later dial.
    final class Dials: @unchecked Sendable {
        private var left: [Computer]
        private let lock = NSLock()
        init(_ computers: [Computer]) { left = computers }
        func next() -> Computer { lock.withLock { left.count > 1 ? left.removeFirst() : left[0] } }
    }
}
