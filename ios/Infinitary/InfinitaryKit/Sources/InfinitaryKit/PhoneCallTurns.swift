import Foundation

/// One exchange of a call as the first mate's computer holds it (docs/live-voice.md, "Turns"; `callTurnSchema`,
/// `src/shared/liveVoice.ts`), sent whole each time it changes, under one key for its whole life.
public struct PhoneCallTurn: Sendable, Equatable {
    /// One run of the captain's words: `settled` once the provider will not change them, `sent` once a request or press
    /// took them.
    public struct Word: Sendable, Equatable {
        public var id: String, text: String, settled: Bool, sent: Bool
        public init(id: String, text: String, settled: Bool, sent: Bool) {
            self.id = id; self.text = text; self.settled = settled; self.sent = sent
        }
    }
    public struct Request: Sendable, Equatable {
        /// `ask` is the message it opened, once one did; `open` while it has no answer.
        public var id: String, ask: String?, text: String, open: Bool
        public init(id: String, ask: String? = nil, text: String, open: Bool) {
            self.id = id; self.ask = ask; self.text = text; self.open = open
        }
    }
    /// The voice's words, under the reply its audio names.
    public struct Voice: Sendable, Equatable {
        /// Played out, or cut where the captain talked over it.
        public enum End: String, Sendable { case done, cut }
        public var reply: String, text: String, ended: End?
        public init(reply: String, text: String, ended: End? = nil) { self.reply = reply; self.text = text; self.ended = ended }
    }

    public var key: String
    public var words: [Word] = []
    public var requests: [Request] = []
    /// The moves the voice pressed in it, by id.
    public var presses: [String] = []
    /// The computer hears the captain now.
    public var hearing = false
    public var working = false
    public var voice: Voice?
    public var answer: String?
    /// It takes no more words; it still takes its answer.
    public var closed = false

    public init(key: String) { self.key = key }

    /// Nil for a turn with no key, or one a newer computer words in a shape this phone does not know.
    static func read(_ value: PhoneJSON) -> PhoneCallTurn? {
        guard let key = value["key"].text else { return nil }
        var turn = PhoneCallTurn(key: key)
        for word in value["words"].list {
            guard let id = word["id"].text, let text = word["text"].text else { return nil }
            turn.words.append(Word(id: id, text: text, settled: word["settled"].flag, sent: word["sent"].flag))
        }
        for request in value["requests"].list {
            guard let id = request["id"].text, let text = request["text"].text else { return nil }
            turn.requests.append(Request(id: id, ask: request["ask"].text, text: text, open: request["open"].flag))
        }
        turn.presses = value["presses"].list.compactMap { $0["move"].text }
        turn.hearing = value["hearing"].flag; turn.working = value["working"].flag
        if let reply = value["voice"]["reply"].text, let text = value["voice"]["text"].text {
            turn.voice = Voice(reply: reply, text: text, ended: value["voice"]["ended"].text.flatMap(Voice.End.init))
        }
        turn.answer = value["answer"].text
        turn.closed = value["closed"].text != nil
        return turn
    }
}

/// How much of one reply's sound the phone has played, in seconds, of what came so far.
public struct PhoneCallPlayed: Sendable, Equatable {
    public var seconds: Double, queued: Double
    /// The captain cut it, so no more of it plays.
    public var cut: Bool
    public init(seconds: Double, queued: Double, cut: Bool = false) { self.seconds = seconds; self.queued = queued; self.cut = cut }
    /// More of it is still to be heard.
    var playing: Bool { !cut && seconds < queued }
}

/// The clock a call's voice plays by: each piece starts as the one before it ends. The app's sound reads it for the
/// drawn level and the words' pace; `now` is one clock that never goes back, in seconds.
public struct PhoneCallPlayback: Sendable {
    private struct Reply { var name: String, pieces: [(at: Double, seconds: Double)], cutAt: Double? = nil }
    private var playedOutAt = 0.0
    private var replies: [Reply] = []
    public init() {}

    public mutating func play(_ pcm: Data, reply: String?, now: Double) {
        let seconds = Self.seconds(pcm), at = max(playedOutAt, now)
        playedOutAt = at + seconds
        guard let reply, seconds > 0 else { return }
        if let held = replies.firstIndex(where: { $0.name == reply }) { replies[held].pieces.append((at, seconds)) }
        else { replies = Array((replies + [Reply(name: reply, pieces: [(at, seconds)])]).suffix(PhoneContract.callTurnsKept)) }
    }

