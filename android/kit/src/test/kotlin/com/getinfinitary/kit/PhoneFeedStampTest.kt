package com.getinfinitary.kit

import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-16773's fix 3, the captain's "the computer marks which events refresh Activity, so phones keep no list of their
 * own": a computer that lists `feed-push-stamp` decides alone when Activity reads again, and one from before it is read
 * by the event types it changed Activity on, as the iPhone's `PhoneFeedStampTests` checks with the same frames.
 */
class PhoneFeedStampTest {
    private fun push(json: String) = PhoneJson.parse(json) as JsonObject

    /** A settled run's step and its withdrawal, as the computer stamps them (`connection.test.ts`). */
    private val step = """{"t":"push","seq":7,"channel":"inf:event","payload":{"type":"personalized","actor":"captain","text":"window wash 48% → 76%","run":{"id":"run-1"}},"changesFeed":true}"""
    private val withdrawn = """{"t":"push","seq":8,"channel":"inf:event","payload":{"type":"personalized","actor":"captain","text":"window wash 48% → 76%","run":{"id":"run-1","withdrawn":true}},"changesFeed":true}"""
    private val shown = """{"t":"push","seq":9,"channel":"inf:event","payload":{"type":"past_card_shown","cardId":"card-1"}}"""
    /** A crewmate's failed turn lands on its timeline, so the computer writes no Activity line for it. */
    private val crewmateFailed = """{"t":"push","seq":10,"channel":"inf:event","payload":{"type":"turn_failed","taskId":"0527ac30","error":"The model stopped answering."}}"""
    private val timelineLine = """{"t":"push","seq":11,"channel":"inf:event","payload":{"type":"task_event","taskId":"0527ac30","feed":true}}"""

    @Test fun aStampingComputerDecidesAlone() {
        assertTrue(PhoneFeedStamp.changesFeed(push(step), stamped = true))
        assertTrue(PhoneFeedStamp.changesFeed(push(withdrawn), stamped = true))
        assertFalse(PhoneFeedStamp.changesFeed(push(shown), stamped = true))
        assertFalse(PhoneFeedStamp.changesFeed(push(crewmateFailed), stamped = true))
    }

    @Test fun aComputerFromBeforeTheStampIsReadByItsEventTypes() {
        assertTrue(PhoneFeedStamp.changesFeed(push(step), stamped = false))
        assertFalse(PhoneFeedStamp.changesFeed(push(shown), stamped = false))
        assertTrue(PhoneFeedStamp.changesFeed(push(crewmateFailed), stamped = false))
        assertTrue(PhoneFeedStamp.changesFeed(push(timelineLine), stamped = false))
        val quiet = """{"t":"push","seq":12,"channel":"inf:event","payload":{"type":"task_event","taskId":"0527ac30","feed":false}}"""
        assertFalse(PhoneFeedStamp.changesFeed(push(quiet), stamped = false))
    }
}
