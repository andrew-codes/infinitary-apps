import AVFoundation
import InfinitaryKit

/// The phone's microphone and loudspeaker for a call with the first mate (docs/live-voice.md, "From a phone"), through
/// the phone's own voice processing, so the first mate's voice on the loudspeaker is not heard as the captain's.
@MainActor final class PhoneCallSound: PhoneCallAudio {
    // i18n-exempt: a queue's name in crash reports, not shown
    private let keeper = PhoneCallSoundKeeper(label: "call sound", changes: .AVAudioEngineConfigurationChange,
                                              routes: AVAudioSession.routeChangeNotification)
    private let meter = CallMeter()
    private var watching: [NSObjectProtocol] = []
    /// What has been queued so far, on `ProcessInfo.systemUptime`'s clock.
    private var playback = PhoneCallPlayback()

    func allowed() async -> Bool { await AVAudioApplication.requestRecordPermission() }

    func start(hear: @escaping @MainActor ([Float]) -> Void, lost: @escaping @MainActor () -> Void,
               played: @escaping @MainActor (PhoneCallOutput) -> Void) async throws {
        stop()
        let meter = meter
        // Headphones coming or going stop the engine; the keeper starts it again at the new route's rate.
        // Headphones coming or going also move the voice, which the keeper keeps off the earpiece.
        try await keeper.open(make: { [keeper] in
            try CallEngine(meter: meter, later: { [weak keeper] work in keeper?.use { _ in work() } })
        }, hear: hear, lost: lost, played: played)
        let centre = NotificationCenter.default
        watching = [
            // A phone call or another app took the sound.
            centre.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { note in
                guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
                MainActor.assumeIsolated { lost() }
            },
            centre.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { lost() }
            },
        ]
    }

    func play(_ pcm: Data, reply: String?) {
        playback.play(pcm, reply: reply, now: Self.now)
        keeper.use { $0?.play(pcm) }
    }

    func played(_ reply: String) -> PhoneCallPlayed? { playback.played(reply, now: Self.heard) }

    func cut() { playback.cut(now: Self.heard); keeper.use { $0?.cut() } }

    func stop() {
        for watch in watching { NotificationCenter.default.removeObserver(watch) }
        watching = []
        playback = PhoneCallPlayback()
        keeper.close()
    }

    private static var now: Double { ProcessInfo.processInfo.systemUptime }
    /// The moment of that clock the captain hears now: the output plays a little late, a Bluetooth headset later still.
    private static var heard: Double { now - AVAudioSession.sharedInstance().outputLatency }

    var speaking: Bool { playback.speaking(now: Self.now) }
    var level: Double { meter.level }
}

/// How loud the first mate's voice plays now, set from the player's tap and read on each drawn frame.
private final class CallMeter: @unchecked Sendable {
    private let lock = NSLock()
    private var loudness = 0.0
    var level: Double {
        get { lock.withLock { loudness } }
        set { lock.withLock { loudness = newValue } }
    }
}

/// The audio engine behind `PhoneCallSound`, which its keeper calls on one queue off the main thread, in the order asked.
private final class CallEngine: PhoneCallSoundEngine {
    private let engine = AVAudioEngine(), voice: PhoneCallVoice
    var hear: @Sendable ([Float]) -> Void = { _ in }
    private let meter: CallMeter

