package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * INF-16351, the captain: "allow the cards to be more full screen and those persistent elements become more floating and
 * can disappear when not needed". The approved plan's rule, as the iPhone's `PhoneChromeTests` holds it: 40 dp of
 * unbroken downward travel hides the top bar and the bottom row; 24 dp up, the top or the end shows them; nothing hides
 * for an overflow under 120 dp or while TalkBack, Undo, the reason pill, the swipe menu or a live call holds the chrome; and at the
 * end zone the bottom row rides in so the card's last line meets it.
 */
class PhoneChromeTest {
    /**
     * The plan's Android numbers at 412x915: the top bar's room is 56 dp, and the end zone is the row and the gesture bar
     * less the gap (72 dp). Hiding grows the card's frame by the bar at its top and the row at its foot while the words
     * gain the end zone under them, so hidden travel is the rest travel less the bar; and Home scrolls the words by the
     * bar's room as it leaves or comes back, so they keep their place.
     */
    private val zone = 72.0
    private val bar = 56.0
    private val steps = listOf(3.0, 12.0, 24.0, 40.0, 64.0).flatMap { listOf(it, -it) }

    private fun traces(length: Int): List<List<Double>> =
        (0 until length).fold(listOf(emptyList())) { found, _ -> found.flatMap { trace -> steps.map { trace + it } } }

    private fun travel(overflow: Double, hidden: Boolean) = overflow - if (hidden) bar else 0.0

    /** The scroller as Home reads it, with the bar's room as the lift. */
    private fun reading(offset: Double, overflow: Double, hidden: Boolean) =
        PhoneChrome.Reading(offset, travel(overflow, hidden), overflow, zone, lift = bar)

    /**
     * Formal verification, bounded check: every trace of 1 to 5 steps of 3 to 64 dp up or down, from the top, the middle
     * and near the end of bodies overflowing by 60, 119, 120, 300 and 2,600 dp, run through the rule the app calls, with
     * Home's move of the words as the bar leaves and returns. After each step: never hidden within 8 dp of the top, within
     * 1 of the end, or for an overflow under 120; hidden only once the unbroken downward travel reached 40; shown once the
     * unbroken upward travel reaches 24; the words keep their place on screen across every hide and show, and the reading
     * after that move changes nothing; and while hidden inside the end zone the row's top edge meets the last line.
     */
    @Test fun hidesOnlyWhileReadingAndComesBack() {
        var cases = 0
        for (overflow in listOf(60.0, 119.0, 120.0, 300.0, 2_600.0)) for (start in listOf(0.0, overflow / 2, max(0.0, overflow - 30))) {
            for (length in 1..5) for (trace in traces(length)) {
                cases++
                val chrome = PhoneChrome()
                var offset = start
                chrome.scrolled(reading(offset, overflow, false))
                var down = 0.0
                var up = 0.0
                for (step in trace) {
                    val wasHidden = chrome.hidden
                    val next = min(max(offset + step, 0.0), travel(overflow, wasHidden))
                    val moved = next - offset
                    if (moved > 0) { down += moved; up = 0.0 } else if (moved < 0) { up -= moved; down = 0.0 }
                    offset = next
                    chrome.scrolled(reading(offset, overflow, wasHidden))
                    val name = "overflow $overflow from $start trace $trace at $offset"
                    if (overflow < 120) assertFalse("$name: a short body hid", chrome.hidden)
                    if (chrome.hidden && !wasHidden) assertTrue("$name: hid after $down down", down >= 40)
                    if (wasHidden && up >= 24) assertFalse("$name: stayed hidden after $up up", chrome.hidden)
                    if (chrome.hidden != wasHidden) {
                        // Home's move: the bar's room leaves or returns, and the words scroll by as much.
                        val screen = (if (wasHidden) 0.0 else bar) - offset
                        offset = min(max(offset + if (chrome.hidden) -bar else bar, 0.0), travel(overflow, chrome.hidden))
                        assertTrue("$name: the words moved", abs((if (chrome.hidden) 0.0 else bar) - offset - screen) < 0.001)
                        val settled = chrome.hidden
                        chrome.rebase()
                        chrome.scrolled(reading(offset, overflow, settled))
                        assertEquals("$name: the move flipped the chrome back", settled, chrome.hidden)
                        down = 0.0
                        up = 0.0
                    }
                    val distance = travel(overflow, chrome.hidden) - offset
                    if (offset <= 8) assertFalse("$name: hidden at the top", chrome.hidden)
                    if (distance <= 1) assertFalse("$name: hidden at the end", chrome.hidden)
                    if (chrome.hidden) {
                        // The scroller keeps the zone under its words while hidden, so the last line stands `distance`
                        // below the zone's top, and the row rides up `ride` of the zone.
                        val lastLine = -zone + min(distance, zone)
                        val rowTop = -chrome.ride * zone
                        assertTrue("$name: row at $rowTop, last line at $lastLine", abs(lastLine - rowTop) < 0.001)
                    }
                }
            }
        }
        assertEquals(5 * 3 * (10 + 100 + 1_000 + 10_000 + 100_000), cases)
    }

