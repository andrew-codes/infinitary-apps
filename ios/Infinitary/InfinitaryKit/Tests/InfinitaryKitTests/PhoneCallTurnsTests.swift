import Foundation
import Testing
@testable import InfinitaryKit

/// A call's turns as this phone draws them. The captain's ask, from the approved plan's ten rules
/// (docs/live-voice/the-words.md): one bubble and one line for each exchange, partial words in sight, the voice's words in
/// step with its sound. The first mate's computer's own turns and the window's own drawing of them are recorded by
/// `scripts/generate-phone-call-turns.ts`.
/// Off the main actor, and giving way between steps: the package's suites run side by side, and on a small runner the two
/// bounded checks held the main actor past the five seconds a call's sound has to open (`PhoneCallSoundKeeper`).
@Suite struct PhoneCallTurnsTests {
    struct Reading: Decodable {
        struct Part: Decodable, Equatable { let text: String, dim: Bool }
        struct Line: Decodable { let kind: String, text: String?, arriving: Bool? }
        struct Live: Decodable { let parts: [Part], arriving: Bool, line: Line? }
        struct Drawn: Decodable { let id: String, parts: [String]?, live: Live? }
        struct Row: Decodable, Equatable { let id: String, press: String? }
        struct Drawing: Decodable { let rounds: [Drawn], strip: [Row] }
        struct Heard: Decodable {
            struct Voice: Decodable { let reply: String, text: String, ended: String? }
            struct Played: Decodable { let seconds: Double, queued: Double }
            let voice: Voice, played: Played, says: String
        }
        let records: [[PhoneConversationRound]], drawings: [Drawing], heard: [Heard]
    }
    /// One step of a call after `parent`: the turns sent, each with the newest moment on record then, and the places of the
    /// record and of the window's drawing.
    struct Node { let parent: Int, step: String, sent: [(turn: Int, recorded: Double)], record: Int, drawing: Int }

    static let data = try! Data(contentsOf: Bundle.module.url(forResource: "PhoneCallTurns.generated", withExtension: "json", subdirectory: "Fixtures")!)
    static let reading = try! JSONDecoder().decode(Reading.self, from: data)
    static let json = try! PhoneJSON.read(try! JSONSerialization.jsonObject(with: data))
    static let turns = json["turns"].list.map { PhoneCallTurn.read($0)! }
    static let nodes = json["orders"].list.map { node in
        let node = node.list
        return Node(parent: Int(node[0].numeric!), step: node[1].text!,
                    sent: node[2].list.map { (Int($0.list[0].numeric!), $0.list[1].numeric!) },
                    record: Int(node[3].numeric!), drawing: Int(node[4].numeric!))
    }

    private static func line(_ line: Reading.Line?) -> PhoneTurnLine? {
        switch line?.kind {
        case "answer": .answer(line!.text!)
        case "working": .working
        case "voice": .said(line!.text!, arriving: line!.arriving!)
        default: nil
        }
    }

