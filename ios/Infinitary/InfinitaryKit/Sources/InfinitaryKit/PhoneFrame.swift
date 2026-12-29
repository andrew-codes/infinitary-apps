import Foundation

/// INF-2566 (approved B): one frame from the computer, parsed and its heavy payloads decoded off the main thread,
/// so a large board, card list or feed never holds the main thread while the crew scene is moving.
/// The session reads it on the main actor in arrival order; a payload whose decoding failed throws only where the
/// session would have decoded it, so a payload the session ignores still fails nothing.
struct PhoneFrame: Sendable {
    /// What a payload decoded into; `failed` keeps the decoding's failure for the moment the session reads it.
    enum Payload: Sendable {
        case cards([PhoneCard])
        case board(PhoneBoard)
        case delta(PhoneBoardDelta)
        case computers([PhoneComputerPresence])
        case feed([ActivityLine])
        case conversation(PhoneConversationState)
        case lastTurn(PhoneLastTurn?)
        case firstRun(PhoneFirstRun)
        case failed
    }

    /// The parsed envelope, which nothing mutates after parsing (`JSONSerialization` hands back immutable containers).
    private nonisolated(unsafe) let object: [String: Any]
    /// The decoded payload of a push or of a read the session was waiting for.
    let payload: Payload?
    /// A call's answer, serialized once for the caller waiting on it.
    let answer: Data?
    /// A push the computer's panels hear, read into the form they take, when the session asked for it (`panels`).
    let panelPayload: PhoneJSON?
    /// Whether the parsing ran on the main thread, kept so a test can show the session's decoding left it.
    let onMain = Thread.isMainThread

    var frame: [String: Any] { object }

    var pushChannel: String? { object["t"] as? String == "push" ? object["channel"] as? String ?? "" : nil }
    /// The card whose thread this push brings.
    var threadCard: String? {
        pushChannel == "inf:cards:thread" ? (object["payload"] as? [String: Any])?["cardId"] as? String : nil
    }

    /// Parses `text` and decodes the payload its channel names; `reads` maps each read the session is waiting for to
    /// its channel, as the session's own `pending` held it when the frame arrived.
    /// `home` is the Mac's name, for the lines in its own words (`PhoneWords.line`).
    /// `panels` says the computer's panels hear its pushes now: a push they hear is read for them here too, since the
    /// whole board, read again on the main thread at every task write, stalled the screens as the board's own decoding did.
    /// `pieces` are the frame's text as it arrived, joined here since a long card list's join alone held the main thread
    /// for most of a frame. `held` is the card list the session holds: a card the computer sent again unchanged stays the
    /// one held, with the words worked out for it.
    @concurrent static func decode(_ pieces: [String], reads: [Int: String], home: String? = nil, panels: Bool = false,
                                   held: [PhoneCard] = []) async throws -> PhoneFrame {
        var whole = Data()
        whole.reserveCapacity(pieces.reduce(0) { $0 + $1.utf8.count })
        for piece in pieces { whole.append(contentsOf: piece.utf8) }
        return try read(whole, reads: reads, home: home, panels: panels, held: held)
    }

