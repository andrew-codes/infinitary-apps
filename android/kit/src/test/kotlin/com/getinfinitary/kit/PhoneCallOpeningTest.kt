package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The wait that opens a call's sound on Android, from the captain's ask (INF-17105): "Make sure the audio can actually be
 * heard before saying the call has started, otherwise the response comes back and the user cannot hear anything."
 * Data: Android's own rules for a streaming track, from the documentation of `AudioTrack.play`, `getTimestamp` and
 * `setStartThresholdInFrames`: it starts only once its whole buffer is full, a timestamp may come late or never, and one
 * counts only once its frames move.
 */
class PhoneCallOpeningTest {
    /** A call's track and its clock. Its output plays each frame `latencyMs` after the phone took it. */
    private class Track(
        private val buffer: Int,
        private val latencyMs: Long = 40,
        private val timed: Boolean = true,
        /** The frame its timestamp names, standing still, until the output plays, or for good unless it `moves`. */
        private val standing: Long? = null,
        private val moves: Boolean = true,
        /** The frames the phone takes before its output stops using them. */
        private val takes: Long = Long.MAX_VALUE,
    ) : PhoneCallTrack {
        var ms = 0L
        private var queued = 0
        private var taken = 0L
        private var started = false
        /** What the person has heard. */
        val heard: Long get() = maxOf(0, taken - latencyMs * FRAMES_A_MS)

        override fun write(pcm: ByteArray): Int {
            val frames = minOf(pcm.size / 2, buffer - queued)
            queued += frames
            if (queued == buffer) started = true
            return frames * 2
        }
        override fun played(): Long? = if (!timed) null else heard.takeIf { moves && it > 0 } ?: standing
        override fun taken() = taken

        fun rest(by: Long) {
            ms += by
            check(ms <= 20_000) { "The wait goes on for ever" }
            if (!started) return
            val frames = minOf(queued.toLong(), by * FRAMES_A_MS, takes - taken)
            queued -= frames.toInt(); taken += frames
        }
        fun open(over: () -> Boolean = { false }) = PhoneCallOpening.awaitSound(this, over, now = { ms }, rest = ::rest)
        fun awaitHeadset(joinsAt: Long, over: () -> Boolean = { false }) =
            PhoneCallOpening.awaitDevice(there = { ms >= joinsAt }, over, now = { ms }, rest = ::rest)
    }

    @Test fun aRouteWithALongBufferPlaysAndOpens() {
        val track = Track(buffer = 12_000)
        track.open()
        assertTrue("The call came on with nothing heard", track.heard > 0)
    }

    @Test fun aRouteWhoseTimestampComesLateOpensOnlyOnceItPlays() {
        val track = Track(buffer = 2_400, latencyMs = 600)
        track.open()
        assertTrue("The call came on at ${track.ms} ms with nothing heard", track.heard > 0)
    }

    @Test fun aTimestampThatStandsStillOpensNothingUntilItMoves() {
        val track = Track(buffer = 2_400, latencyMs = 600, standing = 1)
        track.open()
        assertTrue("The call came on at ${track.ms} ms with nothing heard", track.heard > 0)
    }

    @Test fun aRouteWithNoTimestampOpensOnceItHasTakenSilenceForASecond() {
        val track = Track(buffer = 2_400, timed = false)
        track.open()
        assertTrue("The call came on at ${track.ms} ms", track.ms in 1_000..1_100)
    }

    @Test fun aTimestampThatNeverMovesIsTakenAsNone() {
        val track = Track(buffer = 2_400, standing = 1, moves = false)
        track.open()
        assertTrue("The call came on at ${track.ms} ms", track.ms in 1_000..1_100)
    }

    @Test fun anOutputThatStopsWithNoTimestampOpensNoCall() {
        val track = Track(buffer = 2_400, timed = false, takes = 2_400)
        assertThrows(PhoneError::class.java) { track.open() }
        assertEquals(5_000L, track.ms)
    }

    @Test fun aPhoneThatPlaysNothingOpensNoCallAfterFiveSeconds() {
        val track = Track(buffer = 2_400, takes = 0)
        assertThrows(PhoneError::class.java) { track.open() }
        assertEquals(5_000L, track.ms)
    }

    @Test fun aHangUpEndsTheWait() {
        val track = Track(buffer = 2_400, takes = 0)
        assertThrows(PhoneError::class.java) { track.open(over = { track.ms >= 300 }) }
        assertEquals(300L, track.ms)
    }

    @Test fun aHeadsetIsWaitedForUntilItJoins() {
        val track = Track(buffer = 2_400)
        track.awaitHeadset(joinsAt = 1_800)
        assertEquals(1_800L, track.ms)
    }

    @Test fun aHeadsetThatNeverJoinsLeavesTheCallOnThePhoneAfterFiveSeconds() {
        val track = Track(buffer = 2_400)
        track.awaitHeadset(joinsAt = Long.MAX_VALUE)
        assertEquals(5_000L, track.ms)
    }

    @Test fun aHangUpEndsTheWaitForAHeadset() {
        val track = Track(buffer = 2_400)
        assertThrows(PhoneError::class.java) { track.awaitHeadset(joinsAt = 1_800, over = { track.ms >= 300 }) }
        assertEquals(300L, track.ms)
    }

    private companion object {
        /** The call's 24 kHz, in frames a millisecond. */
        const val FRAMES_A_MS = 24
    }
}
