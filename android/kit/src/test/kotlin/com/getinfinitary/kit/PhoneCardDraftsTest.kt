package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The phone shares each open card's unsent picks with every other screen (docs/android.md, "Cards"; docs/ios.md, "Unsent
 * picks on the phone"), as the iPhone's `PhoneCardDraftsTests` checks: another screen's change to a question being typed
 * in the card's body shows once the field lets go, however long the person paused there.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneCardDraftsTest {
    /** The computer as the phone reaches it: each change the phone sent, and the pause, which runs when the test says. */
    private class Home(private val test: TestScope, private val kept: Kept) {
        val sent = mutableListOf<JsonElement>()
        val sentCards = mutableListOf<String>()
        private class Pause(val run: () -> Unit) { var cancelled = false }
        private val pauses = mutableListOf<Pause>()
        val drafts = PhoneCardDrafts(
            send = { card, change -> sentCards += card; sent += change; kept.change(change) },
            canSend = { true },
            later = { run -> val pause = Pause(run); pauses += pause; PhoneDraftTimer { pause.cancelled = true } },
            scope = test.backgroundScope,
        )

        fun settle() = test.runCurrent()

        /** The person paused long enough for every change to go, including one an answer's redraw made. */
        fun quiet() {
            repeat(10) {
                settle()
                val waiting = pauses.filter { !it.cancelled }
                if (waiting.isEmpty()) return
                for (pause in waiting) { pause.cancelled = true; pause.run() }
                settle()
            }
        }
    }

    /**
     * The computer's drafts of one card as `CardDrafts` keeps their answers and words (tests/helpers/cardDraftStandIn.ts):
     * a part changed after a request's `since` keeps the newer value, and every part taken moves to one new revision.
     */
    private class Kept(var draft: PhoneCardDraft) {
        private val revisions = mutableMapOf<String, Int>()

        /** The computer's answer to the phone's `inf:cards:draft` request. */
        fun change(asked: JsonElement): JsonElement {
            val since = asked["since"].numeric?.toInt() ?: 0
            fun current(part: String) = (revisions[part] ?: 0) <= since
            val taken = asked["answers"].list.filter { current("answer:" + it["name"].text) }
            val words = asked["words"].text?.takeIf { current("words") }
            val revision = draft.revision + 1
            val answers = draft.answers.toMutableList()
            for (answer in taken) {
                val name = answer["name"].text
                revisions["answer:$name"] = revision
                val at = answers.indexOfFirst { it["name"].text == name }
                if (at >= 0) answers[at] = answer else answers += answer
            }
            if (words != null) revisions["words"] = revision
            val pick = asked["reviewModel"]?.takeIf { current("reviewModel") }
            if (pick != null) revisions["reviewModel"] = revision
            draft = draft.copy(revision = revision, answers = answers, words = words ?: draft.words, reviewModel = pick ?: draft.reviewModel)
            return JsonObject(mapOf("draft" to json(mapOf(
                "cardId" to draft.cardId, "lifecycle" to draft.lifecycle, "revision" to draft.revision,
                "answers" to draft.answers, "words" to draft.words, "notes" to draft.notes,
            ) + if (draft.reviewModel is JsonNull) emptyMap() else mapOf("reviewModel" to draft.reviewModel))))
        }

        /** Another screen's model pick, JSON's null for Auto, taken as the other `elsewhere` takes its answers. */
        fun elsewhere(pick: JsonElement): PhoneCardDraft {
            change(JsonObject(mapOf("since" to JsonPrimitive(draft.revision), "reviewModel" to pick)))
            return draft
        }

        /** Another screen's change, taken over everything the phone sent: the draft its live frame carries. */
        fun elsewhere(answers: List<JsonElement>): PhoneCardDraft {
            change(json(mapOf("since" to draft.revision, "answers" to answers)))
            return draft
        }

        fun words(name: String): String? = draft.answers.firstOrNull { it["name"].text == name }?.get("values").list.firstOrNull().text
    }

    /**
     * A card's body on screen as the bridge keeps it (src/shared/plugins/frameFormScript.ts), asking for a harbour and
     * taking a note for the crew in a text field that holds the keyboard until it lets go. Another screen's answer to the
     * note waits, with the words it arrived over, until the field lets go, and shows then only if nothing was typed there
     * since. The body reads its answers on its own turn, after the phone's write, and never posts one reading twice in a row.
     */
    private class Body(private val test: TestScope, private val drafts: PhoneCardDrafts, var harbour: JsonElement, var words: String) {
        private var focused = true
        private var waiting: Pair<String, String>? = null
        private var posted: JsonElement? = null

        fun fill(answers: JsonElement): Boolean {
            for (answer in answers.list) {
                if (answer["name"].text == "harbour") harbour = answer
                if (answer["name"].text != "crew_note") continue
                val given = answer["values"].list.firstOrNull().text ?: ""
                if (focused) waiting = given to words else { waiting = null; words = given }
            }
            test.backgroundScope.launch { post() }
            return true
        }

        fun post() {
            val reading = JsonArray(listOf(harbour, crewNote(words)))
            if (reading == posted) return
            posted = reading
            drafts.read(CARD, reading)
        }

        fun type(typed: String) { words = typed; post() }

        fun leave() {
            focused = false
            waiting?.let { (given, over) -> if (over == words) words = given }
            waiting = null
            post()
        }
    }

    /** A phone holding one open card whose draft holds a harbour and the note's words the person typed in its body. */
    private fun TestScope.typedIn(words: String): Pair<Home, Kept> {
        val kept = Kept(PhoneCardDraft(CARD, "open-1", 1, listOf(SOUTH, crewNote(words))))
        val home = Home(this, kept)
        home.drafts.cards(listOf(OPEN))
        home.drafts.welcome(listOf(kept.draft))
        home.settle()
        return home to kept
    }

    /**
     * Intent (docs/card-authoring.md, "Unsent picks follow you"): another screen's change to a question being typed in
     * waits in the body until the field lets go. The body's reading while it waits still shows the words typed before it
     * arrived, and however long the person pauses, those words never go back as the phone's change over the waiting
     * one.
     */
    @Test fun wordsTheBodyHoldsOverAnotherScreensChangeNeverGoBack() = runTest {
        val (home, kept) = typedIn("Bring the chart")
        val detach = home.drafts.attach(CARD) { true }
        home.drafts.read(CARD, JsonArray(listOf(SOUTH, crewNote("Bring the chart"))))
        home.drafts.heard(kept.elsewhere(listOf(NORTH, crewNote("From the other window"))))
        // The body shows the other screen's harbour, and holds its note back while the note is typed in.
        home.drafts.read(CARD, JsonArray(listOf(NORTH, crewNote("Bring the chart"))))
        home.quiet()
        assertEquals(emptyList<JsonElement>(), home.sent)
        // Words the person types there after the change arrived are theirs, and go.
        home.drafts.read(CARD, JsonArray(listOf(NORTH, crewNote("Bring the chart and the tide table"))))
        home.quiet()
        assertEquals(
            listOf(json(mapOf("since" to 2, "lifecycle" to "open-1", "answers" to listOf(crewNote("Bring the chart and the tide table"))))),
            home.sent,
        )
        detach()
    }

    /**
     * Only the body's own reading ends the hold on an answer placed over what it showed: words typed in the card's own
     * field are no reading of the body, so a later reading that still holds the note's earlier words sends none of them.
     */
    @Test fun wordsTypedInTheCardsFieldLeaveTheHeldNoteUnsent() = runTest {
        val (home, kept) = typedIn("Bring the chart")
        val detach = home.drafts.attach(CARD) { true }
        home.drafts.read(CARD, JsonArray(listOf(SOUTH, crewNote("Bring the chart"))))
        // Only the note changed, so the body holds it back and reads nothing.
        home.drafts.heard(kept.elsewhere(listOf(crewNote("From the other window"))))
        home.drafts.type(CARD, "Ship it")
        home.drafts.heard(kept.elsewhere(listOf(NORTH)))
        home.drafts.read(CARD, JsonArray(listOf(NORTH, crewNote("Bring the chart"))))
        home.quiet()
        assertEquals(listOf<JsonElement?>(null), home.sent.map { it["answers"] })
        assertEquals("Ship it", kept.draft.words)
        assertEquals("From the other window", kept.words("crew_note"))
        detach()
    }

    /**
     * A body that took another screen's answer at once reads what the phone already holds; that reading still ends the
     * hold on it, so the person typing the earlier words back later is their own change, and goes.
     */
    @Test fun wordsTypedBackAfterTheBodyTookAnotherScreensChangeGo() = runTest {
        val (home, kept) = typedIn("Bring the chart")
        val detach = home.drafts.attach(CARD) { true }
        home.drafts.read(CARD, JsonArray(listOf(SOUTH, crewNote("Bring the chart"))))
        home.drafts.heard(kept.elsewhere(listOf(crewNote("From the other window"))))
        // The note's field did not hold the keyboard, so the body shows the change at once and reads it.
        home.drafts.read(CARD, JsonArray(listOf(SOUTH, crewNote("From the other window"))))
        home.drafts.read(CARD, JsonArray(listOf(SOUTH, crewNote("Bring the chart"))))
        home.quiet()
        assertEquals("Bring the chart", kept.words("crew_note"))
        detach()
    }

    private enum class Step { Change, Type, Leave }
    private data class Outcome(val sent: List<String>, val shown: String, val held: String?)

    /**
     * Formal verification, bounded check (docs/card-authoring.md, "Unsent picks follow you"): another screen's change to a
     * question being typed in shows once the field lets go only if the person typed nothing there since it arrived, and a
     * part changed here and not yet sent goes next as the later change; so the phone sends the question's words only when
     * the person typed them, and once the field has let go, the computer holds what the field shows. Every order of the
     * change, typing on (only while the field holds the keyboard) and the field letting go, each with or without a pause
     * past the quiet window before it, runs on the real `PhoneCardDrafts` and `PhoneDraftSync`; the body follows the
     * bridge's rules.
     */
    @Test fun aTypedQuestionsWordsGoOnlyWhenThePersonTypedThemInEveryOrder() = runTest {
        val before = "Bring the chart"
        val other = "From the other window"
        val typed = "Bring the chart and the tide table"
        val orders = mutableListOf<List<Step>>()
        fun extend(order: List<Step>, left: List<Step>) {
            if (Step.Change in order) orders += order
            // Typing needs the field to hold the keyboard, which it never takes back once it lets go.
            for (step in left) if (!(step == Step.Type && Step.Leave in order)) extend(order + step, left - step)
        }
        extend(emptyList(), Step.entries)
        /** What the rule says, worked out from the order alone. */
        fun expected(order: List<Step>, paused: List<Boolean>): Outcome {
            val change = order.indexOf(Step.Change)
            val typedAt = order.indexOf(Step.Type)
            val left = order.indexOf(Step.Leave)
            val unsent = typedAt in 0 until change && paused.subList(typedAt + 1, change + 1).none { it }
            val shown = when {
                unsent -> typed
                left in 0 until change -> other
                left < 0 -> if (typedAt < 0) before else typed
                else -> if (typedAt > change) typed else other
            }
            return Outcome(if (typedAt < 0) emptyList() else listOf(typed), shown, if (left < 0) null else shown)
        }
        val failures = mutableListOf<String>()
        var cases = 0
        for (order in orders) for (mask in 0 until (1 shl order.size)) {
            cases += 1
            val paused = order.indices.map { mask and (1 shl it) != 0 }
            val (home, kept) = typedIn(before)
            val body = Body(this, home.drafts, SOUTH, before)
            val detach = home.drafts.attach(CARD, body::fill)
            body.post()
            home.settle()
            for ((at, step) in order.withIndex()) {
                if (paused[at]) home.quiet()
                when (step) {
                    Step.Change -> home.drafts.heard(kept.elsewhere(listOf(NORTH, crewNote(other))))
                    Step.Type -> body.type(typed)
                    Step.Leave -> body.leave()
                }
                home.settle()
            }
            home.quiet()
            val sent = home.sent.flatMap { it["answers"].list }.filter { it["name"].text == "crew_note" }
            val got = Outcome(
                sent.mapNotNull { it["values"].list.firstOrNull().text }, body.words,
                if (Step.Leave in order) kept.words("crew_note") else null,
            )
            val want = expected(order, paused)
            if (got != want) {
                val steps = order.indices.map { (if (paused[it]) "pause " else "") + order[it].name.lowercase() }
                failures += "${steps.joinToString()}: $got, not $want"
            }
            detach()
        }
        assertEquals(emptyList<String>(), failures)
        // Eight orders of the three steps, each with a pause or none before every step.
        assertEquals(42, cases)
    }

    private class Pick(val here: Boolean, val pick: PhoneReviewPick?)

    /**
     * Formal verification, bounded check (docs/card-authoring.md, "Unsent picks follow you"; the ask, a pick "displayed
     * more visibly directly in the button", which every screen's button shows): the last model picked for a card's review
     * button is the one the phone and the computer both hold, where a pick made here and not yet sent counts as later than
     * one another screen makes meanwhile, and Auto is a pick like any other; and a computer that reads no pick is sent none
     * and shows none here. Every run of one to three picks, each made here or elsewhere, a model or Auto, each with or
     * without a pause past the quiet window before it, on a computer that reads picks and one that does not, runs on the
     * real `PhoneCardDrafts` and `PhoneDraftSync`.
     */
    @Test fun theLastModelPickedIsTheOneBothScreensHoldInEveryOrder() = runTest {
        val sol = PhoneReviewPick("critique", "openai-codex/gpt-6.2-sol", "high", "GPT-6.2 Sol")
        val normal = PhoneReviewPick("critique", level = "medium")
        val steps = listOf(Pick(true, sol), Pick(true, null), Pick(false, normal), Pick(false, null))
        val ones = steps.map { listOf(it) }
        val twos = ones.flatMap { run -> steps.map { run + it } }
        val threes = twos.flatMap { run -> steps.map { run + it } }
        val failures = mutableListOf<String>()
        var cases = 0
        for (takes in listOf(true, false)) for (run in ones + twos + threes) for (mask in 0 until (1 shl run.size)) {
            cases += 1
            val kept = Kept(PhoneCardDraft(CARD, "open-1", 1))
            val home = Home(this, kept)
            home.drafts.readsReviewModels(takes)
            home.drafts.cards(listOf(OPEN))
            home.drafts.welcome(listOf(kept.draft))
            home.settle()
            // What the rule says: the pick the phone shows, the one the computer holds, and whether one here waits.
            var shown: PhoneReviewPick? = null
            var held: PhoneReviewPick? = null
            var waits = false
            for ((at, step) in run.withIndex()) {
                if (mask and (1 shl at) != 0) {
                    home.quiet()
                    if (waits) { held = shown; waits = false }
                }
                if (step.here) {
                    home.drafts.pick(CARD, step.pick)
                    if (shown != step.pick) { shown = step.pick; waits = shown != held }
                } else {
                    home.drafts.heard(kept.elsewhere(step.pick?.stored ?: JsonNull))
                    held = step.pick
                    if (!waits) shown = held
                }
                home.settle()
            }
            home.quiet()
            if (waits) held = shown
            val got = PhoneReviewPick.read(home.drafts.reviewModels.value[CARD]) to PhoneReviewPick.read(kept.draft.reviewModel)
            val want = if (takes) shown to held else null to run.lastOrNull { !it.here }?.pick
            if (got != want || (!takes && home.sent.isNotEmpty())) {
                val words = run.withIndex().joinToString { (at, step) ->
                    "${if (mask and (1 shl at) != 0) "pause " else ""}${if (step.here) "here" else "elsewhere"} ${step.pick?.model ?: step.pick?.level ?: "Auto"}"
                }
                failures += "${if (takes) "reads" else "older"}, $words: $got, not $want, sent ${home.sent.size}"
            }
        }
        assertEquals(emptyList<String>(), failures)
        // 4 runs of one pick, 16 of two and 64 of three, each with a pause or none before every pick, on both computers.
        assertEquals(2 * (4 * 2 + 16 * 4 + 64 * 8), cases)
    }

    /**
     * Going back to Auto reaches the computer as JSON's null, never as a part left out, which would keep the old pick.
     * The captain's answer, "a pick holds on that card only": going back to Auto on one card, or picking on it, leaves
     * another card's pick as it was and sends nothing for that card.
     */
    @Test fun autoGoesAsANullPick() = runTest {
        val kept = Kept(PhoneCardDraft(CARD, "open-1", 1, reviewModel = PhoneReviewPick("critique", level = "high").stored))
        val medium = PhoneReviewPick("critique", level = "medium")
        val home = Home(this, kept)
        home.drafts.readsReviewModels(true)
        home.drafts.cards(listOf(OPEN, open("card-2")))
        home.drafts.welcome(listOf(kept.draft, PhoneCardDraft("card-2", "open-1", 1, reviewModel = medium.stored)))
        assertEquals("high", PhoneReviewPick.read(home.drafts.reviewModels.value[CARD])?.level)

        home.drafts.pick(CARD, null)
        home.quiet()

        assertEquals(listOf("""{"since":1,"lifecycle":"open-1","reviewModel":null}"""), home.sent.map(PhoneJson::write))
        assertEquals(medium, PhoneReviewPick.read(home.drafts.reviewModels.value["card-2"]))

        home.drafts.pick(CARD, PhoneReviewPick("critique", level = "low"))
        home.quiet()

        assertEquals(listOf(CARD, CARD), home.sentCards)
        assertEquals(medium, PhoneReviewPick.read(home.drafts.reviewModels.value["card-2"]))
    }

    private companion object {
        const val CARD = "card-1"
        val OPEN = open(CARD)

        fun open(id: String) = PhoneCard.read(json(mapOf(
            "id" to id, "lifecycleId" to "open-1", "title" to "Pick one", "author" to "firstmate",
            "body" to "<p>Pick one</p>", "actions" to emptyList<Any>(),
        )))
        val SOUTH = answer("harbour", "south", "South Basin")
        val NORTH = answer("harbour", "north", "North Basin")

        /** A pick as a card body reads it (`cardAnswerSchema` in src/shared/cardAnswers.ts). */
        fun answer(name: String, value: String, label: String): JsonElement =
            json(mapOf("name" to name, "values" to listOf(value), "labels" to listOf(label), "changed" to true))

        /** The words in the body's own text field for a note to the crew, as the body reads them. */
        fun crewNote(words: String): JsonElement = json(mapOf("name" to "crew_note", "values" to listOf(words), "changed" to true))
    }
}
