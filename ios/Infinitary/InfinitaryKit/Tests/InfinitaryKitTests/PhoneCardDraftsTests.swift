import Foundation
import Observation
import Testing
@testable import InfinitaryKit

/// INF-5445 piece 2: the phone shares each open card's unsent picks, the words in its field and its queued notes with
/// every other screen (docs/ios.md, "Unsent picks on the phone"). The captain: "make sure the words are not literally
/// resending on every keystroke".
@MainActor struct PhoneCardDraftsTests {
    /// The computer as the phone reaches it: each change the phone sent, the answer it gives, and the captain's pause,
    /// which runs only when the test says the pause is over.
    @MainActor final class Home {
        var reach = true
        var sent: [(card: String, change: PhoneJSON)] = []
        var answer: (String, PhoneJSON) -> PhoneJSON = { card, change in
            .object(["draft": PhoneCardDraftsTests.draft(card, revision: 1, words: change["words"].text ?? "").json])
        }
        var pauses: [(run: @MainActor () -> Void, cancelled: Bool)] = []
        lazy var drafts = PhoneCardDrafts(
            send: { [unowned self] card, change in
                self.sent.append((card, change))
                guard self.reach else { throw PhoneError.unavailable }
                return self.answer(card, change)
            },
            canSend: { [unowned self] in self.reach },
            later: { [unowned self] run in
                let index = self.pauses.count
                self.pauses.append((run, false))
                return PhoneDraftTimer { [weak self] in Task { @MainActor in self?.pauses[index].cancelled = true } }
            })

        /// The captain stopped typing: every pause still waiting runs, and every request it sent is answered.
        func pause() async {
            await settle()
            let waiting = pauses.indices.filter { !pauses[$0].cancelled }
            for index in waiting { pauses[index].cancelled = true; pauses[index].run() }
            await settle()
        }
        /// The captain paused long enough for every change to go, including one an answer's redraw made.
        func quiet() async {
            for _ in 0..<10 {
                await pause()
                if pauses.allSatisfy(\.cancelled) { return }
            }
        }
        func settle() async { for _ in 0..<20 { await Task.yield() } }
    }

    /// The computer's drafts of one card as `CardDrafts` keeps their answers (tests/helpers/cardDraftStandIn.ts): an
    /// answer changed after a request's `since` keeps the newer one, and every answer taken moves to one new revision.
    @MainActor final class Kept {
        private(set) var draft: PhoneCardDraft
        private var revisions: [String: Int] = [:]
        init(_ seed: PhoneCardDraft) { draft = seed }

        /// The computer's answer to the phone's `inf:cards:draft` request.
        func change(_ asked: PhoneJSON) -> PhoneJSON {
            let since = Int(asked["since"].numeric ?? 0)
            let current = { (part: String) in (self.revisions[part] ?? 0) <= since }
            let taken = asked["answers"].list.filter { current("answer:" + ($0["name"].text ?? "")) }
            let words = asked["words"].text.flatMap { current("words") ? $0 : nil }
            draft.revision += 1
            for answer in taken {
                let name = answer["name"].text ?? ""
                revisions["answer:" + name] = draft.revision
                if let at = draft.answers.firstIndex(where: { $0["name"].text == name }) { draft.answers[at] = answer }
                else { draft.answers.append(answer) }
            }
            if let words { revisions["words"] = draft.revision; draft.words = words }
            if case .object(let fields) = asked, let pick = fields["reviewModel"], current("reviewModel") {
                revisions["reviewModel"] = draft.revision; draft.reviewModel = pick
            }
            return .object(["draft": draft.json])
        }

        /// Another screen's model pick, `.null` for Auto, taken as `elsewhere` takes its answers.
        func elsewhere(pick: PhoneJSON) -> PhoneCardDraft {
            _ = change(.object(["since": .number(Double(draft.revision)), "reviewModel": pick]))
            return draft
        }

        /// Another screen's change, taken over everything the phone sent: the draft its live frame carries.
        func elsewhere(_ answers: [PhoneJSON]) -> PhoneCardDraft {
            _ = change(.object(["since": .number(Double(draft.revision)), "answers": .array(answers)]))
            return draft
        }

