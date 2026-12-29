import Foundation

/// The audio engine under a call's sound, as `PhoneCallSoundKeeper` drives it: the iPhone's is `AVAudioEngine` with the
/// phone's voice processing on (PhoneCallSound.swift). The keeper calls it on its own queue alone.
public protocol PhoneCallSoundEngine: AnyObject {
    /// The object the phone's notice of a change names.
    var noticed: AnyObject { get }
    /// The phone stops the engine whenever the route's channels or rate change, and only then says so.
    var running: Bool { get }
    /// Gets each piece the microphone hears, 16 kHz mono, from any thread; set once, before the engine first listens.
    var hear: @Sendable ([Float]) -> Void { get set }
    /// Listens at the route's present rate and plays, from stopped: once it is made, and again after each stop the phone made.
    func listen() throws
    /// Stops listening and playing for good, and gives the phone its sound back.
    func halt()
    /// Plays a piece of the first mate's speech, 24 kHz 16-bit mono, after what is queued.
    func play(_ pcm: Data)
    /// Drops what is queued to play: the captain talked over it.
    func cut()
    /// Plays a moment of silence after what is queued, and calls `playedOut` from any thread once the phone's output has
    /// played it, or once the player stopped before it could.
    func sound(playedOut: @escaping @Sendable () -> Void)
    /// Where the phone plays the call's sound now.
    var output: PhoneCallOutput { get }
    /// Moves the call's sound from the earpiece to the loudspeaker until the sound closes or the route changes.
    func toLoudspeaker() throws
}

/// Keeps one call's sound running through the phone's own changes to it (docs/live-voice.md, "From a phone").
///
/// A call with the first mate is held at arm's length, so its voice plays on the loudspeaker unless a headset, USB or
/// Bluetooth device takes it: after the engine first runs and after each of `routes`, the keeper moves sound that is on
/// the earpiece to the loudspeaker, and says where the voice plays whenever that changes.
///
/// iOS stops a call's audio engine and posts `changes` whenever the route's channels or rate change, and turning voice
/// processing on is one such change; the engine then stays stopped until something starts it. So the keeper listens for
/// the notice before the engine is made, and a notice that comes while the engine is made and started waits on the
/// keeper's one queue until it runs. It starts the same engine again, which turns nothing on, so no notice of its own
/// follows; making a new engine for each notice would turn voice processing on again and set off another notice, without
/// end.
///
/// The sound is open only once the phone has played out a moment of silence through the running engine, so the call
/// comes on only when its first reply can be heard; an engine started again before then plays one out again. Sound that
/// has not played out within `soundLimit` opens no call.
public final class PhoneCallSoundKeeper: @unchecked Sendable {
    private let queue: DispatchQueue
    private let center: NotificationCenter
    private let changes: Notification.Name
    /// Seconds.
    private let soundLimit: TimeInterval
    /// Read and written on `queue` alone.
    private var engine: (any PhoneCallSoundEngine)?
    /// The open waiting for the first silence to play out, and which one it waits for; on `queue` alone.
    private var opening: CheckedContinuation<Void, Error>?
    private var opens = 0
    private var sounding = 0
    private var lost: (@MainActor () -> Void)?
    private var played: (@MainActor (PhoneCallOutput) -> Void)?
    /// Where the voice played as `played` was last told; read and written on `queue` alone.
    private var told: PhoneCallOutput?
    private let lock = NSLock()
    /// Guarded by `lock`: opened and closed from the caller, the notice comes on the phone's own thread.
    private var watch: [NSObjectProtocol] = []
    private let routes: Notification.Name?

    /// `routes` is the phone's notice that its sound moved to another output, such as a headset plugged in or taken out.
    public init(label: String, changes: Notification.Name, routes: Notification.Name? = nil, center: NotificationCenter = .default,
                soundLimit: TimeInterval = 5) {
        queue = DispatchQueue(label: label)
        self.changes = changes
        self.routes = routes
        self.center = center
        self.soundLimit = soundLimit
    }