    static func read(_ data: Data, reads: [Int: String], home: String? = nil, panels: Bool = false, held: [PhoneCard] = []) throws -> PhoneFrame {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw PhoneError.invalidReply }
        switch object["t"] as? String {
        case "push":
            guard let channel = object["channel"] as? String, let value = object["payload"] else { break }
            let panelPayload = panels && PhonePanelRequest.pushes.contains(channel) ? try? PhoneJSON.read(value) : nil
            return PhoneFrame(object: object, payload: payload(channel, value: value, pushed: true, home: home, held: held), answer: nil,
                              panelPayload: panelPayload)
        case "result":
            guard object["ok"] as? Bool == true, let id = object["id"] as? Int, let value = object["value"] else { break }
            let answer = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)
            let payload = reads[id].flatMap { payload($0, value: value, pushed: false, home: home, held: held) }
            return PhoneFrame(object: object, payload: payload, answer: answer)
        default: break
        }
        return PhoneFrame(object: object, payload: nil, answer: nil)
    }

    private init(object: [String: Any], payload: Payload?, answer: Data?, panelPayload: PhoneJSON? = nil) {
        self.object = object; self.payload = payload; self.answer = answer; self.panelPayload = panelPayload
    }

    private static func payload(_ channel: String, value: Any, pushed: Bool, home: String?, held: [PhoneCard]) -> Payload? {
        func decoded<T: Decodable>(_ type: T.Type, _ wrap: (T) -> Payload) -> Payload {
            guard let bytes = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed),
                  let result = try? PhoneWords.decoder(home: home).decode(T.self, from: bytes) else { return .failed }
            return wrap(result)
        }
        switch (channel, pushed) {
        case ("inf:cards", true), (PhoneContract.cards, false):
            let known = Dictionary(held.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            return decoded([PhoneCard].self) { cards in
                .cards(cards.map { card in
                    if let same = known[card.id], same == card { return same }
                    card.wordAhead()
                    return card
                })
            }
        case ("inf:tasks", true), (PhoneRequest.board.rawValue, false): return decoded(PhoneBoard.self, Payload.board)
        case ("inf:tasks:delta", true): return decoded(PhoneBoardDelta.self, Payload.delta)
        case ("inf:computers:presence", true), (PhoneRequest.computers.rawValue, false):
            return decoded([PhoneComputerPresence].self, Payload.computers)
        case (PhoneContract.feed, false): return decoded([ActivityLine].self, Payload.feed)
        case (PhoneRequest.conversationState.rawValue, false): return decoded(PhoneConversationState.self, Payload.conversation)
        case (PhoneRequest.lastTurn.rawValue, false): return decoded(PhoneLastTurn?.self, Payload.lastTurn)
        case (PhoneRequest.firstRun.rawValue, false): return decoded(PhoneFirstRun.self, Payload.firstRun)
        default: return nil
        }
    }

    func cards() throws -> [PhoneCard] { if case .cards(let value) = payload { return value }; throw PhoneError.invalidReply }
    func board() throws -> PhoneBoard { if case .board(let value) = payload { return value }; throw PhoneError.invalidReply }
    func delta() throws -> PhoneBoardDelta { if case .delta(let value) = payload { return value }; throw PhoneError.invalidReply }
    func computers() throws -> [PhoneComputerPresence] { if case .computers(let value) = payload { return value }; throw PhoneError.invalidReply }
    func feed() throws -> [ActivityLine] { if case .feed(let value) = payload { return value }; throw PhoneError.invalidReply }
    func conversation() throws -> PhoneConversationState { if case .conversation(let value) = payload { return value }; throw PhoneError.invalidReply }
    func lastTurn() throws -> PhoneLastTurn? { if case .lastTurn(let value) = payload { return value }; throw PhoneError.invalidReply }
    func firstRun() throws -> PhoneFirstRun { if case .firstRun(let value) = payload { return value }; throw PhoneError.invalidReply }
}

/// INF-2832 (`frame-parts`): a frame longer than one piece comes as a `parts` message naming its length in UTF-8
/// bytes, then whole text messages, each a piece of the frame's text, that add up to it. Only a call's frame comes between
/// them (`call-between-parts`): whole, and starting with a line feed, which no part does.
/// The session hears each part as it arrives, so an answer still arriving is never taken for one that is stuck.
struct PhoneParts {
    private var owed = 0
    private var have = 0
    private var gathered: [String] = []

    /// Whether `text` is a frame of a call, which the computer sends ahead of everything else it has for this phone.
    static func isCall(_ text: String) -> Bool { text.utf8.first == UInt8(ascii: "\n") }

    /// One message as it arrived: the pieces of the frame it is or completes, for `PhoneFrame.decode` to join, a call's
    /// between another's parts included, or nil while a frame's parts are still arriving.
    /// Throws on a `parts` message naming no length or too long a one, and on parts that run past the length named.
    mutating func read(_ text: String) throws -> [String]? {
        guard owed > 0 else {
            guard let bytes = try Self.header(text) else { return [text] }
            owed = bytes
            return nil
        }
        if Self.isCall(text) { return [text] }
        gathered.append(text)
        have += text.utf8.count
        guard have >= owed else { return nil }
        defer { owed = 0; have = 0; gathered = [] }
        guard have == owed else { throw PhoneError.invalidReply }
        return gathered
    }

    /// The length a `parts` message names, or nil when `text` is no such message; no `parts` message is longer.
    private static func header(_ text: String) throws -> Int? {
        guard text.utf8.prefix(65).count <= 64,
              let object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
              object["t"] as? String == "parts" else { return nil }
        guard let bytes = object["bytes"] as? Int, bytes > 0, bytes <= PhoneContract.maxFrameBytes else {
            throw PhoneError.invalidReply
        }
        return bytes
    }
}