    public mutating func cut(now: Double) {
        playedOutAt = 0
        for index in replies.indices where replies[index].cutAt == nil { replies[index].cutAt = now }
    }

    public func speaking(now: Double) -> Bool { now < playedOutAt }

    /// How much of `reply` was heard by `now`; nil before any of its sound came.
    public func played(_ reply: String, now: Double) -> PhoneCallPlayed? {
        guard let held = replies.first(where: { $0.name == reply }) else { return nil }
        let now = min(now, held.cutAt ?? .infinity)
        return PhoneCallPlayed(seconds: held.pieces.reduce(0) { $0 + min($1.seconds, max(0, now - $1.at)) },
                               queued: held.pieces.reduce(0) { $0 + $1.seconds }, cut: held.cutAt != nil)
    }

    /// How long a piece of 24 kHz 16-bit speech lasts.
    static func seconds(_ pcm: Data) -> Double { Double(pcm.count / 2) / Double(PhoneContract.callAudioOutRate) }
}

/// A turn as the phone draws it: the computer's own, with what only this phone knows of it (`drawnTurnSchema`,
/// `src/shared/callShare.ts`).
public struct PhoneDrawnTurn: Sendable, Equatable, Identifiable {
    public var turn: PhoneCallTurn
    /// When the newest act on the record was recorded as the turn opened, by the computer's clock; 0 with none. A record
    /// after it stands below the turn.
    public var after: Double
    public var openedAt: Date
    /// The captain was heard in it, so its bubble stands before any word is written.
    public var heard: Bool
    /// The voice's words whose sound has played.
    public var said: String
    /// Read from an older computer's words alone, one exchange until a recorded round takes its place.
    public var captions = false
    public var id: String { PhoneCallTurns.key(turn.key) }
    /// The voice is saying its words now.
    public var speaking: Bool { !captions && turn.voice != nil && turn.voice?.ended == nil }
}

/// A run of the captain's words in one ink; `dim` while they may change or no request took them.
public struct PhoneTurnPart: Sendable, Equatable {
    public var text: String, dim: Bool
    public init(text: String, dim: Bool) { self.text = text; self.dim = dim }
}

public struct PhoneTurnWords: Sendable, Equatable {
    public var parts: [PhoneTurnPart], arriving: Bool
    public var text: String { parts.map(\.text).joined() }
}

/// The first mate's line in a turn, in the order the captain approved: its answer, work under way, the voice's own words.
public enum PhoneTurnLine: Sendable, Equatable {
    case answer(String), working, said(String, arriving: Bool)
}

/// What each line of a call's turn shows, which of the voice's words were heard, and where a turn stands among the
/// recorded rounds, by the window's own rules (docs/live-voice/the-words.md; `src/renderer/src/call/callTurns.ts`). The
/// computer owns where a turn starts and ends and what it holds.
public enum PhoneCallTurns {
    /// The key a turn's one round draws under for its whole life, recorded or not.
    public static func key(_ turn: String) -> String { "call:\(turn)" }

    /// The turns with `turn` as it now stands: its own place kept, or last when it is new. One that closed holding
    /// nothing, a sound with no words, is let go: it draws no round and would take one of the few places kept.
    static func taken(_ turns: [PhoneDrawnTurn], _ turn: PhoneCallTurn, recorded: Double, at: Date) -> [PhoneDrawnTurn] {
        let held = turns.firstIndex { $0.turn.key == turn.key }
        if turn.closed, empty(turn) { return turns.filter { $0.turn.key != turn.key } }
        guard let held else {
            return Array((turns + [PhoneDrawnTurn(turn: turn, after: recorded, openedAt: at, heard: spoken(in: turn), said: "")])
                .suffix(PhoneContract.callTurnsKept))
        }
        var turns = turns
        let before = turns[held]
        turns[held].turn = turn
        if empty(before.turn) { turns[held].after = recorded }
        turns[held].heard = before.heard || spoken(in: turn)
        if turn.voice?.reply != before.turn.voice?.reply { turns[held].said = "" }
        return turns
    }

