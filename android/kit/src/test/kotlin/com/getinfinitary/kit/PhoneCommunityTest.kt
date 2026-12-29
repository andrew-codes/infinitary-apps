package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * INF-17153's approved plan, "Community on the phone apps": "A phone that may only read, or is out of reach, sends no
 * add." The iPhone kit's `PhoneCommunityTests` holds the same.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneCommunityTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Test Mac mini")
    private val served = mapOf(
        PhoneRequest.`listings`.raw to StandInComputer.json(mapOf(
            "state" to "ready", "readAt" to 1_798_000_000_000, "listings" to emptyList<String>(), "added" to emptyList<String>(), "blocked" to emptyList<String>(),
        )),
        PhoneRequest.`star`.raw to StandInComputer.json(mapOf("starred" to false)),
        PhoneRequest.`listingAdd`.raw to StandInComputer.json(mapOf("state" to "asking", "cardId" to "card-standup-notes")),
    )

    private data class Case(val access: String, val inReach: Boolean, val sharesLists: Boolean, val opened: Boolean)

    private val cases = listOf("full", "read").flatMap { access ->
        listOf(true, false).flatMap { inReach ->
            listOf(true, false).flatMap { sharesLists -> listOf(true, false).map { Case(access, inReach, sharesLists, it) } }
        }
    }

    @Before fun words() = EnglishWords.use()

    private inner class Harness(val test: TestScope) {
        val computer = StandInComputer(served)
        private var dialed = false
        val session = PhoneSession(
            mac = mac,
            dialer = { if (dialed) throw PhoneSocketEnded(null) else { dialed = true; computer } },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )
        val community = PhoneCommunity(session.communityHome, script = null)

        fun reach(access: String, sharesLists: Boolean) {
            session.start()
            test.runCurrent()
            computer.welcome(0, "reload", access = access, changes = if (sharesLists) listOf(PhoneContract.communityLists) else emptyList())
            test.runCurrent()
            computer.answer()
            test.runCurrent()
            assertEquals(PhoneReach.InReach, session.reach.value)
        }

        /** Runs `work` while the computer answers whatever it is asked. */
        fun answering(work: suspend () -> Unit) {
            val job = test.backgroundScope.launch { work() }
            repeat(20) { if (job.isActive) { test.runCurrent(); computer.answer(); test.runCurrent() } }
            assertEquals("The work ended once the computer answered", false, job.isActive)
        }

        /** The computer stops answering and the patience passes: the session reads it out of reach. */
        fun lose() {
            computer.cancel(1001)
            test.advanceTimeBy(PhoneSession.PATIENCE_MS * 2 + 1)
            test.runCurrent()
            assertEquals(PhoneReach.Lost, session.reach.value)
        }

        val adds: List<String?>
            get() = computer.invokes.filter { it["channel"].text == PhoneRequest.`listingAdd`.raw }.map { (it["args"] as JsonArray).first().text }
    }

    /**
     * Formal verification, bounded check: each access the computer gives (full, read) × in reach or out of reach × a
     * computer that has the list or is too old for it × the list read before or not, 16 cases, on the real session. The
     * rule: a phone sends an add only in reach of a computer that has the list and lets it change things.
     */
    @Test fun aPhoneThatMayOnlyReadOrIsOutOfReachSendsNoAdd() {
        assertEquals(16, cases.size)
        val wrong = mutableListOf<String>()
        for (one in cases) runTest {
            val h = Harness(this)
            h.reach(one.access, one.sharesLists)
            if (one.opened) h.answering { h.community.read(fresh = true) }
            if (!one.inReach) h.lose()
            var card: String? = null
            h.answering { card = h.community.add("standup-notes") }
            val goes = one.access == "full" && one.inReach && one.sharesLists
            if (h.adds != (if (goes) listOf("standup-notes") else emptyList<String>())) wrong += "$one sent ${h.adds}"
            if (card != (if (goes) "card-standup-notes" else null)) wrong += "$one answered $card"
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
