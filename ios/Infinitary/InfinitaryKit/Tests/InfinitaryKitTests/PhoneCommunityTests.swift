import Foundation
import Testing
@testable import InfinitaryKit

/// INF-17153's approved plan, "Community on the phone apps": "A phone that may only read, or is out of reach, sends no
/// add." Android's `PhoneCommunityTest` holds the same.
@MainActor @Suite struct PhoneCommunityTests {
    /// A computer's end of one connection: it greets the phone with `access`, says it shares lists or not, answers the
    /// list and an add as the first mate's computer does, and counts the adds that reach it. A silent one never greets.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket
        private let access: String, sharesLists: Bool, silent: Bool
        private let lock = NSLock()
        private var asked: [String] = []
        var adds: [String] { lock.withLock { asked } }

        init(access: String = "full", sharesLists: Bool = true, silent: Bool = false) {
            self.access = access; self.sharesLists = sharesLists; self.silent = silent
            socket = home.connect()
        }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard !silent, case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            func answer(_ value: [String: Any]) throws { try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": value]) }
            if frame["t"] as? String == "hello" {
                try say(["t": "welcome", "epoch": UUID().uuidString, "seq": 0, "catchUp": "reload", "access": access,
                         "protocolVersion": PhoneContract.version,
                         "changes": [PhoneContract.catchUpShown] + (sharesLists ? [PhoneContract.communityLists] : [])])
            } else if frame["channel"] as? String == PhoneRequest.listingAdd.rawValue {
                lock.withLock { asked.append((frame["args"] as? [String])?.first ?? "") }
                try answer(["state": "asking", "cardId": "card-standup-notes"])
            } else if frame["channel"] as? String == PhoneRequest.listings.rawValue {
                try answer(["state": "ready", "readAt": 1_798_000_000_000, "listings": [Any](), "added": [Any](), "blocked": [Any]()])
            } else if frame["channel"] as? String == PhoneRequest.star.rawValue {
                try answer(["starred": false])
            } else {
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

    private struct Case: CustomStringConvertible {
        let access: String, inReach: Bool, sharesLists: Bool, opened: Bool
        var description: String {
            "access \(access), \(inReach ? "in reach" : "out of reach"), \(sharesLists ? "shares lists" : "no lists"), \(opened ? "list read" : "list unread")"
        }
        static let all = ["full", "read"].flatMap { access in
            [true, false].flatMap { inReach in
                [true, false].flatMap { sharesLists in
                    [true, false].map { Case(access: access, inReach: inReach, sharesLists: sharesLists, opened: $0) }
                }
            }
        }
    }

    /// Formal verification, bounded check: each access the computer gives (full, read) × in reach or out of reach × a
    /// computer that has the list or is too old for it × the list read before or not, 16 cases, on the real session. The
    /// rule: a phone sends an add only in reach of a computer that has the list and lets it change things.
    @Test func aPhoneThatMayOnlyReadOrIsOutOfReachSendsNoAdd() async throws {
        #expect(Case.all.count == 16)
        for one in Case.all {
            var computers: [Computer] = []
            let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                          phone: nil, sampleHome: nil, dialer: {
                let computer = Computer(access: one.access, sharesLists: one.sharesLists, silent: !computers.isEmpty)
                computers.append(computer)
                return computer
            })
            let community = PhoneCommunity(session: session, script: nil)
            session.start()
            defer { session.stop() }
            try await until("the first board, \(one)") { session.readsCurrent }
            if one.opened { await community.read(fresh: true) }
            if !one.inReach {
                computers[0].cancel(with: .goingAway, reason: nil)
                try await until("out of reach, \(one)") { session.contact != "in-reach" }
            }
            let card = await community.add("standup-notes")
            let goes = one.access == "full" && one.inReach && one.sharesLists
            #expect(computers.flatMap(\.adds) == (goes ? ["standup-notes"] : []), "\(one)")
            #expect(card == (goes ? "card-standup-notes" : nil), "\(one)")
        }
    }
}
