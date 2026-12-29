import Foundation
import Testing
@testable import InfinitaryKit

/// INF-2566, the captain's approved direction B: "board decoding off the main thread". The phone session hands each
/// frame from the computer to `PhoneFrame.decode` from the main actor; the parsing and decoding run elsewhere, and
/// the session reads the decoded values in arrival order.
struct PhoneFrameTests {
    private func row(_ index: Int) -> [String: Any] {
        [
            "id": "t-\(index)", "key": "INF-\(index)", "projectId": "proj-harbour", "parentId": NSNull(), "kind": "work",
            "title": "Chart the northern entrance, leg \(index)", "status": index % 3 == 0 ? "open" : "active",
            "activity": "running", "createdAt": 1_793_000_000_000 + index, "startPolicy": "when-ready", "blockedBy": [],
            "waitingCardId": NSNull(),
        ]
    }

    private func text(_ object: [String: Any]) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    private func boardPush(seq: Int = 7) throws -> String {
        try text(["t": "push", "seq": seq, "channel": "inf:tasks",
                  "payload": ["seq": 41, "tasks": (1...200).map(row), "projects": [["id": "proj-harbour", "name": "Harbour"]]]])
    }

    @MainActor @Test func aPushedBoardIsDecodedOffTheMainThread() async throws {
        #expect(pthread_main_np() != 0, "The test asks from the main thread, as the session does")
        let frame = try await PhoneFrame.decode([try boardPush()], reads: [:])
        #expect(!frame.onMain)
        let board = try frame.board()
        #expect(board.tasks.count == 200)
        #expect(board.tasks.first?.key == "INF-1")
        #expect(frame.frame["seq"] as? Int == 7)
    }

    /// INF-8811, the captain: "the ios app i’m running right now jitters slightly almost every couple of seconds". The
    /// computer's panels hear the board too, and reading it again for them on the main thread at every task write stalled
    /// the screens, so while they hear the board is read for them here as well, and only then.
    @MainActor @Test func aPushThePanelsHearIsReadForThemOffTheMainThread() async throws {
        let heard = try await PhoneFrame.decode([try boardPush()], reads: [:], panels: true)
        #expect(!heard.onMain)
        let tasks = try #require(heard.panelPayload)["tasks"].list
        #expect(tasks.count == 200)
        #expect(tasks.first?["key"].text == "INF-1")
        #expect(try heard.board().tasks.count == 200)
        let unheard = try await PhoneFrame.decode([try boardPush()], reads: [:])
        #expect(unheard.panelPayload == nil)
    }

