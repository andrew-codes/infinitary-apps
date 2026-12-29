package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import java.io.File
import kotlin.math.ceil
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
 * INF-17018: on a mid-range phone, the crew summary's footer cut pull request #612 to fit its checks' words in
 * Portuguese (Brazil), Spanish and Polish. As on the iPhone and the Mac, the change keeps its number whole beside its
 * checks' state, and the model's name gives way first, no narrower than its label, then a long branch name; in every
 * language the catalog has.
 *
 * INF-17238: that floor still cut #612 beside failed checks in Russian and German. A pull request's number is never what
 * gives way: the model's name goes on past its label's width, and the checks' own words end in an ellipsis after that.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryFooterTest(language: String) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window: the language, on top of the class's size.
    init {
        RuntimeEnvironment.setQualifiers("+" + if ('-' in language) "b+${language.replace('-', '+')}" else language)
    }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    @Test fun theNumberStaysWholeBesideTheChecks() {
        summary(row("waiting for your merge"))
        assertEquals("#612", words("crew-summary-change"))
        assertEquals(mapOf("#612" to WHOLE, "the checks" to WHOLE), mapOf("#612" to whole("crew-summary-change"), "the checks" to whole("crew-summary-checks")))
    }

    @Test fun theNumberStaysWholeBesideFailedChecksAndTheirTime() {
        summary(row("waiting for its checks"))
        assertEquals("#612", words("crew-summary-change"))
        assertEquals(mapOf("#612" to WHOLE, "the checks" to WHOLE), mapOf("#612" to whole("crew-summary-change"), "the checks" to whole("crew-summary-checks")))
    }

    // Checks the computer may not read, the recorded state with the longest words: in Spanish they and #612 are wider
    // than the whole row.
    @Test fun theNumberStaysWholeBesideWordsTheRowCannotHold() {
        summary(row("paused for access"))
        assertEquals("#612", words("crew-summary-change"))
        val checks = laid(node("crew-summary-checks"))
        assertEquals(
            mapOf("#612" to WHOLE, "the checks end in an ellipsis where cut" to true),
            mapOf(
                "#612" to whole("crew-summary-change"),
                "the checks end in an ellipsis where cut" to (whole("crew-summary-checks") == WHOLE || checks.isLineEllipsized(0)),
            ),
        )
    }

    // A model the catalog does not name shows its id's tail, here 28 letters, which no phone's footer holds beside #612.
    @Test fun aLongModelNameGivesWayBeforeTheNumber() {
        summary(row("waiting for your merge", model = LONG_MODEL))
        assertEquals(
            mapOf("the model's name" to CUT, "its width" to AT_LEAST_ITS_LABEL, "#612" to WHOLE, "the checks" to WHOLE),
            mapOf(
                "the model's name" to cut("crew-summary-model"), "its width" to besideLabel(),
                "#612" to whole("crew-summary-change"), "the checks" to whole("crew-summary-checks"),
            ),
        )
    }

    // This task's own branch, which the summary names in full while the change has no pull request.
    @Test fun aLongBranchNameGivesWayOnceTheModelKeepsOnlyItsLabelsWidth() {
        summary(row("a branch with no reading", model = LONG_MODEL, branch = "inf/keep-the-pull-request-number-whole-in-androids-59ff"))
        assertEquals(
            mapOf("the model's name" to CUT, "its width" to AT_LEAST_ITS_LABEL, "the branch" to CUT, "the checks" to WHOLE),
            mapOf(
                "the model's name" to cut("crew-summary-model"), "its width" to besideLabel(),
                "the branch" to cut("crew-summary-change"), "the checks" to whole("crew-summary-checks"),
            ),
        )
    }

    /** A recorded task's row, with another model or another branch for its change. */
    private fun row(name: String, model: String? = null, branch: String? = null): JsonObject {
        val row = recorded.single { it["name"].text == name }["row"]!!.jsonObject
        val delivery = row["delivery"]!!.jsonObject
        return JsonObject(buildMap<String, JsonElement> {
            putAll(row)
            put("waitingCardId", JsonNull)
            model?.let { put("model", JsonPrimitive(it)) }
            branch?.let {
                put("repo", JsonObject(row["repo"]!!.jsonObject + ("branch" to JsonPrimitive(it))))
                put("delivery", JsonObject(delivery + ("changeLabel" to JsonPrimitive(it))))
            }
        })
    }

    /** The summary of `task`, once the record's own read of it has answered. */
    private fun summary(task: JsonObject) {
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, shown, listOf(shown), show = {}, open = {}) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing("crew-summary-checks") }
        repeat(5) { computer.answer(); compose.waitForIdle() }
    }

    private fun node(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()

    private fun laid(node: SemanticsNode): TextLayoutResult {
        val laid = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        return laid.single()
    }

    private fun words(tag: String) = laid(node(tag)).layoutInput.text.text

    /** Whole when the text's drawn width holds its whole line; otherwise how much of the line it shows. */
    private fun whole(tag: String): String {
        val node = node(tag)
        val line = ceil(laid(node).multiParagraph.intrinsics.maxIntrinsicWidth).toInt()
        val window = compose.onRoot().fetchSemanticsNode().size.width
        return if (node.size.width >= line && !laid(node).isLineEllipsized(0)) WHOLE else "cut to ${node.size.width} of $line px in a $window px window"
    }

    private fun cut(tag: String) = if (whole(tag) == WHOLE) "whole at ${node(tag).size.width} px" else CUT

    // Against the label's whole line, not its drawn width: a model cell squeezed to nothing squeezes its label with it.
    private fun besideLabel(): String {
        val name = node("crew-summary-model").size.width
        val label = ceil(laid(compose.onNodeWithText(PhoneMessages.`uiTaskFactsModel`().uppercase()).fetchSemanticsNode()).multiParagraph.intrinsics.maxIntrinsicWidth).toInt()
        return if (name >= label) AT_LEAST_ITS_LABEL else "$name px, under its label's $label px"
    }

    companion object {
        private const val WHOLE = "whole"
        private const val CUT = "cut"
        private const val AT_LEAST_ITS_LABEL = "at least its label's width"
        private const val LONG_MODEL = "google-antigravity/gemini-pro-orchestrator-neon"

        @JvmStatic
        @Parameters(name = "{0}")
        fun cases(): List<Array<Any>> = File(System.getProperty("infinitary.catalog") ?: error("The build names the catalog folder"))
            .list()!!.sorted().map { arrayOf(it) }
    }
}
