package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-16976's approved plan, part 2: "a Tasks and Your asks switch at the top of the Tasks tab", where search also
 * matches the message's words, a tap opens the "N done" line, and "a home without the read shows no switch". Drawn from
 * the Mac's recorded answer; which rows each reading holds is `PhoneAskListTest`'s.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xhdpi")
class YourAsksTest : PhoneScreenFixture() {
    private val fixture by lazy { StandInComputer.recorded("PhoneAskList.generated.json") }

    private fun computer() = StandInComputer(mapOf(PhoneRequest.`board`.raw to fixture["board"]!!, PhoneRequest.`asks`.raw to fixture["asks"]!!))

    private fun taskId(key: String) =
        (fixture["board"]["tasks"].list + fixture["asks"]["tasks"].list).first { it["key"].text == key }["id"].text!!

    private fun yourAsks(dark: Boolean = false, tab: String = "tab-tasks") {
        val computer = computer()
        val session = inReach(computer, dark = dark, changes = listOf(PhoneContract.taskAsksRead))
        compose.onNodeWithTag(tab).performClick()
        compose.onNodeWithTag("tasks-show-asks").performClick()
        until { computer.answer(); session.asks.answer.value != null }
        compose.waitForIdle()
    }

    /** docs/ios.md, "Your asks": a task's line draws the priority its Tasks row draws and speaks its word last. */
    private fun drawsPriority(key: String, level: String, word: String) {
        val row = hasTestTag("ask-task-${taskId(key)}")
        compose.onNodeWithTag("asks-list").performScrollToNode(row)
        compose.onNode(hasTestTag("task-priority-$level") and hasAnyAncestor(row), useUnmergedTree = true).assertIsDisplayed()
        val spoken = compose.onNode(row).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single()
        assertTrue("\"$spoken\" ends naming $word", spoken.endsWith(", $word"))
    }

    private fun newestIsFirst() {
        val (newest, next) = listOf("ask-ask-secrets", "ask-ask-rows").map { compose.onNodeWithTag(it).assertIsDisplayed().getUnclippedBoundsInRoot().top }
        assertTrue("The newest message is drawn first: $newest, then $next", newest < next)
    }

    @Test fun theSwitchShowsEachMessageOverItsWork() {
        yourAsks()
        newestIsFirst()
        compose.onNodeWithTag("ask-task-${taskId("INF-3001")}").assertIsDisplayed()
        picture("your-asks-light")
        compose.onNodeWithTag("tasks-show-tasks").performClick()
        compose.onNodeWithTag("tasks-list").assertIsDisplayed()
        compose.onNodeWithTag("asks-list").assertDoesNotExist()
    }

    @Test fun yourAsksInTheDark() {
        yourAsks(dark = true)
        newestIsFirst()
        picture("your-asks-dark")
    }

    @Test @Config(qualifiers = "+ar") fun yourAsksInArabic() {
        yourAsks()
        compose.onNodeWithTag("ask-ask-secrets").assertIsDisplayed()
        picture("your-asks-arabic")
        // docs/i18n.md: an arrow that means onward turns over in a right-to-left language.
        assertEquals(Pointing.Left, compose.onNodeWithTag("ask-fold-ask-secrets").endArrowPointing())
    }

    @Test fun aTapOpensAndClosesTheDoneLine() {
        yourAsks()
        val done = "ask-task-${taskId("INF-3108")}"
        compose.onNodeWithTag(done).assertDoesNotExist()
        compose.onNodeWithTag("ask-fold-ask-secrets").performClick()
        compose.onNodeWithTag("asks-list").performScrollToNode(hasTestTag("ask-ask-secrets"))
        compose.onNodeWithTag(done).assertExists()
        picture("your-asks-done-open")
        compose.onNodeWithTag("ask-fold-ask-secrets").performClick()
        compose.onNodeWithTag(done).assertDoesNotExist()
    }

