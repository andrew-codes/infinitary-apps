import Foundation

/// A card shared as a link (docs/card-links.md; the computer's contract changes `card-links` and `card-link-input`).
/// The first mate's computer builds, seals and sends the copy and reads what came in from the link; the phone only names
/// the card and the author's choices, and draws what the computer answers. Shapes: src/shared/cardLinks.ts and
/// src/shared/cardLinkInput.ts.

/// An open link, as the Share sheet and the card's menu read it (`cardLinkViewSchema`).
public struct PhoneCardLink: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let cardId: String
    public let title: String
    public let url: String
    /// Milliseconds since 1970.
    public let expiresAt: Double
    public let changed: Bool
    public let decided: Bool
    public let showDecision: Bool
    /// The link's own preview: `kept` by the share service, `unsure` while the service has not said, nil for none.
    public let preview: String?

    public init(id: String, cardId: String, title: String, url: String, expiresAt: Double, changed: Bool = false,
                decided: Bool = false, showDecision: Bool = false, preview: String? = nil) {
        self.id = id; self.cardId = cardId; self.title = title; self.url = url; self.expiresAt = expiresAt
        self.changed = changed; self.decided = decided; self.showDecision = showDecision; self.preview = preview
    }
}

/// What a post or chat would show for the link now (`linkPostSchema`): the exact picture and words that leave on Create
/// link or Update link, or the picture every link shares and why. Nothing is offered while the share service is closed
/// to previews.
public struct PhoneLinkPost: Decodable, Sendable, Equatable {
    public let offered: Bool
    /// The switch, Preview in posts and chats.
    public let on: Bool?
    public let sealed: String?
    /// Names this picture and these words for the press that sends them; nil when the shared picture stands in.
    public let id: String?
    public let title: String?
    public let description: String?
    /// The JPEG, base64.
    public let picture: String?

    public init(offered: Bool, on: Bool? = nil, sealed: String? = nil, id: String? = nil, title: String? = nil,
                description: String? = nil, picture: String? = nil) {
        self.offered = offered; self.on = on; self.sealed = sealed; self.id = id; self.title = title
        self.description = description; self.picture = picture
    }
}

/// What Update link would change about the link's preview.
public enum PhonePostOwed: Sendable, Equatable { case add, remove }

/// The free allowance (`cardLinkAllowanceSchema`): links in use, the limit now, and when the first week's grows.
public struct PhoneCardLinkAllowance: Decodable, Sendable, Equatable {
    public let inUse: Int
    public let links: Int
    public let days: Int
    /// Milliseconds since 1970, while the first week lasts.
    public let grows: Double?
    /// The share service counts no open links for this first mate; an older computer never says so.
    public let unlimited: Bool?

    public init(inUse: Int, links: Int, days: Int, grows: Double? = nil, unlimited: Bool? = nil) {
        self.inUse = inUse; self.links = links; self.days = days; self.grows = grows; self.unlimited = unlimited
    }
}

/// One length in the Share sheet's Link lasts list: open to pick now, or listed with the day it opens.
public struct PhoneShareLength: Sendable, Equatable, Identifiable {
    public let days: Int
    public let open: Bool
    public let words: String
    public var id: Int { days }

    public init(days: Int, open: Bool, words: String) {
        self.days = days; self.open = open; self.words = words
    }
}

/// Every open link and the allowance, pushed whole as `inf:card-links` (`cardLinksViewSchema`).
public struct PhoneCardLinksView: Decodable, Sendable, Equatable {
    /// The administrator turned card sharing off: no card offers Share.
    public let disabled: Bool
    public let links: [PhoneCardLink]
    public let allowance: PhoneCardLinkAllowance
}

/// Whether one card offers Share now, and its open link (`cardShareStateSchema`).
public struct PhoneCardShareState: Decodable, Sendable, Equatable {
    public let shareable: Bool
    public let closed: Bool
    public let link: PhoneCardLink?

    public init(shareable: Bool, closed: Bool, link: PhoneCardLink? = nil) {
        self.shareable = shareable; self.closed = closed; self.link = link
    }
}

/// What the card's menu lists once it read the card's state, as the Mac's CardShareMenu.tsx.
public enum PhoneCardShareMenu: Equatable, Sendable {
    case reading
    case notOffered
    case closed
    /// Share, and Copy link when the card has an open link.
    case share(link: String?)

