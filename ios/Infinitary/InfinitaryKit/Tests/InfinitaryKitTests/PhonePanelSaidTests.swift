import Testing
@testable import InfinitaryKit

/// INF-19387, the captain's "why custom panels on the phone don't render their text labels in the collapsed state?": a
/// folded header shows what its panel's page said, whole parts only as on the computer, and never lets an old state pass
/// as current (docs/ios.md, "Panels"). Android's `PhonePanelSaidTest` runs the same cases.
struct PhonePanelSaidTests {
    private enum Event: CaseIterable { case fold, open, away, change, cut, reach, caughtUp, turn, minute, post, deliver, end }

    /// A panel, its page and the computer they follow, driven as `PanelWebHost` drives them. Each change on the computer is
    /// counted with its time, and the page's words name the newest change they were made from. It starts folded, its words
    /// confirmed.
    private struct Phone {
        var stops = PhonePanelStops()
        var hold = PhonePanelHold()
        var said = PhonePanelSaid()
        let acts: Bool
        var now = ContinuousClock.now
        /// When each change happened; the first is the state the phone joined at.
        var changes: [ContinuousClock.Instant]
        /// The connection carries what the computer sends. Cut in silence, the phone still thinks it is in reach.
        var linked = true
        /// What the phone itself holds is the computer's now; not yet so when a new connection opens.
        var current = true
        var heard: ContinuousClock.Instant
        /// Whether a page is mounted; an ended one out of view waits to be made again.
        var page = true
        /// The page was handed something and has not read it.
        var reading = false
        var drawn = 0
        var question: Int?
        /// What the page posted and native code has not taken: its words' change, and the question it answers.
        var posted: (drawn: Int, answer: Int?)?
        var wrong: String?

        init(acts: Bool) {
            self.acts = acts
            heard = now; changes = [now]
            _ = stops.see(.header)
            stops.made()
            mount()
            confirm()
            for event in [Event.post, .deliver] { _ = take(event) }
        }

        static func words(_ change: Int) -> PhonePanelSummary? { PhonePanelSummary.read([.object(["text": .string("\(change)")])]) }

        mutating func catchUp() {
            guard page else { return }
            let sight = stops.sight
            switch hold.take(hears: PhonePanelHold.hears(sight, said: true), takesTurns: PhonePanelHold.takesTurns(sight, actsOutOfSight: acts), inReach: true) {
            case .nothing: break
            case .pushes, .reread: said.handed(); reading = true
            }
        }

        mutating func confirm() {
            guard page, let mark = said.confirm(in: stops.sight, current: current, heard: heard) else { return }
            question = mark
        }

        /// A new page reads everything the computer holds.
        mutating func mount() { leave(); page = true; reading = true }
        mutating func leave() { page = false; reading = false; question = nil; posted = nil; said.clear(); hold.clear() }

        mutating func see(_ sight: PhonePanelStops.Sight) {
            if stops.see(sight) { mount() } else { catchUp() }
            confirm()
        }

        mutating func turn() {
            now += .seconds(PhonePanelHold.turnSeconds)
            if linked { heard = now }
            if PhonePanelHold.hears(stops.sight, said: true) || PhonePanelHold.handsOver(turn: 1, keepsItselfOff: false, in: stops.sight) { catchUp() }
            confirm()
            look()
        }

        /// The rule, read from the computer's side: a change the words do not hold is at most 45 seconds old.
        mutating func look() {
            guard let shown = said.shown(at: now), let at = shown.parts.first.flatMap({ Int($0.text(at: 0)) }), at + 1 < changes.count,
                  now - changes[at + 1] > .seconds(45) else { return }
            wrong = "shows change \(at) of \(changes.count - 1), old for \(now - changes[at + 1])"
        }

        /// Whether the event could happen; false leaves the phone as it was.
        mutating func take(_ event: Event) -> Bool {
            switch event {
            case .fold, .open:
                let next: PhonePanelStops.Sight = event == .fold ? .header : .inView
                guard next != stops.sight else { return false }
                see(next)
            case .away:
                // Another app or a sleeping phone: a minute passes and the connection dies unnoticed.
                guard stops.sight != .hidden else { return false }
                see(.hidden)
                linked = false; now += .seconds(60)
            case .change:
                changes.append(now)
                guard linked, page else { break }
                heard = now
                if PhonePanelHold.hears(stops.sight, said: true) { said.handed(); reading = true }
                else { hold.miss([PhonePanelPush(channel: "inf:tasks", payload: .null)], keep: PhonePanelHold.takesTurns(stops.sight, actsOutOfSight: acts)) }
            case .cut:
                guard linked else { return false }
                linked = false
            case .reach:
                guard !linked else { return false }
                linked = true; current = false; heard = now
            case .caughtUp:
                guard !current, linked else { return false }
                current = true
                hold.missReload()
                if stops.sight != .hidden { catchUp(); confirm() }
            case .turn: turn()
            case .minute: for _ in 0..<4 { turn() }
            case .post:
                // Its reads wait for the computer, so a page that asked draws nothing new while cut off.
                guard page, posted == nil, reading ? linked : question != nil else { return false }
                if reading { drawn = changes.count - 1; reading = false }
                posted = (drawn, question)
                question = nil
            case .deliver:
                guard let posted else { return false }
                self.posted = nil
                said.say(Self.words(posted.drawn))
                if let answer = posted.answer { said.answered(answer) }
            case .end:
                guard page else { return false }
                if stops.ended() == .redraw { mount() } else { leave() }
            }
            look()
            return true
        }
    }

