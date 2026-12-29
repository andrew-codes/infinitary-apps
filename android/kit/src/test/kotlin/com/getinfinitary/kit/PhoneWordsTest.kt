package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The iPhone kit's `PhoneWordsTests`, replayed on Android: the phone words the Mac's saved facts as the desktop does.
 * `scripts/generate-messages.ts` records the desktop's own `wordSaid` for every message in the catalog, each blank
 * filled apart, each plural at counts that pick different forms and group digits, a message filling another's blank,
 * and facts no catalog words; the phone words the same facts from its own catalog.
 */
class PhoneWordsTest {
    @Before fun words() = EnglishWords.use()

    @Test fun wordsEverySavedFactAsTheDesktopDoes() {
        val cases = iosFixture("PhoneWords.generated.json") as JsonArray
        assertTrue(cases.size > 700)
        for (sample in cases) {
            val said = PhoneSaid.read(sample["said"]!!)
            assertEquals(said.m, sample["words"].text, PhoneWords.word(said))
        }
    }

    /**
     * The phone words a feed line from the fact beside its English, names the Mac where a line in its own words says
     * this computer, as the desktop's view of another computer does, and shows the saved English of a fact it cannot
     * word. The lines are the Mac's own: `runsOnSaid`'s fact (`src/shared/repos.ts`) and a merge.
     */
    @Test fun wordsTheMacsFeedLinesNamingTheMac() {
        val place = { name: String -> mapOf("m" to name) }
        val lines = json(listOf(
            mapOf("kind" to "repo_runs_on", "at" to 1, "saidHere" to true,
                "text" to "notes-app runs on this computer now. Its next task starts here.",
                "said" to mapOf("m" to "feedRunsOnHere", "a" to mapOf("name" to "notes-app", "computer" to place("placeThisComputer"), "here" to place("placeHere")))),
            mapOf("kind" to "firstmate_note", "at" to 2, "saidHere" to true, "text" to "Paused this computer's crew."),
            mapOf("kind" to "task_event", "at" to 3, "taskKey" to "INF-61", "text" to "Merged PR #61", "said" to mapOf("m" to "noSuchMessage")),
        )) as JsonArray
        assertEquals(listOf(
            "notes-app runs on Studio Mac now. Its next task starts on Studio Mac.",
            "Paused Studio Mac's crew.",
            "Merged PR #61",
        ), lines.map { ActivityLine.read(it, "Studio Mac").text })
    }

    /**
     * The captain's choice to translate a program part's On demand wait: the phone reads the wait's saved fact in its
     * own language, whatever language the Mac wrote its line in, and an older wait as the Mac wrote it.
     */
    @Test fun wordsAPremiumWaitFromItsFact() {
        val premium = mapOf("m" to "placePremiumModelWait", "a" to mapOf("model" to "openrouter/meter-1"))
        val german = "Wartet: openrouter/meter-1, das für diese Aufgabe genannte Modell, liegt jetzt in der Stufe „Auf Abruf“, und ein Modell auf Abruf wurde nicht angefragt. Bestehende Arbeit bleibt, wo sie begonnen hat."
        val waits = (json(listOf(
            mapOf("line" to "$german · Beginn der Wartezeit nicht erfasst", "said" to premium),
            mapOf("line" to "$german · seit 29. Nov., 10:00", "since" to 1_795_975_200_000, "said" to premium),
            mapOf("line" to "Waiting for a computer to start it · start of wait not recorded"),
        )) as JsonArray).map(PhoneTask.QueueWait::read)
        val english = "Waiting: openrouter/meter-1, the model named for this task, is now at On demand, and an on demand model was not asked for. Existing work stays where it started."
        assertEquals("$english · start of wait not recorded", waits[0].line)
        assertTrue(waits[1].line, waits[1].line.startsWith("$english · since "))
        assertEquals(1_795_975_200_000.0, waits[1].since!!, 0.0)
        assertEquals("Waiting for a computer to start it · start of wait not recorded", waits[2].line)
    }

