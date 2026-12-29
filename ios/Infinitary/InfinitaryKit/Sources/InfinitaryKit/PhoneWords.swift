import Foundation

/// A line the Mac saved as a fact (docs/i18n.md, "Saved facts"): a catalog message by name and what fills its blanks,
/// so the phone words it in its own language when it shows it. The Mac's `said.ts` owns the shape.
public struct PhoneSaid: Decodable, Equatable, Sendable {
    public let m: String
    public let a: [String: Fill]?

    /// A blank's fill: words shown as they are, a count, a time of day worded where it is shown, or another message.
    public indirect enum Fill: Decodable, Equatable, Sendable {
        case words(String)
        case count(Double)
        case time(Double)
        case part(PhoneSaid)

        private enum Keys: String, CodingKey { case time }

        public init(from decoder: Decoder) throws {
            let single = try decoder.singleValueContainer()
            if let words = try? single.decode(String.self) { self = .words(words); return }
            if let count = try? single.decode(Double.self) { self = .count(count); return }
            if let time = try? decoder.container(keyedBy: Keys.self).decode(Double.self, forKey: .time) {
                self = .time(time); return
            }
            self = .part(try single.decode(PhoneSaid.self))
        }
    }

    public init(m: String, a: [String: Fill]? = nil) {
        self.m = m
        self.a = a
    }
}

/// The catalog's words on the phone (docs/i18n.md, "On the phone"): the Apple string files the message compiler
/// writes into this package, worded in the phone's language, and the Mac's saved facts worded from them.
public enum PhoneWords {
    /// The language the phone words the catalog in: the string files' language iOS chose for this phone.
    public static var language: String { Bundle.module.preferredLocalizations.first ?? "en" }

    /// Words led by a capital, as a heading reads the Mac's lowercase name of a group: its first letter in upper case,
    /// as the Mac's generator wrote it, and unchanged in a script with no case.
    public static func sentence(_ words: String) -> String {
        guard let first = words.first else { return words }
        return first.uppercased() + words.dropFirst()
    }

    /// The string files a message is worded from, and whether their language reads right to left.
    struct Source {
        let strings: Bundle
        let rightToLeft: Bool

        init(strings: Bundle, language: String) {
            self.strings = strings
            rightToLeft = Locale.Language(identifier: language).characterDirection == .rightToLeft
        }

        /// iOS restarts the app to change its language, so the phone's own is read once.
        static let phone = Source(strings: .module, language: language)
    }

    /// One message worded from the string files, its fills in the order `fills` lists them; English when the phone's
    /// language lacks it. A count groups its digits as the language does, as the Mac's `formatNumber` writes it.
    ///
    /// iOS gives a text the direction of its first letter, so a line in Arabic that opens with a Latin word, such as
    /// Infinitary's name, is led by a right-to-left mark. The mark goes in front of the message before its blanks are
    /// filled, because `String(format:)` sets a name apart (U+2068 to U+2069) only where the line so far reads right to
    /// left. A plural's message is a rule that is no longer read as one behind a mark, so there the worded line takes it.
    static func format(_ name: String, _ fills: [CVarArg], locale: Locale = PhoneFormats.locale, from source: Source = .phone) -> String {
        let message = source.strings.localizedString(forKey: name, value: nil, table: nil)
        let line = String(format: message, locale: locale, arguments: fills)
        guard source.rightToLeft, readsLeftToRight(line) else { return line }
        return counts[name] == nil ? String(format: "\u{200F}" + message, locale: locale, arguments: fills) : "\u{200F}" + line
    }

    /// The parts of a row the phone joins in one text, such as a project's name and where its task runs, as pieces that
    /// each keep a style of their own and joined are the row.
    ///
    /// In a language read right to left, a row that holds any of its letters is led by a right-to-left mark and each part
    /// is set apart, so the parts stand in the language's order and a Latin name keeps its own. A row all in Latin
    /// letters stays as it is, reading left to right as on Android and the desktop.
    public static func row(_ parts: [String], between: String = " · ") -> [String] {
        row(parts, between: between, rightToLeft: Source.phone.rightToLeft)
    }

