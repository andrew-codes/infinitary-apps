package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The session's rules, ported from the iPhone's `ReadOnlySession` (`docs/ios.md`, "Reaching the computer"), against a
 * stand-in computer on virtual time: the hello and its first reads, the silence watch and Out of reach after the
 * patience, the replay of what was missed, a removed phone, and a change shown at the tap that the computer refuses.
 */
@OptIn(ExperimentalCoroutinesApi::class)
private typealias Computer = StandInComputer

class PhoneSessionTest {
    private val home = StandInComputer.home
    /** A card that arrives after the first read: the fixture's buoy card about its next step. */
    private val lights = JsonObject(home.list.single { it["id"].text == "c-buoys" } as JsonObject + mapOf(
        "id" to JsonPrimitive("c-lights"), "title" to JsonPrimitive("Three buoys need new lights"),
        "lifecycleId" to JsonPrimitive("life-lights-1"), "offerId" to JsonPrimitive("offer-lights-1"), "currentUpdateId" to JsonPrimitive("update-lights-1"),
    ))
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() = EnglishWords.use()

    private inner class Harness(val test: TestScope, val dials: MutableList<suspend () -> PhoneSocket>) {
        val computers = mutableListOf<Computer>()
        val session = PhoneSession(
            mac = mac,
            dialer = { dials.removeFirstOrNull()?.invoke() ?: throw PhoneSocketEnded(null) },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )

        fun computer(): Computer = Computer().also { computers += it; dials += { it } }

        /** A computer whose Settings has its Notifications switch `on` or off. */
        fun switched(on: Boolean): Computer =
            Computer(mapOf(PhoneRequest.`notifications`.raw to JsonPrimitive(on))).also { computers += it; dials += { it } }

        /** A computer whose board holds `rows`. */
        fun holding(rows: List<JsonElement>): Computer = Computer(mapOf(PhoneRequest.`board`.raw to json(mapOf(
            "seq" to 1, "tasks" to rows, "projects" to listOf(mapOf("id" to "p-har", "name" to "Harbour")),
        )))).also { computers += it; dials += { it } }

        fun answer(computer: Computer, cards: JsonElement = home) { computer.answer(cards); test.runCurrent() }

        fun welcome(computer: Computer, seq: Int, catchUp: String, access: String = "full") { computer.welcome(seq, catchUp, access); test.runCurrent() }
    }

    private fun TestScope.harness() = Harness(this, mutableListOf())

    /** docs/view.md: a folded delta cancels no independent invalidation. */
    @Test fun pushesDuringTheRead() {
        val channel = PhoneRequest.`board`.raw
        val order = ReadOrder()
        for (example in StandInComputer.recorded("ReadOrder.json").list) {
            for (step in example["during"].list) when (step.text) {
                "invalidate" -> order.invalidate(channel)
                "folded" -> order.folded(channel)
                "gap" -> order.gap(channel)
                else -> error("Unexpected read step: $step")
            }
            assertEquals(example.toString(), example["again"].flag, order.finish(channel))
            assertFalse(order.finish(channel))
        }
    }

    /** docs/view.md: a quick return shares a renewed read, not a distinct query or the next poll. */
    @Test fun oneReadPerWelcomeEvenWhileTheWordsStayInReach() = runTest {
        val h = harness()
        val first = h.computer()
        val search = PhoneRequest.`search`.raw
        fun searches(computer: Computer) = computer.invokes.filter { it["channel"].text == search }
            .map { it["args"].list.single().text.orEmpty() }.sorted()
        val answers = mutableListOf<String>()
        fun open(query: String, poll: Long? = null) = backgroundScope.launch {
            h.session.follow(poll) {
                h.session.read(search, listOf(JsonPrimitive(query)))
                answers += query
            }
        }
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        val summary = open("buoys", 1_000)
        open("buoys")
        val other = open("lights")
        runCurrent()
        assertEquals(listOf("buoys", "buoys", "lights"), searches(first))
        val second = h.computer()
        first.cancel(1001)
        runCurrent()
        h.welcome(second, 0, "reload")
        h.answer(second)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(listOf("buoys", "lights"), searches(second))
        h.answer(second)
        assertEquals(listOf("buoys", "buoys", "lights"), answers.sorted())
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(listOf("buoys", "buoys", "lights"), searches(second))
        other.cancel(); summary.cancel(); runCurrent()
        val third = h.computer()
        second.cancel(1001); runCurrent()
        h.welcome(third, 0, "reload"); h.answer(third)
        assertEquals(listOf("buoys"), searches(third))
    }

    @Test fun theHelloNamesAndroidAndTheFirstReadsBringTheComputerInReach() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        val hello = computer.sent.first()
        assertEquals("hello", hello["t"].text)
        assertEquals("view", hello["as"].text)
        assertEquals("android", hello["system"].text)
        assertNull("A first hello has nothing to replay from", hello["cursor"])
        assertEquals(PhoneReach.Reaching, h.session.reach.value)

