import Foundation
import Testing
@testable import InfinitaryKit

/// A call from the phone (docs/live-voice.md, "From a phone"): the captain's "it should feel like a phone call with the
/// first mate", and the plan's rule that the microphone is open only while a call is on.
@MainActor @Suite struct PhoneCallTests {
    /// The home's side, answering when a test says so, and what it was asked.
    final class Home: PhoneCallLink {
        enum Owed { case voice(CheckedContinuation<String, Error>), start(CheckedContinuation<PhoneCallStarted, Error>) }
        var owed: [Owed] = []
        var started: [String] = []
        var spoke: [Data] = []
        var cards: [String?] = []
        var ended: [String] = []
        var startCards: [String?] = []

        func liveVoiceState() async throws -> String { try await withCheckedThrowingContinuation { owed.append(.voice($0)) } }
        func startCall(card: String?) async throws -> PhoneCallStarted {
            startCards.append(card); started.append("call-\(started.count + 1)")
            return try await withCheckedThrowingContinuation { owed.append(.start($0)) }
        }
        func sendSpeech(_ callID: String, _ pcm: Data) async throws -> Double? { spoke.append(pcm); return nil }
        func showOnCall(_ callID: String, card: String?) async throws { cards.append(card) }
        var moved: [String: PhoneVoiceMoved] = [:]
        func answerMove(_ callID: String, _ moveID: String, _ moved: PhoneVoiceMoved) async throws { self.moved[moveID] = moved }
        var outputs: [String] = []
        func tellOutput(_ callID: String, _ output: PhoneCallOutput) async throws { outputs.append("\(callID) \(output.rawValue)") }
        func endCall(_ callID: String) async throws { ended.append(callID) }
    }

    /// The phone's sound: `start` and the microphone's question settle when a test says so.
    final class Sound: PhoneCallAudio {
        var asked: [CheckedContinuation<Bool, Never>] = []
        var opening: [CheckedContinuation<Void, Error>] = []
        var open = false
        /// On from the moment the sound starts to open, as a phone's is.
        var microphone = false
        var hear: (@MainActor ([Float]) -> Void)?
        var lost: (@MainActor () -> Void)?
        var output: (@MainActor (PhoneCallOutput) -> Void)?
        var played: [Data] = []
        var cuts = 0
        var speaking: Bool { false }
        var level: Double { 0 }
        func allowed() async -> Bool { await withCheckedContinuation { asked.append($0) } }
        func start(hear: @escaping @MainActor ([Float]) -> Void, lost: @escaping @MainActor () -> Void,
                   played: @escaping @MainActor (PhoneCallOutput) -> Void) async throws {
            microphone = true; self.hear = hear; self.lost = lost; output = played
            do { try await withCheckedThrowingContinuation { opening.append($0) } } catch { microphone = false; throw error }
            open = true
        }
        func play(_ pcm: Data, reply: String?) { played.append(pcm) }
        /// How much of each reply was heard, as a test says.
        var heard: [String: PhoneCallPlayed] = [:]
        /// How often the call asked how far a reply had played.
        var reads = 0
        func played(_ reply: String) -> PhoneCallPlayed? { reads += 1; return heard[reply] }
        func cut() { cuts += 1 }
        func stop() { open = false; microphone = false }
    }

    @MainActor final class Bench {
        let call = PhoneCall(), home = Home(), sound = Sound()
        init() { call.link = home; call.audio = sound }

        /// A call that is connecting always waits on an answer owed here. One pressed while another was closing first
        /// waits for that one off the main actor, so a count of yields alone can end before it has asked.
        func settle() async {
            for _ in 0..<12 { await Task.yield() }
            var turns = 0
            while call.stage == .connecting, !owes {
                await Task.yield()
                turns += 1
                if turns == 1_000_000 { Issue.record("the call connects and asks for nothing"); return }
            }
        }
        func press(card: String? = nil) async { Task { await call.start(card: card) }; await settle() }
        /// Answers the oldest thing owed.
        func answer(_ yes: Bool = true) async {
            if !sound.asked.isEmpty { sound.asked.removeFirst().resume(returning: yes) }
            else if !sound.opening.isEmpty {
                let opening = sound.opening.removeFirst()
                if yes { opening.resume() } else { opening.resume(throwing: PhoneError.unavailable) }
            } else if !home.owed.isEmpty {
                switch home.owed.removeFirst() {
                case .voice(let voice): voice.resume(returning: yes ? "ready" : "unavailable")
                case .start(let start):
                    start.resume(returning: yes ? PhoneCallStarted(started: true, callId: home.started.last)
                        : PhoneCallStarted(started: false, reason: "busy"))
                }
            }
            await settle()
        }
        var owes: Bool { !sound.asked.isEmpty || !sound.opening.isEmpty || !home.owed.isEmpty }
        /// The voice, the microphone, the start and the sound, all answered yes.
        func connect(card: String? = nil) async { await press(card: card); for _ in 0..<4 { await answer() } }
        func push(_ live: PhoneCallLive) { if let id = home.started.last { call.heard(id, live) } }
        func speak(_ sample: Float = 0.5, samples: Int = 1600) async {
            sound.hear?([Float](repeating: sample, count: samples)); await settle()
        }
    }