    /** A start wait that began today keeps its date, as the desktop's line does, so the phone and the desktop read alike. */
    @Test fun keepsTheDateOnAWaitThatBeganToday() {
        val now = System.currentTimeMillis().toDouble()
        val wait = PhoneTask.QueueWait.read(json(mapOf(
            "line" to "Wartet auf ihre Teile · seit heute", "since" to now, "said" to mapOf("m" to "taskQueueWaitParts"),
        )))
        assertEquals("Waiting for its parts · since ${PhoneFormats.monthDayTime(now)}", wait.line)
    }

    /**
     * The captain's pick of a queued row's words: a wait for a set time says when it starts and nothing else, in the
     * phone's own language and time zone from the time the Mac sends, whatever language the Mac wrote its line in.
     */
    @Test fun wordsAStartTimeFromItsTime() {
        val wait = PhoneTask.QueueWait.read(json(mapOf(
            "line" to "Startet 15. Nov., 10:00", "since" to 1_793_000_000_000, "starts" to 1_794_765_600_000,
        )))
        assertTrue(wait.line, wait.line.startsWith("Starts Nov 1"))
        assertFalse(wait.line, "since" in wait.line)
    }

    /**
     * INF-17447's goal: the phone reads where a task runs in the app's language from the place facts the Mac sends beside
     * its English (`taskPlace`), and an older Mac's place with no facts, or facts this catalog cannot word, as the Mac
     * wrote it. The words beside the facts are German, as `wordsAPremiumWaitFromItsFact` does, to see which of the two it
     * read. The scene's key is the Mac's own words, so changing the language regroups no crew.
     */
    @Test fun readsWhereATaskRunsFromItsFacts() {
        val places = (json(listOf(
            mapOf("name" to "Läuft als Builder", "where" to "als Builder", "reach" to "out-of-reach", "said" to mapOf(
                "name" to mapOf("m" to "placeRunningAs", "a" to mapOf("user" to "Builder")),
                "where" to mapOf("m" to "placeAs", "a" to mapOf("user" to "Builder")))),
            mapOf("name" to "Mac mini", "where" to "auf Mac mini", "reach" to "connecting", "said" to mapOf(
                "name" to "Mac mini", "where" to mapOf("m" to "placeOn", "a" to mapOf("computer" to "Mac mini")))),
            mapOf("name" to "Läuft als Builder", "where" to "als Builder", "reach" to "in-reach", "said" to mapOf(
                "name" to mapOf("m" to "noSuchMessage"), "where" to mapOf("m" to "noSuchMessage"))),
            mapOf("name" to "Mac mini", "where" to "auf Mac mini", "reach" to "out-of-reach"),
        )) as JsonArray).map(PhoneTask.Place::read)
        assertEquals(listOf("as Builder", "on Mac mini", "als Builder", "auf Mac mini"), places.map { it.where })
        assertEquals(listOf("Running as Builder", "Mac mini", "Läuft als Builder", "Mac mini"), places.map { it.name })
        assertEquals(listOf("Läuft als Builder", "Mac mini", "Läuft als Builder", "Mac mini"), places.map { it.key })
    }

    /**
     * INF-11056: a note's Done or Got it reads in the phone's language from the fact the Mac sends beside it, whatever
     * language the Mac wrote it in, and as the Mac wrote it when it sent no fact. The words beside the fact are French,
     * to see which of the two it read.
     */
    @Test fun wordsANotesButtonFromItsFact() {
        fun note(done: Map<String, Any>?) = PhoneCard.read(json(buildMap {
            put("id", "card-note"); put("title", "Launch checklist read"); put("author", "crewmate")
            put("body", "<p>The checklist has three open items.</p>"); put("actions", emptyList<Any>())
            if (done != null) put("noteDone", done)
        }))
        val french = mapOf("label" to "Compris", "restWords" to "Compris · la note reste enregistrée", "closesTask" to false)
        val facts = mapOf("label" to mapOf("m" to "cardGotIt"), "restWords" to mapOf("m" to "cardGotItRest"))
        assertEquals("Got it", note(french + ("said" to facts)).noteDoneLabel)
        assertEquals("Compris", note(french).noteDoneLabel)
        assertNull(note(null).noteDoneLabel)
    }