    private static func spoken(in turn: PhoneCallTurn) -> Bool { turn.hearing || !turn.words.isEmpty }

    /// A word the provider wrote nothing for is no word; one it still writes may be.
    private static func empty(_ turn: PhoneCallTurn) -> Bool {
        turn.words.allSatisfy { $0.settled && blank($0.text) } && turn.requests.isEmpty && turn.presses.isEmpty && turn.voice == nil
    }

    /// The turns with a new round recorded. A typed message closes one turn and opens the next in the same moment, and
    /// may reach the phone after both: a turn that holds nothing yet stands below it.
    static func afterRecord(_ turns: [PhoneDrawnTurn], recorded: Double) -> [PhoneDrawnTurn] {
        turns.map { one in
            guard empty(one.turn) else { return one }
            var one = one
            one.after = recorded
            return one
        }
    }

    /// The turns once their call is over: nothing more is heard, written or said in them.
    static func ended(_ turns: [PhoneDrawnTurn]) -> [PhoneDrawnTurn] {
        turns.map { one in
            var one = one
            for index in one.turn.words.indices { one.turn.words[index].settled = true }
            one.turn.hearing = false; one.turn.closed = true
            let whole = one.said == one.turn.voice?.text
            one.turn.voice?.ended = whole ? .done : .cut
            return one
        }
    }

    /// The exchange an older computer's `words` pushes tell, drawn as the phone's captions always were: whole at once.
    static func caption(_ before: PhoneDrawnTurn?, heard: String? = nil, said: String = "", working: Bool,
                        count: Int, recorded: Double, at: Date) -> PhoneDrawnTurn {
        var one = heard == nil ? before : nil
        if one == nil {
            var turn = PhoneCallTurn(key: "words-\(count)")
            if let heard { turn.words = [.init(id: "piece-1", text: heard, settled: true, sent: true)] }
            one = PhoneDrawnTurn(turn: turn, after: recorded, openedAt: at, heard: heard != nil, said: "", captions: true)
        }
        one!.said += said
        if !one!.said.isEmpty { one!.turn.voice = .init(reply: "words", text: one!.said) }
        one!.turn.working = working && one!.said.isEmpty
        return one!
    }

    // MARK: The voice's words

    /// Scripts written without spaces, whose every character is about a syllable: Han, Hiragana, Katakana, Hangul, Thai.
    private static let syllables: [ClosedRange<UInt32>] = [
        0x0E00...0x0E7F, 0x1100...0x11FF, 0x2E80...0x2FD5, 0x3005...0x3007, 0x3021...0x3029, 0x3041...0x3096, 0x309D...0x309F,
        0x30A1...0x30FA, 0x30FD...0x30FF, 0x3131...0x318E, 0x31F0...0x31FF, 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xA960...0xA97C,
        0xAC00...0xD7FB, 0xF900...0xFAD9, 0xFF66...0xFF6F, 0xFF71...0xFF9D, 0xFFA0...0xFFDC, 0x1B000...0x1B167, 0x20000...0x323AF,
    ]
    private static func syllable(_ scalar: Unicode.Scalar) -> Bool {
        scalar.value >= 0x0E00 && syllables.contains { $0.contains(scalar.value) }
    }
    /// A brisk voice, so words paced before all their sound came rarely run behind it.
    private static func seconds(_ scalar: Unicode.Scalar) -> Double { syllable(scalar) ? 1.0 / 6 : 1.0 / 17 }

    /// The voice's words whose sound has played: whole words, never fewer than `before`. A provider writes a reply out
    /// far ahead of its sound and times no word, so each word stands where its letters fall along the reply: along the
    /// sound that came, or, while more may come, along the time a brisk voice takes to say the words when that is longer.
    public static func heard(_ voice: PhoneCallTurn.Voice, _ played: PhoneCallPlayed?, before: String) -> String {
        let text = voice.text, done = voice.ended == .done
        guard let played, played.queued > 0 else { return done ? text : before }
        if done, played.seconds >= played.queued { return text }
        let scalars = text.unicodeScalars
        let spoken = scalars.reduce(0) { $0 + seconds($1) }
        let whole = done ? played.queued : max(played.queued, spoken)
        let reached = played.seconds / whole * spoken
        var at = text.startIndex, sum = 0.0
        for index in scalars.indices {
            sum += seconds(scalars[index])
            // A sum of many small parts lands a hair off the whole.
            if sum > reached + 1e-6 { break }
            at = scalars.index(after: index)
        }
        var ends = WholeWords.ends(text)
        // The last word may still be part way written; a finished sentence is not.
        if done || text.last.map({ $0.isWhitespace || $0.isPunctuation }) == true { ends.append(text.endIndex) }
        let shown = String(text[..<(ends.last { $0 <= at } ?? text.startIndex)])
        return shown.count < before.count && text.hasPrefix(before) ? before : shown
    }

