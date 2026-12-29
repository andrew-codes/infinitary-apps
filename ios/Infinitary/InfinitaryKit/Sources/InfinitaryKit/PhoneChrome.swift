import Foundation

/// The captain's full-screen cards (INF-16351's approved plan): while a card's words are read on an upright phone,
/// Home's top bar, its bottom row and the card's pinned foot step aside and the card takes their room. One pure rule
/// shared by every view that moves with it, fed the card scroller's readings and the signals that bring the chrome back.
/// Travel is counted in points since the last change of direction, so a resting, trembling thumb does nothing.
/// Android keeps the same rule in `PhoneChrome.kt`, and both apps' bounded checks hold it.
public struct PhoneChrome: Equatable, Sendable {
    /// Unbroken downward travel that hides the chrome.
    public static let hideTravel: Double = 40
    /// Unbroken upward travel that shows it again.
    public static let showTravel: Double = 24
    /// An upward flick at least this fast, in points a second, shows it at once.
    public static let showFlick: Double = 600
    /// Within this of the top the chrome always shows, so a bounce at the top never hides it.
    public static let topSlack: Double = 8
    /// Within this of the end the chrome shows, top bar included.
    public static let endSlack: Double = 1
    /// A body that overflows the rest layout by less than this never hides anything: hiding would gain more room than
    /// there is text to show, and read as a twitch.
    public static let leastOverflow: Double = 120

    /// What holds the whole chrome shown: an assistive setting (VoiceOver, Switch Control, TalkBack and the other tools
    /// a phone reports), the Undo capsule, the reason pill, the swipe menu, or a live call, whose row and chip say the
    /// call is on (docs/live-voice.md).
    public enum Pin: Hashable, Sendable { case assistive, undo, reason, menu, call }

    /// One reading of the card's scroller, in points.
    public struct Reading: Equatable, Sendable {
        /// How far the words are scrolled from their top.
        public var offset: Double
        /// The furthest the words scroll in the layout the reading was taken in.
        public var travel: Double
        /// How far the words overflow the rest layout's room.
        public var overflow: Double
        /// The end zone: the last stretch of travel over which the foot and the bottom row ride back in with the words.
        public var zone: Double
        /// The scroll's speed, points a second, downward positive; nil when unknown.
        public var speed: Double?
        /// How far the offset drops when the top bar steps aside: the app scrolls the words by the room the bar leaves,
        /// so they keep their place on screen, and the rule hides only where that drop still leaves the words past the
        /// top's slack, or the top would bring the bar straight back.
        public var lift: Double

        public init(offset: Double, travel: Double, overflow: Double, zone: Double, speed: Double? = nil, lift: Double = 0) {
            self.offset = offset; self.travel = travel; self.overflow = overflow; self.zone = zone; self.speed = speed
            self.lift = lift
        }
    }

    /// Whether the chrome has stepped aside for reading.
    public private(set) var hidden = false
    /// While hidden, how far the foot and the bottom row have ridden back in at the end zone, from 0 to 1.
    public private(set) var ride: Double = 0
    public private(set) var pins: Set<Pin> = []
    /// The reach line shows: the top bar stays while the row and the foot may still step aside.
    public private(set) var barHeld = false
    private var last: Double?
    /// Signed travel since the last change of direction, downward positive.
    private var run: Double = 0

    public init() {}

    /// The top bar steps aside.
    public var barHidden: Bool { hidden && !barHeld }
    /// How far the bottom row and the foot stand out of place, from 0 (in place) to 1 (fully aside).
    public var aside: Double { hidden ? 1 - ride : 0 }

    /// A reading of the card's scroller after it moved.
    public mutating func scrolled(_ reading: Reading) {
        // iOS pulls the page past its top and bounces it back, which reads nothing. Android's scrollers stop at the top.
        let offset = max(0, reading.offset)
        let delta = offset - (last ?? offset)
        last = offset
        if delta > 0 { run = run > 0 ? run + delta : delta } else if delta < 0 { run = run < 0 ? run + delta : delta }
        let distance = reading.travel - reading.offset
        if !pins.isEmpty || reading.overflow < Self.leastOverflow || reading.offset <= Self.topSlack
            || distance <= Self.endSlack {
            appear(keepingRun: true)
            return
        }
        if !hidden {
            if run >= Self.hideTravel && distance > reading.zone && reading.offset - reading.lift > Self.topSlack {
                hidden = true; ride = 0; run = 0
            }
            return
        }
        if run <= -Self.showTravel || (reading.speed ?? 0) <= -Self.showFlick {
            appear(keepingRun: false)
            return
        }
        ride = reading.zone > 0 ? min(max(1 - distance / reading.zone, 0), 1) : 0
    }

    /// A signal that brings everything back: a tap on the status bar or the card's head, keyboard focus moving to a
    /// control, a shortcut, the app coming forward, the phone turning or the window changing size.
    public mutating func show() { appear(keepingRun: false) }

    /// The shown card changed: its words start at their top, and the chrome shows.
    public mutating func cardChanged() {
        appear(keepingRun: false)
        last = nil
    }

    /// The words moved without the finger, as when the app scrolls them by the room the top bar leaves or takes back:
    /// the next reading measures travel from there, so the chrome's own move never counts as a scroll that undoes it.
    public mutating func rebase() { last = nil }

    /// Holds or releases one pin; holding one shows the chrome until every pin is gone.
    public mutating func pin(_ pin: Pin, _ on: Bool) {
        if on { pins.insert(pin); appear(keepingRun: false) } else { pins.remove(pin) }
    }

    /// The reach line comes or goes: the chrome shows, and the top bar stays while the line shows.
    public mutating func reach(lineShows: Bool) {
        if lineShows != barHeld { appear(keepingRun: false) }
        barHeld = lineShows
    }

    private mutating func appear(keepingRun: Bool) {
        hidden = false
        ride = 0
        if !keepingRun { run = 0 }
    }
}
