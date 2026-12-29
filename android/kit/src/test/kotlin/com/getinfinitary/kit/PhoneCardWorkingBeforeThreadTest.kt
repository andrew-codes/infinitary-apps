package com.getinfinitary.kit

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-16612, the captain: "the card shows nothing, uh, that tells me the crewmate is working. Um, because I haven't
 * replied to the card, so there's no thread where we show that spinner." A crewmate's card with no message under it shows
 * its working row while its crewmate's turn starts or runs, and never once a line is written, on a first mate card or an
 * app card the first mate answers, or on a past card, as on the iPhone and the Mac.
 */
class PhoneCardWorkingBeforeThreadTest {
    private fun card(extra: Map<String, Any?> = emptyMap()) = PhoneCard.read(json(mapOf(
        "id" to "card-62ff5265-plan", "title" to "Plan: a bigger preview", "author" to "crewmate", "taskId" to "62ff5265",
        "body" to "<p>Draw the preview at 1280 px.</p>", "actions" to emptyList<Any>(),
    ) + extra))

    @Test fun aCrewmatesCardWithNoThreadShowsItsRunningTurn() {
        val plan = card()
        assertTrue(plan.workingBeforeThread("running", 0))
        assertTrue(plan.workingBeforeThread("starting", 0))
        assertFalse(plan.workingBeforeThread("idle", 0))
        assertFalse(plan.workingBeforeThread(null, 0))
        assertFalse(plan.workingBeforeThread("running", 1))
        assertTrue(card(mapOf("author" to "host", "answeredBy" to "crewmate")).workingBeforeThread("running", 0))
    }

    @Test fun firstMateCardsRepliesOffAndPastCardsShowNone() {
        assertFalse(card(mapOf("author" to "firstmate")).workingBeforeThread("running", 0))
        assertFalse(card(mapOf("author" to "host", "answeredBy" to "firstmate")).workingBeforeThread("running", 0))
        assertFalse(card(mapOf("replies" to false)).workingBeforeThread("running", 0))
        assertFalse(card(mapOf("ending" to mapOf("how" to "closed"))).workingBeforeThread("running", 0))
    }
}
