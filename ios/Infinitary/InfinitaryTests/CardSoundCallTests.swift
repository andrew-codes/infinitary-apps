import Foundation
import InfinitaryKit
import XCTest
@testable import Infinitary

/// A call with the first mate holds the phone's one sound session as play and record, with its microphone
/// (`PhoneCallSound`). Setting it to playback for a card's sound clip would turn that microphone off, and ending it
/// would stop the call's sound, so a clip touches the session only at a moment when no call is on (INF-17857).
@MainActor final class CardSoundCallTests: XCTestCase {
    /// Every case of a call on or off at each moment a clip would touch the session: its start, a pause, playing on, its
    /// end, and a replay that is then stopped. The stand-in clock plays in place of the sound output, as on the phone check.
    func testAClipTouchesTheSoundSessionOnlyWhenNoCallIsOn() async throws {
        // Longer than the two waits before the seek below can last together (`phoneRequestBudget` caps each at 400
        // seconds), so even on a stalled simulator the clip never ends before the test seeks to its end.
        let wav = Self.silence(seconds: 900)
        for calls in 0..<32 {
            let onCall = (0..<5).map { calls & (1 << $0) != 0 }
            let phone = Phone()
            let sound = CardSound(session: .init(take: { phone.ask("take") }, letGo: { phone.ask("let go") }), standIn: true)
            let started = "a call on at each moment: \(onCall)"
            func asked(_ moment: Int, _ expected: [String]) async {
                await Self.settled()
                XCTAssertEqual(phone.taken(), onCall[moment] ? [] : expected, "moment \(moment), \(started)")
            }

            phone.onCall = onCall[0]
            sound.play(card: "card-1", payload: .object(["src": .string("app-frame://media/bell.wav"), "caption": .string("Bell")]),
                       onCall: { phone.onCall }, load: { _ in (wav, "audio/wav") })
            try await wait("The clip never played, \(started)") { sound.state == .playing }
            await asked(0, ["take"])

            phone.onCall = onCall[1]
            sound.pause()
            await asked(1, ["let go"])

            phone.onCall = onCall[2]
            sound.toggle()
            try await wait("The clip never played on, \(started)") { sound.state == .playing }
            await asked(2, ["take"])

            phone.onCall = onCall[3]
            sound.seek(to: sound.length - 0.1)
            try await wait("The clip never ended, \(started)") { sound.state == .ended }
            await asked(3, ["let go"])

            phone.onCall = onCall[4]
            sound.toggle()
            try await wait("The clip never played again, \(started)") { sound.state == .playing }
            sound.stop()
            await asked(4, ["take", "let go"])
        }
    }

    /// What the clip asked of the phone's sound session, from the player's own queue, and whether a call is on.
    private final class Phone: @unchecked Sendable {
        private let lock = NSLock()
        private var asked: [String] = []
        @MainActor var onCall = false
        func ask(_ what: String) { lock.withLock { asked.append(what) } }
        func taken() -> [String] { lock.withLock { defer { asked = [] }; return asked } }
    }

    /// Whatever the clip handed the player's queue has run.
    private static func settled() async {
        await withCheckedContinuation { done in CardSound.Output.run { done.resume() } }
    }

    /// A mono 16-bit WAV of silence.
    private static func silence(seconds: Double) -> Data {
        let rate = 8_000, samples = Int(Double(rate) * seconds), bytes = samples * 2
        var data = Data()
        func put<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36 + bytes)); data.append(contentsOf: Array("WAVEfmt ".utf8))
        put(UInt32(16)); put(UInt16(1)); put(UInt16(1)); put(UInt32(rate)); put(UInt32(rate * 2)); put(UInt16(2)); put(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); put(UInt32(bytes)); data.append(Data(count: bytes))
        return data
    }

    private func wait(_ failure: String, until met: () -> Bool) async throws {
        var deadline = PhoneWaitDeadline(20)
        while !met() {
            if deadline.expired() { XCTFail(failure); throw CancellationError() }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
    }
}
