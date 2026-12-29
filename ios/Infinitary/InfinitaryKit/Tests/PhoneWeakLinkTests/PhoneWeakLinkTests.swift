import CryptoKit
import Foundation
import Observation
import Security
import XCTest
@testable import InfinitaryKit
import PhoneTestIdentity

/// INF-4326 (INF-4241's speed-ups): these checks drive no screen, and wait out real links and silences on real timers,
/// so they run on the Mac itself, beside the simulated devices, in the phone gate's weak-link part, with a phone identity
/// kept only in memory (`ScratchPhone`).
/// INF-2668, the captain: "i feel the ios app’s connection to the home has been flaky sometimes. it would flip between
/// out of reach and reaching a few times. this is especially prominent when the network condition is not strong like
/// when i’m out on mobile." Each test is one of the seven checks of INF-2666's direction B, INF-2669's large catch-up or
/// INF-6476's removal, run against the disposable real-core home through its relay, which shapes the path as a weak cell
/// does. Every connection dials the relay only.
@MainActor final class PhoneWeakLinkTests: XCTestCase {
    /// The checks need the disposable home the phone gate starts for this part; a plain `swift test` of the package
    /// has none.
    override func setUp() async throws {
        try XCTSkipIf(ProcessInfo.processInfo.environment["PHONE_TEST_HOME"] == nil,
                      "The weak-link checks run in the phone gate's weak-link part, against its disposable home")
    }