        func words(_ name: String) -> String? { draft.answers.first { $0["name"].text == name }?["values"].list.first?.text }
    }

    /// A card's body on screen as the bridge keeps it (src/shared/plugins/frameFormScript.ts), asking for a harbour and
    /// taking a note for the crew in a text field that holds the keyboard until it lets go. Another screen's answer to the
    /// note waits, with the words it arrived over, until the field lets go, and shows then only if nothing was typed
    /// there since. The body reads its answers on its own turn, after the phone's write, and never posts one reading
    /// twice in a row.
    @MainActor final class Body {
        private(set) var harbour: PhoneJSON
        private(set) var words: String
        private var focused = true
        private var waiting: (words: String, over: String)?
        private var posted: PhoneJSON?
        private let drafts: PhoneCardDrafts

        init(_ drafts: PhoneCardDrafts, harbour: PhoneJSON, words: String) {
            self.drafts = drafts; self.harbour = harbour; self.words = words
        }

        func fill(_ answers: PhoneJSON) -> Bool {
            for answer in answers.list {
                if answer["name"].text == "harbour" { harbour = answer }
                guard answer["name"].text == "crew_note" else { continue }
                let given = answer["values"].list.first?.text ?? ""
                if focused { waiting = (given, words) } else { waiting = nil; words = given }
            }
            Task { @MainActor in self.post() }
            return true
        }

        func post() {
            let reading: PhoneJSON = .array([harbour, PhoneCardDraftsTests.crewNote(words)])
            guard reading != posted else { return }
            posted = reading
            drafts.read("card-1", answers: reading)
        }

        func type(_ typed: String) { words = typed; post() }

        func leave() {
            focused = false
            if let waiting, waiting.over == words { words = waiting.words }
            waiting = nil
            post()
        }
    }

    /// Whether a write reached what the cards view reads.
    final class Rewritten: @unchecked Sendable {
        private(set) var happened = false
        func set() { happened = true }
    }

    static func draft(_ card: String, revision: Int, answers: [PhoneJSON] = [], words: String = "", notes: [PhoneJSON] = [])
        -> PhoneCardDraft {
        PhoneCardDraft(cardID: card, lifecycle: "open-1", revision: revision, answers: answers, words: words, notes: notes)
    }
    static func card(_ id: String, opening: String = "open-1") -> PhoneCard {
        PhoneCard(trusted: .object(["id": .string(id), "lifecycleId": .string(opening), "title": .string("Pick one"),
                                    "author": .string("firstmate"), "body": .string("<p>Pick one</p>"), "actions": .array([])]))
    }
    /// A pick as a card body reads it (`cardAnswerSchema` in src/shared/cardAnswers.ts).
    static func answer(_ name: String, _ value: String) -> PhoneJSON {
        .object(["name": .string(name), "values": .array([.string(value)]), "labels": .array([.string(value.capitalized)]),
                 "changed": .bool(true)])
    }

    static let south = answer("harbour", "south")
    static let north = answer("harbour", "north")
    /// The words in the body's own text field for a note to the crew, as the body reads them.
    static func crewNote(_ words: String) -> PhoneJSON {
        .object(["name": .string("crew_note"), "values": .array([.string(words)]), "changed": .bool(true)])
    }

    /// A note on the body's first paragraph as the phone queues one (`cardNoteSchema` in src/shared/cards.ts).
    static func note(_ comment: String) -> PhoneJSON {
        .object(["start": .number(0), "key": .string("p:0"), "kind": .string("p"), "excerpt": .string("Pick one"),
                 "comment": .string(comment), "line": .number(1)])
    }

    /// A phone joined to a computer that keeps drafts, holding one open card whose draft is empty.
    private func joined() async -> Home {
        let home = Home()
        home.drafts.cards([Self.card("card-1")])
        home.drafts.welcome([])
        await home.settle()
        return home
    }

