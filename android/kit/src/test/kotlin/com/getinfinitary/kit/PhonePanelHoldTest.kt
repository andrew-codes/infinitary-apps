package com.getinfinitary.kit

import com.getinfinitary.kit.PhonePanelHold.Due
import com.getinfinitary.kit.PhonePanelStops.Sight
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The phone app "gets the phone hot really quickly" with no animation on screen: every update from the computer woke
 * every panel page nobody saw. A page out of sight is handed nothing then, and once it shows it has missed nothing
 * (docs/ios.md, "Panels"). The iPhone's `PhonePanelHoldTests` runs the same cases.
 */
class PhonePanelHoldTest {
    private enum class Event { Hide, Decide, Say, Fold, Show, Push, Reload, Lose, Reach, Turn }

    /** A panel's page and the computer it follows, each change there counted, driven as the panels model drives a page. */
    private class Phone(val acts: Boolean) {
        private val hold = PhonePanelHold()
        private var sight = Sight.InView
        private var said = false
        private var inReach = true
        private var computer = 0
        private var page = 0
        /** The computer came back in reach and no turn or change of sight has come since. */
        private var owed = false
        var wrong: String? = null
            private set

        private val hears get() = PhonePanelHold.hears(sight, said)
        private val takesTurns get() = PhonePanelHold.takesTurns(sight, acts)

        private fun catchUp() {
            owed = false
            when (val due = hold.take(hears, takesTurns, inReach)) {
                Due.Nothing -> Unit
                Due.Reread -> {
                    if (!inReach) wrong = "read again out of reach"
                    page = computer
                }
                is Due.Pushes -> due.list.forEach(::hear)
            }
        }

        private fun hear(push: PhonePanelPush) {
            val change = push.payload.jsonPrimitive.int
            if (change == page + 1) page += 1 else if (!owed) wrong = "heard change $change after $page"
        }

        /** Whether the event could happen; false leaves the phone as it was. */
        fun take(event: Event): Boolean {
            val before = page
            when (event) {
                Event.Hide, Event.Decide, Event.Fold, Event.Show -> {
                    val next = when (event) { Event.Hide -> Sight.Hidden; Event.Decide -> Sight.Deciding; Event.Fold -> Sight.Header; else -> Sight.InView }
                    if (next == sight || next == Sight.Deciding && !acts) return false
                    sight = next
                    catchUp()
                }
                Event.Say -> {
                    if (!acts || said || sight == Sight.Hidden) return false
                    said = true
                }
                Event.Push -> {
                    if (!inReach) return false
                    computer += 1
                    val push = PhonePanelPush("inf:tasks:delta", JsonPrimitive(computer))
                    if (hears) hear(push) else hold.miss(listOf(push), keep = takesTurns)
                }
                Event.Reload -> {
                    if (!inReach) return false
                    computer += 1
                    hold.missReload()
                    if (hears) catchUp()
                }
                Event.Lose, Event.Reach -> {
                    if (inReach == (event == Event.Reach)) return false
                    inReach = event == Event.Reach
                    owed = inReach
                }
                Event.Turn -> if (hears || PhonePanelHold.handsOver(if (acts) 4 else 1, keepsItselfOff = false, sight)) catchUp()
            }
            // Seen, or running for its own code to say whether it shows: every other page is one nobody sees.
            val live = sight == Sight.InView || sight == Sight.Deciding && !said
            if (live && inReach && !owed && page != computer) wrong = "shows $page of $computer changes"
            // A folded panel's header shows what its page says, so its page takes each turn, as one that acts takes a minute's.
            val waitedFor = acts || sight == Sight.Header
            if (waitedFor && event == Event.Turn && inReach && page != computer) wrong = "out of sight past its turn with $page of $computer changes"
            if (!live && !waitedFor && page != before) wrong = "woken out of sight"
            if (!live && event == Event.Push && page != before) wrong = "woken out of sight by an update"
            return true
        }
    }

