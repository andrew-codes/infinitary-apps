import Foundation
import os

/// The app's changes to the widget's record, made one at a time off the main thread (docs/ios.md, "The Home Screen
/// widget"), since the Keychain can keep its caller waiting. Once they catch up, both slots hold what making each change
/// at once, in the order asked, would have left: a computer the phone let go of is never named by an older save landing
/// after its removal. Facts still waiting when newer ones come right behind them are never written.
public final class PhoneGlanceSaves: Sendable {
    public enum Change: Sendable {
        /// What Home shows now.
        case shown(PhoneGlance)
        /// No computer shows; the record that says so.
        case none(PhoneGlance)
        /// A computer the app does not show was forgotten, by its pin, with the record for when the widget still names it.
        case forgot(String, none: PhoneGlance)
        /// A push's facts.
        case pushed(PhoneGlance)
    }

    /// The two slots' reads and writes: the Keychain's, or a test's.
    public struct Slots: Sendable {
        let read: @Sendable (PhoneGlance.Slot) throws -> PhoneGlance?
        let save: @Sendable (PhoneGlance, PhoneGlance.Slot) throws -> Void
        let forget: @Sendable (PhoneGlance.Slot) throws -> Void

        public init(read: @escaping @Sendable (PhoneGlance.Slot) throws -> PhoneGlance?,
                    save: @escaping @Sendable (PhoneGlance, PhoneGlance.Slot) throws -> Void,
                    forget: @escaping @Sendable (PhoneGlance.Slot) throws -> Void) {
            self.read = read; self.save = save; self.forget = forget
        }

        public static let keychain = Slots(read: { try PhoneGlanceStore.read($0) }, save: { try PhoneGlanceStore.save($0, in: $1) },
                                           forget: { try PhoneGlanceStore.forget($0) })
    }

    private struct Waiting { var change: Change; var done: [@Sendable () -> Void] }
    private let waiting = OSAllocatedUnfairLock(initialState: [Waiting]())
    private let slots: Slots
    private let run: @Sendable (@escaping @Sendable () -> Void) -> Void
    private let redraw: @Sendable () -> Void

    /// `run` runs each piece of work later, one at a time and in order; `redraw` asks for the widget to be drawn again.
    public init(slots: Slots = .keychain, run: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void, redraw: @escaping @Sendable () -> Void) {
        self.slots = slots; self.run = run; self.redraw = redraw
    }

    /// Asks for `change`; `done` runs once it is made, refused or passed over for newer facts.
    public func add(_ change: Change, done: (@Sendable () -> Void)? = nil) {
        let done = done.map { [$0] } ?? []
        let joined = waiting.withLock { waiting in
            if case .shown = change, let last = waiting.last, case .shown = last.change {
                waiting[waiting.count - 1] = Waiting(change: change, done: last.done + done)
                return true
            }
            waiting.append(Waiting(change: change, done: done))
            return false
        }
        if !joined { run { self.makeNext() } }
    }

    private func makeNext() {
        guard let next = waiting.withLock({ $0.isEmpty ? nil : $0.removeFirst() }) else { return }
        // A write the Keychain refuses, such as before the first unlock, is tried again at the next change.
        if (try? make(next.change)) == true { redraw() }
        next.done.forEach { $0() }
    }

    /// True when the widget may have something new to draw.
    private func make(_ change: Change) throws -> Bool {
        switch change {
        case .shown(let glance):
            try slots.save(glance, .app)
            return true
        case .none(let none):
            try showNone(none)
            return true
        case .forgot(let pin, let none):
            var shownNone = false
            try PhoneGlanceStore.forgot(pin, shown: { try slots.read(.app) }, kept: { try slots.read(.push) },
                                        showNone: { try showNone(none); shownNone = true }, forgetPushed: { try slots.forget(.push) })
            return shownNone
        case .pushed(let glance):
            return try PhoneGlanceStore.keepPushed(glance, shown: { try slots.read(.app) }, kept: { try slots.read(.push) },
                                                   save: { try slots.save($0, .push) })
        }
    }

    private func showNone(_ none: PhoneGlance) throws {
        try PhoneGlanceStore.showNone(none, saveApp: { try slots.save($0, .app) }, forgetPushed: { try slots.forget(.push) })
    }
}
