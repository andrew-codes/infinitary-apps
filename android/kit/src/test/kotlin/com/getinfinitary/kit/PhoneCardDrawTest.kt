package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneCardDrawTest {
    /** Home: a stopped card allows fallback presses without crediting a read. */
    @Test fun pressesAndReads() {
        for (supported in listOf(false, true)) for (drawn in listOf(false, true)) {
            val live = PhoneCardDraw.of(supported, drawn, stopped = false)
            val waiting = supported && !drawn
            assertEquals(!waiting, live.ready)
            assertEquals(!waiting, live.countsAsRead)
            assertEquals(supported && drawn, live == PhoneCardDraw.Drawn)
            val stopped = PhoneCardDraw.of(supported, drawn, stopped = true)
            assertEquals(true, stopped.ready)
            assertEquals(false, stopped.countsAsRead)
        }
    }
}
