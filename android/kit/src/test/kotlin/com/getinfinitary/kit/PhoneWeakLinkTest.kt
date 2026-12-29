package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Before
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URI
import java.security.PrivateKey
import java.security.cert.X509Certificate
import kotlin.math.abs

/**
 * The iPhone's `PhoneWeakLinkTests` on this kit (docs/ios.md, "Reaching the computer"): INF-2666's checks of a weak link,
 * INF-2669's large catch-up, INF-2832's long answer and stuck read and INF-6476's removal. They drive no screen and wait
 * out real links and silences, through the pinned transport and the relay of the disposable real-core home the Android
 * check's weak-link part starts (`scripts/android-journeys.ts`), which names it in `PHONE_TEST_HOME`; without one they skip.
 */
class PhoneWeakLinkTest {
    private val control: String? = System.getenv("PHONE_TEST_HOME")

    @Before fun ready() { assumeNotNull(control); EnglishWords.use() }

    private class Phone : PhoneIdentity {
        private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
        override val privateKey: PrivateKey = held.keyPair.private
        override val certificate: X509Certificate = held.certificate
    }

    private suspend fun home(command: String, vararg body: Pair<String, Any?>, method: String = "POST"): JsonElement = withContext(Dispatchers.IO) {
        val connection = URI("$control/$command").toURL().openConnection() as HttpURLConnection
        connection.requestMethod = method
        if (body.isNotEmpty()) {
            connection.doOutput = true
            connection.outputStream.use { it.write(PhoneJson.write(StandInComputer.json(mapOf(*body))).toByteArray()) }
        }
        val status = connection.responseCode
        val answer = (if (status == 200) connection.inputStream else connection.errorStream)?.use { it.readBytes().decodeToString() }.orEmpty()
        assertEquals("$command: $answer", 200, status)
        PhoneJson.parse(answer)
    }

    /** The relay's connections so far, as the bytes each carried down to the phone and up from it, and how many it refused. */
    private class Readings(val down: List<Int>, val up: List<Int>, val refused: Int)

    private suspend fun readings(): Readings = home("relay-readings", method = "GET").let { read ->
        Readings(read["dials"].list.map { it["down"].whole!! }, read["dials"].list.map { it["up"].whole!! }, read["refused"].whole!!)
    }

    /** How many of the first reads - the cards, the feed and the task board - the home has answered so far. */
    private suspend fun answered(): List<Int> = home("routing-state", method = "GET")["readings"].let { read ->
        listOf("cards", "feed", "boards").map { read[it].whole!! }
    }

    private suspend fun shape(bytesPerSec: Int, delayMs: Int) { home("relay-shape", "bytesPerSec" to bytesPerSec, "delayMs" to delayMs) }

    /** The check's scope: the sessions it made, which stop however it ends, all on the one thread a session asks for. */
    private inner class Check(val scope: CoroutineScope) {
        val sessions = mutableListOf<PhoneSession>()
        private val phone = Phone()

        fun session(mac: JoinedMac) = PhoneSession(mac, PinnedDialer({ mac.pin }, phone), scope).also { sessions += it }

        /** A phone joined to a fresh home whose welcome names no address of its own, so every dial goes through the relay. */
        suspend fun joined(): PhoneSession {
            home("remove")
            home("routing-reset")
            home("routing-legacy")
            val through = home("relay-thaw")["address"].text!!
            val link = JoinLink.parse(home("link")["link"].text!!)
            val transport = PinnedTransport(link.pin, phone, PinnedTransport.Purpose.Pairing)
            val mac = try { transport.pair(link, "Weak link test phone") } finally { transport.close() }
            return session(mac.copy(addresses = listOf(through)))
        }
    }

    private fun check(block: suspend Check.() -> Unit) = runBlocking {
        val job = Job(coroutineContext[Job])
        val check = Check(CoroutineScope(coroutineContext + job))
        try { check.block() } finally {
            // A session left running dials again under the same key into the next check's count, and the heavy cards, a held
            // read and a shaped path would reach the next check too.
            check.sessions.forEach(PhoneSession::stop)
            job.cancel()
            for (undo in listOf("release-card-action", "relay-thaw", "away-cleanup", "remove")) home(undo)
        }
    }