    public init(_ state: PhoneCardShareState?) {
        guard let state else { self = .notOffered; return }
        if !state.shareable && !state.closed { self = .notOffered }
        else if state.closed { self = .closed }
        else { self = .share(link: state.link?.url) }
    }
}

/// Why the computer previewed, made, updated or ended nothing (`CARD_LINK_REFUSALS`).
public enum PhoneCardLinkRefusal: String, Decodable, Sendable, CaseIterable {
    case disabled, closed, notShareable = "not-shareable", tooBig = "too-big", openLinks = "open-links", tooMany = "too-many"
    case unavailable, unreachable, gone, changed
}

/// The Share sheet's choices, sent with each preview and press (`shareChoicesSchema`).
public struct PhoneShareChoices: Decodable, Sendable, Equatable {
    public var show: [String]
    public var hide: [String]
    public var leaveOut: [String]
    public var name: String?
    public var days: Int

    public init(show: [String] = [], hide: [String] = [], leaveOut: [String] = [], name: String? = nil, days: Int) {
        self.show = show; self.hide = hide; self.leaveOut = leaveOut; self.name = name; self.days = days
    }

    /// The choices as the computer's schema reads them: an empty name is left out.
    public var argument: [String: Any] {
        var fields: [String: Any] = ["show": show, "hide": hide, "leaveOut": leaveOut, "days": days]
        if let name, !name.isEmpty { fields["name"] = name }
        return fields
    }
}

/// A private detail the computer found (`privateDetailSchema`); a key has no text and is never shown.
public struct PhonePrivateDetail: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let text: String?
    public let count: Int
    public let shown: Bool
}

public struct PhoneSharePicture: Decodable, Sendable, Equatable {
    public let file: String
    public let alt: String
    public let leftOut: Bool
}

/// The finished page and everything the Share sheet decides from (`sharePreviewSchema`).
public struct PhoneSharePreview: Decodable, Sendable, Equatable {
    public let cardId: String
    public let digest: String
    public let title: String
    public let html: String
    public let scripts: Bool
    public let details: [PhonePrivateDetail]
    public let pictures: [PhoneSharePicture]
    public let files: [String]
    public let recordings: Bool
    public let choices: PhoneShareChoices
    public let allowance: PhoneCardLinkAllowance
    public let link: PhoneCardLink?
}

/// The computer's `{ ok, ... }` answers: what it made, or why not.
public enum PhoneCardLinkAnswer<Value: Sendable & Equatable>: Sendable, Equatable {
    case made(Value)
    case refused(PhoneCardLinkRefusal)
}

struct PhonePreviewAnswer: Decodable, Sendable {
    let ok: Bool
    let preview: PhoneSharePreview?
    let refusal: PhoneCardLinkRefusal?
    var answer: PhoneCardLinkAnswer<PhoneSharePreview> {
        if ok, let preview { return .made(preview) }
        return .refused(refusal ?? .unavailable)
    }
}

struct PhoneLinkAnswer: Decodable, Sendable {
    let ok: Bool
    let link: PhoneCardLink?
    let refusal: PhoneCardLinkRefusal?
}

struct PhoneRemoveAnswer: Decodable, Sendable {
    let ok: Bool
}

/// Who voted or wrote on the link: their guest number, and the name they typed, never checked (`linkVoterSchema`).
public struct PhoneLinkVoter: Decodable, Sendable, Equatable {
    public let key: String
    public let guest: Int
    public let name: String?

    public init(key: String, guest: Int, name: String? = nil) { self.key = key; self.guest = guest; self.name = name }
}

/// One counted option, button or earlier vote, with who cast it, by the words the card showed.
public struct PhoneLinkVote: Decodable, Sendable, Equatable {
    public let label: String
    public let count: Int
    public let voters: [PhoneLinkVoter]
    /// An option's value or a button's id; nil for an earlier vote.
    public let key: String?

    private enum Keys: String, CodingKey { case label, count, voters, value, id }
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        label = try container.decode(String.self, forKey: .label)
        count = try container.decode(Int.self, forKey: .count)
        voters = try container.decode([PhoneLinkVoter].self, forKey: .voters)
        key = try container.decodeIfPresent(String.self, forKey: .value) ?? container.decodeIfPresent(String.self, forKey: .id)
    }
}

public struct PhoneLinkQuestion: Decodable, Sendable, Equatable {
    public let name: String
    public let many: Bool
    public let options: [PhoneLinkVote]
}

/// Where a note points (`linkNotePlaceSchema`).
public struct PhoneLinkNotePlace: Decodable, Sendable, Equatable {
    public let excerpt: String?
    public let kind: String?
    public let picture: Bool?

