import Foundation

/// JSON at the published connection boundary, never a dynamically selected native capability.
public enum PhoneJSON: Codable, Sendable, Equatable {
    case object([String: PhoneJSON]), array([PhoneJSON]), string(String), number(Double), bool(Bool), null

    public init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let v = try? value.decode(Bool.self) { self = .bool(v) }
        else if let v = try? value.decode(String.self) { self = .string(v) }
        else if let v = try? value.decode(Double.self) { self = .number(v) }
        else if let v = try? value.decode([PhoneJSON].self) { self = .array(v) }
        else { self = .object(try value.decode([String: PhoneJSON].self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .object(let v): try value.encode(v)
        case .array(let v): try value.encode(v)
        case .string(let v): try value.encode(v)
        case .number(let v): try value.encode(v)
        case .bool(let v): try value.encode(v)
        case .null: try value.encodeNil()
        }
    }
    public subscript(_ key: String) -> PhoneJSON {
        if case .object(let value) = self { return value[key] ?? .null }
        return .null
    }
    public var text: String? { if case .string(let v) = self { return v }; return nil }
    public var list: [PhoneJSON] { if case .array(let v) = self { return v }; return [] }
    public var flag: Bool { self == .bool(true) }
    public var numeric: Double? { if case .number(let v) = self { return v }; return nil }
    public var foundation: Any { get throws { try JSONSerialization.jsonObject(with: JSONEncoder().encode(self), options: .fragmentsAllowed) } }
    public static func read(_ value: Any) throws -> PhoneJSON {
        try JSONDecoder().decode(Self.self, from: JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed))
    }
}

/// The "You asked" line's message: when the captain sent it and their words, whole (INF-1610).
/// A question's words, shared by the card's asked line and the conversation's question bubble.
/// Folded, whitespace runs together; opened, the original paragraphs remain (INF-1963, INF-2219).
public func phoneQuestionWords(_ text: String, open: Bool) -> String {
    let words = open ? text.trimmingCharacters(in: .whitespacesAndNewlines)
        : text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return words.isEmpty ? PhoneMessages.phoneAskedPicture() : words
}

/// Where a card's work came from (INF-2326), as the Mac read it: the captain's message that filed or started it,
/// a message of theirs aimed at that work alone, their click, a reply under a card, an automation, or the nearest task it came from.
public enum PhoneAskedKind: String, Equatable, Sendable {
    case asked, said, chose, replied, automation, from
}

public struct PhoneAsked: Equatable, Sendable {
    public let at: Date
    public let text: String
    public var kind: PhoneAskedKind = .asked
    /// A click's button words.
    public var choice: String? = nil
    /// The title of the card a click or reply was on (INF-2744).
    public var card: String? = nil
    /// The source card's id so the line can open it.
    public var cardId: String? = nil
    /// The nearest task's key, for a line from a task.
    public var key: String? = nil
    /// How many tasks the source sits behind; nil on the card's own task.
    public var through: Int? = nil

    public init(at: Date, text: String, kind: PhoneAskedKind = .asked, choice: String? = nil, card: String? = nil, cardId: String? = nil, key: String? = nil, through: Int? = nil) {
        self.at = at
        self.text = text
        self.kind = kind
        self.choice = choice
        self.card = card
        self.cardId = cardId
        self.key = key
        self.through = through
    }