    static func row(_ parts: [String], between: String = " · ", rightToLeft: Bool) -> [String] {
        let turns = rightToLeft && parts.contains(where: holdsRightToLeft)
        return parts.enumerated().map { at, part in
            (at == 0 ? (turns ? "\u{200F}" : "") : between) + (turns ? apart(part) : part)
        }
    }

    /// A task's key, its title and any words of the app's own after them, as `row` pieces. The title's first letter gives
    /// the key and the title their direction, as Android's `PhoneWords.led` does: an English title reads left to right
    /// after its key, inside a row whose words follow at the left.
    public static func row(key: String, title: String, then words: [String] = []) -> [String] {
        row(key: key, title: title, then: words, rightToLeft: Source.phone.rightToLeft)
    }

    static func row(key: String, title: String, then words: [String], rightToLeft: Bool) -> [String] {
        guard rightToLeft, ([title] + words).contains(where: holdsRightToLeft) else {
            return [key + " ", title] + words.map { " · " + $0 }
        }
        let named = opensRightToLeft(title) == true
            ? ["\u{200F}" + apart(key) + " ", apart(title)] : ["\u{200F}\u{2066}" + key + " ", title + "\u{2069}"]
        return named + words.map { " · " + apart($0) }
    }

    /// Words after a separator in a text of their own, beside the text they follow: in a language read right to left the
    /// separator stands at their right, toward it, whatever letters they open with.
    public static func following(_ words: String) -> String { following(words, rightToLeft: Source.phone.rightToLeft) }

    static func following(_ words: String, rightToLeft: Bool) -> String {
        rightToLeft ? "\u{200F} · " + apart(words) : " · " + words
    }

    /// Words set apart in their own direction (U+2068 to U+2069), as Android's `PhoneWords.apart` does. Words all in
    /// right-to-left letters stay bare, and so does a number, a time or a range, whose order is the language's own.
    private static func apart(_ words: String) -> String {
        let letters = words.unicodeScalars.compactMap(rightToLeft)
        let bare = letters.isEmpty ? words.first?.isNumber != false : !letters.contains(false)
        return bare ? words : "\u{2068}" + words + "\u{2069}"
    }

    private static func holdsRightToLeft(_ words: String) -> Bool { words.unicodeScalars.contains { rightToLeft($0) == true } }

    /// Whether a line that holds a right-to-left letter would still be laid out left to right.
    private static func readsLeftToRight(_ line: String) -> Bool { holdsRightToLeft(line) && opensRightToLeft(line) != true }

    /// Whether the first letter outside any words set apart reads right to left, or nil when there is none.
    private static func opensRightToLeft(_ line: String) -> Bool? {
        var apart = 0
        for scalar in line.unicodeScalars {
            switch scalar.value {
            case 0x2066...0x2068: apart += 1
            case 0x2069: apart -= 1
            default: if apart == 0, let first = rightToLeft(scalar) { return first }
            }
        }
        return nil
    }

    /// Whether a letter or a direction mark reads right to left, or nil for a character with no direction of its own.
    /// Swift has no property for it; Unicode keeps these blocks for the scripts written right to left.
    private static func rightToLeft(_ scalar: Unicode.Scalar) -> Bool? {
        switch scalar.value {
        case 0x200F, 0x061C: return true
        case 0x200E: return false
        case 0x0590...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF, 0x10800...0x10FFF, 0x1E800...0x1EFFF:
            return scalar.properties.isAlphabetic ? true : nil
        default: return scalar.properties.isAlphabetic ? false : nil
        }
    }