    public init(excerpt: String? = nil, kind: String? = nil, picture: Bool? = nil) {
        self.excerpt = excerpt; self.kind = kind; self.picture = picture
    }
}

/// A note from the link, typed by a stranger and drawn only as text (`linkNoteSchema`).
public struct PhoneLinkNote: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let voter: PhoneLinkVoter
    public let text: String
    public let place: PhoneLinkNotePlace?
    public let replies: [PhoneLinkNote]

    public init(id: String, voter: PhoneLinkVoter, text: String, place: PhoneLinkNotePlace? = nil, replies: [PhoneLinkNote] = []) {
        self.id = id; self.voter = voter; self.text = text; self.place = place; self.replies = replies
    }

    private enum Keys: String, CodingKey { case id, voter, text, place, replies }
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        id = try container.decode(String.self, forKey: .id)
        voter = try container.decode(PhoneLinkVoter.self, forKey: .voter)
        text = try container.decode(String.self, forKey: .text)
        place = try container.decodeIfPresent(PhoneLinkNotePlace.self, forKey: .place)
        replies = try container.decodeIfPresent([PhoneLinkNote].self, forKey: .replies) ?? []
    }
}

/// Everything that came in from a card's links (`cardLinkInputSchema`).
public struct PhoneCardLinkInput: Decodable, Sendable, Equatable {
    public let cardId: String
    public let votes: Int
    public let notes: Int
    public let questions: [PhoneLinkQuestion]
    public let buttons: [PhoneLinkVote]
    public let earlierVotes: [PhoneLinkVote]
    public let now: [PhoneLinkNote]
    public let earlier: [PhoneLinkNote]

    /// Nothing came in: no vote, no note and no earlier vote, as the Mac's view says it.
    public var empty: Bool { votes == 0 && notes == 0 && earlierVotes.isEmpty }
}

/// One shared card's counts (`cardLinkInputCountsSchema`); `revision` grows with every change to its input.
public struct PhoneCardLinkCount: Decodable, Sendable, Equatable {
    public let cardId: String
    public let votes: Int
    public let notes: Int
    public let revision: Int

    public init(cardId: String, votes: Int, notes: Int, revision: Int) {
        self.cardId = cardId; self.votes = votes; self.notes = notes; self.revision = revision
    }
}

struct PhoneCardLinkCounts: Decodable, Sendable {
    let cards: [PhoneCardLinkCount]
}

/// The Share sheet's and From the link's words and rules, ported from the Mac's SharePanel.tsx and LinkInputPanel.tsx.
public enum PhoneCardLinks {
    /// The lengths a link may last, in days, as the sheet lists them.
    public static let dayChoices = [1, 3, 7, 14, 30]

    /// The Link lasts list as the Mac's ShareDaysSelect draws it. A length past the allowance stays listed, unavailable
    /// and naming when it opens, rather than left out: a sharer in the first week otherwise sees 7 days as the most a
    /// link can last and never learns that 30 days comes after it.
    public static func dayLengths(_ allowance: PhoneCardLinkAllowance, locale: Locale = PhoneFormats.locale) -> [PhoneShareLength] {
        dayChoices.map { days in
            guard days > allowance.days else { return PhoneShareLength(days: days, open: true, words: PhoneMessages.cardShareDayCount(count: days)) }
            // Before the first link the week has not started, so there is no date to name yet.
            let words = allowance.grows.map { PhoneMessages.cardShareDayCountFrom(count: days, date: date($0, locale: locale)) }
                ?? PhoneMessages.cardShareDayCountAfterFirstWeek(count: days)
            return PhoneShareLength(days: days, open: false, words: words)
        }
    }

    /// The count on a shared card's bar: its votes and notes.
    public static func countWords(votes: Int, notes: Int) -> String {
        "\(PhoneMessages.cardLinkVoteCount(count: votes)) · \(PhoneMessages.cardLinkNoteCount(count: notes))"
    }