        h.welcome(computer, seq = 0, catchUp = "reload")
        val reads = computer.invokes.map { it["channel"].text }.toSet()
        // A computer at contract 12 or later also answers the scene's observations, which the reach waits on as on the iPhone.
        assertEquals(setOf(PhoneContract.cards, PhoneContract.feed, PhoneRequest.`lastTurn`.raw, PhoneRequest.`firstRun`.raw,
            PhoneRequest.`conversationState`.raw, PhoneRequest.`computers`.raw, PhoneRequest.`board`.raw), reads)
        assertEquals("No words before every first read answers", PhoneReach.Reaching, h.session.reach.value)
        h.answer(computer)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertTrue(h.session.canChange)
        // The computer hears how long this catch-up took, by the phone's clock.
        assertEquals("shown", computer.sent.last()["t"].text)
    }

    @Test fun silencePastThePatienceCutsTheConnectionAndTheWordsSayOutOfReach() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        assertEquals(PhoneReach.InReach, h.session.reach.value)

        // Pongs are the computer heard: they keep In reach on a quiet connection.
        repeat(3) { advanceTimeBy(PinnedTransport.PING_EVERY_MS); first.pongs += 1 }
        advanceTimeBy(2_000)
        assertNull(first.cancelled)
        assertEquals(PhoneReach.InReach, h.session.reach.value)

        // Nothing at all for the patience: the watch cuts the socket.
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1_500)
        assertEquals(1001, first.cancelled)
        assertEquals(PhoneSession.Cut.Quiet, h.session.lastCut)
        // In reach stays until the computer was last heard the patience ago, then the words follow the lost contact.
        advanceTimeBy(PhoneSession.PATIENCE_MS)
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        assertFalse(h.session.canChange)
    }

    @Test fun aReplayReadsOnlyWhatWasMissedAndNamesTheCatchUp() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        // The computer goes away; after the patience the words say Out of reach, and the next round dials again.
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        val hello = second.sent.first()
        assertEquals("e1", hello["cursor"]["epoch"].text)
        assertEquals(0, hello["cursor"]["seq"].whole)

        h.welcome(second, seq = 1, catchUp = "replay")
        assertEquals(PhoneReach.CatchingUp, h.session.reach.value)
        assertEquals(PhoneCatchUp.Replay, h.session.catchingUp.value)
        // The message area's rounds are read at each reach, as on the iPhone (INF-6366). Of the first reads only the first
        // mate's activity goes again, which the phone dropped with the last connection (INF-17523).
        assertEquals("A replay sends no other first read again",
            listOf(PhoneRequest.`conversationState`.raw, PhoneRequest.`conversation`.raw), second.invokes.map { it["channel"].text })
        val withoutChart = JsonArray(home.list.filter { it["id"].text != "c-chart" })
        second.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to withoutChart)
        runCurrent()
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertNull(h.session.catchingUp.value)
        assertEquals(listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
    }

    /** INF-17557: a call's frame can come in the middle of a replay, which still shows its changes together at its end. */
    @Test fun aCallsFrameInAReplayShowsNoneOfItEarly() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        val before = h.session.cards.value.map { it.id }
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        h.welcome(second, seq = 2, catchUp = "replay")
        second.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home.list.filter { it["id"].text != "c-chart" }))
        second.inbox.trySend("\n" + """{"t":"live","channel":"inf:call:live","payload":{"kind":"cut","callId":"call-1"}}""")
        runCurrent()
        assertEquals(before, h.session.cards.value.map { it.id })
        second.frame("t" to "push", "seq" to 2, "channel" to "inf:cards", "payload" to JsonArray(home.list.filter { it["id"].text == "c-tide" }))
        runCurrent()
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(listOf("c-tide"), h.session.cards.value.map { it.id })
    }

    /**
     * INF-14706: a task change can reach the phone while its first board read is out, ahead of that read's answer, which
     * holds the board as the computer read it, older or newer than the change. Whatever the order, the phone ends with
     * the computer's newest board and reads the board again only when the answer holds a version between two changes one
     * push brought, which no delta folds onto. Every way the computer's four newest versions go out in pushes, every
     * version the answer holds and every point among the pushes it arrives at.
     */
    private val harbour = mapOf("id" to "proj-harbour", "name" to "Harbour")

    /** The task the computer's board version `version` adds: version v holds moorings 1 to v. */
    private fun mooring(version: Int) = mapOf(
        "id" to "t-mooring-$version", "key" to "INF-${20 + version}", "projectId" to "proj-harbour", "parentId" to null,
        "kind" to "work", "title" to "Chart the harbour's mooring $version", "status" to "queued",
        "createdAt" to 1_793_000_000_000 + version, "startPolicy" to "on-request", "blockedBy" to emptyList<Any>(),
        "waitingCardId" to null,
    )

    private fun moorings(version: Int) = mapOf("seq" to version, "tasks" to (1..version).map(::mooring), "projects" to listOf(harbour))

    /** The board delta one push brings, from version `base` to version `seq`. */
    private fun mooringsDelta(base: Int, seq: Int) = mapOf(
        "baseSeq" to base, "seq" to seq, "upserts" to (base + 1..seq).map(::mooring), "removed" to emptyList<Any>(),
        "projects" to listOf(harbour), "links" to mapOf("added" to emptyList<Any>(), "removed" to emptyList<Any>()),
    )

    @Test fun aChangeWhileTheBoardIsReadFoldsOntoItsAnswerAndReadsItAgainOnlyPastAGap() {
        val newest = 4
        fun board(version: Int) = moorings(version)
        for (ends in 0 until (1 shl (newest - 1))) {
            // The versions the pushes end at: version v ends one when bit v-1 is set, and the newest always does.
            val pushes = (1 until newest).filter { ends and (1 shl (it - 1)) != 0 } + newest
            for (answered in 0..newest) for (before in 0..pushes.size) runTest {
                val case = "pushes ending at $pushes, the answer at version $answered after ${before} of them"
                val h = harness()
                val computer = h.computer()
                h.session.start()
                runCurrent()
                h.welcome(computer, 0, "reload")
                val boardReads = { computer.invokes.filter { it["channel"].text == PhoneRequest.`board`.raw } }
                // The computer answers in the order asked: the small reads first, the board, asked last, still out.
                for (read in computer.invokes.map { it["channel"].text!! }.toSet() - PhoneRequest.`board`.raw) computer.answer(only = read)
                fun push(index: Int) = computer.frame(
                    "t" to "push", "seq" to index + 1, "channel" to "inf:tasks:delta",
                    "payload" to mooringsDelta(pushes.getOrNull(index - 1) ?: 0, pushes[index]),
                )
                for (index in 0 until before) push(index)
                computer.frame("t" to "result", "id" to boardReads().single()["id"].whole, "ok" to true, "value" to board(answered))
                for (index in before until pushes.size) push(index)
                runCurrent()
                // A read again is answered with the computer's newest board.
                for (read in boardReads().drop(1)) computer.frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to board(newest))
                runCurrent()
                assertEquals(case, newest, h.session.taskBoard.value?.seq)
                assertEquals(case, (1..newest).map { "t-mooring-$it" }, h.session.taskBoard.value?.tasks?.map { it.id })
                val onAPush = answered == 0 || answered in pushes
                assertEquals(case, if (onAPush) 1 else 2, boardReads().size)
            }
        }
    }

    /**
     * INF-14775: a phone whose board was read at a version between two of the computer's pushes cannot fold the push
     * that spans it, so its catch-up reads the board whole, and a board read still out when the connection ended is
     * sent again at the return. Either way the catch-up shows before that read answers. The board shown keeps what it
     * showed until the read answers and then changes once, to the computer's newest board; with no read out, it changes
     * once when the catch-up shows. Every way the computer's four newest versions go out in pushes, every version the
     * first read answers at, and every number of pushes the phone hears before the connection ends.
     */
    @Test fun aCatchUpWithABoardReadOutShowsTheBoardOnceWhenTheReadAnswers() {
        val newest = 4
        for (ends in 0 until (1 shl (newest - 1))) {
            // The versions the pushes end at: version v ends one when bit v-1 is set, and the newest always does.
            val pushes = (1 until newest).filter { ends and (1 shl (it - 1)) != 0 } + newest
            for (answered in 0 until newest) for (heard in 0 until pushes.size) runTest {
                val case = "pushes ending at $pushes, the first read at version $answered, $heard pushes heard before the cut"
                val h = harness()
                val first = h.computer()
                h.session.start()
                runCurrent()
                h.welcome(first, 0, "reload")
                for (read in first.invokes.map { it["channel"].text!! }.toSet() - PhoneRequest.`board`.raw) first.answer(only = read)
                val firstRead = first.invokes.single { it["channel"].text == PhoneRequest.`board`.raw }
                first.frame("t" to "result", "id" to firstRead["id"].whole, "ok" to true, "value" to moorings(answered))
                fun push(computer: Computer, index: Int) = computer.frame(
                    "t" to "push", "seq" to index + 1, "channel" to "inf:tasks:delta",
                    "payload" to mooringsDelta(pushes.getOrNull(index - 1) ?: 0, pushes[index]),
                )
                for (index in 0 until heard) push(first, index)
                runCurrent()
                val beforeAway = h.session.taskBoard.value
                val second = h.computer()
                first.cancel(1001)
                advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
                runCurrent()
                val shown = mutableListOf<Int?>()
                backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { h.session.taskBoard.collect { shown += it?.seq } }
                shown.clear()
                h.welcome(second, pushes.size, "replay")
                for (index in heard until pushes.size) push(second, index)
                runCurrent()
                val readOut = second.invokes.filter { it["channel"].text == PhoneRequest.`board`.raw }
                assertEquals(case, PhoneReach.InReach, h.session.reach.value)
                if (readOut.isEmpty()) {
                    assertEquals(case, listOf<Int?>(newest), shown)
                } else {
                    assertEquals("$case: the board shown waits for the read", beforeAway, h.session.taskBoard.value)
                    assertEquals(case, emptyList<Int?>(), shown)
                    for (read in readOut) second.frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to moorings(newest))
                    runCurrent()
                    assertEquals("$case: the board changes once, when the read answers", listOf<Int?>(newest), shown)
                }
                assertEquals(case, (1..newest).map { "t-mooring-$it" }, h.session.taskBoard.value?.tasks?.map { it.id })
            }
        }
    }

    /**
     * INF-17514: opening a card's thread while its author writes keeps every line. No answer to a thread read takes away
     * a line the phone has shown, and once everything has landed the thread holds every line the computer accepted. Every
     * version of a thread its author writes three lines to that one read can answer with, landing after every number of
     * the lines' pushes, on a thread the phone has not read or holds from an earlier read, with each frame settled before
     * the next or all of them read in one go. The pushes land in the order sent (docs/connection.md, "Pacing and liveness").
     */
    @Test fun aLateThreadAnswerTakesNoLineAway() {
        val card = "c-buoys"
        val lines = listOf(
            "Three buoys have no light.", "The harbour office has two spare lights.", "The third arrives on Friday.",
            "All three can be lit by Saturday.",
        )
        val newest = lines.size
        fun thread(count: Int) = mapOf("cardId" to card, "messages" to lines.take(count).mapIndexed { index, words ->
            mapOf("id" to index + 1, "cardId" to card, "who" to "crewmate", "text" to words, "at" to 1_000 + index)
        })
        for (heldBefore in listOf(false, true)) for (oneGo in listOf(false, true))
            for (answered in 1..newest) for (before in 0 until newest) runTest {
                val case = "held before: $heldBefore, in one go: $oneGo, the answer holding $answered lines after $before pushes"
                val h = harness()
                val computer = h.computer()
                h.session.start()
                runCurrent()
                h.welcome(computer, 0, "reload")
                h.answer(computer)
                fun shown() = h.session.threads.value[card]["messages"].list.map { it["text"].text }
                fun ask(): Int? {
                    backgroundScope.launch { h.session.readThread(card) }
                    runCurrent()
                    return computer.invokes.last { it["channel"].text == PhoneCardRequest.`thread`.raw }["id"].whole
                }
                fun land(read: Int?, count: Int) = computer.frame("t" to "result", "id" to read, "ok" to true, "value" to thread(count))
                fun push(index: Int) {
                    computer.frame("t" to "push", "seq" to index + 1, "channel" to "inf:cards:thread", "payload" to thread(index + 2))
                    if (!oneGo) runCurrent()
                }
                if (heldBefore) { land(ask(), 1); runCurrent(); assertEquals(case, lines.take(1), shown()) }
                val read = ask()
                for (index in 0 until before) push(index)
                val shownBefore = shown()
                land(read, answered)
                if (!oneGo) {
                    runCurrent()
                    assertEquals("$case: a line went", shownBefore, shown().take(shownBefore.size))
                    if (before == 0) assertEquals("$case: the answer shows", lines.take(answered), shown())
                }
                for (index in before until newest - 1) push(index)
                runCurrent()
                assertEquals(case, lines, shown())
            }
    }

    @Test fun twoRefusalsAsAPhoneTheComputerNoLongerListsMeanRemoved() = runTest {
        val h = harness()
        var removed = false
        h.session.onRemoved = { removed = true }
        h.dials += { throw PhoneDialStatus(401) }
        h.dials += { throw PhoneDialStatus(401) }
        h.session.start()
        runCurrent()
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        advanceTimeBy(PhoneSession.wait(1, 1.0) + 1)
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertTrue(removed)
    }

    @Test fun theUnpairedFrameRemovesThePhone() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        computer.frame("t" to "unpaired")
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertTrue(h.session.cards.value.isEmpty())
        assertEquals(1000, computer.cancelled)
    }

    @Test fun aRefusedCloseReturnsTheCardWithTheComputersWords() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val tap = backgroundScope.async {
            runCatching {
                h.session.change(
                    PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1"),
                    PhoneCardRequest.`close`, listOf(JsonPrimitive("c-chart")),
                )
            }
        }
        runCurrent()
        assertEquals("The card leaves at the tap", listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        val sent = computer.invokes.last()
        assertEquals(PhoneCardRequest.`close`.raw, sent["channel"].text)
        computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to false, "error" to mapOf("message" to "The card changed."))
        runCurrent()
        assertTrue(tap.await().isFailure)
        assertEquals(listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertEquals("The card changed.", h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
    }

    /**
     * INF-19703's ask, "Once the app answers a write as saved ... that write is on disk", and its review: a close that is
     * made while the computer's disk refuses came back as a refusal, so a person did it again. iOS's
     * `PhoneUnconfirmedSaveTests` holds the same.
     */
    @Test fun aCloseTheDiskDidNotConfirmStaysMadeAndSaysAPowerCutCouldUndoIt() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val tap = backgroundScope.async {
            runCatching {
                h.session.change(
                    PhoneIntent.Kind.Close("c-chart", "life-chart-1", "offer-chart-1"),
                    PhoneCardRequest.`close`, listOf(JsonPrimitive("c-chart")),
                )
            }
        }
        runCurrent()
        val sent = computer.invokes.last()
        assertEquals(PhoneCardRequest.`close`.raw, sent["channel"].text)
        computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to true, "unconfirmed" to true, "value" to emptyMap<String, Any>())
        runCurrent()
        assertTrue(tap.await().isSuccess)
        assertEquals("The card stays closed", listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        val undone = "This change is made, but the disk did not confirm it was saved. A power cut could undo it."
        assertEquals(undone, h.session.changeNotice.value?.words)

        // A press answers before the work it starts is saved, so the computer pushes that work's refusal by itself.
        h.session.noticeShown(h.session.changeNotice.value!!)
        assertNull(h.session.changeNotice.value)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:save:unconfirmed", "payload" to emptyMap<String, Any>())
        runCurrent()
        assertEquals(undone, h.session.changeNotice.value?.words)
    }

    /**
     * #426, "Critique on plan cards", and the captain's choice to send a critiqued plan away until its critique is in:
     * a Critique action sent through `change` goes as the card's `act`, leaves the stage at once and a refusal brings it
     * back with why. That the tap takes this route is `PhoneSwipeToDecideTest.critiqueIsNeverThrownAndItsTapFliesTheCardDown`'s.
     */
    @Test fun aCritiqueActThroughChangeLeavesTheStageAndARefusalBringsItBack() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val critique = PhoneJson.obj("id" to JsonPrimitive("critique"), "label" to JsonPrimitive("Critique"), "critique" to JsonPrimitive(true))
        assertTrue(PhoneCard.asksSecondRead(critique))
        assertFalse(PhoneCard.asksSecondRead(PhoneJson.obj("id" to JsonPrimitive("approve"), "default" to JsonPrimitive(true))))

        fun press() = backgroundScope.async {
            runCatching {
                h.session.change(PhoneIntent.Kind.Choose("c-chart", "life-chart-1", "offer-chart-1"), PhoneCardRequest.`act`,
                    listOf(JsonPrimitive("c-chart"), JsonPrimitive("critique")))
            }
        }
        val refused = press()
        runCurrent()
        assertEquals("The card leaves at the tap", listOf("c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        val sent = computer.invokes.last()
        assertEquals(PhoneCardRequest.`act`.raw, sent["channel"].text)
        assertEquals(JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("critique"))), sent["args"])
        computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to true, "value" to mapOf("refusal" to CHOICE_CHANGED))
        runCurrent()
        assertTrue(refused.await().isFailure)
        assertEquals("A refusal brings the card back", listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertEquals(CHOICE_CHANGED, h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
    }

    /**
     * docs/android.md, "Start and Continue show at the tap and go back if the computer refuses them": the computer
     * refuses a press on a task inside its answer (`{ ok: false, text }`), which the phone's request does not throw. The
     * rows are the desktop's own readings and the words its refusals.
     */
    @Test fun aRefusedPressOnATaskGoesBackWithTheComputersWords() = runTest {
        val rows = iosFixture("PhoneRowMoves.generated.json")["readings"].list.associate { it["name"].text to it["row"]!! }
        val free = rows.getValue("backlog, free to start")
        val interrupted = rows.getValue("working, interrupted")
        val answered = rows.getValue("an answer ready for Done")
        val working = rows.getValue("working")
        val h = harness()
        val computer = h.holding(listOf(free, interrupted, answered, working))
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val read = h.session.taskBoard.value
        assertEquals(4, read?.tasks?.size)

        suspend fun refused(kind: PhoneIntent.Kind, channel: PhoneRequest, args: List<String>, words: String) {
            var restored = false
            val press = backgroundScope.async {
                runCatching { h.session.change(kind, channel, args.map(::JsonPrimitive), restore = { restored = true }) }
            }
            runCurrent()
            assertEquals("$kind shows at the tap", listOf(kind), h.session.intents.value.map { it.kind })
            // A steer is drawn over its transcript, never the board.
            if (kind !is PhoneIntent.Kind.Steer) assertNotEquals("$kind shows on its row", read, h.session.taskBoard.value)
            val sent = computer.invokes.last()
            assertEquals(channel.raw, sent["channel"].text)
            computer.frame("t" to "result", "id" to sent["id"].whole, "ok" to true, "value" to mapOf("ok" to false, "text" to words))
            runCurrent()
            assertEquals(words, press.await().exceptionOrNull()?.message)
            assertTrue("$kind is taken back", h.session.intents.value.isEmpty())
            assertEquals("$kind leaves the row as the computer has it", read, h.session.taskBoard.value)
            assertEquals(words, h.session.changeNotice.value?.words)
            assertTrue("$kind gives back what the tap cleared", restored)
        }

        val id = { row: JsonElement -> row["id"].text!! }
        refused(PhoneIntent.Kind.Start(id(free), "start-task"), PhoneRequest.`run`, listOf(id(free), "start-task"),
            "INF-3101 \"Chart the outer harbour\" is already starting.")
        refused(PhoneIntent.Kind.Start(id(interrupted), "continue-task"), PhoneRequest.`run`, listOf(id(interrupted), "continue-task"),
            "The app stopped unexpectedly twice during its turn, so your first mate chooses how it goes on.")
        refused(PhoneIntent.Kind.Finish(id(answered), TaskEnding.AnswerDone), PhoneRequest.`run`, listOf(id(answered), "answer-done"),
            "This task has no answer ready to mark Done.")
        refused(PhoneIntent.Kind.Interrupt(id(working)), PhoneRequest.`interrupt`, listOf(id(working)), "Its turn is not running.")
        refused(PhoneIntent.Kind.Steer(id(working), "Count the wrecks too", 0), PhoneRequest.`steer`, listOf(id(working), "Count the wrecks too"),
            "This task is closed, so its crewmate cannot be told anything.")
    }

    /**
     * The design skill's Android section: the soft tap plays on the iPhone's moments only, a footer choice or reply the
     * computer accepted; a refused choice and a seen update play none.
     */
    @Test fun anAcceptedChoiceTapsOnceAndARefusedChoiceOrSeenChangeTapsNone() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        var taps = 0
        backgroundScope.launch { h.session.taps.collect { taps += 1 } }
        runCurrent()

        fun answerLast(ok: Boolean = true) {
            val id = computer.invokes.last()["id"].whole
            computer.frame("t" to "result", "id" to id, "ok" to true, "value" to if (ok) emptyMap<String, Any>() else mapOf("refusal" to CHOICE_CHANGED))
            runCurrent()
        }
        fun choose(taps: Boolean) {
            backgroundScope.launch {
                runCatching {
                    h.session.change(PhoneIntent.Kind.Choose("c-chart", "life-chart-1", "offer-chart-1"), PhoneCardRequest.`act`,
                        listOf(JsonPrimitive("c-chart"), JsonPrimitive("publish")), taps = taps)
                }
            }
            runCurrent()
        }
        backgroundScope.launch {
            runCatching {
                h.session.change(PhoneIntent.Kind.Seen("c-chart", "life-chart-1", "u-1"), PhoneCardRequest.`seenUpdate`,
                    listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("u-1")))
            }
        }
        runCurrent()
        answerLast()
        assertEquals("Showing an updated card plays no tap", 0, taps)

        choose(taps = true)
        assertEquals("No tap before the computer answers", 0, taps)
        answerLast(ok = false)
        assertEquals("A refused choice plays no tap", 0, taps)

        choose(taps = true)
        answerLast()
        assertEquals("An accepted choice plays one tap", 1, taps)
    }

    /**
     * The desktop takes `inf:cards:seen-update` as card, lifecycle and update (src/shared/channels/cards.ts); the live
     * proof showed it refusing any other shape. A sighting it refuses leaves the card new and says nothing, as on the
     * iPhone.
     */
    @Test fun readingACardSendsItsSightingInTheDesktopsShapeAndARefusalSaysNothing() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)

        h.session.markSeen(h.session.cards.value.first { it.id == "c-chart" })
        runCurrent()
        val sighting = computer.invokes.last()
        assertEquals(PhoneCardRequest.`seenUpdate`.raw, sighting["channel"].text)
        assertEquals("The sighting names card, lifecycle and update",
            JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("update-chart-1"))), sighting["args"])

        computer.frame("t" to "result", "id" to sighting["id"].whole, "ok" to false, "error" to mapOf("message" to "Rejected inf:cards:seen-update: malformed request"))
        runCurrent()
        assertNull("A refused sighting says nothing", h.session.changeNotice.value)
    }

    /**
     * INF-11813, as the iPhone's `owedSightings`: a sighting the computer refused is sent again once a reconnect brings it
     * back in reach, so a card the person read does not stay new; one for a card the computer has marked since is let go.
     */
    @Test fun aRefusedSightingIsSentAgainOnceTheComputerIsBackInReach() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        fun sightings(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`seenUpdate`.raw }
        fun refuse(computer: Computer) {
            computer.frame("t" to "result", "id" to sightings(computer).last()["id"].whole, "ok" to false, "error" to mapOf("message" to "This home does not take the sighting"))
            runCurrent()
        }
        h.session.markSeen(h.session.cards.value.first { it.id == "c-chart" })
        runCurrent()
        refuse(first)
        h.session.markSeen(h.session.cards.value.first { it.id == "c-buoys" })
        runCurrent()
        refuse(first)
        assertFalse("A refused card stays new", h.session.cards.value.first { it.id == "c-chart" }.currentUpdateSeen)
        assertEquals(2, sightings(first).size)

        // The computer marked the buoys card seen while the phone was away, as when the person read it there.
        val buoysMarked = JsonArray(home.list.map { card ->
            if (card["id"].text == "c-buoys") JsonObject(card as JsonObject + ("currentUpdateSeen" to JsonPrimitive(true))) else card
        })
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        h.welcome(second, 0, "reload")
        assertTrue("Nothing goes before the computer is back in reach", sightings(second).isEmpty())
        h.answer(second, buoysMarked)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals("Only the chart's sighting is owed",
            listOf(JsonArray(listOf(JsonPrimitive("c-chart"), JsonPrimitive("life-chart-1"), JsonPrimitive("update-chart-1")))),
            sightings(second).map { it["args"] })
    }

    /**
     * INF-11856, the iPhone's new-card notice (`docs/ios.md`, "Notifications"): the cards of the first read are learned,
     * not announced; a card that arrives later is named by the notice, and reading that card takes the notice down.
     * The captain's answer on why their phone went quiet: the computer's Notifications switch covers computers only, so
     * the notice rises with it off and the phone never asks for it.
     */
    @Test fun aCardThatArrivesAfterTheFirstReadRaisesTheNoticeUntilItIsRead() = runTest {
        val h = harness()
        val computer = h.switched(on = false)
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        assertNull("The first read's cards are learned, not announced", h.session.notice.value)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home.list + lights))
        runCurrent()
        assertEquals(PhoneNotice("c-lights", "Three buoys need new lights", reply = false), h.session.notice.value)
        assertTrue("The phone does not ask for the computer's switch", computer.invokes.none { it["channel"].text == PhoneRequest.`notifications`.raw })

        h.session.markSeen(h.session.cards.value.first { it.id == "c-lights" })
        assertNull("Reading the card takes its notice down", h.session.notice.value)
    }

    /**
     * docs/ios.md, "Talk and tasks": a card that waited on its author after the captain's answer comes back as a reply,
     * which the notice names as one, while a card new to the phone is named as new.
     */
    @Test fun aCardBackFromItsAuthorRaisesAReplyNotice() = runTest {
        val h = harness()
        val computer = h.switched(on = true)
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        val waiting = JsonArray(home.list.map { if (it["id"].text == "c-buoys") JsonObject(it as JsonObject + ("awaiting" to JsonPrimitive("answer"))) else it })
        h.answer(computer, waiting)
        assertNull(h.session.notice.value)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to home)
        runCurrent()
        h.answer(computer)
        val buoys = home.list.single { it["id"].text == "c-buoys" }
        assertEquals(PhoneNotice("c-buoys", buoys["title"].text!!, reply = true), h.session.notice.value)
    }

    /** The first-run read's answer says whether Home greets; the hello asks for transcript tails, as the iPhone's does. */
    @Test fun theHelloAsksForTailsAndTheFirstRunReadSaysWhetherHomeGreets() = runTest {
        val h = harness()
        val computer = Computer(mapOf(PhoneRequest.`firstRun`.raw to PhoneJson.obj(
            "gateOpen" to JsonPrimitive(false), "greetingState" to JsonPrimitive("stage"), "firstTurnAt" to JsonNull,
        ))).also { h.computers += it; h.dials += { it } }
        h.session.start()
        runCurrent()
        val hello = computer.sent.first { it["t"].text == "hello" }
        assertTrue(hello["changes"].list.any { it.text == PhoneContract.crewmateTranscriptTails })
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        assertEquals(PhoneFirstRun(gateOpen = false, greetingState = "stage", firstTurnAt = null), h.session.firstRun.value)
        assertTrue(h.session.firstRun.value!!.showsStageGreeting)
    }

    /**
     * A card's picture asked while the first reads are still out waits for In reach instead of failing for good, and
     * one a reconnect fails is asked again on the next reach, as the iPhone's card files are (`docs/ios.md`, "Cards").
     */
    @Test fun aCardFileWaitsForInReachAndIsAskedAgainAfterAReconnect() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        val picture = backgroundScope.async { runCatching { h.session.readCardFile(PhoneCardRequest.`picture`, listOf(JsonPrimitive(PICTURE))) } }
        runCurrent()
        fun asked(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`picture`.raw }
        assertTrue("Nothing is asked before In reach", asked(first).isEmpty())

        h.answer(first)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(JsonArray(listOf(JsonPrimitive(PICTURE))), asked(first).single()["args"])

        // The connection drops with the read out: it fails with the socket and waits for the next reach.
        val second = h.computer()
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        h.welcome(second, 0, "reload")
        assertTrue("The read waits while the second connection catches up", asked(second).isEmpty())
        assertFalse(picture.isCompleted)
        h.answer(second)
        val again = asked(second).single()
        val file = PhoneJson.obj("data" to JsonPrimitive("iVBORw0KGgo="), "contentType" to JsonPrimitive("image/png"))
        second.frame("t" to "result", "id" to again["id"].whole, "ok" to true, "value" to file)
        runCurrent()
        assertEquals(file, picture.await().getOrThrow())
    }

    /**
     * A sent picture's read cut by a quick reconnect is asked again on the next reach, though the words never left In
     * reach: the iPhone's rows read again on its contact, not its words (`PhoneSentRows.swift`).
     */
    @Test fun aSentPictureCutByAQuickReconnectIsAskedAgain() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload")
        h.answer(first)
        val sent = PhoneSentPictures(JsonPrimitive("ask-1"), listOf(PhoneSentPictures.Picture("p1", "buoy-survey.png", "image/png", 8)))
        val picture = backgroundScope.async { h.session.sentPicture(sent, 1) }
        runCurrent()
        fun asked(computer: Computer) = computer.invokes.filter { it["channel"].text == PhoneRequest.`sentPicture`.raw }
        assertEquals(JsonArray(listOf(JsonPrimitive("ask-1"), JsonPrimitive(1))), asked(first).single()["args"])
        val reachedBefore = h.session.reachCount.value

        val second = h.computer()
        first.cancel(1001)
        runCurrent()
        h.welcome(second, 0, "reload")
        h.answer(second)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        // The count a row keys its reads again on rises though the words never left In reach.
        assertEquals(reachedBefore + 1, h.session.reachCount.value)
        assertFalse(picture.isCompleted)
        val again = asked(second).single()
        val ready = PhoneJson.obj("state" to JsonPrimitive("ready"), "mimeType" to JsonPrimitive("image/png"), "data" to JsonPrimitive("iVBORw0KGgo="))
        second.frame("t" to "result", "id" to again["id"].whole, "ok" to true, "value" to ready)
        runCurrent()
        assertEquals(PhoneSentPictureRead("ready", "image/png", "iVBORw0KGgo="), picture.await())
    }

    @Test fun aRemovedPhoneEndsACardFilesWait() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        val picture = backgroundScope.async { runCatching { h.session.readCardFile(PhoneCardRequest.`picture`, listOf(JsonPrimitive(PICTURE))) } }
        runCurrent()
        computer.frame("t" to "unpaired")
        runCurrent()
        assertEquals(PhoneReach.Removed, h.session.reach.value)
        assertEquals(PhoneError.Unavailable, picture.await().exceptionOrNull())
    }

    /**
     * The captain's cap on Android's photo set: a message longer than OkHttp sends would close the connection and be
     * lost, so it is refused before anything is sent, the box gets its message back and the connection stays up.
     */
    @Test fun aMessageTooLongToSendIsRefusedBeforeSendingAndPutBack() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        val sentBefore = computer.invokes.size
        var restored = false
        val words = "a".repeat(16 * 1024 * 1024)
        val refused = runCatching {
            h.session.change(PhoneIntent.Kind.Send(words, null), PhoneRequest.`converse`, listOf(JsonPrimitive(words)), restore = { restored = true })
        }.exceptionOrNull()
        assertTrue(refused is PhoneError.Refused)
        assertEquals(sentBefore, computer.invokes.size)
        assertTrue("The box gets its message back", restored)
        assertEquals(PhoneMessages.`phoneComposerTooLong`(), h.session.changeNotice.value?.words)
        assertEquals(PhoneReach.InReach, h.session.reach.value)
    }

    /**
     * The iPhone's computer page: a phone the computer lets only read says so, naming the side to update, while in
     * contact, and once contact is lost says all of it, though the reach words still say In reach for the patience.
     */
    @Test fun thisPhoneSaysReadOnlyFromTheConnectionNotTheReachWords() = runTest {
        val h = harness()
        val first = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(first, 0, "reload", access = "read")
        h.answer(first)
        assertEquals(PhoneMessages.`phoneSettingsCapabilityRead`(`update` = PhoneMessages.`phoneSessionUpdatePhone`()), h.session.capability(h.session.changesOff.value))

        // The connection drops; the words stay In reach until the computer was last heard the patience ago.
        first.cancel(1001)
        runCurrent()
        assertEquals(PhoneReach.InReach, h.session.reach.value)
        assertEquals(PhoneMessages.`phoneSettingsCapabilityFull`(`computer` = "Studio"), h.session.capability(h.session.changesOff.value))
    }

    @Test fun aChangeWhileOutOfReachIsRefusedWithTheReachWords() = runTest {
        val h = harness()
        h.session.start()
        runCurrent()
        val refused = runCatching { h.session.change(PhoneCardRequest.`close`, listOf(JsonPrimitive("c-chart"))) }.exceptionOrNull()
        assertEquals(PhoneError.Unavailable, refused)
        assertEquals(PhoneMessages.`phoneSessionOutOfReach`(`computer` = "Studio"), h.session.changeRefusal)
    }

    /**
     * INF-11839: a card's choice tapped once the computer is out of reach comes back with the words that say changes
     * are off, as the iPhone's `settle` takes an unavailable change back, and never the join screen's words.
     */
    @Test fun aChoiceTappedOutOfReachComesBackWithTheChangesOffWords() = runTest {
        val h = harness()
        val computer = h.computer()
        h.session.start()
        runCurrent()
        h.welcome(computer, 0, "reload")
        h.answer(computer)
        computer.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1)
        runCurrent()
        assertEquals(PhoneReach.Lost, h.session.reach.value)
        var restored = false
        val refused = runCatching {
            h.session.change(
                PhoneIntent.Kind.Choose("c-chart", "life-chart-1", "offer-chart-1"), PhoneCardRequest.`act`,
                listOf(JsonPrimitive("c-chart"), JsonPrimitive("approve")), restore = { restored = true },
            )
        }.exceptionOrNull()
        assertEquals(PhoneError.Unavailable, refused)
        assertEquals(PhoneMessages.`phoneSessionOutOfReach`(`computer` = "Studio"), h.session.changeNotice.value?.words)
        assertEquals("c-chart", h.session.changeNotice.value?.place)
        assertEquals("The card comes back to the stage", listOf("c-chart", "c-buoys", "c-tide"), h.session.cards.value.map { it.id })
        assertTrue("The reply's words come back", restored)
    }

    /**
     * docs/ios.md, "Reaching the computer", INF-13694: coming back to the app cuts a kept connection only when it answered
     * no ping sent after the return for a whole window, and only once a replacement opened. Every order of what was already
     * on its way, the ping's answer and the replacement runs here, each expected outcome worked out from those times.
     */
    @Test fun aReturnCutsAKeptConnectionOnlyOnceItAnsweredNoNewPingAndAReplacementOpened() {
        // The kept socket pings within 10 s of the return, and the return gives its answer 5 s more.
        val window = 15_000L
        for (frameAt in listOf(null, 2_000L, 14_000L)) for (oldPongAt in listOf(null, 6_000L))
            for (answer in Answer.entries) for (replacementTakes in listOf(0L, 3_000L, null)) runTest {
                val case = "frame at $frameAt, the earlier ping's pong at $oldPongAt, the new ping's $answer, a replacement in $replacementTakes"
                val h = harness()
                val kept = h.computer()
                h.session.start()
                runCurrent()
                h.welcome(kept, 0, "reload")
                h.answer(kept)
                // One ping is still out as the person comes back.
                kept.pings = 1
                val replacement = Computer()
                h.dials += { kotlinx.coroutines.delay(replacementTakes ?: Long.MAX_VALUE); replacement }
                h.session.start()
                val back = testScheduler.currentTime

                // The session looks for pongs each second, so one is heard up to a second after it arrives; `oldPongAt` is when
                // it is heard.
                val quietFrom = maxOf(frameAt ?: 0, oldPongAt ?: 0)
                val doubtedAt = quietFrom + window
                val answeredAt = when (answer) { Answer.Never -> null; Answer.InTheWindow -> 8_500L; Answer.WhileDoubted -> doubtedAt + 500 }
                val cutAt = replacementTakes?.let { doubtedAt + it }
                val expectCut = cutAt != null && (answeredAt == null || answeredAt > cutAt)

                val events = buildList {
                    frameAt?.let { add(it to { kept.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to home) }) }
                    oldPongAt?.let { add(it - 500 to { kept.pongs = 1 }) }
                    add(9_000L.coerceAtMost(answeredAt ?: 9_000L) - 500 to { kept.pings = 2 })
                    answeredAt?.let { add(it to { kept.pongs = 2 }) }
                }.sortedBy { it.first }
                suspend fun until(at: Long) { advanceTimeBy(back + at - testScheduler.currentTime); runCurrent() }
                val before = (cutAt ?: (doubtedAt + 4_000)) - 1
                for ((at, happen) in events.filter { it.first <= before }) { until(at); happen(); runCurrent() }
                until(before)
                assertNull("$case: cut early", kept.cancelled)
                for ((at, happen) in events.filter { it.first > before }) { until(at); happen(); runCurrent() }
                // Short of the silence watch's own 20 s, which would cut a quiet connection whatever the return found.
                until(quietFrom + 19_000)
                assertEquals(case, if (expectCut) 1001 else null, kept.cancelled)
                if (expectCut) {
                    assertEquals(case, PhoneSession.Cut.Unanswered, h.session.lastCut)
                    assertEquals("$case: the replacement takes over", "hello", replacement.sent.firstOrNull()?.get("t").text)
                } else assertTrue("$case: greeted a replacement nobody needed", replacement.sent.isEmpty())
            }
    }

    private enum class Answer { Never, InTheWindow, WhileDoubted }

    /** Review finding: a dial that opened just after the round's limit closed its channel crashed the app. */
    @Test fun aDialThatOpensAfterTheRoundsLimitIsClosedAndNothingCrashes() = runTest {
        val late = Computer()
        val session = PhoneSession(
            mac = mac.copy(addresses = listOf("192.168.1.20:47623", "192.168.1.21:47623")),
            dialer = { address ->
                if (address.startsWith("192.168.1.20")) throw PhoneSocketEnded(null)
                // Opens at the limit's own moment, but after the limit's turn: the channel is closed by then.
                kotlinx.coroutines.delay(PhoneSession.DIAL_LIMIT_MS)
                kotlinx.coroutines.yield()
                late
            },
            scope = backgroundScope,
            appVersion = "1.0.0",
            now = { testScheduler.currentTime },
            wall = { testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        session.start()
        advanceTimeBy(PhoneSession.DIAL_LIMIT_MS + 1)
        runCurrent()
        assertEquals("The late socket is closed, never kept", 1001, late.cancelled)
        assertTrue(late.sent.isEmpty())
        assertEquals(PhoneReach.Lost, session.reach.value)
    }

    /** docs/ios.md, "Reaching the computer": each round dials every saved and nearby address together (INF-2157). */
    @Test fun aComputerFoundOnThisNetworkAtANewAddressIsReachedAndNamedThere() = runTest {
        val computer = Computer()
        val session = PhoneSession(
            mac = mac,
            dialer = { address -> if (address == "192.168.1.44:47623") computer else throw PhoneSocketEnded(null) },
            scope = backgroundScope,
            appVersion = "1.0.0",
            now = { testScheduler.currentTime },
            wall = { testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        session.start()
        runCurrent()
        assertEquals("Its saved address no longer answers", PhoneReach.Lost, session.reach.value)
        session.found(listOf("192.168.1.44:47623"))
        advanceTimeBy(PhoneSession.wait(1, 1.0) + 1)
        runCurrent()
        computer.welcome(0, "reload")
        runCurrent()
        computer.answer(home)
        runCurrent()
        assertEquals(PhoneReach.InReach, session.reach.value)
        assertEquals("192.168.1.44:47623", session.reachedAddress.value)
    }

    /**
     * #1955: a board this phone refuses, read after the other first reads brought the computer In reach, ends every
     * connection before its catch-up shows. Those rounds wait 2, 4 and 8 s as failed ones do, never dialing again at
     * once, and a connection whose catch-up showed dials again at once when it ends.
     */
    @Test fun aConnectionWhoseCatchUpNeverShowedWaitsLongerBeforeTheNextRound() = runTest {
        // A board without its seq or projects fails the frame (`PhoneFrame.board()`), as one the phone cannot word did.
        val refused = mapOf<String, JsonElement>(PhoneRequest.`board`.raw to PhoneJson.obj("tasks" to JsonArray(emptyList())))
        var served = refused
        val dialedAt = mutableListOf<Long>()
        val computers = mutableListOf<Computer>()
        val session = PhoneSession(
            mac = mac,
            dialer = { dialedAt += testScheduler.currentTime; Computer(served).also { computers += it } },
            scope = backgroundScope,
            appVersion = "1.0.0",
            now = { testScheduler.currentTime },
            wall = { testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        fun TestScope.catchUp(index: Int): Computer {
            runCurrent()
            while (computers.size <= index) { advanceTimeBy(1); runCurrent() }
            return computers[index].also { it.welcome(0, "reload"); runCurrent(); it.answer(); runCurrent() }
        }
        session.start()
        repeat(3) { index ->
            val computer = catchUp(index)
            assertEquals(1001, computer.cancelled)
            assertTrue("Connection ${index + 1} never showed its catch-up", computer.sent.none { it["t"].text == "shown" })
        }
        assertEquals(listOf(0L, 2_000L, 6_000L), dialedAt)

        served = emptyMap()
        val shown = catchUp(3)
        assertEquals(14_000L, dialedAt[3])
        assertEquals(PhoneReach.InReach, session.reach.value)
        assertEquals("shown", shown.sent.last()["t"].text)
        advanceTimeBy(5_000); runCurrent()
        shown.inbox.close(); runCurrent()
        assertEquals(5, computers.size)
        assertEquals(dialedAt[4], testScheduler.currentTime)
    }

    @Test fun roundsWaitLongerEachTimeUpToFourteenSeconds() {
        assertEquals(2_000, PhoneSession.wait(1, 1.0))
        assertEquals(8_000, PhoneSession.wait(3, 1.0))
        assertEquals(10_000, PhoneSession.wait(3, 1.25))
        assertEquals(14_000, PhoneSession.wait(5, 1.0))
        assertEquals(14_000, PhoneSession.wait(40, 1.25))
    }

    private companion object {
        /** A card picture's minted name, as the computer's `cardPictures.ts` mints it. */
        const val PICTURE = "8e3f395c-0f9a1c2e4b6d8f00a1b2c3d4e5f60718.png"

        /** How the desktop words a choice whose card moved on (`CardChoiceUnavailableError`), which it answers as `{ refusal }`. */
        const val CHOICE_CHANGED = "This action changed or still waits for other work. Read its current card before confirming."
    }
}
