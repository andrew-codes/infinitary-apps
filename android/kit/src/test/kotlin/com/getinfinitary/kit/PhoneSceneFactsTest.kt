package com.getinfinitary.kit

import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-10376's goal ports the iPhone's crew scene, which reads each computer's presence and plays the effects heard live
 * (`PhoneSceneFacts.swift`): a report, a steer that reached its crewmate, a crewmate's failed turn and a turn's tokens.
 * A replay while reconnecting plays none of them, as on the iPhone (INF-2773). The first mate's activity is unknown until
 * the computer says it, and the crew grouping follows the computer's look, as the iPhone's `ReadOnlySession` reads them.
 */
class PhoneSceneFactsTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() = EnglishWords.use()

    private fun TestScope.session(computer: StandInComputer) = session { computer }

    private fun TestScope.session(dial: () -> StandInComputer) = PhoneSession(
        mac = mac,
        dialer = { dial() },
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
    )

    @Test fun presenceAndLiveEffectsReachTheSceneButAReplayedEffectDoesNot() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        val heard = mutableListOf<PhoneSceneSignal>()
        backgroundScope.launch { session.sceneSignals.toList(heard) }
        session.start(); runCurrent()
        computer.welcome(seq = 1, catchUp = "replay", changes = listOf(PhoneContract.sceneObservations)); runCurrent()
        computer.answer(); runCurrent()
        // The replay's own push, read once the phone is in reach: its effect is not played.
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "task_report", "taskId" to "t-old"))
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:computers:presence", "payload" to listOf(
            mapOf("id" to "mac-1", "name" to "Studio", "inReach" to true),
            mapOf("id" to "mac-2", "name" to "Laptop", "inReach" to false),
            mapOf("name" to "No id"),
        ))
        computer.frame("t" to "push", "seq" to 3, "channel" to "inf:event", "payload" to mapOf("type" to "task_report", "taskId" to "t-1"))
        computer.frame("t" to "push", "seq" to 4, "channel" to "inf:event", "payload" to mapOf("type" to "task_event", "taskId" to "t-2", "reached" to true))
        computer.frame("t" to "push", "seq" to 5, "channel" to "inf:event", "payload" to mapOf("type" to "task_event", "taskId" to "t-2"))
        computer.frame("t" to "push", "seq" to 6, "channel" to "inf:event", "payload" to mapOf("type" to "turn_failed", "taskId" to "t-3", "crewmate" to true))
        computer.frame("t" to "push", "seq" to 7, "channel" to "inf:event", "payload" to mapOf(
            "type" to "turn_end", "taskId" to "t-4", "usage" to mapOf("input" to 1200, "output" to 300, "cacheRead" to 50, "cacheWrite" to 0),
        ))
        computer.frame("t" to "push", "seq" to 8, "channel" to "inf:event", "payload" to mapOf("type" to "turn_end", "taskId" to "t-5", "usage" to mapOf("input" to 0)))
        runCurrent()

        assertEquals(
            listOf(PhoneComputerPresence("mac-1", "Studio", true), PhoneComputerPresence("mac-2", "Laptop", false)),
            session.computers.value,
        )
        assertEquals(
            listOf(
                PhoneSceneSignal(PhoneSceneSignal.Kind.Report, "t-1", 0.0),
                PhoneSceneSignal(PhoneSceneSignal.Kind.Steer, "t-2", 0.0),
                PhoneSceneSignal(PhoneSceneSignal.Kind.Failed, "t-3", 0.0),
                PhoneSceneSignal(PhoneSceneSignal.Kind.Usage, "t-4", 1550.0),
            ),
            heard,
        )
    }

    @Test fun anEmoteHeardLiveReachesTheSceneButAReplayedOneDoesNot() = runTest {
        // The iPhone plays the desktop first mate's emotes on every shown character (PhoneModel.swift, onEmote).
        val computer = StandInComputer()
        val session = session(computer)
        val heard = mutableListOf<String>()
        backgroundScope.launch { session.emotes.toList(heard) }
        session.start(); runCurrent()
        computer.welcome(seq = 1, catchUp = "replay"); runCurrent()
        computer.answer(); runCurrent()
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "firstmate_emote", "emote" to "wave"))
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:event", "payload" to mapOf("type" to "firstmate_emote", "emote" to "cheer"))
        computer.frame("t" to "push", "seq" to 3, "channel" to "inf:event", "payload" to mapOf("type" to "firstmate_emote"))
        runCurrent()
        assertEquals(listOf("cheer"), heard)
    }

    @Test fun theFirstMatesActivityIsUnknownUntilTheComputerSaysIt() = runTest {
        // An older computer reads no busy state: only a numbered firstmate_state tells the phone, as on the iPhone.
        val older = StandInComputer()
        val session = session(older)
        session.start(); runCurrent()
        older.welcome(seq = 0, catchUp = "reload"); runCurrent()
        older.answer(); runCurrent()
        assertFalse(session.firstmateObserved.value)
        older.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "firstmate_state", "busy" to true))
        runCurrent()
        assertTrue(session.firstmateBusy.value)
        assertTrue(session.firstmateObserved.value)
        session.stop(); runCurrent()
        assertFalse(session.firstmateObserved.value)

        // A current computer answers the busy read as the phone comes in reach.
        val current = StandInComputer(mapOf(PhoneRequest.`conversationState`.raw to PhoneJson.obj("busy" to JsonPrimitive(false))))
        val again = session(current)
        again.start(); runCurrent()
        current.welcome(seq = 0, catchUp = "reload", changes = listOf(PhoneContract.sceneObservations)); runCurrent()
        assertFalse(again.firstmateObserved.value)
        current.answer(); runCurrent()
        assertFalse(again.firstmateBusy.value)
        assertTrue(again.firstmateObserved.value)
    }

    /**
     * INF-17523's goal: a phone that reconnects, having missed nothing too, shows whether the first mate is working, as
     * the iPhone app does. Whatever the first mate did while the phone was away or as it came back, the phone ends with
     * the computer's own state. Every case of a connection that dropped or was closed as the app left the screen, with
     * or without a further one cut before it answered; up to two starts or endings of a turn missed, beside another
     * push or not; and up to two more once it is back, the answer read before or after any of them and arriving at any
     * point among them.
     */
    @Test fun everyReconnectEndsWithTheComputersOwnStateOfTheFirstMate() {
        val answers = (0..2).flatMap { live -> (0..live).flatMap { read -> (0..live).map { arrives -> Triple(live, read, arrives) } } }
        for (first in listOf(true, false)) for (left in listOf(true, false)) for (cutAgain in listOf(true, false))
            for (missed in 0..2) for (other in listOf(true, false)) for ((live, read, arrives) in answers) runTest {
                val case = "working=$first at first, left the app=$left, cut again=$cutAgain, $missed changes missed beside another push=$other, " +
                    "$live more once back, the answer read after $read of them and arriving after $arrives"
                // Each change starts or ends a turn.
                fun working(changes: Int) = if (changes % 2 == 0) first else !first
                fun computer(changes: Int) = StandInComputer(mapOf(PhoneRequest.`conversationState`.raw to PhoneJson.obj("busy" to JsonPrimitive(working(changes)))))
                fun StandInComputer.back(seq: Int, catchUp: String) = welcome(seq, catchUp, changes = listOf(PhoneContract.sceneObservations))
                val before = computer(0)
                val cut = computer(0)
                val after = computer(missed + read)
                val dials = ArrayDeque(listOfNotNull(before, cut.takeIf { cutAgain }, after))
                val session = session { dials.removeFirst() }
                fun end(connection: StandInComputer) = if (left) { session.stop(); session.start() } else connection.cancel(1001)

                session.start(); runCurrent()
                before.back(0, "reload"); runCurrent()
                before.answer(); runCurrent()
                end(before); runCurrent()
                if (cutAgain) { cut.back(0, "replay"); runCurrent(); end(cut); runCurrent() }

                var seq = 0
                fun push(event: Map<String, Any>) = after.frame("t" to "push", "seq" to ++seq, "channel" to "inf:event", "payload" to event)
                fun change(number: Int) = push(mapOf("type" to "firstmate_state", "busy" to working(number)))
                after.back(missed + (if (other) 1 else 0), "replay")
                if (other) push(mapOf("type" to "task_report", "taskId" to "t-1"))
                for (number in 1..missed) change(number)
                runCurrent()
                for (number in 0..live) {
                    if (number > 0) { change(missed + number); runCurrent() }
                    if (number == arrives) { after.answer(); runCurrent() }
                }
                assertTrue("$case: the first mate's activity is unknown", session.firstmateObserved.value)
                assertEquals(case, working(missed + live), session.firstmateBusy.value)
            }
    }

    /** The approved plan's "cards and panels wear the look" on the phone: a computer sends looks only to a phone that lists them. */
    @Test fun theHelloSaysThePhoneReadsAnOwnThemesLook() = runTest {
        val computer = StandInComputer()
        session(computer).start(); runCurrent()
        val hello = computer.sent.first { it["t"].text == "hello" }
        assertTrue("The hello lists looks, or the computer sends the theme's colors alone", hello["changes"].list.any { it.text == "theme-looks" })
    }

    /**
     * INF-14053's plan: the phone hears the computer's own crew grouping, No grouping included, only so a phone that has
     * not chosen its own starts from it; the phone's own choice is never sent to the computer.
     */
    @Test fun theComputersCrewGroupingIsHeardFromItsLookAndNeverSet() = runTest {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`crewGrouping`.raw to PhoneJson.obj("grouping" to JsonPrimitive("project")),
        ))
        val session = session(computer)
        session.start(); runCurrent()
        val hello = computer.sent.first { it["t"].text == "hello" }
        assertTrue("The hello lists the grouping, or the computer leaves it out of the look", hello["changes"].list.any { it.text == PhoneContract.crewGrouping })
        assertTrue("The hello lists No grouping, or the computer sends none as by computer", hello["changes"].list.any { it.text == PhoneContract.crewGroupingNone })
        computer.welcome(seq = 0, catchUp = "reload", changes = listOf(PhoneContract.crewGrouping, PhoneContract.crewGroupingNone)); runCurrent()
        computer.answer(); runCurrent()
        // The grouping is read once the phone is in reach.
        computer.answer(); runCurrent()
        assertTrue(session.homeGroupsCrew.value)
        assertEquals("project", session.crewGrouping.value)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:shell:preferences", "payload" to mapOf("appearance" to mapOf("crewGrouping" to "none")))
        runCurrent()
        assertEquals("none", session.crewGrouping.value)
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:shell:preferences", "payload" to mapOf("appearance" to mapOf("crewGrouping" to "project")))
        runCurrent()
        assertEquals("project", session.crewGrouping.value)
        // A look without the grouping groups by computer, as the computer's own default.
        computer.frame("t" to "push", "seq" to 3, "channel" to "inf:shell:preferences", "payload" to mapOf("appearance" to mapOf("theme" to "dark")))
        runCurrent()
        assertEquals("computer", session.crewGrouping.value)
        assertTrue(computer.invokes.none { it["channel"].text == "inf:settings:crew-grouping:set" })
    }

    @Test fun aComputerThatDoesNotGroupTheCrewIsNeverAsked() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload"); runCurrent()
        computer.answer(); runCurrent()
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:shell:preferences", "payload" to mapOf("appearance" to mapOf("crewGrouping" to "project")))
        runCurrent()
        assertFalse(session.homeGroupsCrew.value)
        assertNull(session.crewGrouping.value)
        assertTrue(computer.invokes.none { it["channel"].text == PhoneRequest.`crewGrouping`.raw })
    }
}