    /// A typed name with its control and format characters made spaces, so a name cannot start a line of its own or turn
    /// "(name not checked)" around.
    public static func plainName(_ name: String) -> String {
        var scalars = String.UnicodeScalarView()
        var spaced = false
        for scalar in name.unicodeScalars {
            let format = scalar.properties.generalCategory == .control || scalar.properties.generalCategory == .format
                || scalar.value == 0x2028 || scalar.value == 0x2029
            if format { if !spaced { scalars.append(" "); spaced = true } } else { scalars.append(scalar); spaced = false }
        }
        return String(scalars).replacingOccurrences(of: " {2,}", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// How a person on the link is named: the name they typed, marked as not checked, or their guest number. On screen the
    /// name sits in a direction isolate, so a right-to-left name keeps its mark beside it; a quote carries no isolate.
    public static func voterWords(_ voter: PhoneLinkVoter, onScreen: Bool = true) -> String {
        let name = voter.name.map(plainName) ?? ""
        if !name.isEmpty { return PhoneMessages.shareNameUnchecked(name: onScreen ? "\u{2068}\(name)\u{2069}" : name) }
        return PhoneMessages.shareGuest(guest: number(voter.guest))
    }

    public static func votersWords(_ voters: [PhoneLinkVoter]) -> String { voters.map { voterWords($0) }.joined(separator: ", ") }

    /// The quote Use in my reply puts in the person's unsent words: a line naming the viewer, then every line of the note
    /// behind "> ", so no line break in the note can end the marking.
    public static func noteQuote(_ note: PhoneLinkNote) -> String {
        let breaks: Set<UInt32> = [0x0A, 0x0B, 0x0C, 0x0D, 0x85, 0x2028, 0x2029]
        let lines = note.text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars
            .split(omittingEmptySubsequences: false) { breaks.contains($0.value) }
            .map { String(String.UnicodeScalarView($0)) }
        return ([PhoneMessages.cardLinkNoteQuote(who: voterWords(note.voter, onScreen: false))] + lines.map { "> \($0)" })
            .joined(separator: "\n")
    }

    /// The quote after what is already typed, a blank line between; nothing is sent.
    public static func putInReply(typed: String, quote: String) -> String {
        guard !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return quote }
        var kept = typed
        while let last = kept.unicodeScalars.last, CharacterSet.whitespacesAndNewlines.contains(last) { kept.unicodeScalars.removeLast() }
        return "\(kept)\n\n\(quote)"
    }

    /// The words to hide after `text` joins them, or nil when it is empty, already there or past the limit.
    public static func hide(_ hidden: [String], _ text: String) -> [String]? {
        let words = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(PhoneContract.shareHiddenWord))
        guard !words.isEmpty, !hidden.contains(words), hidden.count < PhoneContract.shareHiddenWords else { return nil }
        return hidden + [words]
    }

    /// Where a note points, in the view's words.
    public static func placeWords(_ note: PhoneLinkNote) -> String {
        if let excerpt = note.place?.excerpt, !excerpt.isEmpty { return PhoneMessages.cardLinkNoteOnWords(excerpt: excerpt) }
        if note.place?.picture == true { return PhoneMessages.cardLinkNoteOnPicture() }
        return PhoneMessages.cardLinkNoteOnCard()
    }

    /// The allowance line: links in use, without a limit when the service counts none, and while the first week lasts what
    /// grows after it.
    public static func allowanceWords(_ allowance: PhoneCardLinkAllowance, locale: Locale = PhoneFormats.locale) -> String {
        if allowance.unlimited == true { return PhoneMessages.cardShareAllowanceUnlimited(count: allowance.inUse) }
        let number = { (value: Int) in Self.number(value, locale: locale) }
        let inUse = PhoneMessages.cardShareAllowance(inUse: number(allowance.inUse), links: number(allowance.links))
        guard allowance.links < PhoneContract.shareLinks else { return inUse }
        let links = number(allowance.links), days = number(allowance.days)
        let fullLinks = number(PhoneContract.shareLinks), fullDays = number(PhoneContract.shareDays)
        let week = allowance.grows.map {
            PhoneMessages.cardShareFirstWeekGrows(date: date($0, locale: locale), days: days, fullDays: fullDays, fullLinks: fullLinks, links: links)
        } ?? PhoneMessages.cardShareFirstWeek(days: days, fullDays: fullDays, fullLinks: fullLinks, links: links)
        return "\(inUse) \(week)"
    }

    /// When a link ends, and that Update link has something to send when the card changed since.
    public static func untilWords(_ link: PhoneCardLink, locale: Locale = PhoneFormats.locale) -> String {
        let until = PhoneMessages.cardShareLinkUntil(date: date(link.expiresAt, locale: locale))
        return link.changed ? "\(until) \(PhoneMessages.cardShareChanged())" : until
    }