    /// A saved fact in the phone's language, as the Mac's `wordSaid` words it, or nil when this catalog cannot word it -
    /// a message it does not have, or a blank the fact never filled - so the caller shows the English saved beside it.
    public static func word(_ said: PhoneSaid, locale: Locale = PhoneFormats.locale) -> String? {
        if said.m == PhoneContract.saidNoted {
            guard let note = numbered(said, 0, locale: locale) else { return nil }
            return word(PhoneSaid(m: "feedNoted", a: ["text": .words(note)]), locale: locale)
        }
        guard let blanks = fills[said.m] else { return nil }
        let count = counts[said.m]
        var filled: [CVarArg] = []
        for blank in blanks {
            guard let fill = said.a?[blank] else { return nil }
            switch fill {
            case .count(let number) where blank == count:
                guard let whole = Int(exactly: number) else { return nil }
                filled.append(whole)
            case _ where blank == count:
                return nil
            case .words(let words): filled.append(words)
            // A number in a blank that is not a count shows as the Mac's template writes it.
            case .count(let number): filled.append(Int(exactly: number).map(String.init) ?? String(number))
            case .time(let at): filled.append(PhoneFormats.time(Date(timeIntervalSince1970: at / 1000), locale: locale))
            case .part(let part) where part.m == PhoneContract.saidList:
                guard let words = list(part, locale: locale) else { return nil }
                filled.append(words)
            case .part(let part) where part.m == PhoneContract.saidTally:
                guard let words = tally(part, locale: locale) else { return nil }
                filled.append(words)
            case .part(let part):
                guard let words = word(part, locale: locale) else { return nil }
                filled.append(words)
            }
        }
        return format(said.m, filled, locale: locale)
    }

    /// A list fill in the phone's language, as the Mac's `saidList` shapes it and `formatList` words it: the listed
    /// messages under "0", "1" and on, each with no blanks of its own, or nil when any is not one this catalog words.
    private static func list(_ part: PhoneSaid, locale: Locale) -> String? {
        let given = part.a ?? [:]
        var items: [String] = []
        for at in 0..<given.count {
            guard case .words(let name)? = given[String(at)], let item = word(PhoneSaid(m: name, a: nil), locale: locale)
            else { return nil }
            items.append(item)
        }
        return items.isEmpty ? nil : PhoneFormats.list(items, locale: locale)
    }

    /// A tally fill in the phone's language, as the Mac's `saidTally` shapes it and `wordSaid` words it: the tallied
    /// messages under "0", "1" and on, each one's own fills under its number and a dot, joined by a middle dot, or nil
    /// when the tally is empty or any message is not one this catalog words.
    private static func tally(_ part: PhoneSaid, locale: Locale) -> String? {
        let given = part.a ?? [:]
        var items: [String] = []
        var at = 0
        while given[String(at)] != nil {
            guard let item = numbered(part, at, locale: locale) else { return nil }
            items.append(item)
            at += 1
        }
        return items.isEmpty ? nil : items.joined(separator: " · ")
    }

    /// The message a fact keeps under a number, its own fills under that number and a dot, in the phone's language: a
    /// tally's items, and the note a line opens with "Noted:" (the Mac's `saidNoted`), whose fills may be messages.
    private static func numbered(_ said: PhoneSaid, _ at: Int, locale: Locale) -> String? {
        let given = said.a ?? [:]
        guard case .words(let name)? = given[String(at)] else { return nil }
        let lead = "\(at)."
        let own = Dictionary(uniqueKeysWithValues: given.compactMap { key, value in
            key.hasPrefix(lead) ? (String(key.dropFirst(lead.count)), value) : nil
        })
        return word(PhoneSaid(m: name, a: own.isEmpty ? nil : own), locale: locale)
    }
}

extension PhoneWords {
    /// One title or button label a card saved, beside the fact it was worded from (the Mac's `cardWordsMark`).
    struct CardWord: Decodable, Sendable {
        let text: String
        let said: PhoneSaid
    }