    @Test func wordsTypedInOneRunGoOnceTheCaptainPauses() async {
        let home = await joined()
        for typed in ["S", "Sh", "Shi", "Ship", "Ship i", "Ship it"] { home.drafts.type("card-1", words: typed) }
        await home.settle()
        #expect(home.sent.isEmpty)
        await home.pause()
        #expect(home.sent.count == 1)
        #expect(home.sent.first?.change["words"] == .string("Ship it"))
        #expect(home.sent.first?.change["since"] == .number(0))
        #expect(home.sent.first?.change["lifecycle"] == .string("open-1"))
    }

    /// The computer's answer to the phone's own change carries that change back; the phone already shows it, so the
    /// answer rewrites none of the card's draft, which would redraw the card mid-scroll. The body on screen still takes
    /// it, so it replaces another screen's answer waiting on a question being typed in.
    @Test func theComputerKeepingThePhonesOwnChangeRedrawsNothing() async {
        let home = await joined()
        var filled: [PhoneJSON] = []
        let detach = home.drafts.attach("card-1") { filled.append($0); return true }
        home.answer = { card, change in
            .object(["draft": Self.draft(card, revision: 1, answers: change["answers"].list, words: change["words"].text ?? "").json])
        }
        home.drafts.read("card-1", answers: .array([Self.answer("size", "large")]))
        home.drafts.type("card-1", words: "Ship it")
        let rewritten = Rewritten()
        withObservationTracking { _ = home.drafts.words; _ = home.drafts.answers } onChange: { rewritten.set() }
        await home.pause()
        #expect(home.sent.count == 1)
        #expect(filled == [.array([Self.answer("size", "large")])])
        home.drafts.read("card-1", answers: .array([Self.answer("size", "large")]))
        #expect(!rewritten.happened)
        detach()
    }

    /// INF-6671: the captain's words, "the selections i made on my desktop aren't synced to my ios app". A pick of the
    /// option a card recommends reads unchanged, as the card proposed it, yet it is the captain's and goes to the draft.
    @Test func aPickOfTheRecommendedOptionGoesOnceTheCaptainPauses() async {
        let home = await joined()
        let unpicked: PhoneJSON = .object(["name": .string("merge"), "values": .array([]), "changed": .bool(false)])
        let recommended: PhoneJSON = .object(["name": .string("merge"), "values": .array([.string("you")]),
                                              "labels": .array([.string("You")]), "changed": .bool(false)])
        // An option the author checked in the body is the card's, never a pick.
        let authored: PhoneJSON = .object(["name": .string("report"), "values": .array([.string("weekly")]),
                                           "labels": .array([.string("Weekly")]), "changed": .bool(false)])
        home.drafts.read("card-1", answers: .array([unpicked, authored]))
        await home.pause()
        #expect(home.sent.isEmpty)
        home.drafts.read("card-1", answers: .array([recommended, authored]))
        await home.pause()
        #expect(home.sent.count == 1)
        #expect(home.sent.first?.change["answers"] == .array([recommended]))
    }

    /// INF-6671: a recommended pick another screen sent arrives reading unchanged; the body on screen still draws it.
    @Test func anotherScreensRecommendedPickReachesTheBodyOnScreen() async {
        let home = await joined()
        var filled: [PhoneJSON] = []
        let detach = home.drafts.attach("card-1") { filled.append($0); return true }
        let recommended: PhoneJSON = .object(["name": .string("merge"), "values": .array([.string("you")]),
                                              "labels": .array([.string("You")]), "changed": .bool(false)])
        home.drafts.heard(Self.draft("card-1", revision: 1, answers: [recommended]))
        #expect(filled == [.array([recommended])])
        detach()
        await home.pause()
        #expect(home.sent.isEmpty)
    }

    @Test func aPickMadeOutOfReachGoesOnReturnAgainstTheRevisionItWasMadeAt() async {
        let home = await joined()
        home.drafts.heard(Self.draft("card-1", revision: 3, answers: [Self.answer("size", "small")]))
        home.reach = false
        home.drafts.read("card-1", answers: .array([Self.answer("size", "large")]))
        await home.pause()
        #expect(home.sent.isEmpty)
        // Back in reach, the welcome's reading still says revision 3, so the pick goes, naming it.
        home.reach = true
        home.answer = { card, _ in .object(["draft": Self.draft(card, revision: 4, answers: [Self.answer("size", "large")]).json]) }
        home.drafts.welcome([Self.draft("card-1", revision: 3, answers: [Self.answer("size", "small")])])
        await home.settle()
        #expect(home.sent.count == 1)
        #expect(home.sent.first?.change["since"] == .number(3))
        #expect(home.sent.first?.change["answers"] == .array([Self.answer("size", "large")]))
        #expect(home.drafts.answers["card-1"] == .array([Self.answer("size", "large")]))
    }