    @MainActor @Test func aReadIsDecodedByTheChannelTheSessionWaitedFor() async throws {
        let value: [String: Any] = ["seq": 41, "tasks": [row(1)], "projects": [["id": "proj-harbour", "name": "Harbour"]]]
        let result = try text(["t": "result", "id": 12, "ok": true, "value": value])
        let waited = try await PhoneFrame.decode([result], reads: [12: PhoneRequest.board.rawValue])
        #expect(!waited.onMain)
        #expect(try waited.board().tasks.map(\.key) == ["INF-1"])
        // A call's answer, which no read waited for, keeps its bytes for the caller and decodes nothing.
        let called = try await PhoneFrame.decode([result], reads: [:])
        #expect(called.payload.map { _ in true } == nil)
        let answer = try JSONSerialization.jsonObject(with: try #require(called.answer)) as? [String: Any]
        #expect(answer?["seq"] as? Int == 41)
    }

    /// The session ignores a presence push from a home without scene observations, so a payload it cannot decode
    /// fails only when the session reads it, as the decoding in place did.
    @MainActor @Test func aPayloadThatCannotDecodeFailsOnlyWhenRead() async throws {
        let frame = try await PhoneFrame.decode([try text(["t": "push", "seq": 3, "channel": "inf:computers:presence", "payload": ["not": "a list"]])], reads: [:])
        #expect(frame.frame["channel"] as? String == "inf:computers:presence")
        #expect(throws: PhoneError.self) { try frame.computers() }
        await #expect(throws: (any Error).self) { try await PhoneFrame.decode(["not json"], reads: [:]) }
    }

    /// INF-2832 (`frame-parts`): the computer sends a long frame as a `parts` message and pieces of its text, cut
    /// between characters; the phone reads the frame once the last piece has arrived, and a short frame as it came.
    @Test func aFrameInPartsIsReadOnceWhole() throws {
        let frame = try boardPush()
        let bytes = Array(frame.utf8)
        var cuts = [0]
        while cuts.last! < bytes.count {
            var end = min(cuts.last! + 4_096, bytes.count)
            while end < bytes.count, bytes[end] & 0xC0 == 0x80 { end -= 1 }
            cuts.append(end)
        }
        let pieces = zip(cuts, cuts.dropFirst()).map { String(decoding: bytes[$0..<$1], as: UTF8.self) }
        #expect(pieces.count > 2)
        var parts = PhoneParts()
        #expect(try parts.read(try text(["t": "parts", "bytes": bytes.count])) == nil)
        for piece in pieces.dropLast() { #expect(try parts.read(piece) == nil) }
        #expect(try parts.read(pieces.last!)?.joined() == frame)
        let short = try text(["t": "push", "seq": 8, "channel": "parts", "payload": "é😀"])
        #expect(try parts.read(short) == [short])
    }

    /// INF-17557: a call's voice waited behind a long board. Its frame now comes between the board's parts.
    @Test func aCallsFrameBetweenPartsIsReadAtOnceAndTheLongFrameWhole() throws {
        let board = try boardPush()
        let half = board.index(board.startIndex, offsetBy: board.count / 2)
        let voice = "\n" + (try text(["t": "live", "channel": PhoneContract.callLive, "payload": ["kind": "cut", "callId": "call-1"]]))
        var parts = PhoneParts()
        let messages = [try text(["t": "parts", "bytes": board.utf8.count]), voice, String(board[..<half]), voice, String(board[half...]), voice]
        #expect(try messages.map { try parts.read($0)?.joined() } == [nil, voice, nil, voice, board, voice])
        #expect(PhoneParts.isCall(voice))
        #expect(!PhoneParts.isCall(board))
        #expect((try JSONSerialization.jsonObject(with: Data(voice.utf8)) as? [String: Any])?["t"] as? String == "live")
    }

    /// Parts that run past the length the computer named, or a length past the largest frame, are a broken reply.
    @Test func partsPastTheirLengthAreRefused() throws {
        var parts = PhoneParts()
        _ = try parts.read(try text(["t": "parts", "bytes": 4]))
        #expect(throws: PhoneError.self) { try parts.read("{} {}") }
        #expect(try parts.read("{}") == ["{}"])
        #expect(throws: PhoneError.self) { try parts.read(try text(["t": "parts", "bytes": PhoneContract.maxFrameBytes + 1])) }
        #expect(throws: PhoneError.self) { try parts.read(#"{"t":"parts"}"#) }
    }

    /// INF-17652's approved plan, from the captain's "the UI thread needs to stay focused on user interactions": a frame's
    /// parts are joined where it is decoded, whatever characters the cuts fall between, never on the session's thread.
    @MainActor @Test func aFramesPartsAreJoinedOffTheMainThread() async throws {
        let whole = try text(["t": "push", "seq": 9, "channel": "inf:note", "payload": "Boje é😀 zurück"])
        let characters = whole.unicodeScalars.map { String($0) }
        let frame = try await PhoneFrame.decode(characters, reads: [:])
        #expect(!frame.onMain)
        #expect(frame.frame["payload"] as? String == "Boje é😀 zurück")
    }

    private func cardsPush(_ titles: [String: String]) throws -> [String] {
        let facts = #"[{"text":"Apply","said":{"m":"projectsMoveApply"}}]"#.replacingOccurrences(of: "\"", with: "&quot;")
        let cards: [[String: Any]] = titles.sorted { $0.key < $1.key }.map { id, title in
            ["id": id, "title": title, "author": "firstmate", "actions": [["id": "apply", "label": "Apply"]],
             "body": "<template \(PhoneContract.cardWordsMark)=\"\(facts)\"></template>" + String(repeating: "<p>shop-kit moves.</p>", count: 400)]
        }
        return [try text(["t": "push", "seq": 4, "channel": "inf:cards", "payload": cards])]
    }

    /// The plan: "work out card titles, buttons and endings once per card value and language". Every open card's title is
    /// read at each redraw of Home, and finding its words searches the card's whole body.
    @MainActor @Test func aPushedCardsWordsAreWorkedOutOnceAndOffTheMainThread() async throws {
        let cards = try await PhoneFrame.decode(try cardsPush(["a": "Move shop-kit?", "b": "Move the pier?"]), reads: [:]).cards()
        let worked = cards.map(\.worded.worked)
        #expect(worked == [2, 2], "The title and the one button")
        for _ in 0..<5 {
            #expect(cards.map(\.title) == ["Move shop-kit?", "Move the pier?"])
            #expect(cards.compactMap { $0.label(of: $0.actions[0]) } == ["Apply move", "Apply move"])
        }
        #expect(cards.map(\.worded.worked) == worked)
        #expect(cards.map(\.worded.workedOnMain) == [0, 0])
    }

    /// The plan: a card on screen is redrawn only when it changes. A push carries every card again; one that did not
    /// change stays the card held, with its words, and a changed one is the card sent.
    @MainActor @Test func aCardSentAgainUnchangedStaysTheOneHeld() async throws {
        let held = try await PhoneFrame.decode(try cardsPush(["a": "Move shop-kit?", "b": "Move the pier?"]), reads: [:]).cards()
        let next = try await PhoneFrame.decode(try cardsPush(["a": "Move shop-kit?", "b": "Move the pier now?", "c": "New"]), reads: [:], held: held).cards()
        #expect(next.map(\.title) == ["Move shop-kit?", "Move the pier now?", "New"])
        #expect(next[0].worded === held[0].worded)
        #expect(next[1].worded !== held[1].worded)
        // A card read for itself, as a closed one is on the main thread, searches nothing until a view asks for its words.
        #expect(try PhoneCard(held[0].value).worded.worked == 0)
    }
}