    /// Makes the engine and starts it, and returns once its first sound has played out. `hear` gets what the microphone
    /// hears as it is heard, while the sound opens too, so the call can drop it: held until then, it would be sent once the
    /// call is on. `lost` runs once if a change leaves an engine that cannot run again; `played` gets where the voice plays
    /// once it runs and again on each change. Both `hear` and `played` run in order.
    public func open(make: @escaping @Sendable () throws -> any PhoneCallSoundEngine,
                     hear: @escaping @MainActor ([Float]) -> Void = { _ in }, lost: @escaping @MainActor () -> Void,
                     played: @escaping @MainActor (PhoneCallOutput) -> Void = { _ in }) async throws {
        var watch = [center.addObserver(forName: changes, object: nil, queue: nil) { [weak self] note in
            self?.changed((note.object as AnyObject?).map(ObjectIdentifier.init))
        }]
        if let routes {
            watch.append(center.addObserver(forName: routes, object: nil, queue: nil) { [weak self] _ in self?.moved() })
        }
        lock.withLock {
            for before in self.watch { center.removeObserver(before) }
            self.watch = watch
        }
        do {
            try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
                queue.async {
                    do {
                        let engine = try make()
                        engine.hear = { piece in DispatchQueue.main.async { MainActor.assumeIsolated { hear(piece) } } }
                        self.engine = engine
                        self.lost = lost
                        self.played = played
                        try engine.listen()
                        self.aloud()
                        self.opens += 1
                        let open = self.opens
                        self.opening = done
                        self.ask()
                        self.queue.asyncAfter(deadline: .now() + self.soundLimit) {
                            guard self.opens == open, self.opening != nil else { return }
                            self.shut()
                        }
                    } catch {
                        self.shut()
                        done.resume(throwing: error)
                    }
                }
            }
        } catch {
            unwatch()
            throw error
        }
    }

    /// Runs on the keeper's queue after everything asked before it, with the engine while the sound is open.
    public func use(_ body: @escaping @Sendable ((any PhoneCallSoundEngine)?) -> Void) { queue.async { body(self.engine) } }

    public func close() {
        unwatch()
        queue.async { self.shut() }
    }

    private func changed(_ noticed: ObjectIdentifier?) {
        queue.async {
            // A notice of another engine, or of a change this engine came through still running, needs nothing.
            guard let engine = self.engine, noticed == ObjectIdentifier(engine.noticed), !engine.running else { return }
            do { try engine.listen(); self.aloud(); self.ask() } catch {
                let lost = self.lost
                self.shut()
                if let lost { Task { @MainActor in lost() } }
            }
        }
    }

    private func moved() { queue.async { self.aloud() } }

    /// While the sound opens, plays out a moment of silence through the engine as it runs now; runs on `queue`.
    private func ask() {
        guard let engine, opening != nil else { return }
        sounding += 1
        let asked = sounding
        engine.sound { [weak self] in
            guard let self else { return }
            self.queue.async {
                // A player stopped under it, or an engine stopped or started again since, says nothing of the sound now.
                guard asked == self.sounding, let opening = self.opening, self.engine?.running == true else { return }
                self.opening = nil
                opening.resume()
            }
        }
    }

    /// Moves the earpiece to the loudspeaker and says where the voice plays if that changed; runs on `queue`.
    private func aloud() {
        guard let engine else { return }
        var now = engine.output
        if now == .earpiece {
            // A phone that refuses the move plays the call on the earpiece, and the call goes on there; `played` then
            // says earpiece, so the home's trace shows it.
            do { try engine.toLoudspeaker(); now = engine.output } catch {}
        }
        guard now != told, let played else { return }
        told = now
        // The main queue runs what it is given in order, so the last output said is the one in use.
        DispatchQueue.main.async { MainActor.assumeIsolated { played(now) } }
    }

    private func unwatch() {
        lock.withLock {
            for watch in watch { center.removeObserver(watch) }
            watch = []
        }
    }

    private func shut() {
        engine?.halt()
        engine = nil
        sounding += 1
        if let opening {
            self.opening = nil
            opening.resume(throwing: PhoneError.unavailable)
        }
        lost = nil
        played = nil
        told = nil
    }
}