    @Test(arguments: [false, true]) func noOrderOfUpToSevenEventsShowsWordsOlderThanFortyFiveSeconds(acts: Bool) {
        var orders = 0, shown = 0
        var wrong: [String] = []
        func go(_ phone: Phone, _ past: [Event]) {
            guard past.count < 7, wrong.count < 5 else { return }
            for event in Event.allCases {
                var next = phone
                guard next.take(event) else { continue }
                orders += 1
                if next.stops.sight == .header, next.said.shown(at: next.now) != nil { shown += 1 }
                if let why = next.wrong { wrong.append("\(past + [event]): \(why)"); continue }
                go(next, past + [event])
            }
        }
        go(Phone(acts: acts), [])
        #expect(wrong.isEmpty, "\(wrong.joined(separator: "\n"))")
        #expect(orders > 1_000_000 && shown > 10_000, "The walk stopped short, after \(orders) orders, \(shown) of them showing words")
    }

    /// Kept in reach, a folded header's words stay, since each turn hands the page what it missed and it answers; out of
    /// reach they stop 45 seconds after the computer was last heard.
    @Test func aFoldedPanelKeepsItsWordsWhileItsPageAnswers() {
        var phone = Phone(acts: false)
        for _ in 0..<20 {
            for event in [Event.change, .turn, .post, .deliver] { _ = phone.take(event) }
            #expect(phone.said.shown(at: phone.now) == Phone.words(phone.changes.count - 1))
        }
        #expect(phone.said.shown(at: phone.heard + .seconds(44)) != nil)
        #expect(phone.said.shown(at: phone.heard + .seconds(45)) == nil, "Nothing heard for 45 seconds")
    }

    /// The computer's own rule is in src/renderer/src/plugins/SaidParts.test.ts; a phone adds the line under the title.
    /// Every one to four parts of three widths, said on rest or not, in every room up to a phone's width.
    @Test func onlyWholePartsShowInOrderAndTheFirstAlwaysDoes() {
        let choices: [Double?] = [nil, 40, 90, 200]
        let dot = 14.0
        var cases = 0
        func check(_ widths: [Double?]) {
            for beside in stride(from: 0.0, through: 360, by: 30) {
                for below in [120.0, 361] where below >= beside {
                    cases += 1
                    let fit = PhonePanelPartsFit(widths: widths, dot: dot, beside: beside, below: below)
                    let drawable = widths.indices.filter { widths[$0] != nil }
                    let shown = widths.indices.filter { fit.shown[$0] }
                    let why = "\(widths) beside \(beside), below \(below): \(fit.shown)"
                    guard let first = drawable.first else {
                        #expect(shown.isEmpty && !fit.below, "\(why)")
                        continue
                    }
                    #expect(fit.below == (widths[first]! > beside), "\(why)")
                    #expect(shown == Array(drawable.prefix(shown.count)) && !shown.isEmpty, "\(why)")
                    let room = fit.below ? below : beside
                    func taken(_ count: Int) -> Double { drawable.prefix(count).reduce(0) { $0 + widths[$1]! } + dot * Double(count - 1) }
                    #expect(shown.count == 1 || taken(shown.count) <= room, "\(why)")
                    #expect(shown.count == drawable.count || taken(shown.count + 1) > room, "\(why)")
                }
            }
            if widths.count < 4 { for next in choices { check(widths + [next]) } }
        }
        for first in choices { check([first]) }
        #expect(cases > 5_000)
    }

    /// VoiceOver reads every part, those left out and those said on rest included, and an age counts on.
    @Test func theSpokenWordsHoldEveryPart() throws {
        let said = try #require(PhonePanelSummary.read([
            .object(["line": .string("Batch 2050 merged"), "lead": .string("INF"), "tone": .string("ok")]),
            .object(["text": .string("2 to review"), "strong": .bool(true)]),
            .object(["since": .number(1_000_000)]),
            .object(["text": .string("NPS 61"), "onRest": .bool(true)]),
        ]))
        #expect(said.line == PhonePanelSummary.Line(words: "Batch 2050 merged", lead: "INF", tone: "ok"))
        #expect(said.parts.map(\.strong) == [true, false, false])
        #expect(said.parts.map(\.onRest) == [false, false, true])
        #expect(said.spoken(at: 1_000_000 + 5 * 60_000) == "INF Batch 2050 merged, 2 to review, 5m, NPS 61")
        #expect(said.spoken(at: 1_000_000 + 6 * 60_000) == "INF Batch 2050 merged, 2 to review, 6m, NPS 61")
        #expect(PhonePanelSummary.read([]) == nil)
    }
}