    public static func refusalWords(_ refusal: PhoneCardLinkRefusal) -> String {
        switch refusal {
        case .disabled: PhoneMessages.cardShareRefusedDisabled()
        case .closed: PhoneMessages.cardShareRefusedClosed()
        case .notShareable: PhoneMessages.cardShareRefusedNotShareable()
        case .tooBig: PhoneMessages.cardShareRefusedTooBig()
        case .openLinks: PhoneMessages.cardShareRefusedOpenLinks()
        case .tooMany: PhoneMessages.cardShareRefusedTooMany()
        case .unavailable: PhoneMessages.cardShareRefusedUnavailable()
        case .unreachable: PhoneMessages.cardShareRefusedUnreachable()
        case .gone: PhoneMessages.cardShareRefusedGone()
        case .changed: PhoneMessages.cardShareRefusedChanged()
        }
    }

    /// A key with its words was found by the name before it, such as `API_KEY=`, and may be ordinary text.
    public static func kindWords(_ detail: PhonePrivateDetail) -> String {
        switch detail.kind {
        case "path": PhoneMessages.cardShareKindPath()
        case "computer": PhoneMessages.cardShareKindComputer()
        case "email": PhoneMessages.cardShareKindEmail()
        case "address": PhoneMessages.cardShareKindAddress()
        default: detail.text == nil ? PhoneMessages.cardShareKindKey() : PhoneMessages.cardShareKindNamed()
        }
    }

    /// The sentence under the preview, as SharePosts.tsx: who sees it, or why the link shows the shared picture. It is
    /// about the link as Update link would leave it, so there is none while the link holds a preview it would take away.
    public static func postWords(_ post: PhoneLinkPost, on: Bool, owed: PhonePostOwed?) -> String? {
        if owed == .remove { return nil }
        if !on { return PhoneMessages.cardSharePostsOff() }
        switch post.sealed {
        case "scripts": return PhoneMessages.cardSharePostsScripts()
        case "failed": return PhoneMessages.cardSharePostsFailed()
        default: return PhoneMessages.cardSharePostsOn()
        }
    }

    /// Whether Update link would change what the link shows in posts: add the preview shown, or take one away.
    public static func postOwed(_ post: PhoneLinkPost?, on: Bool, link: PhoneCardLink) -> PhonePostOwed? {
        guard let post else { return nil }
        if on, post.id != nil { return link.preview == "kept" ? nil : .add }
        return link.preview == nil ? nil : .remove
    }

    /// A count grouped as the language groups it, as the Mac's `formatNumber`.
    public static func number(_ value: Int, locale: Locale = PhoneFormats.locale) -> String {
        value.formatted(.number.locale(locale))
    }

    /// A day as the Mac's panel writes it: the month's name and the day.
    public static func date(_ at: Double, locale: Locale = PhoneFormats.locale) -> String {
        Date(timeIntervalSince1970: at / 1000).formatted(Date.FormatStyle(locale: locale).month(.wide).day())
    }
}

extension ReadOnlySession {
    /// What the computer's welcome says it does with card links; what an older one no longer answers is forgotten.
    func learnCardLinkDoors(_ homeChanges: [String]) {
        homeSharesCards = homeChanges.contains(PhoneContract.cardLinks)
        homeCountsLinkInput = homeChanges.contains(PhoneContract.cardLinkInput)
        homePreviewsLinks = homeChanges.contains(PhoneContract.cardLinkPreviews)
        if !homeSharesCards { cardLinks = nil }
        if !homeCountsLinkInput { cardLinkCounts = [:] }
    }

    /// The computer shares cards as links and this phone may draw their menu: not the sample, and not while the
    /// administrator turned sharing off.
    public var offersCardShare: Bool { homeSharesCards && !isSample && cardLinks?.disabled != true }

    /// Whether one card offers Share now; nil when the computer could not say.
    public func cardShareState(_ cardID: String) async -> PhoneCardShareState? {
        guard homeSharesCards, !isSample else { return nil }
        return try? await request(.cardLinkCard, args: [cardID])
    }

    /// The Share sheet's preview, built by the computer from the card and the choices; nil choices are the card's first.
    public func sharePreview(_ cardID: String, choices: PhoneShareChoices?, look: [String: Any]) async -> PhoneCardLinkAnswer<PhoneSharePreview> {
        do {
            let answer: PhonePreviewAnswer = try await request(.cardLinkPreview, args: [cardID, choices?.argument ?? NSNull(), look])
            return answer.answer
        } catch { return .refused(.unreachable) }
    }

