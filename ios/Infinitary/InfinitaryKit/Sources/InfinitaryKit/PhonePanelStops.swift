/// What a phone does as a panel's page ends or stops answering (docs/ios.md, "Panels"): one that stops in view draws
/// afresh once, then offers Retry, and one that ends out of sight is no failure of the panel's, so it only waits to be
/// drawn afresh. Android's `PhonePanelStops` keeps the same rule.
public struct PhonePanelStops: Sendable, Equatable {
    public enum Sight: Sendable, CaseIterable {
        /// The panel is on a tab that is not showing or off for the project focus, or the app is not active.
        case hidden
        /// Nothing shows it, but its own code must run to say whether it shows (`rail.show`).
        case deciding
        /// It is folded in the column: nothing shows its page, whose words its header shows (`PhonePanelSaid`).
        case header
        case inView
    }

    public enum Next: Sendable, Equatable {
        case redraw
        /// It draws afresh once `see` answers true.
        case wait
        case offerRetry
    }

    public private(set) var sight = Sight.hidden
    /// Its page ended out of sight and none has been made since.
    public private(set) var waiting = false
    /// It drew afresh for a stop in view: the next one offers Retry.
    private var redrawn = false
    /// It drew afresh out of view since it last left `hidden` or was last folded, so a page that keeps ending there cannot
    /// draw in a loop.
    private var redrawnUnseen = false
    /// A page made before the panel left `hidden` that has not answered since. iOS and Android can deliver the end of a
    /// process they ended while the app was away only after the app is active again, so that end is not one in view.
    private var unheard = false

    public init() {}

    /// The panel's sight now, and whether its waiting page draws afresh for it.
    public mutating func see(_ next: Sight) -> Bool {
        guard next != sight else { return false }
        let from = sight
        sight = next
        if next == .hidden { unheard = false; return false }
        if from == .hidden { redrawnUnseen = false; unheard = true }
        if from == .inView, next == .header { redrawnUnseen = false }
        guard waiting else { return false }
        made()
        return true
    }

    /// A new page was made for it.
    public mutating func made() { waiting = false; unheard = false }
    /// Its page answered native code.
    public mutating func answered() { unheard = false }
    /// Its page answered as many pings in a row as a stop misses.
    public mutating func steady() { redrawn = false; unheard = false }
    /// Its Retry was pressed.
    public mutating func retry() { redrawn = false; made() }

    /// Its page's process ended.
    public mutating func ended() -> Next {
        if sight == .inView, unheard { made(); return .redraw }
        return stopped()
    }

    /// Its page stopped answering, or its process ended.
    public mutating func stopped() -> Next {
        switch sight {
        case .inView:
            if redrawn { return .offerRetry }
            redrawn = true
            made()
            return .redraw
        case .deciding where !redrawnUnseen, .header where !redrawnUnseen:
            redrawnUnseen = true
            made()
            return .redraw
        case .hidden, .deciding, .header:
            waiting = true
            return .wait
        }
    }
}
