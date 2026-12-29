import AVFoundation
import SwiftUI
import XCTest
@testable import Infinitary

/// The captain's report from an iPhone with silent mode on: "i tried to play the clips on this card but i can't hear
/// anything". Drives the shipped player over two real recordings, one with a sound track and one without
/// (tests/fixtures/demo). A simulator has no silent switch, so these read what the phone's sound session is set to and
/// asked for, never what is heard.
@MainActor final class CardRecordingSoundTests: XCTestCase {
    /// The session's category decides what the silent switch does: an app's own default, solo ambient, is muted by it and
    /// playback is not. A recording with no sound also mixes, so another app's music goes on.
    func testARecordingIsReadiedToSoundWithTheSilentSwitchOnBeforeItPlays() async throws {
        let session = AVAudioSession.sharedInstance()
        for sounding in [true, false] {
            try session.setCategory(.soloAmbient)
            let recording = MemoryCardRecording(bytes: try bytes(sounding: sounding), onCall: { false })
            recording.player.appliesMediaSelectionCriteriaAutomatically = false
            await recording.readySound()
            XCTAssertEqual(recording.player.timeControlStatus, .paused, "Nothing plays before the session is ready")
            XCTAssertEqual(session.category, .playback, "sounding: \(sounding)")
            XCTAssertEqual(session.categoryOptions.contains(.mixWithOthers), !sounding, "sounding: \(sounding)")
        }
    }

    /// Every case of: a recording with sound or without, and a call on or off at each of the four moments that touch the
    /// phone's sound - opening, the player's own pause, the recording's end and closing it as it plays again.
    /// The rules: a recording with sound lets the phone's sound go at each stop, one without never does, and neither
    /// touches the sound session at a moment when a call is on.
    func testARecordingLetsTheSoundGoAtEachStopAndNeverTouchesACalls() async throws {
        let window = try await shownWindow()
        // Out of the scene as well as hidden, or the next window test fails (PhoneCardDeckPlaceTests).
        defer { window.isHidden = true; window.rootViewController = nil; window.windowScene = nil }
        for sounding in [true, false] {
            let bytes = try bytes(sounding: sounding)
            for calls in 0..<16 {
                let onCall = (0..<4).map { calls & (1 << $0) != 0 }
                let phone = Phone()
                var recording: MemoryCardRecording? = MemoryCardRecording(
                    bytes: bytes, onCall: { phone.onCall },
                    ready: { phone.asked.append($0 ? "ready" : "ready mixing") }, end: { phone.asked.append("let go") })
                let player = try XCTUnwrap(recording).player
                player.appliesMediaSelectionCriteriaAutomatically = false
                let started = "sounding: \(sounding), a call on at each moment: \(onCall)"
                func asked(_ moment: Int, _ expected: String?) {
                    XCTAssertEqual(phone.asked, onCall[moment] ? [] : expected.map { [$0] } ?? [], "moment \(moment), \(started)")
                    phone.asked = []
                }
                let stop = sounding ? "let go" : nil

                phone.onCall = onCall[0]
                await recording?.readySound()
                asked(0, sounding ? "ready" : "ready mixing")

                window.rootViewController = UIHostingController(
                    rootView: CardRecordingPlayer(recording: try XCTUnwrap(recording), play: true))
                // From here only the viewer keeps the recording, as in the app.
                recording = nil
                try await wait("The recording never started, \(started)") { player.timeControlStatus == .playing }
                phone.onCall = onCall[1]
                player.pause()
                asked(1, stop)

                phone.onCall = onCall[2]
                let length = try await XCTUnwrap(player.currentItem).asset.load(.duration)
                await player.seek(to: length - CMTime(value: 1, timescale: 10), toleranceBefore: .zero, toleranceAfter: .zero)
                player.play()
                try await wait("The recording never ended, \(started)") { player.timeControlStatus == .paused }
                asked(2, stop)

                phone.onCall = onCall[3]
                await player.seek(to: .zero)
                player.play()
                try await wait("The recording never played again, \(started)") { player.timeControlStatus == .playing }
                window.rootViewController = nil
                try await wait("Closing the viewer never paused the recording, \(started)") { player.timeControlStatus == .paused }
                asked(3, stop)
            }
        }
    }

    /// What the recording asked of the phone's sound, and whether a call is on.
    private final class Phone { var onCall = false; var asked: [String] = [] }

    /// The check's simulators run on machines with no sound output, where a player waits minutes for one as soon as it
    /// has loaded a sound track that is on. So the recording's own header marks its sound track off, and each test keeps
    /// its player from picking the track itself (`appliesMediaSelectionCriteriaAutomatically`): the app still finds the
    /// track, and the player opens no sound output for it.
    private func bytes(sounding: Bool) throws -> Data {
        let name = sounding ? "moving-box-sound" : "moving-box"
        var bytes = try Data(contentsOf: XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "mp4")))
        if sounding {
            // The last track header is the sound's; a version byte and three bytes of flags follow its name, "on" the lowest.
            let header = try XCTUnwrap(bytes.range(of: Data("tkhd".utf8), options: .backwards))
            bytes[header.upperBound + 3] &= ~1
        }
        return bytes
    }

    private func shownWindow() async throws -> UIWindow {
        var scene: UIWindowScene?
        // The host app may still be connecting its scene when the first test starts.
        try await wait("The app connected no scene") {
            scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
            return scene != nil
        }
        let window = UIWindow(windowScene: try XCTUnwrap(scene))
        window.makeKeyAndVisible()
        return window
    }

    private func wait(_ failure: String, until met: () -> Bool) async throws {
        var deadline = PhoneWaitDeadline(20)
        while !met() {
            if deadline.expired() { XCTFail(failure); throw CancellationError() }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
    }
}
