package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.LayoutDirection
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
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
 * INF-17292: in Arabic the crew summary's plan labels ran right to left while the dots and the line between them still
 * ran left to right, so the current item's label sat under a finished dot. In both reading directions each label has its
 * own item's dot over it, and the line is filled in only after a finished item.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryPlanDirectionTest(language: String, private val direction: LayoutDirection) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window.
    init {
        RuntimeEnvironment.setQualifiers("+$language")
    }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    @Test fun eachLabelHasItsOwnDotOverIt() {
        val plan = plan("waiting for its checks")
        assertEquals(listOf("Brief" to "done", "Port" to "done", "Draw" to "current", "Photograph" to "next"), plan.map { it.words to it.dot })
        assertEquals(listOf("filled", "filled", "ahead"), plan.dropLast(1).map { it.lineAfter })
    }

    // Past eight dots the labels stagger, and the first and last start and end with the line rather than under their dots.
    @Test fun eachLabelBetweenALongPlansEndsHasItsOwnDot() {
        val between = plan("a long plan, clipped").drop(1).dropLast(1)
        assertEquals(listOf("done", "current") + List(8) { "next" }, between.map { it.dot })
        assertEquals(listOf("filled") + List(9) { "ahead" }, between.map { it.lineAfter })
    }

    /** One label, the dot drawn over its middle, and the line from there toward the next item. */
    private data class Item(val words: String, val dot: String, val lineAfter: String)

    /** The plan of a recorded task as drawn, in reading order, once the record's own read of the task has answered. */
    private fun plan(name: String): List<Item> {
        val task = JsonObject(recorded.single { it["name"].text == name }["row"]!!.jsonObject + ("waitingCardId" to JsonNull))
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, shown, listOf(shown), show = {}, open = {}) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing("crew-summary-plan-dots") }
        repeat(5) { computer.answer(); compose.waitForIdle() }

        val dots = compose.onNodeWithTag("crew-summary-plan-dots", useUnmergedTree = true)
        val box = dots.fetchSemanticsNode()
        assertEquals("the summary's reading direction", direction, box.layoutInfo.layoutDirection)
        val dp = context.resources.displayMetrics.density
        val drawn = dots.captureToImage().toPixelMap()
        val ahead = if (direction == LayoutDirection.Rtl) -1 else 1
        // The unmerged tree keeps the labels, whose semantics the dots clear, and the dots' canvas, which has no words.
        val label = hasAnyAncestor(hasTestTag("crew-summary-plan-dots")) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text)
        val labels = compose.onAllNodes(label, useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.config[SemanticsProperties.Text].single().text to it.boundsInRoot.translate(-box.positionInRoot) }
            .sortedBy { (_, at) -> at.center.x * ahead }
        // The dots stand on the row of labels under them.
        val middle = labels.maxOf { (_, at) -> at.top } - DOTS * dp / 2
        val step = box.size.width / labels.size
        return labels.map { (words, at) ->
            val line = at.center.x + ahead * step / 2
            Item(words, drawn.mark(Rect(at.center.x - 5 * dp, middle - 5 * dp, at.center.x + 5 * dp, middle + 5 * dp)),
                if (line.roundToInt() in 0 until drawn.width && drawn[line.roundToInt(), middle.roundToInt()] == PhonePalette.Light.muted) "filled" else "ahead")
        }
    }

    /** The state whose color a mark in `area` is drawn in, or each one's when it holds several. */
    private fun PixelMap.mark(area: Rect): String {
        val colors = (area.top.roundToInt() until area.bottom.roundToInt()).flatMap { y ->
            (area.left.roundToInt() until area.right.roundToInt()).map { x -> this[x, y] }
        }.toSet()
        return mapOf("done" to PhonePalette.Light.secondary, "current" to PhonePalette.Light.accent, "next" to PhonePalette.Light.idle)
            .filterValues { it in colors }.keys.joinToString()
    }

    companion object {
        /** A dot's height, which the row of labels under it starts below. */
        private const val DOTS = 12

        @JvmStatic
        @Parameters(name = "{0}")
        fun directions(): List<Array<Any>> = listOf(arrayOf("en", LayoutDirection.Ltr), arrayOf("ar", LayoutDirection.Rtl))
    }
}