    // Formal verification, bounded (the plan's rules 1, 3, 5, 8 and 9): after every order of up to three of a call's steps,
    // and of two after each start that makes them hard, the phone draws each exchange as one round that keeps its key and
    // place, every recorded message in one round, and the same words, line and strip as the window.
    @Test func drawsEveryOrderOfACallAsTheWindowDoes() async throws {
        #expect(Self.nodes.count > 1_100)
        var live: [[PhoneDrawnTurn]] = [], keys: [[String]] = []
        for node in Self.nodes {
            await Task.yield()
            var turns = node.parent < 0 ? [] : live[node.parent]
            for sent in node.sent { turns = PhoneCallTurns.taken(turns, Self.turns[sent.turn], recorded: sent.recorded, at: .now) }
            let record = Self.reading.records[node.record]
            if node.step == "recorded" { turns = PhoneCallTurns.afterRecord(turns, recorded: record.map(\.at).max() ?? 0) }
            live.append(turns)
            func at() -> String {
                var steps: [String] = [], one: Node? = node
                while let next = one { steps.insert(next.step, at: 0); one = next.parent < 0 ? nil : Self.nodes[next.parent] }
                return steps.joined(separator: " > ")
            }

            let shown = PhoneConversation.shown(record, turns: turns).reversed(), window = Self.reading.drawings[node.drawing]
            keys.append(shown.map(\.id))
            try #require(shown.map(\.id) == window.rounds.map(\.id), "\(at()): the rounds")
            #expect(Set(shown.map(\.id)).count == shown.count, "\(at()): each key once")
            #expect(shown.flatMap(\.parts).map(\.id).sorted() == record.map(\.id).sorted(), "\(at()): each message once")
            if node.step == "recorded", node.parent >= 0, record.first?.callTurn != nil {
                #expect(keys.last == keys[node.parent], "\(at()): a recorded request moves no row")
            }
            for (one, expected) in zip(shown, window.rounds) where one.isTurn {
                #expect(one.parts.map(\.id) == expected.parts, "\(at()): \(one.id)'s messages")
                let words = one.live.map { PhoneCallTurns.words($0.turn) }
                #expect(words?.parts.map { Reading.Part(text: $0.text, dim: $0.dim) } == expected.live?.parts, "\(at()): \(one.id)'s words")
                #expect(words?.arriving == expected.live?.arriving, "\(at()): \(one.id)'s words arriving")
                #expect(one.live.flatMap(PhoneCallTurns.line) == Self.line(expected.live?.line), "\(at()): \(one.id)'s line")
            }
            #expect(PhoneConversation.strip(record, turns: turns).reversed().map { Reading.Row(id: $0.id, press: $0.press?.id) } == window.strip,
                    "\(at()): the strip")
        }
    }

    // Rule 6: the voice's words appear in step with the phone's playback, as the window paces them.
    @Test func pacesTheVoicesWordsAsTheWindowDoes() {
        for one in Self.reading.heard {
            let voice = PhoneCallTurn.Voice(reply: "v", text: one.voice.text, ended: one.voice.ended.flatMap(PhoneCallTurn.Voice.End.init))
            let said = PhoneCallTurns.heard(voice, PhoneCallPlayed(seconds: one.played.seconds, queued: one.played.queued), before: "")
            #expect(said == one.says, "\(voice) at \(one.played)")
        }
    }

    // Formal verification, bounded (rule 6): over every split of a reply's sound into up to three pieces of four lengths,
    // each coming none, half a second or two seconds before the last ran out, and uncut or cut a quarter second in or a
    // third or two thirds of the sound after that, the line shows whole words, none before a sound, that only grow, stop
    // at the last word played on a cut and end whole on the last of the sound.
    @Test(arguments: ["All calm here. Three tasks are running, and two wait on you.", "すべて順調です。三つの作業が進んでいます。"])
    func theVoicesWordsOnlyGrowAndStopWhereTheCaptainCutsIn(text: String) async {
        let whole = Set(WholeWords.ends(text).map { String(text[..<$0]) } + ["", text])
        let lengths = [0.5, 1, 2, 4]
        let splits = lengths.map { [$0] } + lengths.flatMap { a in lengths.map { [a, $0] } }
            + lengths.flatMap { a in lengths.flatMap { b in lengths.map { [a, b, $0] } } }
        for split in splits {
            await Task.yield()
            let total = split.reduce(0, +)
            for ahead in [0.0, 0.5, 2] {
                for cutAt in [nil] + stride(from: 0.25, through: total, by: total / 3).map(Optional.some) {
                    var playback = PhoneCallPlayback(), waiting = split[...], queued = 0.0, shown = "", atCut: String?
                    for now in stride(from: 0, through: total + 0.5, by: 0.25) {
                        while let piece = waiting.first, atCut == nil, queued == 0 || queued - ahead <= now {
                            playback.play(Data(count: Int(piece * 24_000) * 2), reply: "v", now: now)
                            queued += piece; waiting.removeFirst()
                        }
                        let last = shown
                        shown = PhoneCallTurns.heard(.init(reply: "v", text: text), playback.played("v", now: now), before: shown)
                        let at = "\(split) ahead \(ahead) cut \(String(describing: cutAt)) at \(now)"
                        guard whole.contains(shown), shown.hasPrefix(last), now > 0 || shown.isEmpty, atCut == nil || shown == atCut else {
                            Issue.record("\(at): \"\(last)\" then \"\(shown)\""); return
                        }
                        if let cutAt, atCut == nil, now >= cutAt { playback.cut(now: now); atCut = shown }
                    }
                    if cutAt == nil {
                        #expect(PhoneCallTurns.heard(.init(reply: "v", text: text, ended: .done), playback.played("v", now: total + 1), before: shown) == text)
                    } else {
                        #expect(PhoneCallTurns.heard(.init(reply: "v", text: text, ended: .cut), playback.played("v", now: total + 1), before: shown) == atCut)
                    }
                }
            }
        }
    }

    // The plan's rule 5 with a message taken back (docs/task-capture.md): a request the captain took back says nothing beside
    // one that stands.
    @Test func aRequestTakenBackSaysNothingBesideOneThatStands() throws {
        func round(_ id: String, _ you: String, back: Bool) throws -> PhoneConversationRound {
            let json = #"{"id":"\#(id)","at":\#(id == "a" ? 100 : 200),"kind":"message","you":"\#(you)","reply":null,"callTurn":"c.1","spoken":true\#(back ? #","takenBack":true"# : "")}"#
            return try JSONDecoder().decode(PhoneConversationRound.self, from: Data(json.utf8))
        }
        var turn = PhoneCallTurn(key: "c.1")
        turn.requests = [.init(id: "1", text: "Start the footer fix", open: false), .init(id: "2", text: "and tell me when", open: true)]
        turn.working = true
        let live = PhoneDrawnTurn(turn: turn, after: 0, openedAt: .now, heard: true, said: "")
        let one = try round("a", "Start the footer fix", back: false)
        let both = try PhoneConversation.strip([round("b", "and tell me when", back: true), one], turns: [live])
        #expect(both.map(\.id) == ["call:c.1"])
        #expect(both[0].words?.text == "Start the footer fix")
        #expect(both[0].round?.you == "Start the footer fix")
        #expect(both[0].live?.turn.working == false)
        let none = try PhoneConversation.strip([round("b", "and tell me when", back: true), round("a", "Start the footer fix", back: true)], turns: [])
        #expect(none[0].round?.takenBack == true)
        #expect(none[0].round?.you == "and tell me when")
    }

    // The captain's full-screen cards (docs/ios.md, "Reading a card nearly full screen"): beside a card the last turn waits
    // for the box's focus, and only the exchange of a call that is on stays, a card answered by hand since or not.
    @Test func besideACardOnlyALiveCallsExchangeStays() throws {
        func typed(_ id: String, at: Int) throws -> PhoneConversationRound {
            try JSONDecoder().decode(PhoneConversationRound.self, from: Data(#"{"id":"\#(id)","at":\#(at),"kind":"message","you":"Start the footer fix","reply":null}"#.utf8))
        }
        let pressed = try JSONDecoder().decode(PhoneConversationRound.self, from: Data(
            #"{"id":"p","at":300,"kind":"choice","label":"Merge","card":{"id":"card","title":"Merge the footer fix?","presentation":"decision","taskKey":null,"open":true}}"#.utf8))
        var turn = PhoneCallTurn(key: "c.1")
        turn.words = [.init(id: "1", text: "Show me the next", settled: false, sent: false)]
        let live = PhoneDrawnTurn(turn: turn, after: 200, openedAt: .now, heard: true, said: "")
        func beside(_ rounds: [PhoneConversationRound], _ turns: [PhoneDrawnTurn], onCall: Bool = true) -> [String] {
            PhoneConversation.besideCard(rounds, turns: turns, onCall: onCall).map(\.id)
        }
        let before = try typed("t", at: 100)
        #expect(beside([before], [live]) == ["call:c.1"])
        #expect(beside([pressed, before], [live]) == ["call:c.1"])
        #expect(try beside([typed("n", at: 400), pressed, before], [live]) == [])
        #expect(beside([before], [live], onCall: false) == [])
        #expect(beside([before], []) == [])
    }

    // Rule 10: "Screen readers hear a turn's words once, when they settle."
    @MainActor @Test func aScreenReaderHearsALineOnceAndThenOnlyWhatIsNew() {
        let readOut = PhoneTurnReadOut()
        #expect(readOut.unread("you", "Start the fix") == "Start the fix")
        #expect(readOut.unread("you", "Start the fix") == nil)
        #expect(readOut.unread("mate", "Started.") == "Started.")
        #expect(readOut.unread("you", "Start the fix and tell me") == "and tell me")
    }
}