    @Test func anotherScreensNewerPickOfTheSamePartWinsOverOneMadeOutOfReach() async {
        let home = await joined()
        home.drafts.heard(Self.draft("card-1", revision: 3, answers: [Self.answer("size", "small")]))
        home.reach = false
        home.drafts.read("card-1", answers: .array([Self.answer("size", "large")]))
        await home.pause()
        // Meanwhile another screen picked medium at revision 4; the computer passes over the phone's older pick.
        home.reach = true
        let theirs = Self.draft("card-1", revision: 4, answers: [Self.answer("size", "medium")])
        home.answer = { _, _ in .object(["draft": theirs.json, "passed": .object(["answers": .array([.string("size")])])]) }
        home.drafts.welcome([theirs])
        await home.settle()
        #expect(home.sent.first?.change["since"] == .number(3))
        #expect(home.drafts.answers["card-1"] == .array([Self.answer("size", "medium")]))
    }

    @Test func anotherScreensPickReachesTheBodyOnScreen() async {
        let home = await joined()
        var filled: [PhoneJSON] = []
        let detach = home.drafts.attach("card-1") { filled.append($0); return true }
        home.drafts.heard(Self.draft("card-1", revision: 1, answers: [Self.answer("size", "small")]))
        #expect(filled == [.array([Self.answer("size", "small")])])
        detach()
        // With no body on screen, the next body starts with the pick.
        home.drafts.heard(Self.draft("card-1", revision: 2, answers: [Self.answer("size", "large")]))
        #expect(filled.count == 1)
        #expect(home.drafts.fill("card-1") == .array([Self.answer("size", "large")]))
        await home.pause()
        #expect(home.sent.isEmpty)
    }

    /// INF-9066, the captain's "Re-pick the newest recommendation where you have not touched the pick": a revised
    /// draft arrives while the earlier body is still on screen, which cannot show a newly added option, so the
    /// phone's own answers still take it and the revised body is born with the new pick, not the stale one.
    @Test func aDraftTheBodyOnScreenTookStillReachesTheNextBody() async {
        let home = await joined()
        let detach = home.drafts.attach("card-1") { _ in true }
        home.drafts.heard(Self.draft("card-1", revision: 1, answers: [Self.answer("harbour", "north")]))
        home.drafts.heard(Self.draft("card-1", revision: 2, answers: [Self.answer("harbour", "east")]))
        detach()
        #expect(home.drafts.fill("card-1") == .array([Self.answer("harbour", "east")]))
        await home.pause()
        #expect(home.sent.isEmpty)
    }

    @Test func anotherScreensWordsWaitWhileTheFieldIsTypedIn() async {
        let home = await joined()
        home.drafts.typing("card-1", true)
        home.drafts.heard(Self.draft("card-1", revision: 1, words: "From the Mac"))
        #expect(home.drafts.words["card-1"] == nil)
        home.drafts.typing("card-1", false)
        #expect(home.drafts.words["card-1"] == "From the Mac")
    }

    /// The phone's own kept words replace another screen's words waiting on the field, as on the Mac, so a captain who
    /// types over them and returns to the words they arrived over keeps their own words when the keyboard closes.
    @Test func ownKeptWordsReplaceAnotherScreensWaitingWords() async {
        let home = await joined()
        var revision = 1
        home.answer = { card, change in
            revision += 1
            return .object(["draft": Self.draft(card, revision: revision, words: change["words"].text ?? "").json])
        }
        home.drafts.type("card-1", words: "ab")
        await home.pause()
        home.drafts.typing("card-1", true)
        home.drafts.heard(Self.draft("card-1", revision: 10, words: "xyz"))
        revision = 10
        home.drafts.type("card-1", words: "abc")
        await home.pause()
        home.drafts.type("card-1", words: "ab")
        await home.pause()
        home.drafts.typing("card-1", false)
        #expect(home.drafts.words["card-1"] == "ab")
    }

