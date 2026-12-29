package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.LayoutDirection
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17305: in Arabic the crew summary set a crewmate's English lines right to left, so a sentence's full stop stood
 * before its first word. As on the iPhone, English words read left to right with their punctuation at their end, and
 * every line still begins at the side the app's language reads from.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryOwnDirectionTest(language: String, private val direction: LayoutDirection) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window.
    init {
        RuntimeEnvironment.setQualifiers("+$language")
    }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    @Test fun whatACrewmateIsDoingNowEndsInItsFullStop() {
        summary(row("waiting for its checks"), "crew-summary-now")
        val now = DrawnWords(compose.onNodeWithTag("crew-summary-now", useUnmergedTree = true))
        assertEquals("the line's rows", 1, now.lines.size)
        now.assertEndsInItsDot("Drawing the sheet's fact strip.", direction)
    }

    @Test fun aTitleOverTwoLinesEndsInItsQuestionMarkAndBeginsAtTheAppsSide() {
        summary(row("waiting for its checks", "title" to JsonPrimitive(QUESTION)), "crew-summary-now")
        val title = DrawnWords(compose.onNodeWithTag("crew-summary-task", useUnmergedTree = true))
        assertEquals("the ends of each of the title's lines with a dot", listOf(emptyList(), listOf("right")), title.lines.map(title::dottedEnds))
        title.assertEndsInItsDot(QUESTION, direction)
        title.assertBeginsAtTheAppsSide(QUESTION)
    }

    // INF-17452: words with no letter to take a direction from read left to right, as the iPhone's do.
    @Test fun aMergeRequestsNumberBeginsWithItsMark() {
        val row = row("waiting for its checks")
        summary(JsonObject(row + ("delivery" to JsonObject(row["delivery"]!!.jsonObject + ("changeLabel" to JsonPrimitive("!612"))))), "crew-summary-change")
        val number = DrawnWords(compose.onNodeWithTag("crew-summary-change", useUnmergedTree = true))
        assertEquals("the ends of !612 with a dot", listOf("left"), number.dottedEnds(number.lines.single()))
    }

    @Test fun aLongPlansEndLabelsStayAtTheEndsOfItsLine() {
        summary(row("a long plan, clipped"), "crew-summary-plan-dots")
        // The unmerged tree keeps the labels, whose semantics the dots clear: the row over the dots, then the row under them.
        val labels = compose.onAllNodes(hasAnyAncestor(hasTestTag("crew-summary-plan-dots")) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true)
        labels.assertCountEquals(12)
        val ends = listOf(labels[0], labels[11])
        assertEquals("the lines each end label takes", listOf(1, 1), ends.map(::linesLaid))
        val (left, right) = ends.map(::DrawnWords).let { if (direction == LayoutDirection.Rtl) it.reversed() else it }
        left.assertBeside("the line's left end", left.roomAtLeft(left.whole))
        right.assertBeside("the line's right end", right.roomAtRight(right.whole))
    }

    private fun row(name: String, vararg changes: Pair<String, JsonElement>) =
        JsonObject(recorded.single { it["name"].text == name }["row"]!!.jsonObject + ("waitingCardId" to JsonNull) + changes)

    /** The summary of `task`, once the record's own read of it has answered and `tag` shows. */
    private fun summary(task: JsonObject, tag: String) {
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, shown, listOf(shown), show = {}, open = {}) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing(tag) }
        repeat(5) { computer.answer(); compose.waitForIdle() }
    }

    private fun linesLaid(words: SemanticsNodeInteraction): Int {
        val laid = mutableListOf<TextLayoutResult>()
        words.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        return laid.single().lineCount
    }

    companion object {
        private const val QUESTION = "Why does the crew summary cut the pull request's number?"

        @JvmStatic
        @Parameters(name = "{0}")
        fun directions(): List<Array<Any>> = listOf(arrayOf("en", LayoutDirection.Ltr), arrayOf("ar", LayoutDirection.Rtl))
    }
}
