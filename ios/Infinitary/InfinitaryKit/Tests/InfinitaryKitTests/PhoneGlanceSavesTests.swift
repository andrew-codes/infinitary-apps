import Foundation
import os
import Testing
@testable import InfinitaryKit

/// The widget's record saved off the main thread (docs/ios.md, "The Home Screen widget"; INF-17652's approved plan, "save
/// the widget record on a background queue, newest wins, in order with removal"), checked over every case up to a small
/// bound on the real kit code. The expected record of each case is worked out from the rule's own words.
struct PhoneGlanceSavesTests {
    private static func record(_ pin: String?, at: Double, waiting: Int = 0) -> PhoneGlance {
        PhoneGlance(computer: pin.map { .init(pin: $0, name: "Computer \($0)") }, at: at, waiting: waiting, working: 0, open: 0,
                    cards: [], tasks: [], colors: nil)
    }

    private static let none = record(nil, at: 9)
    private static let changes: [PhoneGlanceSaves.Change] = [
        .shown(record("a", at: 1, waiting: 1)), .shown(record("a", at: 2, waiting: 2)), .shown(record("b", at: 1, waiting: 3)),
        .none(none), .forgot("a", none: none), .forgot("b", none: none),
        .pushed(record("a", at: 3, waiting: 4)), .pushed(record("a", at: 4, waiting: 5)), .pushed(record("b", at: 3, waiting: 6)),
    ]

    /// The two slots as the plain rules leave them after one change made at once.
    private struct Slots: Equatable {
        var app: PhoneGlance?, push: PhoneGlance?
        mutating func make(_ change: PhoneGlanceSaves.Change) {
            switch change {
            case .shown(let glance): app = glance
            case .none(let none): app = none; push = nil
            case .forgot(let pin, let none):
                if app?.computer?.pin == pin { app = none; push = nil } else if push?.computer?.pin == pin { push = nil }
            case .pushed(let glance):
                guard let pin = glance.computer?.pin, app?.computer?.pin == pin else { return }
                if push?.computer?.pin == pin, push!.at >= glance.at { return }
                push = glance
            }
        }
    }

    private final class Kept: Sendable {
        let slots = OSAllocatedUnfairLock(initialState: Slots())
        let line = OSAllocatedUnfairLock(initialState: [@Sendable () -> Void]())
        let saves = OSAllocatedUnfairLock(initialState: 0)
        let redraws = OSAllocatedUnfairLock(initialState: 0)
        /// The Keychain refuses each write, as it does before the phone's first unlock.
        let refuses = OSAllocatedUnfairLock(initialState: false)
        private struct Refused: Error {}
        private func asked() throws { if refuses.withLock({ $0 }) { throw Refused() } }

        func saver() -> PhoneGlanceSaves {
            PhoneGlanceSaves(slots: .init(
                read: { slot in self.slots.withLock { slot == .app ? $0.app : $0.push } },
                save: { glance, slot in
                    try self.asked()
                    self.saves.withLock { $0 += 1 }
                    self.slots.withLock { if slot == .app { $0.app = glance } else { $0.push = glance } }
                },
                forget: { slot in try self.asked(); self.slots.withLock { if slot == .app { $0.app = nil } else { $0.push = nil } } }
            ), run: { work in self.line.withLock { $0.append(work) } }, redraw: { self.redraws.withLock { $0 += 1 } })
        }

        /// The queue makes the change at its front.
        func step() { line.withLock { $0.isEmpty ? nil : $0.removeFirst() }?() }
    }

    /// Rule: once the saves catch up, both slots hold what making each change at once, in the order asked, would have left.
    /// Every order of up to 4 changes, with the queue making none, one or all that wait after each.
    @Test func theRecordEndsAsIfEachChangeWasMadeAtOnce() {
        var cases = 0
        func check(_ picked: [Int]) {
            var expected = Slots()
            for index in picked { expected.make(Self.changes[index]) }
            var paces = 1
            for _ in picked { paces *= 3 }
            for pace in 0..<paces {
                let kept = Kept(), saver = kept.saver()
                var left = pace
                for index in picked {
                    saver.add(Self.changes[index])
                    let steps = [0, 1, picked.count][left % 3]
                    left /= 3
                    for _ in 0..<steps { kept.step() }
                }
                for _ in picked { kept.step() }
                let got = kept.slots.withLock { $0 }
                if got != expected { Issue.record("changes \(picked), pace \(pace): \(got), not \(expected)") }
                cases += 1
            }
        }
        func grow(_ picked: [Int]) {
            if !picked.isEmpty { check(picked) }
            if picked.count < 4 { for index in Self.changes.indices { grow(picked + [index]) } }
        }
        grow([])
        #expect(cases == 27 + 729 + 19_683 + 531_441)
    }

    /// The plan: "newest wins". Facts that wait behind a slow write are passed over for the newest, and each asker still
    /// hears that its change is over, since iOS keeps the app awake until it does.
    @Test func factsStillWaitingGiveWayToTheNewest() {
        let kept = Kept(), saver = kept.saver()
        let done = OSAllocatedUnfairLock(initialState: 0)
        for index in [0, 1, 2] { saver.add(Self.changes[index]) { done.withLock { $0 += 1 } } }
        #expect(kept.slots.withLock { $0.app } == nil, "Nothing is written on the asker's thread")
        kept.step()
        #expect(kept.slots.withLock { $0.app } == Self.record("b", at: 1, waiting: 3))
        #expect(kept.saves.withLock { $0 } == 1)
        #expect(done.withLock { $0 } == 3)
    }

    /// Live scenario `widget-record-order` of INF-17771, "a save the store refuses": the asker still hears that its change
    /// is over, nothing is drawn for it, the changes behind it are made, and the refused facts are written when asked again.
    @Test func aRefusedSaveEndsAndTheNextOneIsMade() {
        let kept = Kept(), saver = kept.saver()
        let done = OSAllocatedUnfairLock(initialState: 0)
        func make(_ index: Int) { saver.add(Self.changes[index]) { done.withLock { $0 += 1 } }; kept.step() }
        make(0)
        kept.refuses.withLock { $0 = true }
        make(3)
        make(2)
        #expect(done.withLock { $0 } == 3)
        #expect(kept.redraws.withLock { $0 } == 1)
        #expect(kept.slots.withLock { $0.app } == Self.record("a", at: 1, waiting: 1))
        kept.refuses.withLock { $0 = false }
        make(2)
        #expect(kept.slots.withLock { $0.app } == Self.record("b", at: 1, waiting: 3))
        #expect(kept.redraws.withLock { $0 } == 2)
        #expect(done.withLock { $0 } == 4)
    }
}