    /// The turns with each voice line at the words its sound has reached.
    static func paced(_ turns: [PhoneDrawnTurn], _ played: (String) -> PhoneCallPlayed?) -> [PhoneDrawnTurn] {
        turns.map { one in
            guard !one.captions, let voice = one.turn.voice else { return one }
            var one = one
            one.said = heard(voice, played(voice.reply), before: one.said)
            return one
        }
    }

    // MARK: What the lines show

    private static func blank(_ text: String) -> Bool { trimmed(text).isEmpty }
    private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The captain's words in a turn, and whether more of them are arriving.
    public static func words(_ turn: PhoneCallTurn) -> PhoneTurnWords {
        var parts: [PhoneTurnPart] = []
        func add(_ text: String, dim: Bool) {
            var words = trimmed(text)
            guard let first = words.unicodeScalars.first else { return }
            // Runs the provider wrote as turns of their own, spaced where their script is.
            if let last = parts.last?.text.unicodeScalars.last, !(syllable(last) && syllable(first)) { words = " " + words }
            if parts.last?.dim == dim { parts[parts.count - 1].text += words } else { parts.append(PhoneTurnPart(text: words, dim: dim)) }
        }
        let sent = turn.words.filter { $0.sent && !blank($0.text) }
        // A press takes words with no request of its own, so the words as heard are all that say them.
        let asked = !turn.requests.isEmpty && (turn.presses.isEmpty || sent.isEmpty)
        if asked { for request in turn.requests { add(request.text, dim: false) } }
        else { for word in sent { add(word.text, dim: !word.settled) } }
        for word in turn.words where !word.sent { add(word.text, dim: true) }
        // The provider may still write a turn's words after it closed.
        let arriving = (!turn.closed && parts.contains(where: \.dim)) || turn.words.contains { !$0.settled && !(asked && $0.sent) }
        return PhoneTurnWords(parts: parts, arriving: arriving)
    }

    public static func line(_ one: PhoneDrawnTurn) -> PhoneTurnLine? {
        let answer = one.turn.answer?.split(whereSeparator: \.isWhitespace).joined(separator: " ") ?? ""
        if !answer.isEmpty { return .answer(answer) }
        if one.turn.working { return .working }
        guard let voice = one.turn.voice, !blank(one.said) else { return nil }
        return .said(trimmed(one.said), arriving: voice.ended == nil || (voice.ended == .done && one.said != voice.text))
    }

    /// Whether a turn holds anything to draw: a sound no words came of leaves no row behind.
    static func drawn(_ one: PhoneDrawnTurn) -> Bool {
        one.turn.hearing || !one.turn.requests.isEmpty || !words(one.turn).parts.isEmpty || line(one) != nil
            || (one.heard && !one.turn.closed) || one.turn.words.contains { !$0.settled }
    }

    // MARK: Among the recorded rounds

    /// A recorded round, or a turn with the rounds it holds, oldest first, and the live turn while the phone keeps it.
    enum Placed { case round(PhoneConversationRound), turn(key: String, parts: [PhoneConversationRound], live: PhoneDrawnTurn?) }

