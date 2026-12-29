import Foundation
import Testing
@testable import InfinitaryKit

/// The approved plan for the phone's languages (INF-3675, piece 1): the phone words the Mac's saved facts as the
/// desktop does. scripts/generate-messages.ts records the desktop's own `wordSaid` for every message in the catalog,
/// each blank filled apart, each plural at counts that pick different forms and group digits, a message filling
/// another's blank, and facts no catalog words; the phone words the same facts from its Apple string files.
struct PhoneWordsTests {
    private struct Case: Decodable { let said: PhoneSaid; let words: String? }

    @Test func wordsEverySavedFactAsTheDesktopDoes() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneWords.generated", withExtension: "json", subdirectory: "Fixtures"))
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: url))
        #expect(cases.count > 700)
        for sample in cases {
            #expect(PhoneWords.word(sample.said, locale: Locale(identifier: "en_US")) == sample.words, "\(sample.said.m)")
        }
    }

    /// INF-3675's piece 3: the phone words a feed line from the fact beside its English, names the Mac where a line in
    /// its own words says this computer, as the desktop's view of another computer does, and shows the saved English
    /// of a fact it cannot word. The lines are the Mac's own: `runsOnSaid`'s fact (src/shared/repos.ts) and a merge.
    @Test func wordsTheMacsFeedLinesNamingTheMac() async throws {
        let place = { (name: String) in ["m": name] }
        let lines: [[String: Any]] = [
            ["kind": "repo_runs_on", "at": 1, "saidHere": true,
             "text": "notes-app runs on this computer now. Its next task starts here.",
             "said": ["m": "feedRunsOnHere", "a": ["name": "notes-app", "computer": place("placeThisComputer"), "here": place("placeHere")]]],
            ["kind": "firstmate_note", "at": 2, "saidHere": true, "text": "Paused this computer's crew."],
            ["kind": "task_event", "at": 3, "taskKey": "INF-61", "text": "Merged PR #61", "said": ["m": "noSuchMessage"]],
        ]
        let frame = try JSONSerialization.data(withJSONObject: ["t": "result", "id": 4, "ok": true, "value": lines])
        let decoded = try await PhoneFrame.decode([String(decoding: frame, as: UTF8.self)], reads: [4: PhoneContract.feed], home: "Studio Mac")
        #expect(try decoded.feed().map(\.text) == [
            "notes-app runs on Studio Mac now. Its next task starts on Studio Mac.",
            "Paused Studio Mac's crew.",
            "Merged PR #61",
        ])
    }

    /// INF-7694, the captain's choice to translate a program part's On demand wait: the phone reads the wait's saved
    /// fact in its own language, whatever language the Mac wrote its line in, and an older wait as the Mac wrote it.
    @Test func wordsAPremiumWaitFromItsFact() throws {
        let premium: [String: Any] = ["m": "placePremiumModelWait", "a": ["model": "openrouter/meter-1"]]
        let german = "Wartet: openrouter/meter-1, das für diese Aufgabe genannte Modell, liegt jetzt in der Stufe „Auf Abruf“, und ein Modell auf Abruf wurde nicht angefragt. Bestehende Arbeit bleibt, wo sie begonnen hat."
        let waits: [[String: Any]] = [
            ["line": "\(german) · Beginn der Wartezeit nicht erfasst", "said": premium],
            ["line": "\(german) · seit 29. Nov., 10:00", "since": 1_795_975_200_000, "said": premium],
            ["line": "Waiting for a computer to start it · start of wait not recorded"],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.QueueWait].self, from: JSONSerialization.data(withJSONObject: waits))
        let english = "Waiting: openrouter/meter-1, the model named for this task, is now at On demand, and an on demand model was not asked for. Existing work stays where it started."
        #expect(decoded.map(\.line).first == "\(english) · start of wait not recorded")
        #expect(decoded[1].line.hasPrefix("\(english) · since "))
        #expect(decoded[1].since == 1_795_975_200_000)
        #expect(decoded[2].line == "Waiting for a computer to start it · start of wait not recorded")
    }

    /// A start wait that began today keeps its date, as the desktop's line does, so the phone and the desktop read alike
    /// (docs/i18n/start-waits.md).
    @Test func keepsTheDateOnAWaitThatBeganToday() throws {
        let began = try #require(Calendar.current.date(bySettingHour: 22, minute: 35, second: 0, of: Date()))
        let today = Calendar.current.dateComponents([.month, .day], from: began)
        let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][try #require(today.month) - 1]
        let wait: [String: Any] = ["line": "Wartet auf ihre Teile · seit heute", "since": began.timeIntervalSince1970 * 1000, "said": ["m": "taskQueueWaitParts"]]
        let decoded = try JSONDecoder().decode(PhoneTask.QueueWait.self, from: JSONSerialization.data(withJSONObject: wait))
        #expect(decoded.line == "Waiting for its parts · since \(month) \(try #require(today.day)), 10:35 PM")
    }

    /// The same rule in the three languages whose Apple form joins a date to its time with a word, and in two that put
    /// letters beside the time: the words are the desktop's own Intl ones for 27 December 2026 at 22:35.
    @Test(arguments: ["en-US": "Dec 27, 10:35 PM", "fr-FR": "27 déc., 22:35", "pl-PL": "27 gru, 22:35",
                      "ko-KR": "12월 27일 오후 10:35", "vi-VN": "22:35 27 thg 12"])
    func joinsADateToItsTimeAsTheDesktopDoes(language: String, words: String) throws {
        let date = try #require(Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 27, hour: 22, minute: 35)))
        #expect(PhoneFormats.monthDayTime(date, locale: Locale(identifier: language)) == words)
    }

    /// The record's wait clock (`waitClock` in src/shared/taskWaits.ts) names its zone too, and joins the date the same way.
    @Test func joinsADateToAZonedTimeAsTheDesktopDoes() throws {
        let zone = try #require(TimeZone(identifier: "America/Los_Angeles")), at = 1_798_439_700_000.0
        let words = PhoneFormats.clock(at, now: at + 2 * 86_400_000, zone: zone, locale: Locale(identifier: "en-US"))
        #expect(words == "Dec 27, 10:35 PM PST")
    }

    /// The captain's pick of a queued row's words: a wait for a set time says when it starts and nothing else, in the
    /// phone's own language and time zone from the time the Mac sends, whatever language the Mac wrote its line in.
    @Test func wordsAStartTimeFromItsTime() throws {
        let wait: [String: Any] = ["line": "Startet 15. Nov., 10:00", "since": 1_793_000_000_000, "starts": 1_794_765_600_000]
        let decoded = try JSONDecoder().decode(PhoneTask.QueueWait.self, from: JSONSerialization.data(withJSONObject: wait))
        #expect(decoded.line.hasPrefix("Starts Nov 1"))
        #expect(!decoded.line.contains("since"))
    }

    /// INF-6917's goal: the phone's Tasks and crew summary read where a task runs in the phone's language, from the
    /// place facts the Mac sends beside its English (`TaskPlacement.taskPlace`), and an older Mac's place with no facts
    /// as the Mac wrote it. This package's tests run in English, where the facts word as the Mac's own English, so the
    /// words beside the facts here are German, as `wordsAPremiumWaitFromItsFact` does, to see which of the two it read.
    @Test func readsWhereATaskRunsFromItsFacts() throws {
        let places: [[String: Any]] = [
            ["name": "Läuft als Builder", "where": "als Builder", "reach": "out-of-reach",
             "said": ["name": ["m": "placeRunningAs", "a": ["user": "Builder"]], "where": ["m": "placeAs", "a": ["user": "Builder"]]]],
            ["name": "Mac mini", "where": "auf Mac mini", "reach": "connecting",
             "said": ["name": "Mac mini", "where": ["m": "placeOn", "a": ["computer": "Mac mini"]]]],
            ["name": "Mac mini", "where": "auf Mac mini", "reach": "out-of-reach"],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.Place].self, from: JSONSerialization.data(withJSONObject: places))
        #expect(decoded.map(\.wordedWhere) == ["as Builder", "on Mac mini", "auf Mac mini"])
        #expect(decoded.map(\.wordedName) == ["Running as Builder", "Mac mini", "Mac mini"])
        #expect(decoded.map(\.reach) == ["out-of-reach", "connecting", "out-of-reach"])
    }

    /// INF-11056: a note's Done or Got it and its rest words read in the phone's language from the facts the Mac sends
    /// beside them, whatever language the Mac wrote them in, and as the Mac wrote them when it sent no facts. The words
    /// beside the facts are French, as `readsWhereATaskRunsFromItsFacts` does, to see which of the two it read.
    @Test func wordsANotesButtonFromItsFacts() throws {
        func note(_ done: PhoneJSON?) throws -> PhoneCard {
            var card: [String: PhoneJSON] = [
                "id": .string("card-note"), "title": .string("Launch checklist read"), "author": .string("crewmate"),
                "body": .string("<p>The checklist has three open items.</p>"), "actions": .array([]),
            ]
            if let done { card["noteDone"] = done }
            return try PhoneCard(.object(card))
        }
        let french: [String: PhoneJSON] = [
            "label": .string("Compris"), "restWords": .string("Compris · la note reste dans la fiche de INF-7"), "closesTask": .bool(false),
        ]
        var withFacts = french
        withFacts["said"] = .object([
            "label": .object(["m": .string("cardGotIt")]),
            "restWords": .object(["m": .string("cardGotItRestRecord"), "a": .object(["key": .string("INF-7")])]),
        ])
        let worded = try #require(try note(.object(withFacts)).noteDone)
        #expect(worded.label == "Got it")
        #expect(worded.rest == "Got it · the note stays on INF-7's record")
        let older = try #require(try note(.object(french)).noteDone)
        #expect(older.label == "Compris")
        #expect(older.rest == "Compris · la note reste dans la fiche de INF-7")
        #expect(try note(nil).noteDone == nil)
    }

    /// INF-15160's goal: a task record's Cards row says how each closed card ended in the phone's language, as the past
    /// card's own line does, from the fact the Mac sends beside its English (`pastCardEndingSaid`), and an older Mac's
    /// row with no fact, or a fact this catalog cannot word, as the Mac wrote it. The words beside the facts are German,
    /// as `readsWhereATaskRunsFromItsFacts` does, to see which of the two it read.
    @Test func readsHowACardEndedFromItsFact() throws {
        let rows: [[String: Any]] = [
            ["id": "move", "kind": "decision", "title": "Move the harbour charts", "state": "resolved", "at": 4,
             "ending": "Du hast „Verschiebung anwenden“ gewählt",
             "endingSaid": ["m": "pastEndingYouChose", "a": ["label": ["m": "projectsMoveApply"]]]],
            ["id": "plan", "kind": "decision", "title": "How to chart the harbour", "state": "resolved", "at": 3,
             "ending": "Durch deine Antwort entschieden", "endingSaid": ["m": "pastEndingSettledByReply"]],
            ["id": "twin", "kind": "decision", "title": "Which tide table", "state": "resolved", "at": 2,
             "ending": "Als Duplikat geschlossen"],
            ["id": "newer", "kind": "note", "title": "Soundings are in", "state": "resolved", "at": 1,
             "ending": "Ohne Wahl geschlossen", "endingSaid": ["m": "noSuchMessage"]],
            ["id": "open", "kind": "decision", "title": "Which berth", "state": "pending", "at": 0],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.CardRow].self, from: JSONSerialization.data(withJSONObject: rows))
        #expect(decoded.map(\.ending) == [
            "You chose Apply move", "Settled by your reply", "Als Duplikat geschlossen", "Ohne Wahl geschlossen", nil,
        ])
        #expect(decoded.map(\.title) == ["Move the harbour charts", "How to chart the harbour", "Which tide table", "Soundings are in", "Which berth"])
    }

    /// INF-17311's goal: a closed task's line reads in the phone's language, the app's own note from the fact the Mac
    /// sends beside it (`closing.noteSaid`), and a note a person wrote, an older Mac's, or one with a fact this catalog
    /// cannot word, as the Mac wrote it. The words beside the facts are German, as `readsHowACardEndedFromItsFact`
    /// does, to see which of the two it read.
    @Test func readsHowATaskClosedFromItsFact() throws {
        let german = "ihr Crewmitglied hat die Antwort berichtet"
        let closings: [[String: Any]] = [
            ["at": 4, "note": german, "noteSaid": ["m": "recordClosedNoteAnswerReported"]],
            ["at": 3, "note": "Erledigt durch INF-3020", "noteSaid": ["m": "recordClosedCarriedDone", "a": ["key": "INF-3020"]]],
            ["at": 2, "note": german],
            ["at": 1, "note": german, "noteSaid": ["m": "noSuchMessage"]],
            ["at": 0, "note": NSNull()],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.Closing].self, from: JSONSerialization.data(withJSONObject: closings))
        #expect(decoded.map(\.note) == ["its crewmate reported the answer", "Done through INF-3020", german, german, nil])
        #expect(decoded.map(\.at) == [4, 3, 2, 1, 0])
    }

    /// INF-15156: an ended card's line reads in the phone's language from the fact the Mac saves beside its English,
    /// whatever language the words beside it are in, and as saved on a card ended before that fact. The words beside the
    /// fact are French, as `wordsANotesButtonFromItsFacts` does, to see which of the two it read.
    @Test func wordsAnEndedCardsLineFromItsFact() throws {
        func card(_ ended: [String: PhoneJSON]?) throws -> PhoneCard {
            var card: [String: PhoneJSON] = [
                "id": .string("card-meter-plan"), "title": .string("The meter reads kWh"), "author": .string("crewmate"),
                "body": .string("<p>The meter page reads kWh.</p>"), "actions": .array([]),
            ]
            if let ended { card["ended"] = .object(ended) }
            return try PhoneCard(.object(card))
        }
        let reason = "The crewmate answered it under its own card"
        let french: [String: PhoneJSON] = [
            "by": .string("firstmate"), "at": .number(1_793_000_003_000), "reason": .string(reason),
            "line": .string("Votre second a terminé cette carte : \(reason). Rien n’y attend plus de vous."),
        ]
        var withFact = french
        withFact["said"] = .object(["m": .string("cardEndedLineFirstmateReason"), "a": .object(["reason": .string(reason)])])
        #expect(try card(withFact).endedLine == "Your first mate ended this card: The crewmate answered it under its own card. Nothing on it waits on you.")
        #expect(try card(french).endedLine == "Votre second a terminé cette carte : The crewmate answered it under its own card. Rien n’y attend plus de vous.")
        #expect(try card(nil).endedLine == nil)
        // INF-18590: a question its task's close took down, the first mate's sentence after the line.
        let dropped: [String: PhoneJSON] = ["m": .string("cardEndedTaskDropped"), "a": .object(["task": .string("INF-12")])]
        let host: [String: PhoneJSON] = [
            "by": .string("host"), "at": .number(1_793_000_003_000), "line": .string("La ligne enregistrée"),
            "said": .object(["m": .string("cardEndedTaskSentence"), "a": .object(["line": .object(dropped), "sentence": .string("You no longer want it.")])]),
        ]
        #expect(try card(host).endedLine == "INF-12 was dropped before you answered, so nothing here was done. Your first mate: “You no longer want it.”")
    }
}
