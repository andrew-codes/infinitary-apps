package com.getinfinitary.app

import android.app.Application
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSwipeToDecide
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17652's approved plan, from the captain's "when something new arrives in the background ... the UI thread needs to
 * stay focused on user interactions": what arrives draws the workspace and a card's page again only when it changes what
 * they show (docs/android/ui-thread.md). It counts draws on the iPhone kit's own Home fixture and
 * its recorded board, and never reads a clock.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneArrivalDrawsTest : PhoneScreenFixture() {
    private val drawn = mutableListOf<String>()
    private val home = StandInComputer.home.list
    private val shown = home.first()["id"].text!!
    private val board = StandInComputer.recorded("PhoneProjectFocus.generated.json")["board"] as JsonObject
    private val served = mutableMapOf<String, JsonElement>(PhoneRequest.`board`.raw to board)
    private var seq = 0

    private fun joined(swipe: Boolean): Pair<StandInComputer, PhoneSession> {
        val computer = StandInComputer(served)
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(swipe, saved)
        // `settle` moves only the main looper, so a message decoded on another thread could land after it and be counted.
        val session = inReach(computer, appearance = PhoneAppearance(saved), decoding = Dispatchers.Main, drawn = { drawn += it })
        until { session.taskBoard.value != null }
        // The shown card reads its thread once it shows, and that answer draws it, so it lands before anything is counted.
        settle()
        computer.answer(JsonArray(home))
        settle()
        return computer to session
    }

    /** Moves the clock until 40 frames pass with nothing drawn, so what draws next draws for what arrives next. */
    private fun settle() {
        repeat(25) {
            compose.waitForIdle()
            val before = drawn.size
            frames(40) { false }
            compose.waitForIdle()
            if (drawn.size == before) return
        }
        error("The screen never came to rest: $drawn")
    }

    /** What draws again, by name, as `arrives` lands in the session, once the screen is still. */
    private fun draws(arrives: () -> Unit, landed: () -> Boolean): Set<String> {
        drawn.clear()
        arrives()
        until(landed)
        settle()
        return drawn.toSet()
    }

    private fun push(computer: StandInComputer, channel: String, payload: JsonElement) =
        computer.frame("t" to "push", "seq" to ++seq, "channel" to channel, "payload" to payload)

    private fun card(from: JsonElement, vararg changes: Pair<String, JsonElement>) = JsonObject((from as JsonObject) + changes)

    private fun thread(card: String, vararg lines: String) = PhoneJson.obj(
        "cardId" to JsonPrimitive(card),
        "messages" to JsonArray(lines.map { PhoneJson.obj("who" to JsonPrimitive("crewmate"), "text" to JsonPrimitive(it), "at" to JsonPrimitive(1_793_984_400_000L)) }),
    )

    private fun arrivals(swipe: Boolean) {
        val (computer, session) = joined(swipe)
        // A task no card on Home is about moves, as at every turn the crew takes.
        val moved = JsonObject(board + mapOf(
            "seq" to JsonPrimitive(90_001),
            "tasks" to JsonArray(board["tasks"].list.mapIndexed { index, task ->
                if (index == 0) JsonObject((task as JsonObject) + ("title" to JsonPrimitive("Chart the outer reef"))) else task
            }),
        ))
        assertEquals("a task update", emptySet<String>(), draws({ push(computer, "inf:tasks", moved) }) { session.taskBoard.value?.seq == 90_001 })
        served[PhoneContract.feed] = JsonArray(listOf(PhoneJson.obj(
            "kind" to JsonPrimitive("task_report"), "at" to JsonPrimitive(1_793_984_400_000L), "taskKey" to JsonPrimitive("INF-1"),
            "text" to JsonPrimitive("Compared the pier's tide table."),
        )))
        val line = PhoneJson.obj("type" to JsonPrimitive("task_event"), "taskId" to JsonPrimitive("t-1"), "feed" to JsonPrimitive(true))
        assertEquals("an activity line", emptySet<String>(), draws({ push(computer, "inf:event", line) }) {
            computer.answer(JsonArray(home))
            session.feed.value == served[PhoneContract.feed]
        })
        val elsewhere = thread("c-elsewhere", "Read the harbour log.")
        assertEquals("a message on another card", emptySet<String>(), draws({ push(computer, "inf:cards:thread", elsewhere) }) { "c-elsewhere" in session.threads.value })

        // A new card draws the workspace, whose count it changes, and its own page at most, never the page on screen.
        val extra = card(home[1], "id" to JsonPrimitive("c-new"), "title" to JsonPrimitive("The new buoy is in"))
        val arrived = draws({ push(computer, "inf:cards", JsonArray(home + extra)) }) { session.cards.value.any { it.id == "c-new" } }
        assertTrue("the count of cards draws again", "workspace" in arrived)
        assertTrue("the card on screen drew again for another card: $arrived", shown !in arrived)

        // The other side of the rule: what the page shows, changed, draws it.
        val mine = thread(shown, "The chart is redrawn.")
        assertTrue("a message on the card on screen", shown in draws({ push(computer, "inf:cards:thread", mine) }) { session.threads.value[shown] == mine })
        val changed = card(home.first(), "title" to JsonPrimitive("Chart the northern entrance again"))
        assertTrue("the card on screen, changed", shown in draws({ push(computer, "inf:cards", JsonArray(listOf(changed) + home.drop(1) + extra)) }) {
            session.cards.value.first().title == "Chart the northern entrance again"
        })
    }

    @Test fun anArrivalDrawsOnlyWhatItChangesInTheRow() = arrivals(swipe = false)
    @Test fun anArrivalDrawsOnlyWhatItChangesInTheDeck() = arrivals(swipe = true)
}