    /// The recorded rounds, oldest first, with each turn as one round among them: a message that belongs to a turn is
    /// drawn by the turn, by its own key or by the message one of the turn's requests opened. A live turn stands after
    /// every round recorded before it opened.
    static func placed(_ rounds: [PhoneConversationRound], _ live: [PhoneDrawnTurn]) -> [Placed] {
        var order: [String?] = [], alone: [Int: PhoneConversationRound] = [:], parts: [String: [PhoneConversationRound]] = [:]
        var byAsk: [String: String] = [:]
        for one in live { for request in one.turn.requests { if let ask = request.ask { byAsk[ask] = one.turn.key } } }
        func place(_ key: String) { if parts[key] == nil { parts[key] = []; order.append(key) } }
        var waiting = live[...]
        for round in rounds {
            if let at = recordedAt(round, among: live) {
                while let next = waiting.first, next.after < at { place(next.turn.key); waiting.removeFirst() }
            }
            if round.kind == .message, let own = round.askId.flatMap({ byAsk[$0] }) ?? round.callTurn { place(own); parts[own]!.append(round) }
            else { alone[order.count] = round; order.append(nil) }
        }
        for one in waiting { place(one.turn.key) }
        return order.enumerated().compactMap { index, key in
            guard let key else { return .round(alone[index]!) }
            let held = parts[key]!
            let one = live.first { $0.turn.key == key }.map { withoutTakenBack($0, held.filter(\.takenBack)) }
            guard !held.isEmpty || one.map(drawn) == true else { return nil }
            return .turn(key: key, parts: held, live: one)
        }
    }

    /// When a round was recorded; one the phone shows before its computer took it is newer than every turn, and one an
    /// older computer gives no time stands above the words being said.
    private static func recordedAt(_ round: PhoneConversationRound, among live: [PhoneDrawnTurn]) -> Double? {
        if round.at > 0 { return round.at }
        if let sentAt = round.sentAt { return sentAt }
        return round.askId == nil && !live.contains(where: \.captions) ? .infinity : nil
    }

    /// A live turn without the requests the captain took back: what it still asks is all it says and waits for. One with
    /// nothing else left stays as it is, and its recorded round says it was reverted.
    private static func withoutTakenBack(_ one: PhoneDrawnTurn, _ back: [PhoneConversationRound]) -> PhoneDrawnTurn {
        var kept = one.turn.requests
        for round in back {
            if let at = kept.lastIndex(where: { request in
                if let ask = round.askId, let own = request.ask { own == ask } else { trimmed(request.text) == trimmed(round.you) }
            }) { kept.remove(at: at) }
        }
        guard !kept.isEmpty, kept.count < one.turn.requests.count else { return one }
        var one = one
        one.turn.requests = kept
        one.turn.working = kept.contains(where: \.open)
        // With a request still open, the answer that came is the reverted one's.
        if one.turn.working { one.turn.answer = nil }
        return one
    }
}

/// One round the strip above the message box or the Conversation draws: a round of the record, or a call's turn - its
/// recorded messages as one round, the live turn while the phone keeps it, or both - under one key.
public struct PhoneShownRound: Identifiable, Sendable, Equatable {
    public let id: String
    public let isTurn: Bool
    /// The record's rounds, oldest first: one alone, or every message a turn sent.
    public let parts: [PhoneConversationRound]
    public let live: PhoneDrawnTurn?
    /// The card answer the voice gave in the turn, one row under its bubble.
    public internal(set) var press: PhoneConversationRound?

    /// What the round says as one: for a turn, every request's words and the newest answer. A message the captain took
    /// back says nothing beside one that stands. Nil for a turn no request of is on the record.
    public var round: PhoneConversationRound? {
        guard isTurn, let newest = standing.last else { return parts.last }
        return newest.saying(standing.map(\.you).joined(separator: " "), reply: standing.last { $0.reply != nil }?.reply)
    }
    /// The turn's messages that speak for it: those not taken back, or the newest when every one was.
    public var standing: [PhoneConversationRound] {
        let kept = parts.filter { !$0.takenBack }
        return kept.isEmpty ? Array(parts.suffix(1)) : kept
    }
    /// The captain's words of a live turn, in their inks; nil where the record says them.
    public var words: PhoneTurnWords? { round?.takenBack == true ? nil : live.map { PhoneCallTurns.words($0.turn) } }
    /// When it stands in the day's order, in milliseconds; 0 where only the phone holds it.
    public var at: Double { parts.first?.at ?? (live?.openedAt.timeIntervalSince1970 ?? 0) * 1000 }
    public var sentAsMessage: Bool { isTurn || parts.last?.sentAsMessage == true }
}

extension PhoneConversation {
    /// How many recorded rounds the strip reads (`STRIP_READ`, `src/renderer/src/app/strip.ts`): a call's turn may have
    /// sent several messages and pressed several buttons and still be one round.
    public static let roundsRead = 12