    /// What posts and chats would show for these choices; nil when the computer or the share service offers no preview.
    public func linkPost(_ cardID: String, choices: PhoneShareChoices, look: [String: Any]) async -> PhoneLinkPost? {
        guard homePreviewsLinks, !isSample else { return nil }
        guard let post: PhoneLinkPost = try? await request(.cardLinkPost, args: [cardID, choices.argument, look]) else { return nil }
        return post.offered ? post : nil
    }

    /// Turns Preview in posts and chats on or off for the next links; false when the computer did not take it.
    public func switchLinkPosts(_ on: Bool) async -> Bool {
        guard let answer: PhoneRemoveAnswer = try? await request(.cardLinkPostSwitch, args: [on]) else { return false }
        return answer.ok
    }

    public func createCardLink(_ cardID: String, choices: PhoneShareChoices, look: [String: Any]) async -> PhoneCardLinkAnswer<PhoneCardLink> {
        await linkAnswer(.cardLinkCreate, [cardID, choices.argument, look])
    }

    public func updateCardLink(_ linkID: String, choices: PhoneShareChoices, look: [String: Any]) async -> PhoneCardLinkAnswer<PhoneCardLink> {
        await linkAnswer(.cardLinkUpdate, [linkID, choices.argument, look])
    }

    public func showCardLinkDecision(_ linkID: String, _ shown: Bool) async -> PhoneCardLinkAnswer<PhoneCardLink> {
        await linkAnswer(.cardLinkDecision, [linkID, shown])
    }

    /// Ends the link; the made value is its id.
    public func endCardLink(_ linkID: String) async -> PhoneCardLinkAnswer<String> {
        do {
            let answer: PhoneLinkAnswer = try await request(.cardLinkEnd, args: [linkID])
            return answer.ok ? .made(linkID) : .refused(answer.refusal ?? .unavailable)
        } catch { return .refused(.unreachable) }
    }

    private func linkAnswer(_ channel: PhoneRequest, _ args: [Any]) async -> PhoneCardLinkAnswer<PhoneCardLink> {
        do {
            let answer: PhoneLinkAnswer = try await request(channel, args: args)
            if answer.ok, let link = answer.link { return .made(link) }
            return .refused(answer.refusal ?? .unavailable)
        } catch { return .refused(.unreachable) }
    }

    /// Everything that came in from the card's links, or nil when the computer could not say.
    public func cardLinkInput(_ cardID: String) async -> PhoneCardLinkInput? {
        guard homeCountsLinkInput else { return nil }
        return try? await request(.cardLinkInput, args: [cardID])
    }

    /// The card's input as the card host's vote drawing reads it, the computer's own JSON.
    public func cardLinkInputJSON(_ cardID: String) async -> PhoneJSON? {
        guard homeCountsLinkInput else { return nil }
        return try? await request(.cardLinkInput, args: [cardID], as: PhoneJSON.self)
    }

    /// Removes a note from the link's page and the app; false when the share service did not take it.
    public func removeLinkNote(_ cardID: String, _ noteID: String) async -> Bool {
        guard let answer: PhoneRemoveAnswer = try? await request(.cardLinkRemove, args: [cardID, noteID]) else { return false }
        return answer.ok
    }

    /// The open links and allowance, and the shared cards' counts, read once the computer is in reach.
    func readCardLinks() async {
        if homeSharesCards, let view: PhoneCardLinksView = try? await request(.cardLinks) { cardLinks = view }
        if homeCountsLinkInput, let counts: PhoneCardLinkCounts = try? await request(.cardLinkCounts) {
            cardLinkCounts = Self.counts(counts)
        }
    }

    /// A pushed `inf:card-links` or `inf:card-link-input`, its payload as the socket read it.
    func heardCardLinks(_ channel: String, _ payload: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        let decoder = JSONDecoder()
        if channel == "inf:card-links", homeSharesCards, let view = try? decoder.decode(PhoneCardLinksView.self, from: data) {
            cardLinks = view
        } else if channel == "inf:card-link-input", homeCountsLinkInput, let counts = try? decoder.decode(PhoneCardLinkCounts.self, from: data) {
            cardLinkCounts = Self.counts(counts)
        }
    }

    private static func counts(_ counts: PhoneCardLinkCounts) -> [String: PhoneCardLinkCount] {
        Dictionary(counts.cards.map { ($0.cardId, $0) }, uniquingKeysWith: { _, last in last })
    }
}
