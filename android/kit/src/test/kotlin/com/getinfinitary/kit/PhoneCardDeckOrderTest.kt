package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-11143's deck order, ported for Android Swipe to decide: the card that comes up after a throw is the card drawn
 * underneath, in stack order, and nothing moves the deck while a throw holds it. The iPhone's `PhoneCardDeckOrderTests`.
 */
class PhoneCardDeckOrderTest {
    private fun version(id: String) = PhoneSwipeCardVersion(id, offerId = "offer-$id", face = "offer-$id")

    /**
     * Formal verification, bounded check: after a throw the card that comes up is the card the deck drew underneath while
     * the finger held it, never a card held for Undo or leaving, and it stays shown when the earlier choice's send leaves
     * the stack, when the 4-second hold ends and when the thrown card leaves. Every stack of 1 to 7 cards, every shown
     * card, and an earlier throw still held on any other card or none, in the app's order: drag, let go, commit (which
     * sends the earlier choice), its send landing, the hold ending.
     */
    @Test fun theCardThatComesUpIsTheCardDrawnUnderneath() {
        var states = 0
        for (count in 1..7) {
            val ids = (1..count).map { "card-$it" }
            for (shown in ids) for (earlier in listOf<String?>(null) + ids.filter { it != shown }) {
                states++
                val name = "$ids shown $shown earlier ${earlier ?: "none"}"
                val hold = PhoneSwipeHold<String>()
                if (earlier != null) hold.hold(version(earlier), "Send", earlier)

                val drawn = PhoneCardDeckOrder.underneath(shown, ids, hold.hidden).firstOrNull()

                val (token, effect) = hold.hold(version(shown), "Send", shown)
                val cameUp = PhoneCardDeckOrder.comesUp(shown, drawn, ids, ids, hold.hidden)
                assertEquals("$name: came up", drawn, cameUp)
                if (cameUp != null) {
                    assertFalse("$name: $cameUp is held or leaving", cameUp in hold.hidden)
                    assertTrue("$name: $cameUp is a thrown card", cameUp != earlier && cameUp != shown)
                }

                var stack = ids
                if (effect is PhoneSwipeHold.Effect.Send) {
                    assertEquals("$name: sent", earlier, effect.entry.payload)
                    stack = stack - effect.entry.version.cardId
                    hold.stackChanged(stack.map(::version))
                }
                var selected = PhoneCardDeckOrder.keeps(cameUp, previous = ids, ids = stack, hidden = hold.hidden)
                assertEquals("$name: the earlier send moved the deck", cameUp, selected)

                val ended = hold.timerFired(token)
                assertEquals("$name: the hold sent", PhoneSwipeHold.Effect.Send(PhoneSwipeHold.Entry(token, version(shown), "Send", shown)), ended)
                val before = stack
                selected = PhoneCardDeckOrder.keeps(selected, previous = before, ids = stack, hidden = hold.hidden)
                assertEquals("$name: the hold's end moved the deck", cameUp, selected)
                assertTrue("$name: the sent card shows again underneath",
                    PhoneCardDeckOrder.underneath(selected ?: "", stack, hold.hidden).none { it == shown })
                stack = stack - shown
                hold.stackChanged(stack.map(::version))
                selected = PhoneCardDeckOrder.keeps(selected, previous = before, ids = stack, hidden = hold.hidden)
                assertEquals("$name: the thrown card leaving moved the deck", cameUp, selected)
                assertTrue("$name: ${hold.hidden} stay hidden after the stack dropped them", hold.hidden.isEmpty())
            }
        }
        // Each count n gives n shown cards times n choices of earlier card (n - 1 others or none).
        assertEquals((1..7).sumOf { it * it }, states)
    }

    @Test fun theLastCardDrawsTheFirstUnderIt() {
        val ids = listOf("card-1", "card-2", "card-3", "card-4")
        assertEquals(listOf("card-1", "card-2"), PhoneCardDeckOrder.underneath("card-4", ids))
        assertEquals(listOf("card-4", "card-1"), PhoneCardDeckOrder.underneath("card-2", ids, setOf("card-3")))
        assertTrue(PhoneCardDeckOrder.underneath("card-9", ids).isEmpty())
    }