    /// `rounds`, newest first, with each turn of a call as one round, newest first.
    public static func shown(_ rounds: [PhoneConversationRound], turns: [PhoneDrawnTurn]) -> [PhoneShownRound] {
        PhoneCallTurns.placed(rounds.reversed(), turns).map { placed in
            switch placed {
            case .round(let round): PhoneShownRound(id: round.id, isTurn: false, parts: [round], live: nil)
            case .turn(let key, let parts, let live): PhoneShownRound(id: PhoneCallTurns.key(key), isTurn: true, parts: parts, live: live)
            }
        }.reversed()
    }

    /// The key the record's round `id` draws under: its turn's, when a call's turn holds it.
    public static func drawnUnder(_ id: String, in shown: [PhoneShownRound]) -> String {
        shown.first { one in one.parts.contains { $0.id == id } }?.id ?? id
    }

    /// The strip's rounds, newest first (`shownStrip`, `src/renderer/src/app/strip.ts`): the last two at rest. A card
    /// answered by voice stands under the bubble that asked for it, and those two rows are all the strip has room for.
    public static func strip(_ rounds: [PhoneConversationRound], turns: [PhoneDrawnTurn]) -> [PhoneShownRound] {
        let strip = everyRow(rounds, turns: turns)
        guard let newest = strip.last else { return [] }
        var older = newest.press == nil ? strip.dropLast().last : nil
        older?.press = nil
        return [newest] + (older.map { [$0] } ?? [])
    }

    /// Every row the strip could draw, oldest first (`everyRound`, `src/renderer/src/app/strip.ts`).
    private static func everyRow(_ rounds: [PhoneConversationRound], turns: [PhoneDrawnTurn]) -> [PhoneShownRound] {
        var strip: [PhoneShownRound] = []
        for round in shown(rounds, turns: turns).reversed() {
            if let act = round.parts.last, !act.sentAsMessage, act.spoken,
               let asked = strip.lastIndex(where: { $0.live?.turn.presses.contains(where: PhoneContract.voiceCardActs.contains) == true }) {
                strip[asked].press = act
            } else { strip.append(round) }
        }
        return strip
    }

    /// The strip above a box at rest beside a card's pager, where the last turn waits for the box's focus (docs/ios.md,
    /// "Reading a card nearly full screen"): a live call's newest exchange while no message is newer, which a card
    /// answered by hand since leaves standing (`newestTurn`, `src/renderer/src/app/strip.ts`).
    public static func besideCard(_ rounds: [PhoneConversationRound], turns: [PhoneDrawnTurn], onCall: Bool) -> [PhoneShownRound] {
        guard onCall, let newest = everyRow(rounds, turns: turns).last(where: { $0.isTurn || $0.parts.last?.kind == .message }),
              newest.live != nil else { return [] }
        return [newest]
    }

    /// What the reading clock waits on before the older round may dissolve (`fadeKey`): a call's turn once it closed with
    /// nothing under way, or once its recorded answer is complete.
    public static func fadeKey(_ shown: PhoneShownRound) -> String? {
        if let live = shown.live { return live.turn.closed && !live.turn.working && !live.speaking ? shown.id : nil }
        guard let round = shown.round else { return nil }
        return fadeKey(round).map { shown.isTurn ? shown.id : $0 }
    }
}

/// What a screen reader has heard of each line of a call (docs/live-voice/the-words.md): a line is read out once, when it
/// settles, and one that grew says only what is new.
@MainActor public final class PhoneTurnReadOut {
    /// Enough for the turns the strip can still draw.
    private static let kept = 24
    private var heard: [(line: String, text: String)] = []
    public init() {}

    /// The part of `text` that `line` has not read out yet, now read out; nil when there is none.
    public func unread(_ line: String, _ text: String) -> String? {
        let before = heard.first { $0.line == line }?.text ?? ""
        guard text != before else { return nil }
        heard = Array((heard.filter { $0.line != line } + [(line, text)]).suffix(Self.kept))
        let new = !before.isEmpty && text.hasPrefix(before) ? text.dropFirst(before.count).trimmingCharacters(in: .whitespacesAndNewlines) : text
        return new.isEmpty ? nil : new
    }
}
