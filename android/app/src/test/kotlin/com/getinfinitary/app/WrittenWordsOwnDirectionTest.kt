package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.unit.LayoutDirection
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.StandInComputer.Companion.json
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17452: on a phone in Arabic, English words that people, the first mate or the crew wrote end in their own
 * punctuation everywhere, as on the iPhone: in conversation messages, card titles and threads, the task record and
 * Activity. Every line still begins at the side the app's language reads from.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class WrittenWordsOwnDirectionTest(language: String, private val direction: LayoutDirection) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window.
    init {
        RuntimeEnvironment.setQualifiers("+$language")
    }

    @Test fun messagesInTheBoxAndTheConversation() {
        val recorded = conversation["notePressed"]["before"]
        val computer = StandInComputer(mapOf(
            PhoneRequest.`lastTurn`.raw to recorded["lastTurn"]!!, PhoneRequest.`conversation`.raw to recorded["page"]!!,
        ))
        inReach(computer, cards = NO_CARDS)
        until { computer.answer(NO_CARDS); showing("last-turn") }
        readsToItsEnd("Moved to Monday.", "last-turn")

        compose.onNodeWithTag("last-turn").performClick()
        val rounds = recorded["page"]["rounds"].list.map { "conversation-round-${it["id"].text}" }
        until { computer.answer(NO_CARDS); showing(rounds[0]) }
        for ((round, said) in listOf(
            rounds[0] to listOf("Moved to Monday at 9:00 AM."),
            rounds[1] to listOf("Which chart reads best?", "Bars it is."),
            rounds[3] to listOf("can a panel track my backlog?", "Yes. I started a plan for it."),
        )) {
            compose.onNodeWithTag("conversation-scroll").performScrollToNode(hasTestTag(round))
            for (words in said) readsToItsEnd(words, round)
        }
    }

    @Test fun aCardsTitleAndThread() {
        val question = "Should the chart mark the new buoy at the bar?"
        val latest = "Added the buoy and its light to the chart."
        val card = StandInComputer.home.list.first { it["id"].text == "c-chart" }.jsonObject + ("title" to JsonPrimitive("Which chart reads best?"))
        val cards = JsonArray(listOf(JsonObject(card)))
        val computer = StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to json(mapOf("cardId" to "c-chart", "messages" to listOf(
            mapOf("who" to "firstmate", "text" to question, "at" to 1_793_000_100_000),
            mapOf("who" to "captain", "text" to "Yes, mark it with its light.", "at" to 1_793_000_160_000),
            mapOf("who" to "crewmate", "text" to latest, "at" to 1_793_000_400_000),
        )))))
        inReach(computer, cards = cards)
        until { computer.answer(cards); showing("thread-cue") }
        readsToItsEnd("Which chart reads best?", "card-c-chart")
        compose.onNodeWithTag("thread-cue").performScrollTo()
        readsToItsEnd(latest, "thread-cue")

        compose.onNodeWithTag("thread-cue").performClick()
        compose.waitForIdle()
        // The turn has finished once the face, and its title with it, has left a screen reader.
        until { showing("card-back") && compose.onAllNodesWithTag("card-title").fetchSemanticsNodes().isEmpty() }
        readsToItsEnd("Which chart reads best?", "card-back")
        for (words in listOf(question, "Yes, mark it with its light.", latest)) readsToItsEnd(words, "card-thread")
    }

    @Test fun aTasksRow() {
        val title = "Which chart reads best?"
        val recorded = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list.single { it["name"].text == "several projects" }["board"]!!.jsonObject
        // Its row says, in the app's words, that it was found on INF-2901.
        val found = recorded["tasks"].list.single { it["id"].text == "t-2907" }.jsonObject
        val asked = found + mapOf("id" to JsonPrimitive("t-asked"), "key" to JsonPrimitive("INF-2908"), "title" to JsonPrimitive(title), "foundOn" to JsonNull)
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to JsonObject(recorded + ("tasks" to JsonArray(listOf(found, JsonObject(asked))))))))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("group-backlog"))
        compose.onNodeWithTag("group-backlog").performClick()
        fun row(id: String, words: String): DrawnWords {
            compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-$id"))
            return DrawnWords(compose.onNode(hasText(words, substring = true) and hasAnyAncestor(hasTestTag("task-$id")), useUnmergedTree = true))
        }
        row("t-asked", title).run {
            assertEndsInItsDot(title, direction)
            assertBeginsAtTheAppsSide(title)
        }
        // Arabic reads on to the key at the left, on a wrapped line too, where Android before 16 can lose the order.
        if (direction == LayoutDirection.Rtl) row("t-2907", "Mend the harbour nets").assertWrapsToAnIAtTheLeft()
    }

    @Test fun aTasksRecord() {
        val title = "Why does the crew summary cut the pull request's number?"
        val goal = "Say why the pull request's number is cut."
        val recorded = StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list.single { it["name"].text == "waiting for its checks" }
        val task = JsonObject(recorded["row"]!!.jsonObject + ("waitingCardId" to JsonNull) + ("title" to JsonPrimitive(title)) + ("goal" to JsonPrimitive(goal)))
        val board = JsonObject(StandInComputer.recorded("PhoneProjectFocus.generated.json")["board"]!!.jsonObject + ("tasks" to JsonArray(listOf(task))))
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task))
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        until { computer.answer(); showing("task-record-now") }
        readsToItsEnd(title, "task-record")
        compose.onNodeWithTag("task-record-goal").performScrollTo()
        readsToItsEnd(goal, "task-record-goal")
        compose.onNodeWithTag("task-record-now").performScrollTo()
        readsToItsEnd("Drawing the sheet's fact strip.", "task-record-now")

        compose.onNodeWithTag("record-tab-activity").performScrollTo().performClick()
        for (words in listOf("Opened pull request #612.", "You asked it to keep the scene still.")) readsToItsEnd(words, "task-record")
    }

    @Test fun anActivityLine() {
        val recorded = StandInComputer.recorded("PhoneProjectFocus.generated.json")
        val words = "Started: Which chart reads best?"
        val lines = JsonArray(listOf(JsonObject(recorded["lines"].list.first().jsonObject + ("text" to JsonPrimitive(words)))))
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to recorded["board"]!!, PhoneContract.feed to lines)))
        compose.onNodeWithTag("tab-activity").performClick()
        until { showing("activity-line-0") }
        readsToItsEnd(words, "activity-line-0")
    }

    @Test fun aMessageAsItIsTyped() {
        inReach(StandInComputer())
        val field = compose.onNodeWithTag("message-input")
        field.performTextInput("Which chart reads best?")
        // Tab takes the cursor, which would read as one more character, out of the field.
        val window = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView
        leaveTouchMode(window)
        field.requestFocus()
        press(window, KeyEvent.KEYCODE_TAB)
        DrawnWords(field).run {
            assertEndsInItsDot("Which chart reads best?", direction)
            assertBeginsAtTheAppsSide("Which chart reads best?")
        }
    }

    /** `words`, drawn once inside the part of the screen tagged `within`. */
    private fun readsToItsEnd(words: String, within: String) {
        val drawn = DrawnWords(compose.onNode(hasText(words) and hasAnyAncestor(hasTestTag(within)), useUnmergedTree = true))
        drawn.assertEndsInItsDot(words, direction)
        drawn.assertBeginsAtTheAppsSide(words)
    }

    companion object {
        private val NO_CARDS = JsonArray(emptyList())

        @JvmStatic
        @Parameters(name = "{0}")
        fun directions(): List<Array<Any>> = listOf(arrayOf("en", LayoutDirection.Ltr), arrayOf("ar", LayoutDirection.Rtl))
    }
}