    /// A phone holding one open card whose draft holds a harbour and the note's words the captain typed in its body.
    private func typedIn(_ words: String) async -> (home: Home, kept: Kept) {
        let home = Home()
        let kept = Kept(Self.draft("card-1", revision: 1, answers: [Self.south, Self.crewNote(words)]))
        home.answer = { _, change in kept.change(change) }
        home.drafts.cards([Self.card("card-1")])
        home.drafts.welcome([kept.draft])
        await home.settle()
        return (home, kept)
    }

    /// Intent (docs/card-authoring.md, "Unsent picks follow you"; docs/ios.md, "Unsent picks on the phone"): another
    /// screen's change to a question being typed in waits in the body until the field lets go. The body's reading while
    /// it waits still shows the words typed before it arrived, and however long the captain pauses, those words never go
    /// back as the phone's change over the waiting one.
    @Test func wordsTheBodyHoldsOverAnotherScreensChangeNeverGoBack() async {
        let (home, kept) = await typedIn("Bring the chart")
        let detach = home.drafts.attach("card-1") { _ in true }
        home.drafts.read("card-1", answers: .array([Self.south, Self.crewNote("Bring the chart")]))
        home.drafts.heard(kept.elsewhere([Self.north, Self.crewNote("From the other window")]))
        // The body shows the other screen's harbour, and holds its note back while the note is typed in.
        home.drafts.read("card-1", answers: .array([Self.north, Self.crewNote("Bring the chart")]))
        await home.quiet()
        #expect(home.sent.isEmpty)
        // Words the captain types there after the change arrived are theirs, and go.
        home.drafts.read("card-1", answers: .array([Self.north, Self.crewNote("Bring the chart and the tide table")]))
        await home.quiet()
        #expect(home.sent.count == 1)
        #expect(home.sent.first?.change == .object(["since": .number(2), "lifecycle": .string("open-1"),
                                                    "answers": .array([Self.crewNote("Bring the chart and the tide table")])]))
        detach()
    }

    /// Only the body's own reading ends the hold on an answer placed over what it showed: words typed in the card's own
    /// field are no reading of the body, so a later reading that still holds the note's earlier words sends none of them.
    @Test func wordsTypedInTheCardsFieldLeaveTheHeldNoteUnsent() async {
        let (home, kept) = await typedIn("Bring the chart")
        let detach = home.drafts.attach("card-1") { _ in true }
        home.drafts.read("card-1", answers: .array([Self.south, Self.crewNote("Bring the chart")]))
        // Only the note changed, so the body holds it back and reads nothing.
        home.drafts.heard(kept.elsewhere([Self.crewNote("From the other window")]))
        home.drafts.type("card-1", words: "Ship it")
        home.drafts.heard(kept.elsewhere([Self.north]))
        home.drafts.read("card-1", answers: .array([Self.north, Self.crewNote("Bring the chart")]))
        await home.quiet()
        #expect(home.sent.map { $0.change["answers"] } == [.null])
        #expect(kept.draft.words == "Ship it")
        #expect(kept.words("crew_note") == "From the other window")
        detach()
    }

    /// A body that took another screen's answer at once reads what the phone already holds; that reading still ends the
    /// hold on it, so the captain typing the earlier words back later is their own change, and goes.
    @Test func wordsTypedBackAfterTheBodyTookAnotherScreensChangeGo() async {
        let (home, kept) = await typedIn("Bring the chart")
        let detach = home.drafts.attach("card-1") { _ in true }
        home.drafts.read("card-1", answers: .array([Self.south, Self.crewNote("Bring the chart")]))
        home.drafts.heard(kept.elsewhere([Self.crewNote("From the other window")]))
        // The note's field did not hold the keyboard, so the body shows the change at once and reads it.
        home.drafts.read("card-1", answers: .array([Self.south, Self.crewNote("From the other window")]))
        home.drafts.read("card-1", answers: .array([Self.south, Self.crewNote("Bring the chart")]))
        await home.quiet()
        #expect(kept.words("crew_note") == "Bring the chart")
        detach()
    }

    /// Formal verification, bounded check (docs/card-authoring.md, "Unsent picks follow you"): another screen's change to
    /// a question being typed in shows once the field lets go only if the captain typed nothing there since it arrived,
    /// and a part changed here and not yet sent goes next as the later change; so the phone sends the question's words
    /// only when the captain typed them, and once the field has let go, the computer holds what the field shows. Every
    /// order of the change (C), typing on (T, only while the field holds the keyboard) and the field letting go (L), each
    /// with or without a pause past the quiet window before it, runs on the real `PhoneCardDrafts` and `PhoneDraftSync`;
    /// the body follows the bridge's rules.
    @Test func aTypedQuestionsWordsGoOnlyWhenTheCaptainTypedThemInEveryOrder() async {
        let before = "Bring the chart", other = "From the other window", typed = "Bring the chart and the tide table"
        enum Step: String { case change, type, leave }
        struct Outcome: Equatable { var sent: [String]; var shown: String; var held: String? }
        var orders: [[Step]] = []
        func extend(_ order: [Step], _ left: [Step]) {
            if order.contains(.change) { orders.append(order) }
            // Typing needs the field to hold the keyboard, which it never takes back once it lets go.
            for step in left where !(step == .type && order.contains(.leave)) {
                extend(order + [step], left.filter { $0 != step })
            }
        }
        extend([], [.change, .type, .leave])
        /// What the rule says, worked out from the order alone.
        func expected(_ order: [Step], _ paused: [Bool]) -> Outcome {
            let change = order.firstIndex(of: .change) ?? 0
            let typedAt = order.firstIndex(of: .type)
            let left = order.firstIndex(of: .leave)
            let unsent = typedAt.map { $0 < change && !paused[($0 + 1)...change].contains(true) } ?? false
            let shown = if unsent { typed }
                else if let left, left < change { other }
                else if left == nil { typedAt == nil ? before : typed }
                else { (typedAt ?? -1) > change ? typed : other }
            return Outcome(sent: typedAt == nil ? [] : [typed], shown: shown, held: left == nil ? nil : shown)
        }
        var failures: [String] = []
        var cases = 0
        for order in orders {
            for mask in 0..<(1 << order.count) {
                cases += 1
                let paused = order.indices.map { mask & (1 << $0) != 0 }
                let (home, kept) = await typedIn(before)
                let body = Body(home.drafts, harbour: Self.south, words: before)
                let detach = home.drafts.attach("card-1", fill: body.fill)
                body.post()
                await home.settle()
                for (at, step) in order.enumerated() {
                    if paused[at] { await home.quiet() }
                    switch step {
                    case .change: home.drafts.heard(kept.elsewhere([Self.north, Self.crewNote(other)]))
                    case .type: body.type(typed)
                    case .leave: body.leave()
                    }
                    await home.settle()
                }
                await home.quiet()
                let sent = home.sent.flatMap { $0.change["answers"].list }.filter { $0["name"].text == "crew_note" }
                let got = Outcome(sent: sent.compactMap { $0["values"].list.first?.text }, shown: body.words,
                                  held: order.contains(.leave) ? kept.words("crew_note") : nil)
                let want = expected(order, paused)
                if got != want {
                    let steps = order.indices.map { (paused[$0] ? "pause " : "") + order[$0].rawValue }
                    failures.append("\(steps.joined(separator: ", ")): \(got), not \(want)")
                }
                detach()
            }
        }
        #expect(failures == [])
        // Eight orders of the three steps, each with a pause or none before every step.
        #expect(cases == 42)
    }

    @Test func aNoteQueuedOnThePhoneGoesAndAnotherScreensNoteShowsHere() async {
        let home = await joined()
        let mine = Self.note("Ask the harbour office first")
        home.answer = { card, change in .object(["draft": Self.draft(card, revision: 1, notes: change["notes"].list).json]) }
        home.drafts.note("card-1", notes: [mine])
        await home.pause()
        #expect(home.sent.count == 1)
        #expect(home.sent.first?.change["notes"] == .array([mine]))
        // Another screen edits the note's comment: the queued note here shows its words.
        let theirs = Self.note("Ask the pilot too")
        home.drafts.heard(Self.draft("card-1", revision: 2, notes: [theirs]))
        #expect(home.drafts.notes["card-1"] == [theirs])
        await home.pause()
        #expect(home.sent.count == 1)
    }

    /// Formal verification, bounded check (docs/card-authoring.md, "Unsent picks follow you"; the ask, a pick "displayed
    /// more visibly directly in the button", which every screen's button shows): the last model picked for a card's
    /// review button is the one the phone and the computer both hold, where a pick made here and not yet sent counts as
    /// later than one another screen makes meanwhile, and Auto is a pick like any other; and a computer that reads no
    /// pick is sent none and shows none here. Every run of one to three picks, each made here or elsewhere, a model or
    /// Auto, each with or without a pause past the quiet window before it, on a computer that reads picks and one that
    /// does not, runs on the real `PhoneCardDrafts` and `PhoneDraftSync`.
    @Test func theLastModelPickedIsTheOneBothScreensHoldInEveryOrder() async {
        struct Step { var here: Bool; var pick: PhoneReviewPick? }
        let sol = PhoneReviewPick(actionID: "critique", model: "openai-codex/gpt-6.2-sol", level: "high", name: "GPT-6.2 Sol")
        let normal = PhoneReviewPick(actionID: "critique", level: "medium")
        let steps = [Step(here: true, pick: sol), Step(here: true, pick: nil), Step(here: false, pick: normal), Step(here: false, pick: nil)]
        var runs: [[Step]] = [[]]
        for length in 1...3 { runs += runs.filter { $0.count == length - 1 }.flatMap { run in steps.map { run + [$0] } } }
        runs.removeFirst()
        var failures: [String] = []
        var cases = 0
        for takes in [true, false] {
            for run in runs {
                for mask in 0..<(1 << run.count) {
                    cases += 1
                    let home = Home()
                    let kept = Kept(Self.draft("card-1", revision: 1))
                    home.answer = { _, change in kept.change(change) }
                    home.drafts.takesReviewModels = takes
                    home.drafts.cards([Self.card("card-1")])
                    home.drafts.welcome([kept.draft])
                    await home.settle()
                    // What the rule says: the pick the phone shows, the one the computer holds, and whether one here waits.
                    var shown: PhoneReviewPick?, held: PhoneReviewPick?, waits = false
                    for (at, step) in run.enumerated() {
                        if mask & (1 << at) != 0 {
                            await home.quiet()
                            if waits { held = shown; waits = false }
                        }
                        if step.here {
                            home.drafts.pick("card-1", reviewModel: step.pick)
                            if shown != step.pick { shown = step.pick; waits = shown != held }
                        } else {
                            home.drafts.heard(kept.elsewhere(pick: step.pick?.stored ?? .null))
                            held = step.pick
                            if !waits { shown = held }
                        }
                        await home.settle()
                    }
                    await home.quiet()
                    if waits { held = shown }
                    let got = (home.drafts.reviewModels["card-1"].flatMap(PhoneReviewPick.init), PhoneReviewPick(kept.draft.reviewModel))
                    let elsewhere = run.last { !$0.here }?.pick
                    let want: (PhoneReviewPick?, PhoneReviewPick?) = takes ? (shown, held) : (nil, elsewhere)
                    if got != want || !takes && !home.sent.isEmpty {
                        let words = run.indices.map { "\(mask & (1 << $0) != 0 ? "pause " : "")\(run[$0].here ? "here" : "elsewhere") \(run[$0].pick?.shown ?? "Auto")" }
                        failures.append("\(takes ? "reads" : "older"), \(words.joined(separator: ", ")): \(got), not \(want), sent \(home.sent.count)")
                    }
                }
            }
        }
        #expect(failures == [])
        // 4 runs of one pick, 16 of two and 64 of three, each with a pause or none before every pick, on both computers.
        #expect(cases == 2 * (4 * 2 + 16 * 4 + 64 * 8))
    }

    /// Going back to Auto reaches the computer as JSON's null, never as a part left out, which would keep the old pick.
    /// The captain's answer, "a pick holds on that card only": going back to Auto on one card, or picking on it, leaves
    /// another card's pick as it was and sends nothing for that card.
    @Test func autoGoesAsANullPick() async {
        let home = Home()
        home.answer = { _, change in .object(["draft": Self.draft("card-1", revision: home.sent.count).json]) }
        home.drafts.takesReviewModels = true
        home.drafts.cards([Self.card("card-1"), Self.card("card-2")])
        var held = Self.draft("card-1", revision: 0), other = Self.draft("card-2", revision: 0)
        held.reviewModel = PhoneReviewPick(actionID: "critique", level: "high").stored
        let medium = PhoneReviewPick(actionID: "critique", level: "medium")
        other.reviewModel = medium.stored
        home.drafts.welcome([held, other])
        #expect(home.drafts.reviewModels["card-1"] != nil)
        home.drafts.pick("card-1", reviewModel: nil)
        await home.pause()
        #expect(home.sent.map(\.change) == [.object(["since": .number(0), "lifecycle": .string("open-1"), "reviewModel": .null])])
        #expect(home.drafts.reviewModels["card-2"].flatMap(PhoneReviewPick.init) == medium)

        home.drafts.pick("card-1", reviewModel: PhoneReviewPick(actionID: "critique", level: "low"))
        await home.pause()
        #expect(home.sent.map(\.card) == ["card-1", "card-1"])
        #expect(home.drafts.reviewModels["card-2"].flatMap(PhoneReviewPick.init) == medium)
    }

    @Test func aCardClosedElsewhereLetsItsDraftGo() async {
        let home = await joined()
        home.answer = { _, _ in .object(["refused": .string("closed")]) }
        home.drafts.type("card-1", words: "Too late")
        await home.pause()
        #expect(home.sent.count == 1)
        // The refused change never goes again, and the card leaving the computer's cards lets the words here go.
        home.drafts.welcome([])
        await home.pause()
        #expect(home.sent.count == 1)
        #expect(home.drafts.cards([]) == false)
        #expect(home.drafts.words["card-1"] == nil)
    }

    @Test func aChangeRefusedForItsSizeIsNotSentAgainUnchanged() async {
        let home = await joined()
        home.answer = { _, _ in .object(["refused": .string("too-large")]) }
        home.drafts.type("card-1", words: "Long words")
        await home.pause()
        #expect(home.sent.count == 1)
        home.drafts.welcome([Self.draft("card-1", revision: 0)])
        await home.pause()
        #expect(home.sent.count == 1)
    }

    @Test func aComputerThatKeepsNoDraftsIsSentNothing() async {
        let home = Home()
        home.drafts.cards([Self.card("card-1")])
        home.drafts.type("card-1", words: "Stays here")
        home.drafts.note("card-1", notes: [.object(["start": .number(0), "key": .string("p:0"), "kind": .string("p"), "excerpt": .string("Pick one"),
                                                 "comment": .string("Ask the harbour office first"), "line": .number(1)])])
        await home.pause()
        #expect(home.sent.isEmpty)
        #expect(home.pauses.isEmpty)
        #expect(home.drafts.words["card-1"] == "Stays here")
    }

    @Test func aCardOpenedAnewDropsWhatThePhoneHeldForItsEarlierOpening() async {
        let home = await joined()
        home.drafts.type("card-1", words: "For the first opening")
        #expect(home.drafts.cards([Self.card("card-1", opening: "open-2")]))
        #expect(home.drafts.words["card-1"] == nil)
        await home.pause()
        #expect(home.sent.isEmpty)
    }
}

private extension PhoneCardDraft {
    var json: PhoneJSON {
        var fields: [String: PhoneJSON] = ["cardId": .string(cardID), "revision": .number(Double(revision)),
                                           "answers": .array(answers), "words": .string(words), "notes": .array(notes)]
        if reviewModel != .null { fields["reviewModel"] = reviewModel }
        if let lifecycle { fields["lifecycle"] = .string(lifecycle) }
        return .object(fields)
    }
}