    /** Every change of the words, the connection and the taps a return makes, polled as a screen would see them. */
    private class Watch(scope: CoroutineScope, private val session: PhoneSession) {
        data class Seen(val at: Double, val reach: PhoneReach, val contact: PhoneReach)
        val seen = mutableListOf<Seen>()
        var returns = 0; private set
        private val started = System.nanoTime()
        val now: Double get() = (System.nanoTime() - started) / 1e9

        init {
            scope.launch { session.taps.collect { returns += 1 } }
            scope.launch {
                while (isActive) {
                    val last = seen.lastOrNull()
                    if (last?.reach != session.reach.value || last.contact != session.contact) seen += Seen(now, session.reach.value, session.contact)
                    delay(10)
                }
            }
        }

        fun said(words: PhoneReach, since: Double = 0.0): Int =
            seen.withIndex().count { (index, each) -> each.at >= since && each.reach == words && seen.getOrNull(index - 1)?.reach != words }

        suspend fun until(seconds: Double, what: String, condition: suspend () -> Boolean) {
            val deadline = now + seconds
            while (!condition()) {
                if (now > deadline) throw AssertionError("Not within $seconds s: $what; saw $seen, last cut ${session.lastCut}")
                delay(20)
            }
        }

        suspend fun inReach(within: Double) = until(within, "in reach") { session.contact == PhoneReach.InReach }

        /** When, on this watch's clock, the phone last heard the computer. */
        val quietSince: Double get() = now - (System.currentTimeMillis() - session.heardAt.value!!) / 1000.0

        suspend fun hold(seconds: Double) = delay((seconds * 1000).toLong())
    }

    /** Waits for the phone to be in reach on the relay's `dials`th connection: a redial can take milliseconds. */
    private suspend fun Watch.inReach(session: PhoneSession, dials: Int, within: Double) = until(within, "in reach on connection $dials") {
        readings().down.size >= dials && session.contact == PhoneReach.InReach
    }

    private fun assertNear(words: String, expected: Double, actual: Double, within: Double) =
        assertTrue("$words: $actual s, not $expected ± $within s", abs(actual - expected) <= within)