    private fun walk(acts: Boolean) {
        var orders = 0
        fun go(past: List<Event>) {
            if (past.size == 7) return
            for (event in Event.entries) {
                // The rule's object cannot be copied, so each order starts a new one from the first event.
                val phone = Phone(acts)
                for (step in past) phone.take(step)
                if (!phone.take(event)) continue
                orders += 1
                phone.wrong?.let { throw AssertionError("${past + event}: $it") }
                go(past + event)
            }
        }
        go(emptyList())
        assertTrue("The walk stopped short, after $orders orders", orders > 20_000)
    }

    @Test fun aPanelThatShowsHasMissedNothingInAnyOrderOfUpToSevenEvents() = walk(acts = false)

    @Test fun aPanelThatActsOutOfSightHasMissedNothingInAnyOrderOfUpToSevenEvents() = walk(acts = true)

    /**
     * What a panel's page holds once it heard [pushes]: the board, which a change moves only from the change before it, the
     * newest of each other list, each event in order, and the store keys it was told of.
     */
    private fun held(pushes: List<PhonePanelPush>): List<Any> {
        var board = 0
        val newest = sortedMapOf<String, JsonElement>()
        val lines = mutableListOf<JsonElement>()
        val told = sortedSetOf<String>()
        for (push in pushes) when (push.channel) {
            "inf:tasks" -> board = push.payload.jsonPrimitive.int
            "inf:tasks:delta" -> { val change = push.payload.jsonPrimitive.int; board = if (change == board + 1) change else -1 }
            "inf:event" -> lines += push.payload
            "inf:plugins:db" -> told += push.payload.toString()
            else -> newest[push.channel] = push.payload
        }
        return listOf(board, newest, lines, told)
    }

    private fun store(owner: String, draft: Boolean = false) = PhonePanelPush(
        "inf:plugins:db",
        PhoneJson.obj("extensionId" to JsonPrimitive(owner), "key" to JsonPrimitive("now"), "draft" to if (draft) JsonPrimitive(true) else null),
    )

    /**
     * The captain's "it freezes the entire UI for a split second" (INF-20378): a panel out of sight is handed only what it
     * has a use for, and ends with what it would hold had it heard every update as it came.
     */
    @Test fun aPanelHandedWhatItMissedHoldsWhatEveryUpdateWouldHaveLeftInAnyOrderOfUpToSix() {
        var orders = 0
        fun go(past: List<PhonePanelPush>, computer: Int) {
            if (past.size == 6) return
            for (kind in 0 until 7) {
                val count = JsonPrimitive(past.size + 1)
                val board = if (kind < 2) computer + 1 else computer
                val push = when (kind) {
                    0 -> PhonePanelPush("inf:tasks", JsonPrimitive(board))
                    1 -> PhonePanelPush("inf:tasks:delta", JsonPrimitive(board))
                    2 -> PhonePanelPush("inf:cards", JsonArray(listOf(count)))
                    3 -> PhonePanelPush("inf:event", count)
                    4 -> PhonePanelPush("inf:shell:preferences", count)
                    5 -> store("tally")
                    else -> store("tally", draft = true)
                }
                val every = past + push
                val hold = PhonePanelHold()
                for (each in every) hold.miss(listOf(each), keep = true)
                val handed = (hold.take(hears = false, takesTurns = true, inReach = true) as Due.Pushes).list
                orders += 1
                assertEquals("${every.map { it.channel }}", held(every), held(handed))
                go(every, board)
            }
        }
        go(emptyList(), 0)
        assertEquals(137_256, orders)
    }

    private fun panel(id: String, reads: List<String>, sql: List<String>): PhonePanel {
        val names = { values: List<String> -> values.joinToString(",", "[", "]") { "\"$it\"" } }
        return PhonePanelList.decode(PhoneJson.parse("""{"extensions":[{"id":"$id","source":"personal","by":null,"title":"$id",
            "placement":{"x":"left","y":"top"},"order":0,"size":"content","present":true,"ownPresence":true,"moves":false,"running":false,
            "reads":${names(reads)},"sql":${names(sql)},"panel":null,"frame":{"version":"0123456789abcdef"},"cardViews":[],"cards":{},
            "header":[],"commands":[],"server":null,"error":null}]}""")).single()
    }