    @Test fun theSearchMatchesTheMessagesOwnWords() {
        yourAsks()
        compose.onNodeWithTag("tasks-search-open").performClick()
        // The words of one message, in no task's title or key.
        compose.onNodeWithTag("tasks-search").performTextInput("panel's rows")
        compose.onNodeWithTag("ask-ask-rows").assertIsDisplayed()
        compose.onNodeWithTag("ask-ask-secrets").assertDoesNotExist()
        picture("your-asks-search")
    }

    /**
     * INF-16976's approved plan: Your asks lists the newest message first. A message that arrives while the list rests at
     * its top shows there, as a new row does on Tasks. The window is the emulator journeys' phone, which the older
     * messages overfill.
     */
    @Test @Config(qualifiers = "w320dp-h640dp-xhdpi") fun aNewMessageShowsAtTheTopOfAListAtItsTop() {
        val asks = fixture["asks"]!!.jsonObject
        val older = JsonObject(asks + ("asks" to JsonArray(asks["asks"].list.filter { it["id"].text !in setOf("ask-secrets", "ask-gone") })))
        val served = mutableMapOf(PhoneRequest.`board`.raw to fixture["board"]!!, PhoneRequest.`asks`.raw to older)
        val computer = StandInComputer(served)
        val session = inReach(computer, changes = listOf(PhoneContract.taskAsksRead))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-show-asks").performClick()
        until { computer.answer(); session.asks.answer.value != null }
        compose.waitForIdle()
        compose.onNodeWithTag("ask-ask-secrets").assertDoesNotExist()
        compose.onNodeWithTag("ask-ask-rows").assertIsDisplayed()

        val first = session.asks.answer.value
        served[PhoneRequest.`asks`.raw] = JsonObject(asks + ("seq" to JsonPrimitive(asks["seq"].whole!! + 1)))
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:event", "payload" to mapOf("type" to "task_asks"))
        until { computer.answer(); session.asks.answer.value !== first }
        compose.waitForIdle()
        compose.onNodeWithTag("ask-ask-secrets").assertIsDisplayed()
    }

    /** docs/task-board.md: a task row reads its short name in its title's place, on this list as on Tasks. */
    @Test fun aTaskReadsItsShortName() {
        yourAsks()
        compose.onNodeWithTag("asks-list").performScrollToNode(hasTestTag("ask-ask-rows"))
        compose.onNodeWithText("INF-3104 Free room", useUnmergedTree = true).assertExists()
    }

    @Test fun aTaskDrawsItsPriority() {
        yourAsks()
        drawsPriority("INF-3105", "urgent", "Urgent")
        drawsPriority("INF-3106", "high", "High")
        drawsPriority("INF-3107", "low", "Low")
        // A normal task draws no mark, as on Tasks.
        val normal = hasTestTag("ask-task-${taskId("INF-3104")}")
        compose.onNodeWithTag("asks-list").performScrollToNode(normal)
        compose.onNode(hasTestTag("task-priority-low") and hasAnyAncestor(normal), useUnmergedTree = true).assertDoesNotExist()
    }

    /** The sidebar's own picker stands over the switch on a wide window, and both show. */
    @Test @Config(qualifiers = WIDE) fun yourAsksOnAWideTablet() {
        yourAsks(tab = "sidebar-tab-tasks")
        newestIsFirst()
        val (rail, show) = listOf("sidebar-tab-tasks", "tasks-show").map { compose.onNodeWithTag(it).assertIsDisplayed().getUnclippedBoundsInRoot() }
        assertTrue("The switch sits under the sidebar's picker: $rail, then $show", rail.bottom <= show.top)
        picture("your-asks-wide")
    }

    @Test fun aComputerWithoutTheReadShowsNoSwitch() {
        inReach(computer())
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").assertIsDisplayed()
        compose.onNodeWithTag("tasks-show").assertDoesNotExist()
        picture("tasks-no-switch")
    }
}
