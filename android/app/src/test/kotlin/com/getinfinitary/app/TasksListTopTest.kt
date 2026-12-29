package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-11841: a Tasks list resting at its top stays there when rows arrive above what it shows, as the iPhone's list does,
 * so new work lands in view. An emulator run saw the list jump to its end instead once 20 Working tasks and a family
 * arrived above folded Backlog and Done. A list the person scrolled away from its top keeps the rows it showed. The
 * window is the emulator journeys' phone.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w320dp-h640dp-xhdpi")
class TasksListTopTest : PhoneScreenFixture() {
    private val several by lazy {
        StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list.single { it["name"].text == "several projects" }
    }
    private val board get() = several["board"]!!
    private var seq = 0

    private fun withTasks(tasks: List<JsonElement>): JsonElement = JsonObject(board.jsonObject + ("tasks" to JsonArray(tasks)))

    /** Copies of one of the board's running tasks, which list in Working. */
    private fun arrived(count: Int, from: Int = 0): List<JsonElement> {
        val running = board["tasks"].list.first { it["activity"].text == "running" && it["parentId"].text == null && it["waitingCardId"].text == null }
        return (from until from + count).map { n ->
            JsonObject(running.jsonObject + mapOf("id" to JsonPrimitive("t-arrived-$n"), "key" to JsonPrimitive("INF-9${"%03d".format(n)}"),
                "title" to JsonPrimitive("Arrived task $n"), "children" to JsonObject(mapOf("total" to JsonPrimitive(0), "closed" to JsonPrimitive(0)))))
        }
    }

    private fun push(computer: StandInComputer, next: JsonElement) {
        seq += 1
        computer.frame("t" to "push", "seq" to seq, "channel" to "inf:tasks", "payload" to next)
    }

    /** The test tag of the first item the list draws, which sits at its top. */
    private fun firstShown(): String? = compose.onNodeWithTag("tasks-list").fetchSemanticsNode().children
        .firstNotNullOfOrNull { it.config.getOrNull(SemanticsProperties.TestTag) ?: it.children.firstNotNullOfOrNull { child -> child.config.getOrNull(SemanticsProperties.TestTag) } }

    @Test fun rowsArrivingAboveAListAtItsTopShowAtItsTop() {
        val closed = several["sections"].list.filter { it["section"].text == "backlog" || it["section"].text == "landed" }
            .flatMap { section -> section["rows"].list.map { it["key"].text } }.toSet()
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to withTasks(board["tasks"].list.filter { it["key"].text in closed })))
        val session = inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        assertEquals("group-backlog", firstShown())

        push(computer, withTasks(board["tasks"].list + arrived(20)))
        until { session.taskBoard.value?.tasks?.any { it.id == "t-arrived-19" } == true }
        compose.waitForIdle()
        picture("tasks-rows-arrive-above-top")
        val top = "group-${several["sections"].list.first()["section"].text}"
        assertEquals("The list stays at its top, showing the rows that arrived above", top, firstShown())
    }

    @Test fun rowsArrivingAboveAScrolledListLeaveItWhereItWas() {
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to withTasks(board["tasks"].list)))
        val session = inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("group-backlog"))
        compose.waitForIdle()
        val shown = firstShown()
        assertNotEquals("group-${several["sections"].list.first()["section"].text}", shown)

        push(computer, withTasks(board["tasks"].list + arrived(20)))
        until { session.taskBoard.value?.tasks?.any { it.id == "t-arrived-19" } == true }
        compose.waitForIdle()
        assertEquals("A list scrolled away from its top keeps the row it showed first", shown, firstShown())
    }
}