    /** Formal verification, bounded check: while any pin holds, every trace of 1 to 4 steps from the top and the middle of a long body leaves the chrome shown. */
    @Test fun aPinHoldsTheChromeShown() {
        for (pin in PhoneChrome.Pin.entries) for (start in listOf(0.0, 1_300.0)) for (length in 1..4) for (trace in traces(length)) {
            val chrome = PhoneChrome()
            chrome.pin(pin, true)
            var offset = start
            for (step in trace) {
                offset = min(max(offset + step, 0.0), 2_600.0)
                chrome.scrolled(reading(offset, 2_600.0, false))
                assertFalse("$pin from $start trace $trace", chrome.hidden)
            }
        }
    }

    /**
     * Formal verification, bounded check: Panels' column has no end zone, so there the least overflow alone keeps a short
     * page's bar. Every trace of 1 to 5 steps from the top and the middle of pages overflowing by 60 and 119 dp leaves the
     * bar shown, while the same traces over 120 dp hide it at least once.
     */
    @Test fun withoutAnEndZoneAShortPageKeepsItsBar() {
        for (overflow in listOf(60.0, 119.0, 120.0)) {
            var hidOnce = false
            for (start in listOf(0.0, overflow / 2)) for (length in 1..5) for (trace in traces(length)) {
                val chrome = PhoneChrome()
                var offset = start
                chrome.scrolled(PhoneChrome.Reading(offset, overflow, overflow, 0.0))
                for (step in trace) {
                    offset = min(max(offset + step, 0.0), overflow)
                    chrome.scrolled(PhoneChrome.Reading(offset, overflow, overflow, 0.0))
                    if (overflow < 120) assertFalse("overflow $overflow from $start trace $trace", chrome.hidden)
                    hidOnce = hidOnce || chrome.hidden
                }
            }
            if (overflow >= 120) assertTrue("A 120 dp page never hid", hidOnce)
        }
    }

    /** The reach line keeps the top bar while the bottom row still steps aside. */
    @Test fun theReachLineHoldsTheTopBarOnly() {
        val chrome = PhoneChrome()
        chrome.reach(lineShows = true)
        chrome.scrolled(reading(0.0, 2_600.0, false))
        chrome.scrolled(reading(100.0, 2_600.0, false))
        assertTrue(chrome.hidden)
        assertFalse(chrome.barHidden)
        assertEquals(1.0, chrome.aside, 0.0)
    }

    /** A card change, a tap on the head and a fast upward flick each bring the chrome back. */
    @Test fun signalsBringTheChromeBack() {
        fun hiddenChrome() = PhoneChrome().apply {
            scrolled(reading(0.0, 2_600.0, false))
            scrolled(reading(100.0, 2_600.0, false))
        }
        assertFalse(hiddenChrome().apply { cardChanged() }.hidden)
        assertFalse(hiddenChrome().apply { show() }.hidden)
        assertFalse(hiddenChrome().apply { scrolled(PhoneChrome.Reading(96.0, 2_544.0, 2_600.0, zone, speed = -700.0, lift = bar)) }.hidden)
    }

    /**
     * Near the top, hiding waits until scrolling the words by the bar's room still leaves them past the top's slack, so
     * the bar never leaves only for the top to bring it straight back.
     */
    @Test fun nearTheTopHidingWaitsForTheBarsRoom() {
        val chrome = PhoneChrome()
        chrome.scrolled(reading(0.0, 2_600.0, false))
        chrome.scrolled(reading(64.0, 2_600.0, false))
        assertFalse(chrome.hidden)
        chrome.scrolled(reading(65.0, 2_600.0, false))
        assertTrue(chrome.hidden)
    }

    /** Home scrolls the words 56 dp up as the top bar leaves, without the finger; after `rebase` that move is not upward travel. */
    @Test fun aLayoutMoveIsNotTravel() {
        val chrome = PhoneChrome().apply {
            scrolled(reading(0.0, 2_600.0, false))
            scrolled(reading(100.0, 2_600.0, false))
            rebase()
            scrolled(reading(44.0, 2_600.0, true))
        }
        assertTrue(chrome.hidden)
        chrome.scrolled(reading(20.0, 2_600.0, true))
        assertFalse(chrome.hidden)
    }
}