    /// The captain's own words sit in the bubble; an automation's name and a task's title sit without it.
    public var inBubble: Bool { kind != .automation && kind != .from }
    /// The words the line shows: a click's button words, then what the captain wrote with it.
    public var shown: String {
        guard kind == .chose else { return text }
        let written = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return written.isEmpty ? (choice ?? "") : "\(choice ?? "") · \(written)"
    }
    /// Folded, the lines of a long message run together; opened, its paragraphs stay as written.
    public func words(open: Bool) -> String { phoneQuestionWords(shown, open: open) }
    /// "You asked · 9:10 AM", with the date in front when it was not today, as the Mac writes it, then
    /// "· through 3 tasks" when the source is on another task; "From INF-2081" for the nearest task.
    public func label(now: Date = Date(), calendar: Calendar = .current) -> String {
        if kind == .from { return PhoneMessages.phoneAskedFrom(key: key ?? "") }
        let name: String
        switch kind {
        case .said: name = PhoneMessages.phoneAskedSaid()
        case .chose: name = card.map { PhoneMessages.phoneAskedChoseOn(card: $0) } ?? PhoneMessages.phoneAskedChose()
        case .replied: name = card.map { PhoneMessages.phoneAskedRepliedOn(card: $0) } ?? PhoneMessages.phoneAskedReplied()
        case .automation: name = PhoneMessages.phoneAskedAutomation()
        default: name = PhoneMessages.phoneAskedAsked()
        }
        let time = PhoneFormats.time(at)
        let when = calendar.isDate(at, inSameDayAs: now) ? time : PhoneMessages.phoneAskedDateTime(date: PhoneFormats.monthDay(at), time: time)
        guard let through else { return PhoneMessages.phoneAskedLabel(name: name, when: when) }
        return PhoneMessages.phoneAskedLabelThrough(count: through, name: name, when: when)
    }
}

/// What a card's head and thread read of the task the card is about: the key that opens its record, and what its crewmate
/// is doing (`PhoneCard.working`). A push that changes anything else of the task leaves it as it was.
public struct PhoneCardTask: Equatable, Sendable {
    public let key: String
    public let activity: String?

    public init(_ task: PhoneTask) { key = task.key; activity = task.activity }

    /// The task a card is about: its own, or the task a review finding is about. A first mate card is its own (INF-2714).
    public static func taskID(_ card: PhoneCard) -> String? {
        guard !card.isFirstmateOwn else { return nil }
        return card.value["taskId"].text ?? card.reviewTaskId
    }
}