    @Test fun aCardClosedElsewhereBringsUpTheNextInStackOrder() {
        val previous = listOf("card-1", "card-2", "card-3", "card-4")
        assertEquals("card-1", PhoneCardDeckOrder.keeps("card-4", previous = previous, ids = listOf("card-1", "card-2", "card-3"), hidden = emptySet()))
        assertEquals("card-4", PhoneCardDeckOrder.keeps("card-2", previous = previous, ids = listOf("card-1", "card-3", "card-4"), hidden = setOf("card-3")))
        assertEquals("card-4", PhoneCardDeckOrder.comesUp("card-2", "card-3", previous, listOf("card-1", "card-4"), emptySet()))
        assertNull(PhoneCardDeckOrder.keeps("card-1", previous = listOf("card-1"), ids = emptyList(), hidden = emptySet()))
    }

    @Test fun aSettledSendShowsItsCardAgain() {
        val hold = PhoneSwipeHold<String>()
        hold.hold(version("card-1"), "Send", "card-1")
        hold.flush()
        assertEquals(setOf("card-1"), hold.hidden)
        hold.settled("card-1")
        assertTrue(hold.hidden.isEmpty())
        hold.leave("card-2")
        assertEquals(setOf("card-2"), hold.hidden)
    }

    /**
     * Formal verification, bounded check: a throw or tapped fly-off whose flight was cancelled (by Undo, a chevron, the
     * count's menu, the switch or a close) never holds or sends its choice when it lands, and each thrown choice is sent
     * at most once. Every sequence of six events from eight, 8^6 = 262,144, driven through the flights and the hold as
     * the deck drives them.
     */
    @Test fun aStaleFlightNeverHoldsOrSends() {
        val events = listOf("throw", "land-current", "land-stale", "cancel", "timer", "flush", "undo", "card-closed")
        val total = 1 shl 18
        for (code in 0 until total) {
            val flights = PhoneSwipeFlights()
            val hold = PhoneSwipeHold<String>()
            val flying = mutableMapOf<Long, String>()
            val stale = mutableMapOf<Long, String>()
            val cancelled = mutableSetOf<String>()
            val sent = mutableMapOf<String, Int>()
            var thrown = 0
            val path = (0 until 6).map { events[(code shr (3 * it)) and 7] }
            fun record(effect: PhoneSwipeHold.Effect<String>) {
                if (effect !is PhoneSwipeHold.Effect.Send) return
                val choice = effect.entry.payload
                sent[choice] = (sent[choice] ?: 0) + 1
                assertEquals("$path: $choice sent twice", 1, sent[choice])
                assertFalse("$path: $choice was cancelled in flight and still sent", choice in cancelled)
            }
            for (event in path) when (event) {
                // A second throw waits for the flying card: the deck takes no drag while one flies.
                "throw" -> if (!flights.flying) { thrown++; flying[flights.begin()] = "choice-$thrown" }
                "land-current" -> {
                    val token = flights.current
                    val choice = token?.let { flying[it] }
                    if (token != null && choice != null && flights.land(token)) {
                        flying.remove(token)
                        record(hold.hold(version(choice), "Send", choice).second)
                    }
                }
                "land-stale" -> for ((token, choice) in stale) assertFalse("$path: $choice's cancelled flight landed", flights.land(token))
                "cancel" -> {
                    val token = flights.current
                    val choice = token?.let { flying[it] }
                    if (token != null && choice != null) {
                        flights.cancel(); flying.remove(token); stale[token] = choice; cancelled += choice
                    }
                }
                "timer" -> hold.current?.token?.let { record(hold.timerFired(it)) }
                "flush" -> record(hold.flush())
                "undo" -> hold.undo()
                else -> hold.stackChanged(emptyList())
            }
        }
    }
}