    /**
     * A minute of a working crew's updates, as many of each as the captain's computer sends (INF-20377), and how many of
     * each one panel out of sight is handed in its turn.
     */
    @Test fun onePanelsTurnHandsItOnlyWhatItsOwnReadsAndStoreHear() {
        fun turn(id: String, reads: List<String>, sql: List<String>, expected: Map<String, Int>) {
            val panel = panel(id, reads, sql)
            val hold = PhonePanelHold()
            fun send(push: PhonePanelPush) { if (panel.hears(push)) hold.miss(listOf(push), keep = true) }
            for (n in 0 until 70) {
                send(PhonePanelPush("inf:tasks:delta", JsonPrimitive(n)))
                if (n == 20) send(PhonePanelPush("inf:tasks", JsonPrimitive("whole board")))
                if (n < 30) send(PhonePanelPush("inf:event", JsonPrimitive(n)))
                if (n < 5) send(PhonePanelPush("inf:cards", JsonPrimitive("list ${n + 1}")))
                if (n < 6) send(PhonePanelPush("inf:computers:resources", JsonPrimitive(n)))
                if (n < 2) {
                    send(PhonePanelPush("inf:quota", JsonPrimitive(n)))
                    send(store(id)); send(store("another"))
                }
            }
            val handed = (hold.take(hears = false, takesTurns = true, inReach = true) as Due.Pushes).list
            assertEquals(id, expected, handed.groupingBy { it.channel }.eachCount())
            assertTrue(id, handed.filter { it.channel == "inf:cards" }.all { it.payload == JsonPrimitive("list 5") })
        }
        turn("automation", listOf("automation.list", "automation.kept"), emptyList(), mapOf("inf:event" to 30, "inf:plugins:db" to 1))
        turn("board", listOf("tasks.board"), emptyList(), mapOf("inf:cards" to 1, "inf:tasks" to 1, "inf:tasks:delta" to 49, "inf:plugins:db" to 1))
        turn("tally", emptyList(), listOf("tasks"), mapOf("inf:event" to 30, "inf:quota" to 1, "inf:plugins:db" to 1))
        turn("machines", listOf("computers.resources"), emptyList(), mapOf("inf:computers:resources" to 1, "inf:plugins:db" to 1))
        turn("notes", emptyList(), emptyList(), mapOf("inf:plugins:db" to 1))
    }

    /** A page is handed its pushes in the order they came, however long each takes to write, and none once it closed. */
    @Test fun aPageHearsItsPushesInOrderAndNothingOnceItClosed() = runBlocking {
        val heard = mutableListOf<String>()
        val handover = PhonePanelHandover(this) { heard += it }
        val long = JsonArray(List(20_000) { JsonPrimitive("sounding $it") })
        val done = CompletableDeferred<Unit>()
        handover.pushes(listOf(PhonePanelPush("inf:cards", long)))
        handover.then { heard += "read again" }
        handover.pushes(listOf(PhonePanelPush("inf:event", JsonPrimitive(1)), PhonePanelPush("inf:event", JsonPrimitive("a \"b\""))))
        handover.then { done.complete(Unit) }
        done.await()
        assertEquals(3, heard.size)
        assertEquals(JsonArray(listOf(PhoneJson.obj("channel" to JsonPrimitive("inf:cards"), "payload" to long))), PhoneJson.parse(heard[0]))
        assertEquals("read again", heard[1])
        assertEquals("""[{"channel":"inf:event","payload":1},{"channel":"inf:event","payload":"a \"b\""}]""", heard[2])

        heard.clear()
        val closed = CompletableDeferred<Unit>()
        handover.pushes(listOf(PhonePanelPush("inf:cards", long)))
        handover.clear()
        handover.pushes(listOf(PhonePanelPush("inf:event", JsonPrimitive(2))))
        handover.then { closed.complete(Unit) }
        closed.await()
        assertEquals(listOf("""[{"channel":"inf:event","payload":2}]"""), heard)
    }
}