    /** INF-2666: a link that carries the whole catch-up in about 40 s, at least 1 KB/s with 300 ms delay, stays in reach. */
    @Test fun aSlowLinkReachesInReachAndStays() = check {
        val measuring = joined()
        val sizing = Watch(scope, measuring)
        measuring.start()
        sizing.inReach(within = 30.0)
        sizing.until(30.0, "the first board") { measuring.taskBoard.value != null }
        val size = readings().down.first()
        measuring.stop()
        home("relay-thaw")
        // A session with nothing read yet, so its catch-up is the whole record again.
        val session = session(measuring.mac.value)
        shape(bytesPerSec = maxOf(1_000, size / 40), delayMs = 300)
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 60.0)
        watch.hold(30.0)
        assertEquals(PhoneReach.InReach, session.contact)
        assertEquals("Out of reach never shows while the slow path stays up", 0, watch.said(PhoneReach.Lost, since = 0.1))
        assertEquals("One dial carried the whole catch-up of $size bytes", 1, readings().down.size)
    }

    /**
     * INF-2669: a catch-up that outlasts two of the computer's own pings arrives on one connection, as the computer writes
     * in pieces a phone still receiving answers. The home sends the lighter of a replay and a re-read, so the link is
     * sized to carry that one in about 85 s.
     */
    @Test fun aLargeCatchUpOnASlowLinkArrivesOnOneConnection() = check {
        val session = joined()
        val first = Watch(scope, session)
        session.start()
        first.inReach(within = 30.0)
        // Once the board is read too, every first read has answered, so the phone can take a replay at the next welcome.
        first.until(30.0, "the first board") { session.taskBoard.value != null }
        session.stop()
        val away = home("heavy-away")
        val cards = away["cards"].list.map { it.text!! }
        assertTrue(cards.isNotEmpty())
        shape(bytesPerSec = maxOf(1_000, minOf(away["replayBytes"].whole!!, away["reloadBytes"].whole!!) / 85), delayMs = 300)
        val before = readings().down.size
        session.start()
        val watch = Watch(scope, session)
        watch.until(180.0, "the cards from while away, in reach") {
            session.contact == PhoneReach.InReach && session.cards.value.map { it.id }.containsAll(cards)
        }
        val took = watch.now
        val dials = readings().down
        assertEquals("One connection carried the whole catch-up", before + 1, dials.size)
        assertTrue("The catch-up outlasted two of the computer's pings: ${dials.last()} bytes in $took s", took > 60)
        assertEquals("Out of reach never shows while the catch-up arrives", 0, watch.said(PhoneReach.Lost))
    }

    /** INF-2832: one answer longer than the phone's wait for a message arrives in parts, each heard, and nothing cuts it. */
    @Test fun aLongAnswerOnASlowLinkArrivesOnOneConnection() = check {
        val session = joined()
        val heavy = home("heavy-card")
        val card = heavy["card"].text!!
        val list = heavy["listBytes"].whole!!
        val rate = maxOf(1_000, list / 60)
        shape(bytesPerSec = rate, delayMs = 300)
        val before = readings().down.size
        session.start()
        val watch = Watch(scope, session)
        watch.until(heavy["reloadBytes"].whole!! / rate * 2 + 60.0, "the long card list, in reach") {
            session.contact == PhoneReach.InReach && session.cards.value.any { it.id == card }
        }
        val took = watch.now
        assertEquals("One connection carried the whole reload", before + 1, readings().down.size)
        assertTrue("The card list outlasted the phone's wait for one message: $list bytes in $took s", took > 50)
        assertNull("Nothing cut the connection", session.lastCut)
        assertEquals("Out of reach never shows while the card list arrives", 0, watch.said(PhoneReach.Lost))
    }

    /** A call's side of the computer that answers its start at once; its speech goes over the session's own connection. */
    private class Line(private val session: PhoneSession) : PhoneCallLink {
        var sent = 0
        override suspend fun liveVoiceState() = "ready"
        override suspend fun startCall(card: String?) = PhoneCallStarted(true, "weak-link-call", null)
        override suspend fun sendSpeech(callId: String, pcm: ByteArray): Double? { sent += 1; return session.callLink.sendSpeech(callId, pcm) }
        override suspend fun showOnCall(callId: String, card: String?) {}
        override suspend fun tellOutput(callId: String, output: PhoneCallOutput) {}
        override suspend fun answerMove(callId: String, moveId: String, moved: PhoneVoiceMoved) {}
        override suspend fun endCall(callId: String) {}
    }

    private class Microphone : PhoneCallAudio {
        var hear: ((FloatArray) -> Unit)? = null
        override suspend fun allowed() = true
        override suspend fun start(hear: (FloatArray) -> Unit, lost: () -> Unit, played: (PhoneCallOutput) -> Unit) { this.hear = hear }
        override fun play(pcm: ByteArray, reply: String?) {}
        override fun played(reply: String): PhoneCallPlayed? = null
        override fun cut() {}
        override fun stop() { hear = null }
        override val speaking = false
        override val level = 0.0
    }

    /**
     * INF-17322: two traced phone calls lost 3.2 s and 1.3 s of the captain's words, each after exactly the 20 pieces of
     * speech a phone then sent unanswered. The computer ends a frame it began before anything else, so its answers to speech
     * wait behind a long card list, while the speech itself arrives. The list of a megabyte takes about 8 s here.
     */
    @Test fun wordsSaidOnACallWhileALongCardListArrivesAreSent() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        watch.until(30.0, "the first reads answered") { !session.awaitsAnswer }
        val line = Line(session); val microphone = Microphone()
        val call = PhoneCall(scope, line, System::currentTimeMillis)
        call.audio = microphone
        call.start(null)
        watch.until(5.0, "the call is on") { microphone.hear != null }
        shape(bytesPerSec = 125_000, delayMs = 50)
        val up = readings().up.last()
        val archive = home("heavy-archive")["card"].text!!
        try {
            val pieces = 60
            val spoken = FloatArray(PhoneContract.callAudioInRate / 10) { 0.2f }
            repeat(pieces) { microphone.hear?.invoke(spoken); watch.hold(0.1) }
            assertTrue("The card list had arrived, so nothing kept the answers waiting", session.cards.value.none { it.id == archive })
            assertEquals("Words said while the card list arrived never left the phone", pieces, line.sent)
            watch.hold(1.0)
            // Each sample is two bytes, and base64 makes four characters of three.
            assertTrue("Words sent never reached the computer", readings().up.last() - up > pieces * spoken.size * 2 * 4 / 3)
        } finally {
            call.hangUp()
            home("away-cleanup")
        }
    }

    /** INF-2832: a computer that answers the phone's pings but never a read, and sends nothing else, is stuck and is cut. */
    @Test fun aReadNeverAnsweredIsStillCut() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        home("hold-card-action", "channel" to PhoneCardRequest.`past`.raw)
        val asked = watch.now
        scope.launch { runCatching { session.read(PhoneCardRequest.`past`.raw, listOf(JsonPrimitive("no-such-held-card"))) } }
        home("card-action-held")
        var heardBeforeCut = 0L
        watch.until(60.0, "the stuck read's connection was cut") {
            if (session.lastCut == null) heardBeforeCut = session.heardAt.value!!
            session.lastCut != null
        }
        val cut = watch.now
        val quiet = (System.currentTimeMillis() - heardBeforeCut) / 1000.0
        home("release-card-action")
        val wait = PhoneSession.ANSWER_WAIT_MS / 1000.0
        assertEquals("The stuck read, not a failed link, cut the connection", PhoneSession.Cut.Quiet, session.lastCut)
        assertTrue("Not before the read's wait: ${cut - asked} s", cut - asked >= wait)
        assertTrue("Soon after it: ${cut - asked} s", cut - asked < wait + 10)
        assertTrue("The computer answered the phone's pings until the cut: quiet for $quiet s", quiet < PinnedTransport.PING_EVERY_MS / 1000.0 + 5)
        watch.inReach(within = 15.0)
    }

    /** INF-2666: a drop on a 4 KB/s link comes back on one redial that replays and reads nothing again. */
    @Test fun aDropOnAWeakLinkComesBackFromTheReplay() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        // The home goes on sending what its seeding started after the phone is in reach; drop once it has gone quiet.
        var first = -1
        for (look in 0 until 40) {
            val down = readings().down.first()
            if (down == first) break
            first = down
            watch.hold(1.0)
        }
        val firstReads = answered()
        shape(bytesPerSec = 4_000, delayMs = 300)
        val dropped = watch.now
        home("relay-drop")
        watch.inReach(session, dials = 2, within = 30.0)
        watch.hold(10.0)
        val dials = readings().down
        assertEquals("One redial", 2, dials.size)
        assertEquals("The replaying welcome read nothing again", firstReads, answered())
        assertTrue("The replay was lighter: ${dials.last()} bytes after $first", dials.last() < first)
        assertTrue("Reaching shows at most once", watch.said(PhoneReach.Reaching, since = dropped) <= 1)
        assertEquals(0, watch.said(PhoneReach.Lost, since = dropped))
        assertEquals(PhoneReach.InReach, session.contact)
    }

    /** INF-2666: a 3 s stall with a change of network during it, which is `start` on the running session, says nothing. */
    @Test fun aStallWithANetworkChangeKeepsTheConnection() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        val since = watch.now
        home("relay-stall", "ms" to 3_000)
        watch.hold(0.1)
        session.start()
        // Past the reopen's whole window, so a check the stall misled would have acted by now.
        watch.hold((PinnedTransport.PING_EVERY_MS + PhoneSession.REOPEN_ANSWER_MS) / 1000.0 + 2)
        assertEquals("The kept connection stayed", 1, readings().down.size)
        assertNull(session.lastCut)
        assertTrue("The line says nothing: ${watch.seen}", watch.seen.filter { it.at >= since }.all { it.reach == PhoneReach.InReach })
        assertEquals(0, watch.returns)
    }

    /**
     * A reopen's check keeps a connection that goes on receiving, but an answer already on its way at the reopen says
     * nothing about the path after it: the dead path is replaced through the address found on this network, once the check
     * runs out rather than at the silence cut, and In reach shows with the route it reached.
     */
    @Test fun anAnswerAlreadyOnItsWayDoesNotKeepADeadPath() = check {
        val session = joined()
        val direct = home("relay-thaw")["at"].text!!
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        val routes = mutableListOf<String?>()
        scope.launch { session.reachCount.drop(1).collect { routes += session.reachedAddress.value } }
        session.found(listOf(direct))
        // Two seconds each way: the read arrives after two and its answer is on the way down for the next two, so a freeze
        // at three leaves a second on either side for a busy computer's late timer.
        shape(bytesPerSec = 0, delayMs = 2_000)
        scope.launch { runCatching { session.read(PhoneCardRequest.`past`.raw, listOf(JsonPrimitive("no-such-weak-link-card"))) } }
        watch.hold(3.0)
        home("relay-freeze")
        val frozen = System.currentTimeMillis()
        session.start()
        watch.until(30.0, "the reopen's check replaced the frozen connection") { session.lastCut != null }
        assertTrue("The answer on its way arrived after the reopen", session.heardAt.value!! > frozen)
        assertEquals("The reopen's check, not the silence, cut the frozen connection", PhoneSession.Cut.Unanswered, session.lastCut)
        watch.inReach(within = 15.0)
        assertEquals(direct, session.reachedAddress.value)
        watch.until(1.0, "the route read beside In reach") { routes.isNotEmpty() }
        assertEquals("In reach shows with the route it reached, never the frozen one", setOf(direct), routes.toSet())
    }

    /** INF-2666: a 50 s outage dials seldom, is named after the captain's 20 s, and its return taps once. */
    @Test fun anOutageDialsSeldomAndFindsTheReturn() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        val before = readings()
        home("relay-offline")
        val gone = watch.now
        val quiet = watch.quietSince
        watch.hold(50.0)
        val during = readings()
        val tries = during.down.size - before.down.size + during.refused - before.refused
        assertTrue("At most 6 dials in 50 s: $tries", tries <= 6)
        val named = watch.seen.firstOrNull { it.at > gone && it.reach == PhoneReach.Lost }
        assertNotNull("Out of reach was named", named)
        assertNear("Named once the computer was quiet for the captain's 20 s", 20.0, named!!.at - quiet, within = 1.5)
        home("relay-online")
        watch.inReach(within = 15.0)
        watch.hold(0.5)
        assertEquals("One tap, for a return after Out of reach", 1, watch.returns)
    }

    /** INF-2666: a drop that redials in milliseconds says and taps nothing. */
    @Test fun anInstantRedialSaysAndTapsNothing() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        val dropped = watch.now
        home("relay-drop")
        watch.inReach(session, dials = 2, within = 10.0)
        watch.hold(2.0)
        assertEquals(2, readings().down.size)
        assertTrue("The line says nothing: ${watch.seen}", watch.seen.filter { it.at >= dropped }.all { it.reach == PhoneReach.InReach })
        assertEquals("Nothing taps", 0, watch.returns)
    }

    /**
     * A 32 s silence is cut after the captain's 20 s, named and redialed. That 20 s is for a connection with nothing out,
     * so the silence starts once the phone has waited on nothing for a whole second.
     */
    @Test fun aLongSilenceIsStillCutAndRedialed() = check {
        val session = joined()
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        var since = watch.now
        watch.until(30.0, "nothing out for a second") {
            if (session.awaitsAnswer) since = watch.now
            watch.now - since >= 1
        }
        home("relay-stall", "ms" to 32_000)
        val stalled = watch.now
        val quiet = watch.quietSince
        watch.until(60.0, "in reach again after the silence") {
            session.contact == PhoneReach.InReach && watch.seen.any { it.at > stalled && it.contact != PhoneReach.InReach }
        }
        assertEquals("Silence cut the connection", PhoneSession.Cut.Quiet, session.lastCut)
        val left = watch.seen.first { it.at > stalled && it.contact != PhoneReach.InReach }
        assertNear("Cut once the computer was quiet for the captain's 20 s", 20.0, left.at - quiet, within = 1.5)
        val named = watch.seen.firstOrNull { it.at > stalled && it.reach != PhoneReach.InReach }
        assertNotNull("The line named it", named)
        assertTrue("within half a minute", named!!.at - stalled < 30)
        assertTrue("Redialed", readings().down.size >= 2)
    }

    /** INF-6476: a removal right behind a frame the phone answers with a read is heard on that one connection. */
    @Test fun aRemovalRightBehindAFrameThePhoneAnswersIsHeard() = check {
        val session = joined()
        var removed = false
        session.onRemoved = { removed = true }
        val watch = Watch(scope, session)
        session.start()
        watch.inReach(within = 30.0)
        home("remove", "feedFirst" to true)
        watch.until(10.0, "removed") { session.contact == PhoneReach.Removed }
        assertTrue(removed)
        assertEquals("Heard on its one connection, with no dial after it", 1, readings().down.size)
    }
}
