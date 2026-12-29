package com.getinfinitary.kit

import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-16976's approved plan, part 2: the Tasks tab's Your asks draws "part 1's rows from the same read", and "the project
 * filter, tag row and search narrow it as they narrow Tasks", search "also matching the words". These replay the Mac
 * board's own reading of one answer (`boardAsksOf`), which scripts/generate-phone-scene.ts records. The iPhone's
 * `PhoneAskListTests`, on the same recording.
 */
class PhoneAskListTest {
    @Before fun words() = EnglishWords.use()

    @Test fun yourAsksReadsAsTheMacsBoard() {
        val fixture = iosFixture("PhoneAskList.generated.json")
        val asks = PhoneTaskAsks.read(fixture["asks"]!!)
        val board = PhoneBoard.read(fixture["board"]!!)
        val readings = fixture["readings"].list
        assertEquals(11, readings.size)
        for (reading in readings) {
            val name = reading["name"].text
            val rows = reading["rows"].list
            val list = PhoneAskList(asks, board, reading["query"].text!!, reading["tag"].text, reading["project"].text,
                reading["open"].list.map { it.text!! }.toSet(), fixture["now"].numeric!!)
            assertEquals("$name: the asks that show, newest first", rows.map { it["id"].text }, list.rows.map { it.id })
            for ((row, want) in list.rows.zip(rows)) {
                val ask = "$name ${row.id}"
                assertEquals("$ask: its words", want["words"].text, row.words)
                assertEquals("$ask: its done count", listOf(want["done"].whole, want["total"].whole), listOf(row.done, row.total))
                fun line(line: PhoneAskList.TaskLine) = listOf(line.task.key, line.status.mark, PhoneTaskList.priority(line.task)?.raw, line.note, line.folded)
                val fold = row.fold?.let { listOf(listOf(it.count, it.open, it.keys)) }.orEmpty()
                val expected = want["lines"].list.map { line ->
                    if (line["fold"] != null) listOf(line["fold"].whole, line["open"].bool, line["keys"].text)
                    else listOf(line["key"].text, line["mark"].text, line["priority"].text, line["note"].text, line["folded"].bool)
                }
                assertEquals("$ask: its lines", expected, row.own.map(::line) + fold + row.folded.map(::line))
            }
        }
    }

    /**
     * Formal verification, bounded check. The rule, from the plan's words: "each task of an ask's own work shows once under
     * it - on a line of its own while it is open or merged but not yet in your app, else counted in the one done fold,
     * which lists it once when opened". Every ask of one to three tasks, each in one of eight states, with its fold closed
     * and open; the Mac's rows pass the same check (`boardAsks.test.ts`).
     */
    @Test fun eachTaskOfAnAskShowsOnceForEveryAskOfUpToThreeTasks() {
        /** A state's row on the recorded board, its release fact, and whether it keeps a line of its own. */
        data class State(val name: String, val key: String, val fact: Map<String, Any?>?, val own: Boolean)
        val states = listOf(
            State("backlog", "INF-3104", null, true), State("queued", "INF-3102", null, true), State("working", "INF-3106", null, true),
            State("finished", "INF-3103", null, false),
            State("merged-in-app", "INF-3108", mapOf("kind" to "build", "holds" to true, "version" to "1", "lacking" to emptyList<String>()), false),
            State("merged-not-in-app", "INF-3108", mapOf("kind" to "build", "holds" to false, "version" to "1", "lacking" to emptyList<String>()), true),
            State("merged-tag", "INF-3108", mapOf("kind" to "tag", "tag" to "v1"), false),
            State("merged-unread", "INF-3108", null, false),
        )
        val recorded = iosFixture("PhoneAskList.generated.json")["board"] as JsonObject
        val placed = (0 until 3).flatMap { place -> states.map { "${it.name}-$place" to it } }
        val tasks = placed.map { (id, state) ->
            JsonObject((recorded["tasks"].list.single { it["key"].text == state.key } as JsonObject) + ("id" to JsonPrimitive(id)))
        }
        val combos = mutableListOf<List<String>>()
        var last = listOf(emptyList<String>())
        for (place in 0 until 3) {
            last = last.flatMap { combo -> states.map { combo + "${it.name}-$place" } }
            combos += last
        }
        assertEquals(8 + 64 + 512, combos.size)
        val read = PhoneTaskAsks.read(StandInComputer.json(mapOf(
            "seq" to 1, "tasks" to emptyList<Any>(),
            "asks" to combos.map { mapOf("id" to it.joinToString(","), "at" to 1, "words" to "words", "taskIds" to it) },
            "releases" to placed.filter { it.second.fact != null }.associate { it.first to it.second.fact },
        )))
        val board = PhoneBoard.read(JsonObject(recorded + ("tasks" to JsonArray(tasks))))
        val owns = placed.associate { it.first to it.second.own }
        for (open in listOf(false, true)) {
            val rows = PhoneAskList(read, board, open = if (open) read.asks.map { it.id }.toSet() else emptySet()).rows
            assertEquals(read.asks.map { it.id }, rows.map { it.id })
            for ((row, combo) in rows.zip(combos)) {
                val (own, folded) = combo.sorted().partition { owns.getValue(it) }
                assertEquals("$combo: lines of their own", own, row.own.map { it.task.id }.sorted())
                assertEquals("$combo: the done line's count", folded.size.takeIf { it > 0 }, row.fold?.count)
                assertEquals("$combo: under the done line", if (open) folded else emptyList<String>(), row.folded.map { it.task.id }.sorted())
            }
        }
    }

    private fun TestScope.session(computer: StandInComputer) = PhoneSession(
        mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio"),
        dialer = { computer },
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
    )

    private fun asked(computer: StandInComputer) = computer.invokes.count { it["channel"].text == PhoneRequest.`asks`.raw }

    /** The plan: "drawn from the same home read"; a release fact moves with no board push, so the computer says so. */
    @Test fun yourAsksIsReadAgainWhenTheComputerSaysItMoved() = runTest {
        val computer = StandInComputer(mapOf(PhoneRequest.`asks`.raw to iosFixture("PhoneAskList.generated.json")["asks"]!!))
        val session = session(computer)
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload", changes = listOf(PhoneContract.taskAsksRead)); runCurrent()
        computer.answer(); runCurrent()
        assertTrue(session.asks.offered.value)
        backgroundScope.launch { session.asks.follow() }
        runCurrent(); computer.answer(); runCurrent()
        assertEquals(listOf("ask-gone", "ask-hours", "ask-map", "ask-rows", "ask-secrets"), session.asks.answer.value?.asks?.map { it.id }?.sorted())
        advanceTimeBy(10_000); runCurrent()
        assertEquals("Nothing moved, so nothing is asked again", 1, asked(computer))

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "task_asks")); runCurrent()
        advanceTimeBy(2_000); runCurrent()
        assertEquals("The computer said its answer changed", 2, asked(computer))
    }

    /** The plan: "A home without the read shows no switch", and is never asked for what it lacks. */
    @Test fun aComputerWithoutTheReadOffersNoSwitchAndIsNotAsked() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload"); runCurrent()
        computer.answer(); runCurrent()
        backgroundScope.launch { session.asks.follow() }
        advanceTimeBy(5_000); runCurrent()
        assertEquals(PhoneReach.InReach, session.reach.value)
        assertFalse(session.asks.offered.value)
        assertEquals(0, asked(computer))
    }
}
