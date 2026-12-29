/// What a panel's page last said it holds (`rail.summarize`), which its folded header shows: one line at most, which takes
/// the title's place, and up to four short parts. The parent page checked it against the computer's own rule
/// (src/shared/plugins/panelSummary.ts). Android's `PhonePanelSummary` reads the same shape.
public struct PhonePanelSummary: Sendable, Equatable {
    public struct Line: Sendable, Equatable {
        public let words: String
        public let lead: String?
        public let tone: String?
    }

    public struct Part: Sendable, Equatable {
        public enum Words: Sendable, Equatable {
            case text(String)
            /// Milliseconds since 1970, drawn as its age now.
            case since(Double)
        }

        public let words: Words
        public let strong: Bool
        /// Never drawn, as on the computer, where it shows once the pointer rests on the summary; VoiceOver reads it.
        public let onRest: Bool

        public func text(at now: Double) -> String {
            switch words {
            case .text(let text): text
            case .since(let at): PhoneFormats.relativeAge(at, now: now)
            }
        }
    }

    public let line: Line?
    public let parts: [Part]

    /// Nothing for a page that said it holds nothing.
    public static func read(_ said: [PhoneJSON]) -> PhonePanelSummary? {
        var line: Line?
        var parts: [Part] = []
        for part in said {
            if let words = part["line"].text { line = Line(words: words, lead: part["lead"].text, tone: part["tone"].text) }
            else if let at = part["since"].numeric { parts.append(Part(words: .since(at), strong: false, onRest: false)) }
            else if let text = part["text"].text { parts.append(Part(words: .text(text), strong: part["strong"].flag, onRest: part["onRest"].flag)) }
        }
        return line == nil && parts.isEmpty ? nil : PhonePanelSummary(line: line, parts: parts)
    }

    public var ages: Bool { parts.contains { if case .since = $0.words { true } else { false } } }

    /// Every part, those the header leaves out included.
    public func spoken(at now: Double) -> String {
        let line = line.map { [$0.lead, $0.words].compactMap(\.self).joined(separator: " ") }
        return ([line].compactMap(\.self) + parts.map { $0.text(at: now) }).joined(separator: ", ")
    }
}

/// Where a folded header draws the short parts and which of them, by the computer's own rule (`wholePartsShown`,
/// src/renderer/src/plugins/SaidParts.tsx): whole parts only, in order. A phone's header is narrower than a rail, so when
/// not even the first part fits beside the title the parts take a line of their own under it.
public struct PhonePanelPartsFit: Sendable, Equatable {
    public let below: Bool
    public let shown: [Bool]

    /// A subpixel of rounding is not a part that does not fit.
    static let slack = 0.5

    /// `widths` is nil for a part said on rest, which is never drawn; `dot` is the room between two drawn parts.
    public init(widths: [Double?], dot: Double, beside: Double, below: Double) {
        let first = widths.compactMap(\.self).first
        self.below = first.map { $0 > beside + Self.slack } ?? false
        shown = Self.whole(widths, dot: dot, room: self.below ? below : beside)
    }

    /// The first drawn part always shows, cut by the header when even a line of its own is too narrow for it.
    static func whole(_ widths: [Double?], dot: Double, room: Double) -> [Bool] {
        var used: Double?
        var full = false
        return widths.map { width in
            guard let width, !full else { return false }
            guard let held = used else { used = width; return true }
            let next = held + dot + width
            guard next <= room + slack else { full = true; return false }
            used = next
            return true
        }
    }
}

/// How long a folded header may show what its panel's page said (docs/ios.md, "Panels"). A page out of view hears the
/// computer in turns, and iOS can stop it or its process, so its words count only up to the last moment the phone knew the
/// page had everything the computer sent and had said what it makes of it. `lasts` after that moment they are not shown.
/// Android's `PhonePanelSaid` keeps the same rule.
public struct PhonePanelSaid: Sendable, Equatable {
    /// Three turns (`PhonePanelHold.turnSeconds`), so one slow turn does not blink the words away.
    public static let lasts = Duration.seconds(45)

    public private(set) var summary: PhonePanelSummary?
    /// The words are the computer's state no earlier than this.
    private var asOf: ContinuousClock.Instant?
    /// Counts the questions put to its pages. Never reset, so an ended page's late answer matches none.
    private var marks = 0
    /// When the computer was last heard as the newest question was put; nil once answered.
    private var asked: ContinuousClock.Instant?
    /// The page was handed something after the newest question.
    private var handedSince = false
    /// The page has said what it makes of everything it was handed.
    private var settled = false

    public init() {}

    public mutating func say(_ summary: PhonePanelSummary?) { self.summary = summary }

    /// Its page was handed updates or told to read again.
    public mutating func handed() { settled = false; handedSince = true }

    /// Once its page was handed all it missed: holds the words current as of the computer's last word, or returns a
    /// question for the page: say when what you were handed is drawn. Nothing while what the phone itself holds is not
    /// `current`, as while it catches up: the computer changed without the page knowing.
    public mutating func confirm(in sight: PhonePanelStops.Sight, current: Bool, heard: ContinuousClock.Instant?) -> Int? {
        guard sight == .inView || sight == .header, current, let heard else { return nil }
        if settled { asOf = heard; return nil }
        marks += 1
        asked = heard
        handedSince = false
        return marks
    }

    /// The page answered a question.
    public mutating func answered(_ mark: Int) {
        guard mark == marks, let asked else { return }
        asOf = asked
        self.asked = nil
        settled = !handedSince
    }

    /// Its page ended or is made again.
    public mutating func clear() { summary = nil; asOf = nil; asked = nil; settled = false }

    /// When the words stop showing unless confirmed again.
    public var until: ContinuousClock.Instant? { summary == nil ? nil : asOf.map { $0 + Self.lasts } }

    public func shown(at now: ContinuousClock.Instant) -> PhonePanelSummary? {
        guard let until, now < until else { return nil }
        return summary
    }
}
