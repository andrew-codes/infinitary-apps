package com.getinfinitary.kit

import com.getinfinitary.kit.PhonePushHold.Kind
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-17652's approved plan: "hold pushes that change cards while a card moves, at most 0.9 seconds, applied in order,
 * never answers to the phone's own requests", on the real kit code.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhonePushHoldTest {
    private enum class Step { CardPush, OtherPush, WholeRead, Answer, Moves, Rests, Wait }
    private class Frame(val id: Int, val step: Step, val at: Long)

    @Before fun words() = EnglishWords.use()

    /**
     * Rule: whatever order pushes, answers, a card's moves and rests and time come in, each push is applied once, in the
     * order sent, at most 0.9 seconds after it arrived; one that changes a card is never applied while a card moves unless a
     * push has waited that long or the whole list was read; and an answer is applied as it arrives.
     * Every order of up to 6 steps, time passing half the longest wait at a step.
     */
    @Test fun pushesWaitForAMovingCardAndKeepTheirOrder() {
        var cases = 0
        fun check(steps: List<Step>) {
            val hold = PhonePushHold<Frame>()
            var now = 0L
            val applied = mutableListOf<Int>()
            val pushes = mutableListOf<Int>()
            fun apply(ready: List<Frame>) {
                val longest = ready.firstOrNull()?.let { now - it.at } ?: 0
                val read = ready.lastOrNull()?.step == Step.WholeRead
                for (frame in ready) {
                    assertTrue("$steps: frame ${frame.id} waited ${now - frame.at}", now - frame.at <= 900)
                    if (frame.step == Step.CardPush && hold.moving && !read) assertTrue("$steps: a card changed mid-move", longest >= 900)
                    if (frame.step == Step.CardPush || frame.step == Step.OtherPush) applied += frame.id
                }
            }
            (steps + Step.Rests).forEachIndexed { id, step ->
                val frame = Frame(id, step, now)
                when (step) {
                    Step.CardPush, Step.OtherPush -> {
                        pushes += id
                        apply(hold.takes(frame, if (step == Step.CardPush) Kind.Cards else Kind.Push, now))
                    }
                    Step.WholeRead -> {
                        val ready = hold.takes(frame, Kind.WholeRead, now)
                        apply(ready)
                        assertTrue("$steps: the read was not applied after every push before it", ready.last().id == id && applied == pushes)
                    }
                    Step.Answer -> assertEquals("$steps: an answer goes at once, alone", listOf(id), hold.takes(frame, Kind.Other, now).map { it.id })
                    Step.Moves -> hold.moving = true
                    Step.Rests -> { hold.moving = false; apply(hold.letGo(now)) }
                    Step.Wait -> {
                        now += 450
                        hold.due?.takeIf { it <= now }?.let { apply(hold.letGo(it)) }
                    }
                }
            }
            assertEquals("$steps", pushes, applied)
            cases++
        }
        fun grow(steps: List<Step>) {
            check(steps)
            if (steps.size < 6) for (step in Step.entries) grow(steps + step)
        }
        grow(emptyList())
        assertEquals(137_257, cases)
    }

    private val home = StandInComputer.home.list
    private val shown = home.map { it["id"].text }
    private val arrival = JsonObject(home.first() as JsonObject + ("id" to JsonPrimitive("mid-swipe")))

    private fun TestScope.joined(): Pair<StandInComputer, PhoneSession> {
        val computer = StandInComputer()
        val session = PhoneSession(
            mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio"), dialer = { computer }, scope = backgroundScope,
            appVersion = "1.0.0", now = { testScheduler.currentTime }, wall = { testScheduler.currentTime }, random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        session.start()
        runCurrent()
        computer.welcome(seq = 0, catchUp = "reload")
        runCurrent()
        computer.answer()
        runCurrent()
        assertEquals(PhoneReach.InReach, session.reach.value)
        return computer to session
    }

    private fun PhoneSession.ids() = cards.value.map { it.id }

    /**
     * The session's own half: a card that arrives while one moves shows once it rests, or once it has waited its longest,
     * and the phone's own read answers meanwhile.
     */
    @Test fun theSessionShowsAnArrivalOnceTheCardRests() = runTest {
        val (computer, session) = joined()
        session.cardsMove(true)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home + arrival))
        val asked = computer.invokes.size
        session.launch { readThread(shown.first()!!) }
        runCurrent()
        val read = computer.invokes[asked]
        val thread = StandInComputer.json(mapOf("cardId" to shown.first(), "messages" to listOf(mapOf("who" to "crewmate", "text" to "Read the log.", "at" to 1))))
        computer.frame("t" to "result", "id" to read["id"].whole, "ok" to true, "value" to thread)
        runCurrent()
        assertEquals("an answer never waits", thread, session.threads.value[shown.first()])
        assertEquals("a card arrived mid-swipe", shown, session.ids())
        session.cardsMove(false)
        runCurrent()
        assertEquals(shown + "mid-swipe", session.ids())

        // The finger stays on the card: the arrival still shows, no sooner than its longest wait.
        session.cardsMove(true)
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:cards", "payload" to JsonArray(home))
        advanceTimeBy(899)
        assertEquals(shown + "mid-swipe", session.ids())
        advanceTimeBy(2)
        assertEquals(shown, session.ids())
    }

    /** A connection that ends mid-swipe leaves nothing waiting: what the computer sent before it still shows. */
    @Test fun aConnectionThatEndsMidSwipeShowsWhatItBrought() = runTest {
        val (computer, session) = joined()
        session.cardsMove(true)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home + arrival))
        runCurrent()
        computer.cancel(1001)
        runCurrent()
        assertEquals(shown + "mid-swipe", session.ids())
    }
}