    /// The facts a card's body carries for its saved title and button labels, none when it carries no mark. It searches
    /// the whole body, so a card keeps what it found (`PhoneCardWorded`).
    static func cardWords(in body: String?) -> [CardWord] {
        guard let body, let mark = body.range(of: "\(PhoneContract.cardWordsMark)=\"") else { return [] }
        guard let end = body[mark.upperBound...].firstIndex(of: "\"") else { return [] }
        let raw = String(body[mark.upperBound..<end])
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&amp;", with: "&")
        return (try? JSONDecoder().decode([CardWord].self, from: Data(raw.utf8))) ?? []
    }

    /// A card's saved title or button label in the phone's language, when its body carried the fact it was saved from,
    /// as the Mac's `wordedCardText` words it; otherwise, or when the phone cannot word that fact, the words as saved.
    static func cardText(_ text: String, words: [CardWord], locale: Locale) -> String {
        guard let saved = words.first(where: { $0.text == text }) else { return text }
        return word(saved.said, locale: locale) ?? text
    }
}

public extension CodingUserInfoKey {
    /// The name of the Mac the phone reads, so a line in that Mac's own words names it where it says this computer.
    static let phoneHome = CodingUserInfoKey(rawValue: "infinitary.phoneHome")!
}

extension PhoneSaid {
    /// The fact with each blank the Mac filled with itself named from the phone, as the Mac's `placesAs` names it on
    /// another computer (src/shared/deviceNames.ts): this computer becomes the Mac's name, and here becomes on it.
    public func placed(as name: String) -> PhoneSaid {
        guard let a else { return self }
        var fills = a
        for (blank, fill) in a {
            guard case .part(let place) = fill else { continue }
            if place.m == PhoneContract.placeThis { fills[blank] = .words(name) }
            if place.m == PhoneContract.placeHere { fills[blank] = .part(PhoneSaid(m: PhoneContract.placeOn, a: ["computer": .words(name)])) }
        }
        return fills == a ? self : PhoneSaid(m: m, a: fills)
    }
}

extension PhoneWords {
    /// A saved line as the phone shows it (docs/i18n.md, "Saved facts"): its fact in the phone's language, or the
    /// English the Mac saved beside it when the phone cannot word the fact. A line in the Mac's own words (`here`)
    /// names that Mac where it says this computer, as the Mac's own view of another computer does
    /// (src/main/view/namedHere.ts): a fact's places are named first, and words that still say this computer keep
    /// their English with the Mac's name in it.
    public static func line(_ text: String, said: PhoneSaid?, here: Bool, home: String?, locale: Locale = PhoneFormats.locale) -> String {
        guard here, let home else { return said.flatMap { word($0, locale: locale) } ?? text }
        let named = PhoneContract.hereWords.reduce(text) { $0.replacingOccurrences(of: $1, with: home) }
        guard let said else { return named }
        let placed = said.placed(as: home)
        if placed != said { return word(placed, locale: locale) ?? named }
        return named == text ? word(said, locale: locale) ?? text : named
    }

    /// A decoder whose saved lines name `home` where the Mac said this computer of itself.
    static func decoder(home: String?) -> JSONDecoder {
        let decoder = JSONDecoder()
        if let home { decoder.userInfo[.phoneHome] = home }
        return decoder
    }

    /// A saved line's words as a reader decodes them: `text`, worded from `said` and named by `saidHere` beside it.
    static func line<Keys: CodingKey>(_ container: KeyedDecodingContainer<Keys>, text: Keys, said: Keys, here: Keys, decoder: Decoder) throws -> String {
        let english = try container.decode(String.self, forKey: text)
        let fact = try? container.decodeIfPresent(PhoneSaid.self, forKey: said)
        let mine = (try? container.decodeIfPresent(Bool.self, forKey: here)) == true
        return line(english, said: fact ?? nil, here: mine, home: decoder.userInfo[.phoneHome] as? String)
    }
}
