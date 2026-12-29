/// The computer's pushes a panel's page is not handed while nobody sees it (docs/ios.md, "Panels"): iOS drops a hidden
/// page's compiled code between two pushes, so each push handed there compiles the page's whole script again, which kept
/// a processor core busy and the phone hot. Android's `PhonePanelHold` keeps the same rule.
public struct PhonePanelHold: Sendable, Equatable {
    public enum Due: Sendable, Equatable {
        case nothing
        /// Every push it missed that no later one replaces, in order.
        case pushes([PhonePanelPush])
        /// What it missed was not kept: every read it made runs again.
        case reread
    }

    /// The seconds between the turns in which pages out of view are handed what they missed: those that act there
    /// (`PhonePanel.actsOutOfSight`) and those whose folded header shows their words.
    public static let turnSeconds = 15.0

    /// Whether such a page is handed what it missed in this turn: each hand-over compiles its script again, so a page
    /// takes one a minute, and every turn only where a person waits for it: its own code keeps it off the column, or it
    /// is folded there.
    public static func handsOver(turn: Int, keepsItselfOff: Bool, in sight: PhonePanelStops.Sight) -> Bool {
        keepsItselfOff || sight == .header || turn % 4 == 0
    }

    /// Whether a page that does not hear each push is still handed them in turns.
    public static func takesTurns(_ sight: PhonePanelStops.Sight, actsOutOfSight: Bool) -> Bool { actsOutOfSight || sight == .header }

    private var held: [PhonePanelPush] = []
    private var missed = false

    public init() {}

    /// Whether a page hears each push as it lands: in view, or until its own code first says whether it shows.
    public static func hears(_ sight: PhonePanelStops.Sight, said: Bool) -> Bool {
        sight == .inView || sight == .deciding && !said
    }

    /// Its page did not hear these. Only a page handed them soon keeps them, so a page out of sight all day holds none.
    public mutating func miss(_ pushes: [PhonePanelPush], keep: Bool) {
        guard keep, !missed else { missReload(); return }
        for push in pushes {
            if push.channel == PhonePanelPush.store {
                // A store's change names its key and never the value, so the same change twice is one.
                held.removeAll { $0 == push }
            } else if let replaced = PhonePanelRequest.replacing[push.channel] {
                held.removeAll { replaced.contains($0.channel) }
            }
            held.append(push)
        }
    }

    /// The phone reloaded what it held, which no push it kept brings.
    public mutating func missReload() { missed = true; held = [] }

    /// What its page is handed now, once: all it missed when it `hears` or `takesTurns`, nothing otherwise. A reread waits
    /// for the computer to be in reach: the page lists its store once and an ask out of reach is refused.
    public mutating func take(hears: Bool, takesTurns: Bool, inReach: Bool) -> Due {
        guard hears || takesTurns else { return .nothing }
        if missed {
            guard inReach else { return .nothing }
            missed = false
            return .reread
        }
        defer { held = [] }
        return held.isEmpty ? .nothing : .pushes(held)
    }

    /// Its page reads everything anew.
    public mutating func clear() { missed = false; held = [] }
}