    /// What a first mate's computer says of calls when the phone reaches it.
    enum Build: CaseIterable { case alpha, stable, beforeCalls }

    /// A first mate's computer on one build. The sample's home answers every read but the one about calls.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let build: Build, home = PhoneSampleHome(), socket: PhoneSampleSocket
        private let lock = NSLock()
        private let takesOutput: Bool, holdsCalls: Bool
        private var greetings = 0, questions = 0, lists: [String] = [], outputs: [String] = [], speech: [String] = [], unanswered: [(id: Any, heardAt: Double)] = []
        /// The pieces of speech the phone sent it.
        var heard: [String] { lock.withLock { speech } }
        /// The `inf:call:output` requests the phone sent it, by call and output.
        var toldOutputs: [String] { lock.withLock { outputs } }
        /// The contract changes the phone's greeting lists.
        var phoneReads: [String] { lock.withLock { lists } }
        var greeted: Bool { lock.withLock { greetings > 0 } }
        var askedOfCalls: Bool { lock.withLock { questions > 0 } }
        /// `holdsCalls` starts a call and hears its speech, but answers it only at `answerSpeech`, as when the answers
        /// wait behind a long board.
        init(_ build: Build, takesOutput: Bool = false, holdsCalls: Bool = false) {
            self.build = build; self.takesOutput = takesOutput; self.holdsCalls = holdsCalls; socket = home.connect()
        }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                lock.withLock { greetings += 1; lists = frame["changes"] as? [String] ?? [] }
                try say(["t": "welcome", "epoch": UUID().uuidString, "seq": 0, "catchUp": "reload", "access": "full",
                         "protocolVersion": PhoneContract.version,
                         "changes": (build == .beforeCalls ? [] : [PhoneContract.callsOffered]) + (takesOutput ? [PhoneContract.callOutput] : [])])
            } else if frame["channel"] as? String == PhoneRequest.callShown.rawValue {
                // Counted last: a test that waits for the count then asks again reads its answer after this one.
                try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": ["shown": build == .alpha]])
                lock.withLock { questions += 1 }
            } else if frame["channel"] as? String == PhoneRequest.callOutput.rawValue {
                let args = frame["args"] as? [String] ?? []
                lock.withLock { outputs.append(args.joined(separator: " ")) }
                try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": ["ok": true]])
            } else if holdsCalls, frame["channel"] as? String == PhoneRequest.liveVoice.rawValue {
                try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": ["state": "ready"]])
            } else if holdsCalls, frame["channel"] as? String == PhoneRequest.callStart.rawValue {
                try say(["t": "result", "id": frame["id"] ?? 0, "ok": true, "value": ["started": true, "callId": "call-1"]])
            } else if holdsCalls, frame["channel"] as? String == PhoneRequest.callAudio.rawValue {
                let piece = (frame["args"] as? [String])?.last ?? ""
                // The home's clock is its own: no phone's, only the same pace.
                let heardAt = ProcessInfo.processInfo.systemUptime * 1000 + 7_000_000
                lock.withLock { speech.append(piece); unanswered.append((frame["id"] ?? 0, heardAt)) }
            } else { try await socket.send(message) }
        }
        /// Answers the first pieces still unanswered, saying when it heard each.
        func answerSpeech(first count: Int) throws {
            let answers = lock.withLock {
                defer { unanswered.removeFirst(min(count, unanswered.count)) }
                return unanswered.prefix(count)
            }
            for (id, heardAt) in answers {
                try say(["t": "result", "id": id, "ok": true, "value": ["ok": true, "heardAt": heardAt]])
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

    // Formal verification, bounded: the captain's "let's gate this to alpha builds for now", over every order of up to
    // three computers a phone reaches in turn: an alpha, a stable release and one from before calls.
    @Test func aCallIsOfferedOnlyWhileTheComputerInReachOffersCalls() async throws {
        var orders: [[Build]] = [], longest: [[Build]] = [[]]
        for _ in 0..<3 {
            longest = longest.flatMap { order in Build.allCases.map { order + [$0] } }
            orders += longest
        }
        #expect(orders.count == 3 + 9 + 27)
        for order in orders {
            let computers = order.map { Computer($0) }
            var dials = computers[...]
            let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                          phone: nil, sampleHome: nil, dialer: { dials.popFirst() ?? Computer(.beforeCalls) })
            #expect(!session.homeOffersCalls, "Offered before any computer said so")
            session.start()
            defer { session.stop() }
            for (index, build) in order.enumerated() {
                let at = "\(order[...index])", computer = computers[index]
                let deadline = ContinuousClock.now + .seconds(20)
                while !computer.greeted || session.contact != "in-reach" || (build != .beforeCalls && !computer.askedOfCalls) {
                    try #require(ContinuousClock.now < deadline, "Not reached and asked at \(at)")
                    try await Task.sleep(for: .milliseconds(1))
                }
                // Answers come in order, so once this one is read the answer about calls has been too.
                _ = try await session.ask(.thread, [.string("sample-photo")])
                #expect(session.homeOffersCalls == (build == .alpha), "Calls offered at \(at)")
                #expect(computer.askedOfCalls == (build != .beforeCalls), "Asked at \(at)")
                computer.cancel(with: .goingAway, reason: nil)
            }
        }
    }

    // The goal's "using the live voice model picked on the home computer": a home answers a phone that does not list this
    // change as if a voice from OpenAI, Amazon Bedrock or OpenRouter were never picked.
    @Test func thePhoneReadsAPickFromEveryVoiceProvider() async throws {
        let computer = Computer(.alpha)
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        session.start()
        defer { session.stop() }
        let deadline = ContinuousClock.now + .seconds(20)
        while !computer.greeted {
            try #require(ContinuousClock.now < deadline, "The phone never greeted the computer")
            try await Task.sleep(for: .milliseconds(1))
        }
        #expect(computer.phoneReads.contains(PhoneContract.liveVoiceSources))
        // INF-15533's plan, part voice-phone-calls: the home sends this phone's call the voice's moves and lights.
        #expect(computer.phoneReads.contains(PhoneContract.callVoiceMoves))
        #expect(computer.phoneReads.contains(PhoneContract.callVoiceHeldPresses))
        // INF-17557: the home sends this phone's call between the parts of a long board.
        #expect(computer.phoneReads.contains(PhoneContract.callBetweenParts))
        // INF-15922's plan, part call-turns-phones: the home sends this phone's call its turns.
        #expect(computer.phoneReads.contains(PhoneContract.callTurns))
    }

    // INF-16277's plan, part iphone-call-speaker: the phone tells the home "their output kind at the call's start and on
    // each change (loudspeaker, earpiece, wired, Bluetooth, other; never a device name)".
    @Test func tellsTheHomeWhereTheVoicePlaysAtTheStartAndOnEachChange() async {
        let bench = Bench()
        await bench.connect()
        bench.sound.output?(.loudspeaker)
        bench.sound.output?(.loudspeaker)
        bench.sound.output?(.bluetooth)
        await bench.settle()
        bench.call.hangUp()
        bench.sound.output?(.wired)
        await bench.settle()
        #expect(bench.home.outputs == ["call-1 loudspeaker", "call-1 bluetooth"])
    }

    // The same part: "follow docs/contract.md for any new call field", so a home whose welcome lacks `call-output`, which
    // answers no such request, is never asked it.
    @Test func tellsWhereTheVoicePlaysOnlyToAHomeThatKeepsIt() async throws {
        for takes in [true, false] {
            let computer = Computer(.alpha, takesOutput: takes)
            let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                          phone: nil, sampleHome: nil, dialer: { computer })
            session.start()
            defer { session.stop() }
            let deadline = ContinuousClock.now + .seconds(20)
            while !computer.greeted || session.contact != "in-reach" {
                try #require(ContinuousClock.now < deadline, "Not reached")
                try await Task.sleep(for: .milliseconds(1))
            }
            try await session.tellOutput("call-1", .earpiece)
            // Answers come in order, so once this one is read any request before it has reached the computer.
            _ = try await session.ask(.thread, [.string("sample-photo")])
            #expect(computer.toldOutputs == (takes ? ["call-1 earpiece"] : []), "A home that keeps it: \(takes)")
        }
    }

    /// A phone on a call with a computer that answers its speech only when told to.
    @MainActor final class Spoken {
        let computer = Computer(.alpha, holdsCalls: true)
        private let sound = Sound(), session: ReadOnlySession
        private var said = 0

        init() async throws {
            session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { [computer] in computer })
            session.call.audio = sound
            session.start()
            try await until("Not reached") { computer.greeted && session.contact == "in-reach" }
            let started = Task { await session.call.start(card: nil) }
            try await until("The call never asked for the microphone") { !sound.asked.isEmpty }
            sound.asked.removeFirst().resume(returning: true)
            try await until("The call never opened its sound") { !sound.opening.isEmpty }
            sound.opening.removeFirst().resume()
            await started.value
        }

        func until(_ what: Comment, _ holds: () -> Bool) async throws {
            let deadline = ContinuousClock.now + .seconds(20)
            while !holds() {
                try #require(ContinuousClock.now < deadline, what)
                try await Task.sleep(for: .milliseconds(1))
            }
        }
        /// Says pieces unlike any other and gives them as the computer would hear them, once the phone has settled what
        /// it does with each.
        func speak(_ pieces: Int) async throws -> [String] {
            var all: [String] = []
            for _ in 0..<pieces {
                said += 1
                let samples = [Float](repeating: Float(said) / 1000, count: 1600)
                sound.hear?(samples)
                all.append(PhoneSpeechGate.pcm16(samples).base64EncodedString())
                try await answersRead()
            }
            return all
        }
        /// The computer answers what it heard, or only the first pieces of it, and the phone has read the answers.
        func answer(first count: Int = .max) async throws { try computer.answerSpeech(first: count); try await answersRead() }
        /// The phone sends and reads in order, so once this read has its answer, all speech before it has left and every
        /// answer before it is counted.
        private func answersRead() async throws { _ = try await session.liveVoiceState() }
        func end() { session.call.hangUp(); session.stop() }
    }

    // Two traced calls lost up to three seconds of speech right after the 20th piece, as a lab call does while the home's
    // answers wait behind a long board. The second long board finds the phone as patient as the first.
    @Test func everyPieceOfSpeechLeavesWhileTheHomesAnswersAreLate() async throws {
        let spoken = try await Spoken()
        defer { spoken.end() }
        var said: [String] = []
        for _ in 1...2 {
            said += try await spoken.speak(70)
            #expect(spoken.computer.heard == said)
            try await spoken.answer()
        }
    }

    // A lab call lost 2.5 s of speech behind two long answers in a row: the few answers between them read as a slow
    // upload, though the home had heard every piece on time.
    @Test func everyPieceLeavesWhenAFewAnswersComeBetweenTwoLongOnes() async throws {
        let spoken = try await Spoken()
        defer { spoken.end() }
        var said = try await spoken.speak(48)
        try await spoken.answer(first: 11)
        said += try await spoken.speak(50)
        #expect(spoken.computer.heard == said)
    }

    // Speech the home never answers would pile up for as long as the stall lasts, and all be heard that late.
    @Test func speechStopsLeavingEightSecondsIntoAStallAndLeavesAgainAfterIt() async throws {
        let spoken = try await Spoken()
        defer { spoken.end() }
        let stalled = try await spoken.speak(100)
        #expect(spoken.computer.heard == Array(stalled.prefix(80)))
        try await spoken.answer()
        let later = try await spoken.speak(1)
        #expect(spoken.computer.heard == stalled.prefix(80) + later)
    }

    /// Says `pieces` over an upload that carries `share` of a piece in the time it takes to say one, after a stall that
    /// lasts `stall` pieces, to a home that says when it heard each or one that does not. Gives, piece by piece, whether
    /// it left and how many were then on their way.
    private func spoken(_ pieces: Int, share: Double, stall: Int = 0, says: Bool) -> [(left: Bool, onTheirWay: Int)] {
        var speech = PhoneSpeechOnItsWay(), onTheirWay: [Int] = [], carried = 0.0
        return (0..<pieces).map { piece in
            let left = speech.leaves()
            if left { onTheirWay.append(piece) }
            carried = piece < stall || onTheirWay.isEmpty ? 0 : carried + share
            while carried >= 1, !onTheirWay.isEmpty {
                carried -= 1
                let took = Double(piece - onTheirWay.removeFirst()) * 100
                speech.answered(took: says ? took + 7_000_000 : nil)
            }
            return (left, onTheirWay.count)
        }
    }

    // A lab call over a slow Tailscale upload ran a minute late and then ended by itself while nothing held its speech
    // back. The speech on its way is what the person is heard late by.
    @Test(arguments: [0.2, 0.45, 0.7, 0.9], [true, false])
    func anUploadSlowerThanSpeechHoldsNoMoreThanTwoSecondsForLong(share: Double, says: Bool) {
        let minutes = spoken(3000, share: share, says: says)
        let most = minutes.map(\.onTheirWay).max() ?? 0, mostLater = minutes.dropFirst(600).map(\.onTheirWay).max() ?? 0
        #expect(most <= 30)
        #expect(mostLater <= 20)
        // It still sends all the upload carries.
        let left = minutes.filter(\.left).count
        #expect(Double(left) >= share * 3000 - 1)
    }

    @Test(arguments: [true, false]) func aStallOfFiveSecondsLosesNothing(says: Bool) {
        let kept = spoken(200, share: 5, stall: 50, says: says).filter(\.left).count
        #expect(kept == 200)
    }

    // INF-15533's plan, part voice-phone-calls: the phone holding the call runs the voice's moves on its own cards and
    // answers each, in the order the voice made them.
    @Test func runsTheVoicesMovesInOrderAndAnswersEach() async {
        let bench = Bench()
        await bench.connect(card: "card-footer")
        var ran: [String] = []
        bench.call.mover = { move in
            ran.append(move.move)
            return move.move == "cards.go-to" ? .ran(card: "card-release", from: "aside") : .refused(PhoneVoiceMoveRefusal.noOtherCard)
        }
        bench.push(.move(PhoneVoiceMove(id: "move-1", move: "cards.go-to", card: "release day")))
        bench.push(.move(PhoneVoiceMove(id: "move-2", move: "cards.next")))
        await bench.settle()
        #expect(ran == ["cards.go-to", "cards.next"])
        #expect(bench.home.moved == ["move-1": .ran(card: "card-release", from: "aside"),
                                     "move-2": .refused("No other card is on the stack")])
    }

    @Test func answersNothingForAMoveOnACallThatEndedWhileItRan() async {
        let bench = Bench()
        await bench.connect()
        var running: CheckedContinuation<Void, Never>?
        bench.call.mover = { _ in await withCheckedContinuation { running = $0 }; return .ran(card: nil) }
        bench.push(.move(PhoneVoiceMove(id: "move-1", move: "cards.next")))
        await bench.settle()
        bench.call.hangUp()
        running?.resume()
        await bench.settle()
        #expect(bench.home.moved.isEmpty)
        // A move named for a call that is not this phone's runs nothing.
        await bench.connect()
        var moves = 0
        bench.call.mover = { _ in moves += 1; return .ran(card: nil) }
        bench.call.heard("another-call", .move(PhoneVoiceMove(id: "move-2", move: "cards.next")))
        await bench.settle()
        #expect(moves == 0)
        #expect(bench.home.moved.isEmpty)
    }

    @Test func aMoveWithNoHomeDrawnSaysNoCardIsInFront() async {
        let bench = Bench()
        await bench.connect()
        bench.push(.move(PhoneVoiceMove(id: "move-1", move: "cards.next")))
        await bench.settle()
        #expect(bench.home.moved == ["move-1": .refused("No card is in front")])
    }

    // INF-15533's plan: the button held for the captain's click is lit while the voice waits for their yes.
    @Test func lightsTheArmedButtonUntilTheHomePutsItOutOrTheCallEnds() async {
        let bench = Bench()
        await bench.connect(card: "card-footer")
        bench.push(.armed(PhoneCallArmed(card: "card-footer", action: "monday")))
        #expect(bench.call.armed == PhoneCallArmed(card: "card-footer", action: "monday"))
        bench.push(.armed(nil))
        #expect(bench.call.armed == nil)
        bench.push(.armed(PhoneCallArmed(card: "card-footer", action: "merge")))
        bench.call.hangUp()
        #expect(bench.call.armed == nil)
    }

    // The home reads `inf:call:moved` strictly (`callMovedSchema`), so each answer has exactly the window's shape.
    @Test func answersAMoveInTheShapeTheHomeReads() throws {
        func json(_ moved: PhoneVoiceMoved) throws -> NSDictionary {
            try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: moved.payload)) as! NSDictionary
        }
        #expect(try json(.ran(card: "card-release", from: "aside")) == ["ran": true, "cardId": "card-release", "from": "aside"])
        #expect(try json(.ran(card: nil)) == ["ran": true, "cardId": NSNull()])
        #expect(try json(.refused(PhoneVoiceMoveRefusal.noNewCard)) == ["ran": false, "refusal": "No card is new"])
    }

    // SCR-2865's approved plan, part voice-picks-card: the phone brings forward the card the call names by its id, and a
    // home that sends no id names the card by its exact title (`call-voice-card-ids`).
    @Test func goesToTheCardTheCallNamesByIdOrByItsWholeTitle() {
        let cards = [(id: "card-footer", title: "Merge the footer fix?"), (id: "card-release", title: "Pick the release day"),
                     (id: "card-day", title: "Plan the day")]
        func move(_ title: String?, _ id: String? = nil) -> PhoneVoiceMove {
            PhoneVoiceMove(id: "m", move: "cards.go-to", card: title, cardID: id)
        }
        #expect(PhoneVoiceMoves.goTo(move("Pick the release day", "card-day"), among: cards) == "card-day")
        #expect(PhoneVoiceMoves.goTo(move("Plan the day", "card-gone"), among: cards) == nil)
        #expect(PhoneVoiceMoves.goTo(move(" pick the RELEASE day "), among: cards) == "card-release")
        #expect(PhoneVoiceMoves.goTo(move("release day"), among: cards) == nil)
        #expect(PhoneVoiceMoves.goTo(move(nil), among: cards) == nil)
    }

    static func silent(_ pcm: Data) -> Bool { pcm.allSatisfy { $0 == 0 } }

    // Formal verification, bounded: from every point of a call (idle, each step of connecting, live, muted, and pressed
    // again after a hang-up while the first was still opening), every order of up to three presses, answers, refusals,
    // drops and microphone frames. Android's PhoneCallTest tries four on its own port; a fourth here takes a minute.
    @Test func theMicrophoneReachesTheHomeOnlyWhileACallIsOnAndOpen() async {
        enum Event: CaseIterable { case press, yes, no, named, hangUp, left, drop, mute, speak }
        var orders = 0
        for steps in 0...7 {
            var tails: [[Event]] = [[]]
            for _ in 0..<3 { tails = tails.flatMap { tail in Event.allCases.map { tail + [$0] } } }
            for tail in tails {
                let bench = Bench(), call = bench.call
                if steps > 0 { await bench.press() }
                for _ in 1..<(steps == 7 ? 4 : max(1, min(steps, 5))) { await bench.answer() }
                if steps == 7 { call.hangUp(); await bench.press() }
                var mutePresses = 0, dropped = false
                if steps == 6 { call.toggleMute(); mutePresses = 1 }
                for event in tail {
                    let sent = bench.home.spoke.count
                    let wasOpen = bench.sound.open
                    switch event {
                    case .press: if !call.on { mutePresses = 0 }; await bench.press()
                    case .yes: await bench.answer()
                    case .no: await bench.answer(false)
                    case .named: bench.push(.connecting); await bench.settle()
                    case .hangUp: call.hangUp(); await bench.settle()
                    case .left: call.left(); await bench.settle()
                    case .drop: dropped = true; call.dropped(); await bench.settle()
                    case .mute: if call.on { mutePresses += 1 }; call.toggleMute()
                    // A frame may still arrive after the sound was stopped.
                    case .speak: await bench.speak()
                    }
                    let said = bench.home.spoke[sent...].contains { !Self.silent($0) }
                    if said != (event == .speak && wasOpen && mutePresses % 2 == 0) {
                        Issue.record("speech sent \(said) after \(tail) from step \(steps)"); return
                    }
                    if [.hangUp, .left, .drop].contains(event), call.on {
                        Issue.record("still on after \(event) in \(tail) from step \(steps)"); return
                    }
                    if !call.on, bench.sound.microphone {
                        Issue.record("the microphone is on with no call after \(event) in \(tail) from step \(steps)"); return
                    }
                }
                while bench.owes { await bench.answer() }
                if bench.sound.open != call.on || bench.sound.microphone != call.on {
                    Issue.record("sound open \(bench.sound.open) and microphone \(bench.sound.microphone) with the call on \(call.on) after \(tail) from step \(steps)"); return
                }
                // The home ends a call itself when its phone goes; every other call hung up here is ended there.
                call.hangUp(); await bench.settle()
                if !dropped, !tail.contains(.no), Set(bench.home.started) != Set(bench.home.ended) {
                    Issue.record("started \(bench.home.started), ended \(bench.home.ended) after \(tail) from step \(steps)"); return
                }
                orders += 1
            }
        }
        #expect(orders == 8 * 9 * 9 * 9)
    }

    @Test func muteSendsASecondOfSilenceAndNothingSaidBeforeOrAfterIt() async {
        let bench = Bench()
        await bench.connect()
        await bench.speak(samples: 800)
        bench.call.toggleMute()
        for _ in 0..<15 { await bench.speak() }
        // A second at 16 kHz, 16-bit: 32,000 bytes, none of them speech.
        #expect(bench.home.spoke.map(\.count).reduce(0, +) == 32_000)
        #expect(bench.home.spoke.allSatisfy(Self.silent))
        bench.call.toggleMute()
        await bench.speak()
        #expect(bench.home.spoke.last.map(Self.silent) == false)
    }

    @Test func speechIsSentAsSixteenBitLittleEndian() {
        #expect(PhoneSpeechGate.pcm16([0, 1, -1, 2]) == Data([0, 0, 0xff, 0x7f, 0x01, 0x80, 0xff, 0x7f]))
    }

    @Test func theTimerReadsMinutesThenHours() {
        #expect([7.9, 760, 3729].map(PhoneCall.length) == ["0:07", "12:40", "1:02:09"])
    }

    @Test func theCardInFrontFollowsTheCallAndOneChangedWhileItOpenedIsSentOnce() async {
        let bench = Bench()
        await bench.press(card: "a")
        await bench.answer(); await bench.answer()
        bench.call.show(card: "b")
        #expect(bench.home.cards.isEmpty)
        await bench.answer(); await bench.answer()
        bench.call.show(card: "b")
        bench.call.show(card: nil)
        await bench.settle()
        #expect(bench.home.startCards == ["a"])
        #expect(bench.home.cards == ["b", nil])
    }

    @Test func aCallSaysWhyItCouldNotStartOrStopped() async {
        func problem(_ steps: (Bench) async -> Void) async -> PhoneCall.Problem? {
            let bench = Bench(); await bench.press(); await steps(bench)
            #expect(!bench.call.on)
            return bench.call.problem
        }
        #expect(await problem { await $0.answer(false) } == .unavailable)
        #expect(await problem { await $0.answer(); await $0.answer(false) } == .microphone)
        #expect(await problem { for yes in [true, true, false] { await $0.answer(yes) } } == .busy)
        #expect(await problem { for yes in [true, true, true, false] { await $0.answer(yes) } } == .notStarted)
        #expect(await problem { bench in bench.call.dropped() } == .notStarted)
        #expect(await problem { for _ in 0..<4 { await $0.answer() }; $0.push(.ended("provider-closed")) } == .dropped)
        #expect(await problem { for _ in 0..<4 { await $0.answer() }; $0.push(.ended("hung-up")) } == nil)
        #expect(await problem { for _ in 0..<4 { await $0.answer() }; $0.call.left() } == .left)
        #expect(await problem { for _ in 0..<4 { await $0.answer() }; $0.sound.lost?() } == .dropped)
        // The phone took the sound away while it opened, so the call never came on.
        #expect(await problem { for _ in 0..<3 { await $0.answer() }; $0.sound.lost?() } == .notStarted)
    }

    @Test func speechThatArrivesBeforeTheLoudspeakerOpensIsPlayedOnceItDoesUnlessTheCaptainTalkedOverIt() async {
        let bench = Bench()
        await bench.press()
        for _ in 0..<3 { await bench.answer() }
        bench.push(.audio(Data([1]))); bench.push(.cut); bench.push(.audio(Data([2])))
        #expect(bench.sound.played.isEmpty)
        await bench.answer()
        bench.push(.audio(Data([3])))
        #expect(bench.sound.played == [Data([2]), Data([3])])
    }

    /// What a call through a home that sends no turns shows: what was heard, then what is said back.
    private func captions(_ bench: Bench) -> [[String]] {
        bench.call.turns.map { [PhoneCallTurns.words($0.turn).text, $0.said] }
    }
    private func turn(_ json: String) throws -> PhoneLastTurn { try JSONDecoder().decode(PhoneLastTurn.self, from: Data(json.utf8)) }

    // INF-15922's plan, part call-turns-phones: "a phone on an older home keeps today's captions".
    @Test func theCaptionGivesWayToTheRoundItsWordsBecame() async throws {
        let bench = Bench()
        await bench.connect()
        bench.push(.heard(" What is waiting? ")); bench.push(.said("Two ")); bench.push(.said("cards."))
        #expect(captions(bench) == [["What is waiting?", "Two cards."]])
        #expect(bench.call.turns.first?.captions == true)
        bench.push(.working(1))
        bench.call.turned(from: nil, to: try turn(#"{"you":"What is waiting?","askId":"a","reply":null,"spoken":true}"#))
        // The provider often writes the words out after the request they became.
        bench.push(.heard("Start the top one"))
        #expect(captions(bench) == [])
        bench.push(.working(0))
        bench.push(.heard("And the next?"))
        #expect(captions(bench) == [["And the next?", ""]])
    }

    @Test func onlyAMessageSaidOnTheCallTakesTheWordsHeardAfterIt() async throws {
        let typed = try turn(#"{"you":"Typed","askId":"a","reply":null}"#)
        let said = try turn(#"{"you":"Start it","askId":"b","reply":null,"spoken":true,"previous":{"you":"Typed","reply":null}}"#)
        let answered = try turn(#"{"you":"Start it","askId":"b","reply":{"text":"Started."},"spoken":true,"previous":{"you":"Typed","reply":null}}"#)
        let bench = Bench()
        await bench.connect()
        bench.push(.heard("Start"))
        bench.call.turned(from: nil, to: typed)
        #expect(captions(bench) == [])
        bench.push(.heard("Start it"))
        #expect(captions(bench) == [["Start it", ""]])
        bench.call.turned(from: typed, to: said)
        bench.push(.heard("Start it"))
        #expect(captions(bench) == [])
        bench.push(.said("Started."))
        bench.push(.heard("Thanks"))
        bench.call.turned(from: said, to: answered)
        #expect(captions(bench) == [["Thanks", ""]])
    }

    /// A turn as the home sends it.
    private func heard(_ words: String, settled: Bool = false, voice: PhoneCallTurn.Voice? = nil, key: String = "c.1") -> PhoneCallTurn {
        var turn = PhoneCallTurn(key: key)
        turn.words = [.init(id: "w", text: words, settled: settled, sent: false)]
        turn.voice = voice
        return turn
    }

    // INF-15922's plan, rule 1: a home that sends turns sends the words too, for older phones, and they draw no second row.
    @Test func aHomeThatSendsTurnsHasItsWordsDrawnOnceAndNoRowGoesWhenTheRequestIsRecorded() async throws {
        let bench = Bench()
        await bench.connect()
        bench.push(.turn(heard("What is waiting?")))
        bench.push(.heard("What is waiting?")); bench.push(.said("Two cards."))
        #expect(bench.call.turns.map(\.id) == ["call:c.1"])
        bench.call.turned(from: nil, to: try turn(#"{"you":"What is waiting?","askId":"a","reply":null,"spoken":true,"callTurn":"c.1"}"#))
        #expect(bench.call.turns.map(\.id) == ["call:c.1"])
        #expect(PhoneCallTurns.words(bench.call.turns[0].turn).text == "What is waiting?")
    }

    // Rule 6: the voice's words "appear in step with the device's playback clock and stop at the last word played when the
    // captain cuts in".
    @Test func theVoicesWordsFollowTheSoundAndStopWhereTheCaptainCutsIn() async throws {
        let bench = Bench(), text = "All calm here. Three tasks are running."
        await bench.press()
        for _ in 0..<3 { await bench.answer() }
        bench.push(.audio(Data(count: 48_000), reply: "v"))
        bench.push(.turn(heard("How are we?", settled: true, voice: .init(reply: "v", text: text))))
        #expect(bench.call.turns[0].said == "", "Nothing is said before the loudspeaker opens")
        bench.sound.heard["v"] = PhoneCallPlayed(seconds: 0, queued: 3)
        await bench.answer()
        // The loudspeaker opens with nothing played; only then does the sound move on.
        let deadline = ContinuousClock.now + .seconds(20)
        while bench.sound.reads == 0 {
            try #require(ContinuousClock.now < deadline, "The call never asked what the loudspeaker played")
            await Task.yield()
        }
        bench.sound.heard["v"] = PhoneCallPlayed(seconds: 1.2, queued: 3)
        // Nothing more comes from the home: the phone's own clock brings the words.
        while bench.call.turns[0].said.isEmpty {
            try #require(ContinuousClock.now < deadline, "The words never followed the sound")
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(bench.call.turns[0].said == "All calm here.")
        bench.push(.cut)
        bench.sound.heard["v"] = PhoneCallPlayed(seconds: 1.2, queued: 3, cut: true)
        bench.push(.turn(heard("How are we?", settled: true, voice: .init(reply: "v", text: text, ended: .cut))))
        #expect(PhoneCallTurns.line(bench.call.turns[0]) == .said("All calm here.", arriving: false))
    }

    // Rules 7 and 10: a turn closes with the call and its words stay for the reading time; the next call starts clean.
    @Test func anEndedCallsTurnsSettleAndStayUntilTheNextCall() async {
        let bench = Bench()
        await bench.connect()
        bench.push(.turn(heard("Never mind")))
        bench.call.hangUp()
        #expect(bench.call.turns.map(\.turn.closed) == [true])
        #expect(PhoneCallTurns.words(bench.call.turns[0].turn).arriving == false)
        #expect(!bench.call.turnsLeaving)
        await bench.press()
        #expect(bench.call.turns.isEmpty)
    }

    /// The frames as `src/shared/liveVoice.ts` writes them.
    @Test func readsWhatTheHomeSaysOnACall() throws {
        func read(_ json: String) throws -> PhoneCallLive? {
            PhoneCallLive.read(try PhoneJSON.read(JSONSerialization.jsonObject(with: Data(json.utf8))))?.live
        }
        #expect(try read(#"{"callId":"c","kind":"state","state":"connecting"}"#) == .connecting)
        #expect(try read(#"{"callId":"c","kind":"state","state":"ended","ended":"busy"}"#) == .ended("busy"))
        #expect(try read(#"{"callId":"c","kind":"audio","pcm":"AQI="}"#) == .audio(Data([1, 2])))
        #expect(try read(#"{"callId":"c","kind":"audio","pcm":"AQI=","reply":"v"}"#) == .audio(Data([1, 2]), reply: "v"))
        var turn = PhoneCallTurn(key: "c.1")
        turn.words = [.init(id: "w1", text: "Merge it", settled: true, sent: false)]
        turn.requests = [.init(id: "r1", ask: "ask-1", text: "Merge the footer fix", open: true)]
        turn.presses = ["card.press"]
        turn.hearing = true; turn.working = true
        turn.voice = .init(reply: "v", text: "Aye.", ended: .cut)
        turn.answer = "Merged."; turn.closed = true
        #expect(try read(#"{"callId":"c","kind":"turn","turn":{"key":"c.1","words":[{"id":"w1","text":"Merge it","settled":true,"sent":false}],"requests":[{"id":"r1","ask":"ask-1","text":"Merge the footer fix","open":true}],"presses":[{"id":"p1","move":"card.press"}],"hearing":true,"working":true,"voice":{"reply":"v","text":"Aye.","ended":"cut"},"answer":"Merged.","closed":"answered"}}"#) == .turn(turn))
        #expect(try read(#"{"callId":"c","kind":"turn","turn":{"words":[]}}"#) == nil)
        #expect(try read(#"{"callId":"c","kind":"cut"}"#) == .cut)
        #expect(try read(#"{"callId":"c","kind":"words","who":"captain","text":"Hi"}"#) == .heard("Hi"))
        #expect(try read(#"{"callId":"c","kind":"words","who":"first-mate","text":"Aye"}"#) == .said("Aye"))
        #expect(try read(#"{"callId":"c","kind":"working","open":2}"#) == .working(2))
        #expect(try read(#"{"callId":"c","kind":"move","moveId":"m","move":"cards.go-to","card":"release"}"#)
            == .move(PhoneVoiceMove(id: "m", move: "cards.go-to", card: "release")))
        #expect(try read(#"{"callId":"c","kind":"move","moveId":"m","move":"cards.go-to","card":"Release","cardId":"card-r"}"#)
            == .move(PhoneVoiceMove(id: "m", move: "cards.go-to", card: "Release", cardID: "card-r")))
        #expect(try read(#"{"callId":"c","kind":"move","moveId":"m","move":"cards.next"}"#) == .move(PhoneVoiceMove(id: "m", move: "cards.next")))
        #expect(try read(#"{"callId":"c","kind":"armed","cardId":"card-footer","actionId":"merge"}"#)
            == .armed(PhoneCallArmed(card: "card-footer", action: "merge")))
        #expect(try read(#"{"callId":"c","kind":"armed","cardId":null}"#) == .armed(nil))
        #expect(try read(#"{"callId":"c","kind":"later"}"#) == nil)
        #expect(try read(#"{"callId":"c","kind":"state","state":"later"}"#) == nil)
    }

    @Test func aMessageSaidOnACallKeepsItsMark() throws {
        let turn = try JSONDecoder().decode(PhoneLastTurn.self, from: Data(#"{"you":"Start it","reply":null,"spoken":true,"previous":{"you":"Typed","reply":null}}"#.utf8))
        #expect(PhoneConversation.fallback(turn).map(\.spoken) == [true, false])
        let round = try JSONDecoder().decode(PhoneConversationRound.self, from: Data(#"{"id":"1","at":1,"kind":"message","you":"Start it","spoken":true,"reply":null}"#.utf8))
        #expect(round.spoken)
    }
}