    /// Opens the phone's sound for a call. Turning voice processing on makes iOS post a change of the engine, so it is
    /// turned on here, once, and never when the engine listens again. `later` runs what it is given on the keeper's queue.
    init(meter: CallMeter, later: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void) throws {
        self.meter = meter
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try session.setActive(true)
            // Both ends of the engine share the phone's echo canceller. Without it the call would hear itself, so a phone
            // that refuses it opens no call.
            try engine.inputNode.setVoiceProcessingEnabled(true)
        } catch {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            throw error
        }
        voice = PhoneCallVoice(on: engine, format: Self.speech, later: later)
        voice.player.installTap(onBus: 0, bufferSize: 1024, format: Self.speech) { buffer, _ in
            guard let samples = buffer.floatChannelData?[0] else { return }
            meter.level = PhoneSpeechGate.loudness(UnsafeBufferPointer(start: samples, count: Int(buffer.frameLength)))
        }
    }

    var noticed: AnyObject { engine }
    var running: Bool { engine.isRunning }

    /// A stopped engine keeps its microphone tap at the old route's format, so the tap is put in again at the new one's.
    func listen() throws {
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, let one = AVAudioFormat(standardFormatWithSampleRate: format.sampleRate, channels: 1),
              let converter = AVAudioConverter(from: one, to: Self.microphone) else { throw PhoneError.unavailable }
        let hear = hear
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 10), format: format) { buffer, _ in
            if let samples = Self.sixteen(buffer, one: one, converter: converter) { hear(samples) }
        }
        engine.prepare()
        try engine.start()
        voice.begin()
    }

    func halt() {
        engine.inputNode.removeTap(onBus: 0)
        voice.player.removeTap(onBus: 0)
        engine.stop(); voice.cut()
        meter.level = 0
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func play(_ pcm: Data) {
        guard let piece = Self.floats(pcm) else { return }
        voice.say(piece)
    }

    func cut() { voice.cut() }

    /// A tenth of a second of silence. `.dataPlayedBack` calls back once the output has played it, its latency counted.
    func sound(playedOut: @escaping @Sendable () -> Void) {
        let frames = AVAudioFrameCount(PhoneContract.callAudioOutRate / 10)
        guard let silence = AVAudioPCMBuffer(pcmFormat: Self.speech, frameCapacity: frames),
              let samples = silence.floatChannelData?[0] else { return }
        silence.frameLength = frames
        samples.update(repeating: 0, count: Int(frames))
        voice.player.scheduleBuffer(silence, completionCallbackType: .dataPlayedBack) { _ in playedOut() }
    }

    var output: PhoneCallOutput {
        guard let port = AVAudioSession.sharedInstance().currentRoute.outputs.first?.portType else { return .other }
        return switch port {
        case .builtInSpeaker: .loudspeaker
        case .builtInReceiver: .earpiece
        case .headphones, .usbAudio, .lineOut: .wired
        case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: .bluetooth
        default: .other
        }
    }

    /// `.defaultToSpeaker` alone may leave a call on the earpiece under voice processing, so the keeper asks for the
    /// loudspeaker itself.
    func toLoudspeaker() throws { try AVAudioSession.sharedInstance().overrideOutputAudioPort(.speaker) }

    private static let speech = AVAudioFormat(standardFormatWithSampleRate: Double(PhoneContract.callAudioOutRate), channels: 1)!
    private static let microphone = AVAudioFormat(standardFormatWithSampleRate: Double(PhoneContract.callAudioInRate), channels: 1)!

    /// The first channel at 16 kHz: with voice processing on, some phones give the microphone more channels than one.
    private static func sixteen(_ buffer: AVAudioPCMBuffer, one: AVAudioFormat, converter: AVAudioConverter) -> [Float]? {
        guard let from = buffer.floatChannelData?[0], let mono = AVAudioPCMBuffer(pcmFormat: one, frameCapacity: buffer.frameLength),
              let to = mono.floatChannelData?[0] else { return nil }
        mono.frameLength = buffer.frameLength
        to.update(from: from, count: Int(buffer.frameLength))
        let room = AVAudioFrameCount(Double(buffer.frameLength) * microphone.sampleRate / one.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: microphone, frameCapacity: room) else { return nil }
        var given = false, problem: NSError?
        converter.convert(to: out, error: &problem) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true; status.pointee = .haveData
            return mono
        }
        guard problem == nil, let samples = out.floatChannelData?[0], out.frameLength > 0 else { return nil }
        return Array(UnsafeBufferPointer(start: samples, count: Int(out.frameLength)))
    }

    /// 16-bit little-endian speech as a buffer the player takes.
    private static func floats(_ pcm: Data) -> AVAudioPCMBuffer? {
        let count = pcm.count / 2
        guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: speech, frameCapacity: AVAudioFrameCount(count)),
              let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = AVAudioFrameCount(count)
        pcm.withUnsafeBytes { bytes in
            for index in 0..<count {
                samples[index] = Float(Int16(littleEndian: bytes.loadUnaligned(fromByteOffset: index * 2, as: Int16.self))) / 32_768
            }
        }
        return buffer
    }
}

#if targetEnvironment(simulator)
/// The isolated phone gate's sound: a simulator has no voice processing, and its microphone is the computer's own. The
/// captain speaks one steady tone, or, given a folder, the speech files put there (16 kHz 16-bit mono, `say-1.pcm` and
/// on), each once; the folder's `played` keeps how much speech the phone was given to play.
@MainActor final class PhoneCallStandInSound: PhoneCallAudio {
    private let folder: URL?
    private var speech: Task<Void, Never>?
    private var queue: [Float] = []
    private var next = 1
    private var played = 0
    private var playback = PhoneCallPlayback()

    static var asked: PhoneCallStandInSound? {
        let environment = ProcessInfo.processInfo.environment
        guard environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1", let speech = environment["INFINITARY_TEST_CALL_SPEECH"] else { return nil }
        return PhoneCallStandInSound(folder: speech == "tone" ? nil : URL(filePath: speech))
    }
    private init(folder: URL?) { self.folder = folder }

    func allowed() async -> Bool { ProcessInfo.processInfo.environment["INFINITARY_TEST_CALL_REFUSED"] != "1" }
    /// It plays on no output a phone has, so it says none.
    func start(hear: @escaping @MainActor ([Float]) -> Void, lost: @escaping @MainActor () -> Void,
               played: @escaping @MainActor (PhoneCallOutput) -> Void) async throws {
        speech = Task {
            while !Task.isCancelled {
                hear(piece())
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }
    func play(_ pcm: Data, reply: String?) {
        playback.play(pcm, reply: reply, now: ProcessInfo.processInfo.systemUptime)
        played += pcm.count
        if let folder { try? Data("\(played)".utf8).write(to: folder.appending(path: "played")) }
    }
    func played(_ reply: String) -> PhoneCallPlayed? { playback.played(reply, now: ProcessInfo.processInfo.systemUptime) }
    func cut() { playback.cut(now: ProcessInfo.processInfo.systemUptime) }
    func stop() { speech?.cancel(); speech = nil; queue = []; playback = PhoneCallPlayback() }
    var speaking: Bool { playback.speaking(now: ProcessInfo.processInfo.systemUptime) }
    var level: Double { speaking ? 0.5 : 0 }

    private func piece() -> [Float] {
        let count = PhoneContract.callAudioInRate / 10
        guard let folder else { return (0..<count).map { 0.2 * sin(Float($0) * 2 * .pi * 220 / Float(PhoneContract.callAudioInRate)) } }
        if queue.isEmpty, let file = try? Data(contentsOf: folder.appending(path: "say-\(next).pcm")) {
            next += 1
            queue = file.withUnsafeBytes { bytes in
                (0..<file.count / 2).map { Float(Int16(littleEndian: bytes.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self))) / 32_768 }
            }
        }
        let said = Array(queue.prefix(count))
        queue.removeFirst(said.count)
        return said + [Float](repeating: 0, count: count - said.count)
    }
}
#endif
