import AVFAudio
import Foundation
import Testing
@testable import InfinitaryKit

/// The captain's report (INF-17105): "the first audio response cannot be heard", "the response comes back and the user
/// cannot hear anything". iOS stops a call's audio engine by itself on a route change ("the engine stops itself (see
/// `AVAudioEngine(stop)`)", Apple's AVAudioEngine.h).
/// Data: Apple's own engine and player, rendering without a device; pieces in the shape a call's voice comes in, 24 kHz
/// mono floats a tenth of a second long, each at a level of its own so the test hears which one plays.
@Suite struct PhoneCallVoiceTests {
    enum Event: CaseIterable, Sendable {
        /// The next piece of the reply comes.
        case piece
        /// The phone plays a piece and a half, or what there is.
        case plays
        /// iOS stops the engine, and no notice has come yet.
        case stops
        /// The call starts the engine again.
        case starts
        /// The person talks over the voice.
        case cut
    }

    /// One call's voice on Apple's engine, which plays only when asked.
    final class Call: @unchecked Sendable {
        static let format = AVAudioFormat(standardFormatWithSampleRate: Double(PhoneContract.callAudioOutRate), channels: 1)!
        static let half = AVAudioFrameCount(PhoneContract.callAudioOutRate / 20)
        let queue = DispatchQueue(label: "test call voice")
        let engine = AVAudioEngine()
        let voice: PhoneCallVoice
        private var pieces = 0

        init() throws {
            let queue = queue
            // Before the voice joins the engine, so a computer with no sound output runs this too.
            try engine.enableManualRenderingMode(.offline, format: Self.format, maximumFrameCount: Self.half)
            voice = PhoneCallVoice(on: engine, format: Self.format, later: { work in queue.async(execute: work) })
            try start()
        }

        func start() throws { try queue.sync { try engine.start(); voice.begin() } }
        func stop() { queue.sync { engine.stop() } }
        func cut() { queue.sync { voice.cut() } }
        func piece() {
            pieces += 1
            let piece = AVAudioPCMBuffer(pcmFormat: Self.format, frameCapacity: Self.half * 2)!
            piece.frameLength = Self.half * 2
            for index in 0..<Int(piece.frameLength) { piece.floatChannelData![0][index] = Float(pieces) / 16 }
            queue.sync { voice.say(piece) }
        }

        /// Which piece sounds in each half of a piece the phone plays, for `halves` that sound, or fewer once it has gone
        /// silent for ten. The player notices a piece it was just given on a thread of its own, and on a busy Mac ten
        /// silent halves can render before that thread runs, so the first `due` halves are waited for by the clock.
        func hear(_ halves: Int, due: Int) throws -> [Int] {
            let limit = Date().addingTimeInterval(5)
            var heard: [Int] = [], silent = 0
            while heard.count < halves && (silent < 10 || heard.count < due && Date() < limit) {
                let out = AVAudioPCMBuffer(pcmFormat: Self.format, frameCapacity: Self.half)!
                #expect(try engine.renderOffline(Self.half, to: out) == .success)
                let samples = UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength))
                let level = try #require(samples.first)
                #expect(samples.allSatisfy { $0 == level }, "Two pieces sound at once")
                if level == 0 { silent += 1 } else { silent = 0; heard.append(Int(level * 16)) }
            }
            return heard
        }

        /// The player calls back on a thread of its own; waits until it has for all but `left` pieces.
        func settle(left: Int) -> Bool {
            let limit = Date().addingTimeInterval(5)
            while queue.sync(execute: { voice.unplayed }) != left {
                if Date() > limit { return false }
                usleep(50)
            }
            return true
        }
    }

    // The traced calls: iOS stopped the engine as the call's sound opened, and only the reply after the person's next
    // words was heard.
    @Test func theFirstReplyIsHeardAfterThePhoneRestartedItsSound() throws {
        let call = try Call()
        call.stop()
        try call.start()
        call.piece()
        #expect(try call.hear(3, due: 2) == [1, 1], "The reply played as silence")
    }

    // "Make sure the audio can actually be heard": in every order of a reply's pieces, the phone's playing, its stops and
    // restarts and the person talking over it, each piece is heard in order, a piece a stop broke off from its start again.
    @Test func everyPieceIsHeardInOrderHoweverThePhoneRestartsItsSound() throws {
        var orders = 0
        func follow(_ events: [Event]) throws {
            let call = try Call()
            var running = true, given = 0, waiting: [Int] = [], broken = false
            for event in events {
                switch event {
                case .piece: given += 1; waiting.append(given); call.piece()
                case .stops: running = false; broken = false; call.stop()
                case .starts: running = true; try call.start()
                case .cut: waiting = []; broken = false; call.cut()
                case .plays:
                    var expected: [Int] = []
                    while expected.count < 3, let piece = waiting.first {
                        expected.append(piece)
                        if broken { waiting.removeFirst() }
                        broken.toggle()
                    }
                    let heard = try call.hear(3, due: expected.count)
                    #expect(heard == expected, "\(events)")
                    try #require(call.settle(left: waiting.count), "\(events)")
                }
            }
            orders += 1
        }
        /// Every order in which each event can happen: nothing plays or stops on a stopped engine, nor starts a running one.
        func extend(_ events: [Event], running: Bool, left: Int) throws {
            if left == 0 { return try follow(events) }
            for event in Event.allCases where event == .piece || event == .cut || (event == .starts) != running {
                try extend(events + [event], running: event == .starts || (running && event != .stops), left: left - 1)
            }
        }
        try extend([], running: true, left: 5)
        #expect(orders == 725)
    }
}
