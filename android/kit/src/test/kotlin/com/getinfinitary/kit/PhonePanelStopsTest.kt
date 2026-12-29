package com.getinfinitary.kit

import com.getinfinitary.kit.PhonePanelStops.Next
import com.getinfinitary.kit.PhonePanelStops.Sight
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * "On my phone - why all these?": every panel offered Retry after its page ended while the app was away. A page that ends
 * out of sight is no failure of its panel's; one that stops in view draws afresh once, then offers Retry (docs/ios.md,
 * "Panels"). The iPhone's `PhonePanelStopsTests` runs the same cases.
 */
class PhonePanelStopsTest {
    private enum class Event { Hide, Decide, Fold, Show, End, Stop, Answer, Steady, Retry }

    /** One event, the panel's sight after it, what the panel did about a stop, and whether it drew a new page. */
    private class Step(val event: Event, val sight: Sight, val next: Next?, val drew: Boolean)

    /** What happened since the panel was last hidden, the step that showed it included. */
    private fun sinceHidden(past: List<Step>): List<Step> = past.takeLastWhile { it.sight != Sight.Hidden }

    /** Whether an end now is of a page made before the panel left hidden that has said nothing since. */
    private fun late(past: List<Step>): Boolean =
        sinceHidden(past).none { it.drew || it.event == Event.Answer || it.event == Event.Steady }

    /** What the panel owes an end or a stop now, read back from all that happened to it. */
    private fun owed(event: Event, sight: Sight, past: List<Step>): Next = when (sight) {
        Sight.Hidden -> Next.Wait
        Sight.Deciding, Sight.Header -> {
            // Once each time the app or the tab comes back, and once each time the captain folds the panel.
            val since = sinceHidden(past)
            val folded = since.indices.lastOrNull { it > 0 && since[it].event == Event.Fold && since[it - 1].sight == Sight.InView } ?: 0
            if (since.drop(folded).any { it.sight != Sight.InView && it.next == Next.Redraw }) Next.Wait else Next.Redraw
        }
        Sight.InView -> {
            val fresh = past.indexOfLast { it.event == Event.Steady || it.event == Event.Retry }
            val counted = past.indices.any { index ->
                val step = past[index]
                index > fresh && step.sight == Sight.InView && step.next == Next.Redraw &&
                    (step.event == Event.Stop || !late(past.subList(0, index)))
            }
            if (event == Event.End && late(past) || !counted) Next.Redraw else Next.OfferRetry
        }
    }

    private fun PhonePanelStops.take(event: Event): Pair<Next?, Boolean> = when (event) {
        Event.Hide -> null to see(Sight.Hidden)
        Event.Decide -> null to see(Sight.Deciding)
        Event.Fold -> null to see(Sight.Header)
        Event.Show -> null to see(Sight.InView)
        Event.End -> ended().let { it to (it == Next.Redraw) }
        Event.Stop -> stopped().let { it to (it == Next.Redraw) }
        Event.Answer -> { answered(); null to false }
        Event.Steady -> { steady(); null to false }
        Event.Retry -> { retry(); null to true }
    }

    @Test fun everyOrderOfUpToEightEventsKeepsTheRule() {
        var orders = 0
        fun go(past: List<Step>, page: Boolean, offered: Boolean) {
            if (past.size == 8) return
            val sight = past.lastOrNull()?.sight ?: Sight.Hidden
            for (event in Event.entries) {
                val seen = when (event) { Event.Hide -> Sight.Hidden; Event.Decide -> Sight.Deciding; Event.Fold -> Sight.Header; Event.Show -> Sight.InView; else -> null }
                val possible = if (seen != null) seen != sight else if (event == Event.Retry) offered else page
                if (!possible) continue
                // The rule's object cannot be copied, so each order starts a new one from the first event.
                val stops = PhonePanelStops()
                for (step in past) stops.take(step.event)
                val (next, drew) = stops.take(event)
                val order = { (past.map { it.event } + event).joinToString() }
                if (event == Event.End || event == Event.Stop) {
                    val owes = owed(event, sight, past)
                    if (next != owes) throw AssertionError("${order()}: $next, owed $owes")
                }
                if (seen != null && drew != (seen != Sight.Hidden && !page && !offered)) throw AssertionError("${order()}: drew $drew")
                orders += 1
                val nowOffered = next == Next.OfferRetry || offered && event != Event.Retry
                go(past + Step(event, seen ?: sight, next, drew), page = if (next != null) drew else page || drew, offered = nowOffered)
            }
        }
        go(emptyList(), page = true, offered = false)
        assertTrue("The walk stopped short, after $orders orders", orders > 100_000)
    }

    @Test fun twoEndsOutOfSightNeverOfferRetry() {
        val stops = PhonePanelStops()
        repeat(2) {
            assertEquals(Next.Wait, stops.ended())
            assertTrue("Shown again, it draws afresh", stops.see(Sight.InView))
            stops.answered()
            stops.see(Sight.Hidden)
        }
        assertFalse("The page it drew is still there", stops.see(Sight.InView))
        stops.answered()
        assertEquals("The first end in view still draws afresh on its own", Next.Redraw, stops.ended())
        assertEquals(Next.OfferRetry, stops.ended())
    }

    @Test fun anEndDeliveredJustAfterTheAppReturnsIsNotOneInView() {
        val stops = PhonePanelStops()
        repeat(2) {
            stops.see(Sight.InView)
            assertEquals(Next.Redraw, stops.ended())
            stops.see(Sight.Hidden)
        }
        stops.see(Sight.InView)
        stops.answered()
        assertEquals("Neither late end was counted", Next.Redraw, stops.ended())
    }
}