public struct PhoneCard: Decodable, Identifiable, Sendable, Equatable {
    public let value: PhoneJSON
    /// The card's title, labels and endings as last worded, shared by every copy of the card.
    let worded: PhoneCardWorded
    public static func == (a: Self, b: Self) -> Bool { a.value == b.value }
    public var id: String { value["id"].text! }
    /// The welcome card the app wrote itself, and a card whose body carries the fact its title was saved from, read
    /// their title in the phone's language, as the Mac's `wordedTitle`.
    public var title: String {
        let saved = value["title"].text!
        guard saved == PhoneContract.welcomeTitle, value["body"].text?.contains(PhoneContract.welcomeBodyMark) == true else {
            return worded.text(saved, body: value["body"].text)
        }
        return PhoneMessages.welcomeTitle()
    }
    /// A button's label in the phone's language when the body carries the fact it was saved from, as the Mac's
    /// `wordedCardText`; nil for a button that has none.
    public func label(of action: PhoneJSON) -> String? {
        if action["confirmDiscard"].flag { return PhoneMessages.cardMergeDiscard() }
        return action["label"].text.map { worded.text($0, body: value["body"].text, said: action["labelSaid"]) }
    }
    /// A live note's one button, Done or Got it, and its rest words, in the phone's language from the facts the computer
    /// sent beside them, as the Mac's `wordedNoteDone`; the words as sent by a computer from before those facts. Nil on a
    /// card the computer gave no such button.
    public var noteDone: (label: String, rest: String)? {
        let done = value["noteDone"]
        guard let label = done["label"].text else { return nil }
        return (worded.text(label, said: done["said"]["label"]), worded.text(done["restWords"].text ?? "", said: done["said"]["restWords"]))
    }
    /// The computer's line on a card its author or its task's close ended, in the phone's language from the fact saved beside it,
    /// as the Mac's `endedLineWords`; the English as saved on a card ended before that fact. Nil on a card not ended.
    public var endedLine: String? {
        let ended = value["ended"]
        guard let line = ended["line"].text else { return nil }
        return worded.text(line, said: ended["said"])
    }
    public var author: String { value["author"].text! }
    public var meta: String? { value["meta"].text }
    public var modelChip: String? {
        guard let model = value["model"].text else { return nil }
        guard let effort = value["modelEffort"].text, let level = PhoneTaskFacts.levelWords[effort] else { return model }
        return PhoneMessages.cardModelAndEffort(level: level, model: model)
    }
    /// INF-2714: the first mate's own answer, whose head says first mate and names no task, as the Mac's `firstmateOwnCard`.
    public var isFirstmateOwn: Bool { author == "firstmate" && meta == "firstmate" }
    public var reviewTaskId: String? { value["reviewTaskId"].text }
    public var taskID: String? { value["taskId"].text }
    public var awaiting: String? { value["awaiting"].text }
    public var sentBackAt: Double? { value["sentBackAt"].numeric }
    /// A plan card away for its critique, which its task names as `awayCardId`, or a Review finding card away for its
    /// advice, which the task it asks about names even once its review closed: off the stack, yet the computer's bring
    /// forward (`ReadOnlySession.bringForward`) puts it on the stack now. Only that card, as on the Mac: another card held
    /// for its close-out stays held.
    public func comesForward(on board: PhoneBoard?) -> Bool {
        guard !isPast, value["ended"] == .null, taskID != nil else { return false }
        return board?.tasks.contains { $0.awayCardId == id } == true
    }
    public var body: String { value["body"].text! }
    public var offerID: String? { value["offerId"].text }
    /// What the card's face draws: its offer, and the author's own story the computer folds into someone else's merge
    /// card, which can join or change under the same offer, as after the computer restarts. A drawn body is kept, with
    /// the answers picked in it, until this changes; the fact strip's own changes are not one.
    public var faceID: String {
        let offer = offerID ?? body
        return value["theirs"]["story"].text.map { "\(offer):\($0)" } ?? offer
    }
    public var lifecycleID: String? { value["lifecycleId"].text }
    public var currentUpdateID: String? { value["currentUpdateId"].text }
    public var currentUpdateSeen: Bool { value["currentUpdateSeen"].flag }
    public var actions: [PhoneJSON] { value["actions"].list }
    /// The captain's own steps the lead above the body draws, as the Mac's afterMergeStrip: none on a card that merges
    /// nothing whose body the host drew them in, beside when each part of its plan starts (the Mac's `planStepsInBody`).
    /// A card shown before the host drew them there keeps them above the body.
    public func captainSteps(merges: Bool) -> [PhoneJSON] {
        let steps = value["requiredActions"].list
        // The search reads the whole body, so a card with no steps never makes it.
        guard !merges, !steps.isEmpty else { return steps }
        let inBody = body.range(of: #"<section\b[^>]*\sdata-inf-plan-steps[\s=>]"#, options: .regularExpression) != nil
        return inBody ? [] : steps
    }
    /// INF-1610: the captain's message the card is about, which the Mac read from the saved message, never the body.
    /// INF-2326: or the click, automation or task it came from instead.
    public var asked: PhoneAsked? {
        let line = value["asked"]
        guard let at = line["at"].numeric, let text = line["text"].text else { return nil }
        return PhoneAsked(
            at: Date(timeIntervalSince1970: at / 1000), text: text,
            kind: line["kind"].text.flatMap(PhoneAskedKind.init(rawValue:)) ?? .asked,
            choice: line["choice"].text, card: line["card"].text, cardId: line["cardId"].text, key: line["key"].text,
            through: line["through"].numeric.map { Int($0) })
    }
    /// INF-1670: the Mac's stuck alert is the host's, and names the first mate as the one who answers it; the Mac's
    /// own card for a crewmate's ask names that crewmate (`cardAnswerer` on the Mac).
    public var takesReplies: Bool {
        value["replies"] != .bool(false)
            && (author == "firstmate" || value["answeredBy"] == .string("firstmate")
                || ((author == "crewmate" || value["answeredBy"] == .string("crewmate"))
                    && value["taskId"].text != nil))
    }
    /// Its answerer is at work on it, as the Mac's `entryWorking`: the first mate's turn on a card it wrote or answers,
    /// the Mac's own cards it answers included, otherwise its task's crewmate running.
    public func working(firstmateBusy: @autoclosure () -> Bool, taskActivity: @autoclosure () -> String?) -> Bool {
        if isPast { return false }
        let firstmateAnswers = value["replies"] != .bool(false) && value["answeredBy"] == .string("firstmate")
        if author == "firstmate" || firstmateAnswers { return firstmateBusy() }
        return ["running", "starting"].contains(taskActivity() ?? "")
    }
    /// INF-16612: the working row at the foot of a card its task's crewmate answers, while that crewmate's turn runs and
    /// nobody has written under the card yet, so no latest line says it works (the Mac's `cardWorkingSign`, which gives a
    /// first mate card none: the message box's mark says the first mate works).
    public func workingBeforeThread(taskActivity: String?, messages: Int) -> Bool {
        guard !isPast, messages == 0, takesReplies else { return false }
        let firstmateAnswers = author == "firstmate" || value["answeredBy"] == .string("firstmate")
        return !firstmateAnswers && working(firstmateBusy: false, taskActivity: taskActivity)
    }
    public var isPast: Bool { value["ending"] != .null }
    /// Minimized on the Mac: still open, but off its stack.
    public var minimized: Bool { value["minimized"] == .bool(true) }
    /// A merge card whose Merge the computer holds behind its change, as the Mac's `mergeHeldOn` (src/shared/cards.ts):
    /// it asks nothing until its crewmate shows the newer version, so its task never waits on the captain for it.
    /// The search reads the whole body, so ask it last (INF-18779).
    public var mergeHeld: Bool {
        worded.searchingForHeld()
        return value["body"].text?.contains(PhoneContract.mergeHeldMark) == true
    }
    /// The evidence actor may be "frame"; name that frame's author, never the captain. The chosen button's label
    /// reads as the card's buttons do (`label(of:)`), in the phone's language when the card saved its fact.
    /// Keep the stored ending untouched and reuse the shared owner's words after this typed projection.
    public var endingForWords: PhoneJSON {
        guard case .object(var ending) = value["ending"] else { return value["ending"] }
        if ending["by"] == .string("frame") { ending["by"] = .string(author == "crewmate" ? "crewmate" : "firstmate") }
        if let label = value["ending"]["label"].text {
            ending["label"] = .string(worded.text(label, body: value["body"].text, said: value["ending"]["labelSaid"]))
        }
        return .object(ending)
    }
    /// A decoder carrying the computer's name (`phoneHome`) names it in a card the computer wrote itself (`named`).
    public init(from decoder: Decoder) throws {
        let read = try PhoneJSON(from: decoder)
        guard read["id"].text != nil, read["title"].text != nil,
              read["author"].text != nil, read["body"].text != nil,
              case .array = read["actions"] else { throw PhoneError.invalidReply }
        value = (decoder.userInfo[.phoneHome] as? String).map { Self.named(read, home: $0) } ?? read
        worded = PhoneCardWorded()
    }
    /// Words a card the computer pushed where its frame is decoded, off the main thread, so no view that draws it searches
    /// its body.
    func wordAhead() {
        _ = title; _ = noteDone; _ = endedLine
        for action in actions { _ = label(of: action) }
        if isPast { _ = endingForWords }
    }
    /// `home` is the name of the computer that sent the card, as the session's decoder carries it.
    public init(_ value: PhoneJSON, home: String? = nil) throws {
        self = try PhoneWords.decoder(home: home).decode(Self.self, from: JSONEncoder().encode(value))
    }

    /// A card the computer wrote itself (`author` host) with each this computer in its title and body naming `home`, as
    /// a window on another computer names it (src/main/view/namedHere.ts, `namedCard`), for a computer from before it
    /// named itself on the phone: the body is markup, so the name goes in escaped, and the change bars' marks, UTF-16
    /// offsets into the body, move with the words before them. Any other card stays as sent.
    static func named(_ value: PhoneJSON, home: String) -> PhoneJSON {
        guard value["author"].text == "host", case .object(var fields) = value,
              let title = value["title"].text, let body = value["body"].text else { return value }
        let escaped = home.reduce(into: "") { words, char in
            switch char {
            case "&": words += "&amp;"
            case "<": words += "&lt;"
            case ">": words += "&gt;"
            case "\"": words += "&quot;"
            case "'": words += "&#39;"
            default: words.append(char)
            }
        }
        let phrases = PhoneContract.hereWords
        var moves: [(end: Int, by: Int)] = []
        var named = ""
        let units = Array(body.utf16)
        var at = 0, from = 0
        let shift = escaped.utf16.count
        while at < units.count {
            if let phrase = phrases.first(where: { units[at...].starts(with: $0.utf16) }) {
                named += String(decoding: units[from..<at], as: UTF16.self) + escaped
                let length = phrase.utf16.count
                moves.append((at + length, shift - length))
                at += length; from = at
            } else { at += 1 }
        }
        guard !moves.isEmpty || phrases.contains(where: title.contains) else { return value }
        named += String(decoding: units[from...], as: UTF16.self)
        fields["title"] = .string(phrases.reduce(title) { $0.replacingOccurrences(of: $1, with: home) })
        fields["body"] = .string(named)
        if case .object(var changes) = value["changes"], case .array(let marks) = value["changes"]["marks"] {
            changes["marks"] = .array(marks.map { mark in
                guard case .number(let offset) = mark else { return mark }
                return .number(offset + Double(moves.filter { Double($0.end) <= offset }.reduce(0) { $0 + $1.by }))
            })
            fields["changes"] = .object(changes)
        }
        return .object(fields)
    }
    /// A card the phone already read, with a field the intent layer folded in (INF-2553).
    init(trusted value: PhoneJSON, worded: PhoneCardWorded = PhoneCardWorded()) { self.value = value; self.worded = worded }
    /// INF-3830 piece 3: a panel's card in Home's row, held on this phone (`PhonePanelCards`), never one of the computer's
    /// cards: it has no body, choices or thread of its own, and its panel's card view draws it.
    public static func panelCard(_ entry: PhonePanelCardEntry) -> PhoneCard {
        PhoneCard(trusted: .object([
            "id": .string(entry.entryID), "title": .string(entry.title), "author": .string("panel"), "body": .string(""),
            "actions": .array([]), "panelCard": .object(["panel": .string(entry.panel), "id": .string(entry.id),
                                                        "revision": .number(Double(entry.revision))]),
        ]))
    }
    /// The panel card this row entry stands for, or nil for one of the computer's cards.
    public var panelEntryID: String? { value["panelCard"] == .null ? nil : id }
    public static func canSendReply(_ text: String) -> Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.utf16.count <= PhoneLimits.reply
    }
    public func submission(reading: PhoneJSON? = nil, fresh: Bool = true) -> PhoneJSON {
        var fields: [String: PhoneJSON] = ["id": .string(UUID().uuidString), "reading": .string(reading == nil ? "none" : fresh ? "fresh" : "fallback")]
        for key in ["offerId", "lifecycleId"] where value[key] != .null { fields[key] = value[key] }
        if let reading {
            if fresh {
                for key in ["questions", "questionsGap"] where reading[key] != .null { fields[key] = reading[key] }
            } else { fields["questionsGap"] = .string("no-fresh-reading") }
        }
        return .object(fields)
    }
}

public struct PhoneRequestError: LocalizedError, Sendable {
    public let words: String
    public init(_ words: String) { self.words = words }
    public var errorDescription: String? { words }
}