    /**
     * INF-15160's goal: a task record's Cards row says how each closed card ended in the app's language, as the past
     * card's own line does, from the fact the Mac sends beside its English (`pastCardEndingSaid`), and an older Mac's
     * row with no fact, or a fact this catalog cannot word, as the Mac wrote it. The words beside the facts are German,
     * as `wordsAPremiumWaitFromItsFact` does, to see which of the two it read.
     */
    @Test fun readsHowACardEndedFromItsFact() {
        val rows = (json(listOf(
            mapOf("id" to "move", "kind" to "decision", "title" to "Move the harbour charts", "state" to "resolved", "at" to 4,
                "ending" to "Du hast „Verschiebung anwenden“ gewählt",
                "endingSaid" to mapOf("m" to "pastEndingYouChose", "a" to mapOf("label" to mapOf("m" to "projectsMoveApply")))),
            mapOf("id" to "plan", "kind" to "decision", "title" to "How to chart the harbour", "state" to "resolved", "at" to 3,
                "ending" to "Durch deine Antwort entschieden", "endingSaid" to mapOf("m" to "pastEndingSettledByReply")),
            mapOf("id" to "twin", "kind" to "decision", "title" to "Which tide table", "state" to "resolved", "at" to 2,
                "ending" to "Als Duplikat geschlossen"),
            mapOf("id" to "newer", "kind" to "note", "title" to "Soundings are in", "state" to "resolved", "at" to 1,
                "ending" to "Ohne Wahl geschlossen", "endingSaid" to mapOf("m" to "noSuchMessage")),
            mapOf("id" to "open", "kind" to "decision", "title" to "Which berth", "state" to "pending", "at" to 0),
        )) as JsonArray).map(PhoneTask.CardRow::read)
        assertEquals(
            listOf("You chose Apply move", "Settled by your reply", "Als Duplikat geschlossen", "Ohne Wahl geschlossen", null),
            rows.map { it.ending },
        )
        assertEquals(listOf("Move the harbour charts", "How to chart the harbour", "Which tide table", "Soundings are in", "Which berth"), rows.map { it.title })
    }

    /**
     * INF-17311's goal: a closed task's line reads in the app's language, the app's own note from the fact the Mac sends
     * beside it (`closing.noteSaid`), and a note a person wrote, an older Mac's, or one with a fact this catalog cannot
     * word, as the Mac wrote it. The words beside the facts are German, as `readsHowACardEndedFromItsFact` does, to see
     * which of the two it read.
     */
    @Test fun readsHowATaskClosedFromItsFact() {
        val german = "ihr Crewmitglied hat die Antwort berichtet"
        val closings = (json(listOf(
            mapOf("at" to 4, "note" to german, "noteSaid" to mapOf("m" to "recordClosedNoteAnswerReported")),
            mapOf("at" to 3, "note" to "Erledigt durch INF-3020", "noteSaid" to mapOf("m" to "recordClosedCarriedDone", "a" to mapOf("key" to "INF-3020"))),
            mapOf("at" to 2, "note" to german),
            mapOf("at" to 1, "note" to german, "noteSaid" to mapOf("m" to "noSuchMessage")),
            mapOf("at" to 0, "note" to null),
        )) as JsonArray).map(PhoneTask.Closing::read)
        assertEquals(listOf("its crewmate reported the answer", "Done through INF-3020", german, german, null), closings.map { it.note })
        assertEquals(listOf(4.0, 3.0, 2.0, 1.0, 0.0), closings.map { it.at })
    }
}
