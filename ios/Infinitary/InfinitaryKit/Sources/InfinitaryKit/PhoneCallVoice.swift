import AVFAudio

/// The first mate's voice on a call's audio engine (docs/live-voice.md, "From a phone"), called on one queue, the
/// call's own.
///
/// iOS stops the engine whenever the call's route changes. Its player then goes on saying it plays, but once the engine
/// runs again it gives out only silence, whatever it is given, until the player itself is stopped and started. The stop
/// also drops what the player held. So the voice begins anew after every start of the engine, and says again what the
/// phone had not played.
public final class PhoneCallVoice: @unchecked Sendable {
    public let player = AVAudioPlayerNode()
    private let engine: AVAudioEngine
    private let later: @Sendable (@escaping @Sendable () -> Void) -> Void
    /// What the player was given and has not played, in order.
    private var held: [(id: Int, piece: AVAudioPCMBuffer)] = []
    private var ids = 0

    /// `later` runs what it is given on the queue the voice is called on.
    public init(on engine: AVAudioEngine, format: AVAudioFormat, later: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void) {
        self.engine = engine; self.later = later
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
    }

    /// How many pieces the phone has still to play.
    var unplayed: Int { held.count }

    /// Speaks, after each start of the engine.
    public func begin() {
        let unplayed = held
        held = []
        player.stop()
        for one in unplayed { say(one.piece) }
        player.play()
    }

    /// Plays a piece of speech after what is queued.
    public func say(_ piece: AVAudioPCMBuffer) {
        ids += 1
        let id = ids
        held.append((id, piece))
        let played: @Sendable () -> Void = { [weak self] in self?.played(id) }
        player.scheduleBuffer(piece, completionCallbackType: .dataRendered) { [later] _ in later(played) }
    }

    /// Drops what is queued. A player started on a stopped engine throws, and the engine is stopped from the moment iOS
    /// stops it until the call starts it again.
    public func cut() {
        held = []
        player.stop()
        if engine.isRunning { player.play() }
    }

    /// The player calls back for a piece it played and for one it dropped as the engine stopped alike, so a call back
    /// while the engine is stopped leaves its piece to be said again.
    private func played(_ id: Int) {
        guard engine.isRunning else { return }
        held.removeAll { $0.id == id }
    }
}