    private func home(_ command: String, _ body: [String: Any]? = nil, method: String = "POST") async throws -> [String: Any] {
        let control = try XCTUnwrap(ProcessInfo.processInfo.environment["PHONE_TEST_HOME"])
        var request = URLRequest(url: try XCTUnwrap(URL(string: control + "/" + command)))
        request.httpMethod = method
        if let body { request.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(decoding: data, as: UTF8.self))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// The relay's connections so far, each with the bytes it carried down to the phone, and the ones it refused.
    private func readings() async throws -> (dials: [[String: Any]], refused: Int) {
        let read = try await home("relay-readings", method: "GET")
        return (try XCTUnwrap(read["dials"] as? [[String: Any]]), try XCTUnwrap(read["refused"] as? Int))
    }

    /// How many of the first reads - the cards, the feed and the task board - the home has answered so far.
    private func answered() async throws -> [String: Int] {
        let state = try await home("routing-state", method: "GET")
        let readings = try XCTUnwrap(state["readings"] as? [String: Int])
        return readings.filter { ["cards", "feed", "boards"].contains($0.key) }
    }

    private func shape(bytesPerSec: Int, delayMs: Int) async throws {
        _ = try await home("relay-shape", ["bytesPerSec": bytesPerSec, "delayMs": delayMs])
    }

    /// A phone joined to a fresh home whose welcome names no address of its own, so every dial goes through the relay.
    /// INF-2975, INF-7084: a wait that fails throws before `finish`, and a session left running dials again under the
    /// same phone key once the next check pairs it, into that check's dial count, so it stops even when its check fails.
    private func joined() async throws -> ReadOnlySession {
        _ = try await home("remove")
        _ = try await home("routing-reset")
        _ = try await home("routing-legacy")
        let relay = try await home("relay-thaw")
        let through = try XCTUnwrap(relay["address"] as? String)
        let invitation = try await home("link")
        let link = try JoinLink(XCTUnwrap(invitation["link"] as? String))
        let phone = try ScratchPhone.identity()
        let transport = PinnedTransport(pin: link.pin, phone: phone, purpose: .pairing)
        defer { transport.close() }
        let mac = try await transport.pair(link, name: "Weak link test phone")
        let session = ReadOnlySession(mac: JoinedMac(addresses: [through], pin: mac.pin, deviceID: mac.deviceID, name: mac.name),
                                      phone: phone)
        addTeardownBlock { await session.stop() }
        return session
    }

    private func finish(_ session: ReadOnlySession) async throws {
        session.stop()
        _ = try await home("relay-thaw")
        _ = try await home("remove")
    }

    /// Every change of the words, the connection and the buzz count, polled as the screens would see them.
    @MainActor final class Watch {
        struct Seen { let at: Double; let reach: String; let contact: String; let returns: Int }
        private(set) var seen: [Seen] = []
        private var poll: Task<Void, Never>?
        let started = ContinuousClock.now
        var now: Double { Double((ContinuousClock.now - started).components.attoseconds) / 1e18
            + Double((ContinuousClock.now - started).components.seconds) }

        init(_ session: ReadOnlySession) {
            poll = Task { @MainActor [weak self] in
                while !Task.isCancelled, let self {
                    let last = self.seen.last
                    if last?.reach != session.reach || last?.contact != session.contact || last?.returns != session.returns {
                        self.seen.append(Seen(at: self.now, reach: session.reach, contact: session.contact, returns: session.returns))
                    }
                    try? await Task.sleep(for: .milliseconds(10))
                }
            }
        }
        deinit { poll?.cancel() }

        func said(_ words: String, since: Double = 0) -> Int {
            zip([nil] + seen.map(Optional.some), seen).filter { before, now in
                now.at >= since && now.reach == words && before?.reach != words
            }.count
        }

        func until(_ seconds: Double, _ what: String, _ condition: () -> Bool) async throws {
            let deadline = now + seconds
            while !condition() {
                if now > deadline { XCTFail("Not within \(seconds) s: \(what)"); throw PhoneError.unavailable }
                try await Task.sleep(for: .milliseconds(20))
            }
        }

        /// When, on this watch's clock, the phone last heard the computer.
        func quietSince(_ session: ReadOnlySession) throws -> Double {
            now - Date().timeIntervalSince(try XCTUnwrap(session.heardAt))
        }

        func hold(_ seconds: Double) async throws { try await Task.sleep(for: .milliseconds(Int(seconds * 1000))) }
    }

    /// The route read beside In reach, looked at on the main actor's first turn after each change of the connection:
    /// the earliest a screen, such as Settings' Your computer page, can draw the two together.
    @MainActor final class RouteWatch {
        private(set) var inReach: [String?] = []

        init(_ session: ReadOnlySession) { follow(session) }

        private func follow(_ session: ReadOnlySession) {
            withObservationTracking { _ = session.contact } onChange: { [weak self] in
                Task { @MainActor in self?.look(session) }
            }
        }

        private func look(_ session: ReadOnlySession) {
            if session.contact == "in-reach" { inReach.append(session.reachedAddress) }
            follow(session)
        }
    }

    private func inReach(_ session: ReadOnlySession, _ watch: Watch, within seconds: Double) async throws {
        try await watch.until(seconds, "in reach") { session.contact == "in-reach" }
    }

    /// Waits for the phone to be in reach on the relay's `dials`th connection: a redial can take milliseconds.
    private func inReach(_ session: ReadOnlySession, _ watch: Watch, on dials: Int, within seconds: Double) async throws {
        let deadline = watch.now + seconds
        while true {
            let count = try await readings().dials.count
            if count >= dials, session.contact == "in-reach" { return }
            if watch.now > deadline { XCTFail("Not in reach on connection \(dials) within \(seconds) s"); throw PhoneError.unavailable }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    /// INF-2666 measured a 1 KB/s link with 300 ms delay flipping between Out of reach and Reaching every 8 to 10 s,
    /// never in reach, since its catch-up could not finish inside a fixed 10 s. The link carries this home's whole
    /// catch-up in about 40 s: 1 KB/s for a small record, faster for a grown one. A catch-up of several answers that
    /// outlasts the computer's own ping window is `testALargeCatchUpOnASlowLinkArrivesOnOneConnection`, and one answer
    /// that outlasts the phone's wait for a message is `testALongAnswerOnASlowLinkArrivesOnOneConnection`.
    func testASlowLinkReachesInReachAndStays() async throws {
        let measuring = try await joined()
        let sizing = Watch(measuring)
        measuring.start()
        try await inReach(measuring, sizing, within: 30)
        let measured = try await readings().dials
        let size = try XCTUnwrap(measured.first?["down"] as? Int)
        measuring.stop()
        _ = try await home("relay-thaw")
        // A phone with nothing read yet, so its catch-up is the whole record again.
        let session = ReadOnlySession(mac: measuring.mac, phone: try ScratchPhone.identity())
        // This connection is not `joined`'s, so it stops on its own when the check fails.
        addTeardownBlock { await session.stop() }
        try await shape(bytesPerSec: max(1_000, size / 40), delayMs: 300)
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 60)
        try await watch.hold(30)
        XCTAssertEqual(session.contact, "in-reach")
        XCTAssertEqual(watch.said("lost"), 0, "Out of reach never shows while the slow path stays up")
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, 1, "One dial carried the whole catch-up of \(size) bytes")
        try await finish(session)
    }

    /// INF-2669: the computer pings every 30 s and cut a phone whose answer had not come by the next ping, and its ping
    /// waited behind the catch-up on the same link, so at 1 KB/s a catch-up over about a minute was cut 60 s in and
    /// started over. It now writes in pieces, each followed by a ping a phone still receiving answers, and lets only a
    /// few seconds' worth go ahead of the answers, so the phone's own pings are answered during the catch-up too. Away
    /// from a computer whose card list grows by about 80 KB, the phone misses four card lists and the task board pushed
    /// with each, both as large as the home's record has grown. The home sends the lighter of a replay, which sends
    /// only the newest card list and board whole (INF-3750's option C), and the phone's own re-read, whose board
    /// leaves out the closed rows (INF-6832), so the link carries the lighter in about 85 s, at 1 KB/s or faster: a
    /// slower link outlasts the phone's dial before the welcome. The newest list alone outlasts the phone's answer
    /// wait and still arrives, in parts (INF-2832).
    func testALargeCatchUpOnASlowLinkArrivesOnOneConnection() async throws {
        let session = try await joined()
        // The heavy cards and this connection leave the home shared with the other checks, even when this one fails.
        addTeardownBlock {
            await session.stop()
            guard let control = ProcessInfo.processInfo.environment["PHONE_TEST_HOME"],
                  let url = URL(string: control + "/away-cleanup") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: request)
        }
        session.start()
        let first = Watch(session)
        try await inReach(session, first, within: 30)
        // In reach comes before the board's first read (INF-3750); once it is read too, every first read has answered,
        // so the phone can take a replay at the next welcome, and the home weighs one against a re-read.
        try await first.until(30, "the first board") { session.board != nil }
        session.stop()
        let away = try await home("heavy-away")
        let cards = try XCTUnwrap(away["cards"] as? [String])
        let replay = try XCTUnwrap(away["replayBytes"] as? Int)
        let reload = try XCTUnwrap(away["reloadBytes"] as? Int)
        try await shape(bytesPerSec: max(1_000, min(replay, reload) / 85), delayMs: 300)
        let before = try await readings().dials.count
        let watch = Watch(session)
        session.start()
        // A replaying welcome is in reach at once and shows the cards once the whole replay is read. A re-read shows
        // them first, from its card list, and is in reach once the other first reads behind it answer.
        try await watch.until(180, "the cards from while away, in reach") {
            session.contact == "in-reach" && cards.allSatisfy(Set(session.cards.map(\.id)).contains)
        }
        let took = watch.now
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, before + 1, "One connection carried the whole catch-up")
        let down = try XCTUnwrap(dials.last?["down"] as? Int)
        XCTAssertGreaterThan(took, 60, "The catch-up outlasted two of the computer's pings: \(down) bytes in \(Int(took)) s")
        XCTAssertEqual(watch.said("lost"), 0, "Out of reach never shows while the catch-up arrives")
        _ = try await home("away-cleanup")
        try await finish(session)
    }

    /// INF-2832: the phone hears a message only once it has arrived whole, and gives up on a read when nothing has
    /// arrived for `ReadOnlySession.answerWait`, so a reload whose card list took longer than that on a slow link was
    /// cut about 47 s in, every time, and never came in reach. The computer now sends a long frame in parts, each a
    /// whole message (`frame-parts`), so the phone hears every part. A card list of over 80 KB is read whole here, on
    /// a link that carries it in about a minute: 1 KB/s and a little more for a list the shared home has grown.
    func testALongAnswerOnASlowLinkArrivesOnOneConnection() async throws {
        let session = try await joined()
        // The heavy card and this connection leave the home shared with the other checks, even when this one fails.
        addTeardownBlock {
            await session.stop()
            guard let control = ProcessInfo.processInfo.environment["PHONE_TEST_HOME"],
                  let url = URL(string: control + "/away-cleanup") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: request)
        }
        let heavy = try await home("heavy-card")
        let card = try XCTUnwrap(heavy["card"] as? String)
        let list = try XCTUnwrap(heavy["listBytes"] as? Int)
        let reload = try XCTUnwrap(heavy["reloadBytes"] as? Int)
        let rate = max(1_000, list / 60)
        try await shape(bytesPerSec: rate, delayMs: 300)
        let before = try await readings().dials.count
        let watch = Watch(session)
        session.start()
        // The cards show once the card list is read; In reach waits for every other first read too.
        try await watch.until(Double(reload / rate) * 2 + 60, "the long card list, in reach") {
            session.contact == "in-reach" && session.cards.contains { $0.id == card }
        }
        let took = watch.now
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, before + 1, "One connection carried the whole reload")
        XCTAssertGreaterThan(took, 50, "The card list outlasted the phone's wait for one message: \(list) bytes in \(Int(took)) s")
        XCTAssertNil(session.lastCut, "Nothing cut the connection")
        XCTAssertEqual(watch.said("lost"), 0, "Out of reach never shows while the card list arrives")
        _ = try await home("away-cleanup")
        try await finish(session)
    }

    /// INF-14320: the phone hears a message only once all of it has arrived, and cuts a connection quiet for
    /// `ReadOnlySession.patience` while it awaits no answer. The computer cut a long frame into parts a quarter of what
    /// it lets go ahead of an answer, measured on the link as it was, so a link that slowed after a fast spell carried
    /// the next frame in messages sized for the faster link, and the phone cut its own connection while one arrived.
    /// A card list of about a megabyte goes out on a fast link here; the link then slows so that the list without it,
    /// the heavy card's, takes about 25 s: longer than the phone's patience, and shorter than the computer's 30 s
    /// heartbeat, so the computer keeps the connection and only the phone could cut it.
    func testALinkThatSlowedAfterAFastSpellKeepsItsConnection() async throws {
        let session = try await joined()
        // The heavy cards and this connection leave the home shared with the other checks, even when this one fails.
        addTeardownBlock {
            await session.stop()
            guard let control = ProcessInfo.processInfo.environment["PHONE_TEST_HOME"],
                  let url = URL(string: control + "/away-cleanup") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: request)
        }
        try await shape(bytesPerSec: 0, delayMs: 50)
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        let heavy = try await home("heavy-card")
        let card = try XCTUnwrap(heavy["card"] as? String)
        let list = try XCTUnwrap(heavy["listBytes"] as? Int)
        let archived = try await home("heavy-archive")
        let archive = try XCTUnwrap(archived["card"] as? String)
        try await watch.until(60, "the archive's card list, on the fast link") {
            let shown = Set(session.cards.map(\.id))
            return shown.contains(card) && shown.contains(archive)
        }
        // A read still out gives the connection `ReadOnlySession.answerWait`, longer than the slowed list takes, so the
        // link slows only once the phone has nothing out and its 20 s patience applies.
        try await settled(session, watch)
        let before = try await readings().dials.count
        try await shape(bytesPerSec: list / 25, delayMs: 50)
        let slowed = watch.now
        _ = try await home("heavy-archive-close")
        // A cut ends the wait, so the check fails on the cut itself rather than on a reload over the slowed link.
        try await watch.until(90, "the card list without the archive, or a cut") {
            session.lastCut != nil || !session.cards.contains { $0.id == archive }
        }
        let took = watch.now - slowed
        XCTAssertNil(session.lastCut, "Nothing cut the connection while the slowed card list arrived")
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, before, "One connection carried the card list after the link slowed")
        XCTAssertGreaterThan(took, Double(ReadOnlySession.patience.components.seconds),
                             "The card list outlasted the phone's patience: \(list) bytes in \(Int(took)) s")
        XCTAssertEqual(watch.said("lost", since: slowed), 0, "Out of reach never shows while the card list arrives")
        _ = try await home("away-cleanup")
        try await finish(session)
    }

    /// A call's side of the computer that answers its start at once; its speech goes over the session's own connection.
    private final class Line: PhoneCallLink {
        let session: ReadOnlySession
        private(set) var sent = 0
        init(_ session: ReadOnlySession) { self.session = session }
        func liveVoiceState() async throws -> String { "ready" }
        func startCall(card: String?) async throws -> PhoneCallStarted { PhoneCallStarted(started: true, callId: "weak-link-call") }
        func sendSpeech(_ callID: String, _ pcm: Data) async throws -> Double? { sent += 1; return try await session.sendSpeech(callID, pcm) }
        func showOnCall(_ callID: String, card: String?) async throws {}
        func tellOutput(_ callID: String, _ output: PhoneCallOutput) async throws {}
        func answerMove(_ callID: String, _ moveID: String, _ moved: PhoneVoiceMoved) async throws {}
        func endCall(_ callID: String) async throws {}
    }

    private final class Microphone: PhoneCallAudio {
        var hear: (@MainActor ([Float]) -> Void)?
        func allowed() async -> Bool { true }
        func start(hear: @escaping @MainActor ([Float]) -> Void, lost: @escaping @MainActor () -> Void,
                   played: @escaping @MainActor (PhoneCallOutput) -> Void) async throws { self.hear = hear }
        func play(_ pcm: Data, reply: String?) {}
        func played(_ reply: String) -> PhoneCallPlayed? { nil }
        func cut() {}
        func stop() { hear = nil }
        var speaking: Bool { false }
        var level: Double { 0 }
    }

    /// INF-17322: two traced iPhone calls lost 3.2 s and 1.3 s of the captain's words, each after exactly the 20 pieces of
    /// speech a phone then sent unanswered. The computer ends a frame it began before anything else, so its answers to speech
    /// wait behind a long card list, while the speech itself arrives. The list of a megabyte takes about 8 s here.
    func testWordsSaidOnACallWhileALongCardListArrivesAreSent() async throws {
        let session = try await joined()
        // The heavy card and this connection leave the home shared with the other checks, even when this one fails.
        addTeardownBlock {
            await session.stop()
            guard let control = ProcessInfo.processInfo.environment["PHONE_TEST_HOME"],
                  let url = URL(string: control + "/away-cleanup") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: request)
        }
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        try await settled(session, watch)
        let line = Line(session), microphone = Microphone(), call = PhoneCall()
        call.link = line; call.audio = microphone
        await call.start(card: nil)
        XCTAssertEqual(call.stage, .live)
        try await shape(bytesPerSec: 125_000, delayMs: 50)
        let before = try await readings().dials.last
        let up = try XCTUnwrap(before?["up"] as? Int)
        let archived = try await home("heavy-archive")
        let archive = try XCTUnwrap(archived["card"] as? String)
        let pieces = 60, spoken = [Float](repeating: 0.2, count: PhoneContract.callAudioInRate / 10)
        for _ in 0..<pieces {
            microphone.hear?(spoken)
            try await watch.hold(0.1)
        }
        XCTAssertFalse(session.cards.contains { $0.id == archive }, "The card list had arrived, so nothing kept the answers waiting")
        XCTAssertEqual(line.sent, pieces, "Words said while the card list arrived never left the phone")
        try await watch.hold(1)
        let after = try await readings().dials.last
        let carried = try XCTUnwrap(after?["up"] as? Int) - up
        // Each sample is two bytes, and base64 makes four characters of three.
        XCTAssertGreaterThan(carried, pieces * spoken.count * 2 * 4 / 3, "Words sent never reached the computer")
        call.hangUp()
        _ = try await home("away-cleanup")
        try await finish(session)
    }

    /// INF-2832: a computer that answers the phone's pings but never a read, and sends nothing else, is stuck. Hearing
    /// every part of a long answer changes nothing for it: the phone still cuts it `ReadOnlySession.answerWait` after
    /// the read, though its pings were answered all along, and dials again.
    func testAReadNeverAnsweredIsStillCut() async throws {
        let session = try await joined()
        addTeardownBlock {
            await session.stop()
            guard let control = ProcessInfo.processInfo.environment["PHONE_TEST_HOME"],
                  let url = URL(string: control + "/release-card-action") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: request)
        }
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        _ = try await home("hold-card-action", ["channel": PhoneCardRequest.past.rawValue])
        let asked = watch.now
        let read = Task { try? await session.ask(.past, [.string("no-such-held-card")]) }
        _ = try await home("card-action-held")
        var heardBeforeCut: Date?
        try await watch.until(60, "the stuck read's connection was cut") {
            if session.lastCut == nil { heardBeforeCut = session.heardAt }
            return session.lastCut != nil
        }
        let (cut, cutAt) = (watch.now, Date())
        _ = try await home("release-card-action")
        read.cancel()
        let wait = Double(ReadOnlySession.answerWait.components.seconds)
        XCTAssertEqual(session.lastCut, .quiet, "The stuck read, not a failed link, cut the connection")
        XCTAssertGreaterThanOrEqual(cut - asked, wait, "Not before the read's wait")
        XCTAssertLessThan(cut - asked, wait + 10, "Soon after it")
        let quiet = cutAt.timeIntervalSince(try XCTUnwrap(heardBeforeCut))
        XCTAssertLessThan(quiet, Double(ReadOnlySession.pingEvery.components.seconds) + 5,
                          "The computer answered the phone's pings until the cut: quiet for \(Int(quiet)) s")
        try await inReach(session, watch, within: 15)
        try await finish(session)
    }

    /// INF-2666 measured a record standing in for the captain's, in reach on a good link, then weakened to 4 KB/s and
    /// dropped: six dials, each cut 10 s in, for the whole weak spell, though the welcome replayed nothing missed. The
    /// home's own record is used here, since cards seeded into it would stay for the journeys sharing the home. The
    /// home counts the first reads it answers, so the redial is seen reading none of them again; its bytes stay under
    /// the first dial's, whose own size follows how light the first reads are (INF-3764's board without closed rows).
    func testADropOnAWeakLinkComesBackFromTheReplay() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        // The home goes on sending what its seeding started after the phone is in reach; drop once it has gone quiet.
        var first = -1
        for _ in 0..<40 {
            let now = try await readings().dials
            let down = try XCTUnwrap(now.first?["down"] as? Int)
            if down == first { break }
            first = down
            try await watch.hold(1)
        }
        let firstReads = try await answered()
        try await shape(bytesPerSec: 4_000, delayMs: 300)
        let dropped = watch.now
        _ = try await home("relay-drop")
        try await inReach(session, watch, on: 2, within: 30)
        try await watch.hold(10)
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, 2, "One redial")
        let againReads = try await answered()
        XCTAssertEqual(againReads, firstReads, "The replaying welcome read nothing again")
        let again = try XCTUnwrap(dials.last?["down"] as? Int)
        XCTAssertLessThan(again, first, "The replaying welcome read nothing again: \(again) bytes after \(first)")
        XCTAssertLessThanOrEqual(watch.said("reaching", since: dropped), 1, "Reaching shows at most once")
        XCTAssertEqual(watch.said("lost", since: dropped), 0)
        XCTAssertEqual(session.contact, "in-reach")
        try await finish(session)
    }

    /// INF-2666 measured a 3 s stall with a network change during it: the 2 s check cut the live connection, the line
    /// said Reaching for a second, and the phone buzzed. The network change is `start()` on the running session.
    func testAStallWithANetworkChangeKeepsTheConnection() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        let since = watch.now
        _ = try await home("relay-stall", ["ms": 3_000])
        try await watch.hold(0.1)
        session.start()
        try await watch.hold(6)
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, 1, "The kept connection stayed")
        XCTAssertNil(session.lastCut)
        XCTAssertTrue(watch.seen.filter { $0.at >= since }.allSatisfy { $0.reach == "in-reach" }, "The line says nothing")
        XCTAssertEqual(session.returns, 0)
        try await finish(session)
    }

    /// A reopen's check keeps a connection that goes on receiving, but an answer already on its way when the ping left
    /// says nothing about the path after it. Phone check run 41980677158 caught the reopen check skipping its doubt for
    /// such an answer, so a dead path waited for the silence cut instead of being replaced once the check ran out.
    /// Phone check run 42354120938 read In reach on the replacement with the frozen connection's route: the phone said
    /// In reach, then sent its catch-up's reads before it recorded the route it reached.
    func testAnAnswerAlreadyOnItsWayDoesNotKeepADeadPath() async throws {
        let session = try await joined()
        let relay = try await home("relay-thaw")
        let direct = try XCTUnwrap(relay["at"] as? String)
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        let routes = RouteWatch(session)
        session.found(addresses: [direct])
        // Two seconds each way: the read reaches the home after two and its answer is on the way down for the next two.
        // The freeze at three leaves a second on either side, so a busy Mac's late timer still freezes the connection
        // after the read arrived and before its answer does, which the reopen's five-second check outlasts.
        try await shape(bytesPerSec: 0, delayMs: 2_000)
        let asked = Task { try? await session.read(.past, [.string("no-such-weak-link-card")]) }
        try await watch.hold(3)
        _ = try await home("relay-freeze")
        let frozen = Date()
        session.start()
        try await watch.until(30, "the reopen's check replaced the frozen connection") { session.lastCut != nil }
        XCTAssertGreaterThan(try XCTUnwrap(session.heardAt), frozen, "The answer on its way arrived after the reopen's ping")
        XCTAssertEqual(session.lastCut, .unanswered, "The reopen's check, not the silence, cut the frozen connection")
        try await inReach(session, watch, within: 15)
        XCTAssertEqual(session.reachedAddress, direct)
        try await watch.until(1, "the route read beside In reach") { !routes.inReach.isEmpty }
        XCTAssertEqual(Set(routes.inReach), [direct], "In reach shows with the route it reached, never the frozen one")
        asked.cancel()
        try await finish(session)
    }

    /// INF-2666 measured a 50 s outage: 12 dials meanwhile, at most 5 s apart. Out of reach is named once the
    /// computer was quiet for the captain's 20 s, and its return buzzes, since the line said Out of reach.
    func testAnOutageDialsSeldomAndFindsTheReturn() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        let before = try await readings()
        _ = try await home("relay-offline")
        let gone = watch.now
        let quiet = try watch.quietSince(session)
        try await watch.hold(50)
        let during = try await readings()
        let tries = during.dials.count - before.dials.count + during.refused - before.refused
        XCTAssertLessThanOrEqual(tries, 6, "At most 6 dials in 50 s")
        let named = try XCTUnwrap(watch.seen.first { $0.at > gone && $0.reach == "lost" }, "Out of reach was named")
        XCTAssertEqual(named.at - quiet, 20, accuracy: 1.5, "Named once the computer was quiet for the captain's 20 s")
        _ = try await home("relay-online")
        try await inReach(session, watch, within: 15)
        XCTAssertEqual(session.returns, 1, "One buzz, for a return after Out of reach")
        try await finish(session)
    }

    /// INF-2666 measured a drop that redials in 10 ms: too fast to read, yet the phone buzzed for it.
    func testAnInstantRedialSaysAndBuzzesNothing() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        let dropped = watch.now
        _ = try await home("relay-drop")
        try await inReach(session, watch, on: 2, within: 10)
        try await watch.hold(2)
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, 2)
        XCTAssertTrue(watch.seen.filter { $0.at >= dropped }.allSatisfy { $0.reach == "in-reach" }, "The line says nothing")
        XCTAssertEqual(session.returns, 0, "Nothing buzzes")
        try await finish(session)
    }

    /// Waits until the phone has waited on nothing for a whole second. An instant with nothing out is not enough: In
    /// reach starts the drafts read in a task of its own, which may not have sent it yet.
    private func settled(_ session: ReadOnlySession, _ watch: Watch) async throws {
        var since = watch.now
        try await watch.until(30, "nothing out for a second") {
            if session.awaitsAnswer { since = watch.now }
            return watch.now - since >= 1
        }
    }

    /// A dead path is still noticed: a 32 s silence is cut after the captain's 20 s, named, and redialed. That 20 s is
    /// for a connection with nothing out, so the silence starts once the phone has settled: a read still out, such as
    /// the board or drafts a busy Mac's home is still answering as In reach shows, gives the connection
    /// `ReadOnlySession.answerWait`, which outlasts the silence, so nothing is cut and the line never leaves In reach.
    func testALongSilenceIsStillCutAndRedialed() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        try await settled(session, watch)
        _ = try await home("relay-stall", ["ms": 32_000])
        let stalled = watch.now
        let quiet = try watch.quietSince(session)
        try await watch.until(60, "in reach again after the silence") {
            session.contact == "in-reach" && watch.seen.contains { $0.at > stalled && $0.contact != "in-reach" }
        }
        XCTAssertEqual(session.lastCut, .quiet, "Silence cut the connection")
        let left = try XCTUnwrap(watch.seen.first { $0.at > stalled && $0.contact != "in-reach" })
        XCTAssertEqual(left.at - quiet, 20, accuracy: 1.5, "Cut once the computer was quiet for the captain's 20 s")
        let named = try XCTUnwrap(watch.seen.first { $0.at > stalled && $0.reach != "in-reach" }, "The line named it")
        XCTAssertLessThan(named.at - stalled, 30, "within half a minute")
        let dials = try await readings().dials
        XCTAssertGreaterThanOrEqual(dials.count, 2, "Redialed")
        try await finish(session)
    }

    /// INF-6476: join-away's phone stayed Out of reach after its removal. The close arrived while the phone was still
    /// answering an earlier frame with a read, and that read's send, after the close, lost it. A computer stops
    /// listening once its last phone is removed, so the phone hears it on this connection or not at all. INF-7084: a
    /// read still being sent as the close arrived lost it too, even with a read waiting, so the computer says
    /// `unpaired` in a frame first and the phone closes the connection itself.
    func testARemovalRightBehindAFrameThePhoneAnswersIsHeard() async throws {
        let session = try await joined()
        let watch = Watch(session)
        session.start()
        try await inReach(session, watch, within: 30)
        _ = try await home("remove", ["feedFirst": true])
        try await watch.until(10, "removed") { session.contact == "removed" }
        XCTAssertTrue(session.removed)
        let dials = try await readings().dials
        XCTAssertEqual(dials.count, 1, "Heard on its one connection, with no dial after it")
        try await finish(session)
    }
}
