package com.getinfinitary.kit

import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * Outside request #660 (the captain's answer: plain http opens to names on the Private sites list): the phone reads the
 * list once the computer is in reach, follows its push, and reads it again on a reload, so a card's body and thread
 * link what the computer links. The iPhone's PhonePrivateSitesSessionTests reads the same.
 */
class PhonePrivateSitesTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")
    private val channel = PhoneRequest.`privateSites`.raw

    @Before fun words() = EnglishWords.use()

    private fun sites(vararg names: String) =
        PhoneJson.obj("available" to JsonPrimitive(true), "sites" to JsonArray(names.map(::JsonPrimitive)))

    private fun reads(computer: StandInComputer) = computer.invokes.count { it["channel"].text == channel }

    @Test fun aReachReadsTheListItsPushReplacesItAndAReloadReadsItAgain() = runTest {
        val first = StandInComputer(mapOf(channel to sites("macbook")))
        val second = StandInComputer(mapOf(channel to sites("studio")))
        val dials = mutableListOf<PhoneSocket>(first, second)
        val session = PhoneSession(
            mac = mac,
            dialer = { dials.removeFirstOrNull() ?: throw PhoneSocketEnded(null) },
            scope = backgroundScope,
            appVersion = "1.0.0",
            now = { testScheduler.currentTime },
            wall = { testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(testScheduler),
        )
        assertEquals(emptyList<String>(), session.privateSites.value)
        session.start(); runCurrent()
        first.welcome(seq = 0, catchUp = "reload"); runCurrent()
        repeat(3) { first.answer(); runCurrent() }
        assertEquals(listOf("macbook"), session.privateSites.value)
        assertEquals(1, reads(first))

        // The captain adds a suffix in Settings on a computer: the home pushes the whole list.
        first.frame("t" to "push", "seq" to 1, "channel" to "inf:browser:private-sites",
            "payload" to mapOf("available" to true, "sites" to listOf("macbook", ".tail1234.ts.net")))
        runCurrent()
        assertEquals(listOf("macbook", ".tail1234.ts.net"), session.privateSites.value)
        assertEquals(1, reads(first))

        // The computer goes away and comes back with a reload, which reads the list again.
        first.cancel(1001)
        advanceTimeBy(PhoneSession.PATIENCE_MS + 1); runCurrent()
        second.welcome(seq = 0, catchUp = "reload"); runCurrent()
        repeat(3) { second.answer(); runCurrent() }
        assertEquals(listOf("studio"), session.privateSites.value)
        assertEquals(1, reads(second))
    }
}
