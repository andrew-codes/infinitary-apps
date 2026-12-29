package com.getinfinitary.app

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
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
 * Home reads the iPhone kit's Home fixture from a stand-in computer through the real session. The pictures cover light
 * and dark, Arabic and 200% text, and go into `build/outputs/roborazzi`.
 *
 * Robolectric has no System WebView, so a card's body is not drawn here; the emulator's live run shows it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneHomeCardScreensTest : PhoneScreenFixture() {
    @Test fun reachingSaysSoUnderTheBar() {
        val session = PhoneSession(mac, { StandInComputer() }, scope, "1.0.0")
        session.start()
        compose.setContent { PhoneLook(dark = false) { HomeScreen(PhoneHome(context, scope, "1.0.0"), session) } }
        compose.onNodeWithTag("reach-line").assertIsDisplayed()
        compose.onNodeWithText(PhoneMessages.`phoneReachReaching`(`computer` = mac.name)).assertIsDisplayed()
        picture("home-reaching")
    }

    @Test fun homeShowsTheComputersCardsOnTheStage() {
        val computer = StandInComputer()
        val session = inReach(computer)
        // The fixture's third card is put aside, so the stage holds two, and the reach line says nothing while in reach.
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        compose.onNodeWithText(PhoneMessages.`phoneCardsPagerPosition`(`position` = "1", `total` = "2")).assertIsDisplayed()
        compose.onNodeWithTag("reach-line").assertDoesNotExist()
        val model = compose.onNodeWithText(PhoneMessages.cardModelAndEffort(level = PhoneMessages.phoneTaskFactsLevelMedium(), model = "GPT-6.2 Astra"))
        model.assertIsDisplayed()
        picture("home-light")
        computer.cancel(1001)
        until { session.changesOff.value != null }
        model.assertIsDisplayed()
    }

    /**
     * INF-10335's answer on graphics across phones: card bodies are capped by the phone's memory class. The neighbour
     * whose edge shows is composed by the pager either way, so the cap must hold its body back on a low-memory phone.
     */
    @Test fun aLowMemoryPhoneHoldsBackTheNeighboursBody() {
        val activities = context.getSystemService(android.app.ActivityManager::class.java)
        org.robolectric.Shadows.shadowOf(activities).setMemoryClass(128)
        inReach(StandInComputer())
        compose.onAllNodesWithTag("card-body-held").assertCountEquals(1)
    }

    @Test fun aPhoneWithMoreMemoryKeepsTheNeighboursBody() {
        val activities = context.getSystemService(android.app.ActivityManager::class.java)
        org.robolectric.Shadows.shadowOf(activities).setMemoryClass(256)
        inReach(StandInComputer())
        compose.onAllNodesWithTag("card-body-held").assertCountEquals(0)
    }

    @Test @Config(qualifiers = "+night") fun homeInDark() {
        inReach(StandInComputer(), dark = true)
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        picture("home-dark")
    }

    /**
     * The iPhone reads the shown card's thread and marks it seen when the computer comes in reach. Home draws the cards
     * while the first reads still run, so a card read only when first shown kept no thread and stayed new, as the live
     * proof showed.
     */
    @Test fun theShownCardReadsItsThreadAndIsMarkedSeenOnceInReach() {
        val computer = StandInComputer()
        inReach(computer)
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneCardRequest.`seenUpdate`.raw } }
        val calls = computer.invokes.map { it["channel"].text to it["args"].list.firstOrNull().text }
        assertTrue("The shown card's thread is read", PhoneCardRequest.`thread`.raw to "c-chart" in calls)
        assertTrue("The shown card is marked seen", PhoneCardRequest.`seenUpdate`.raw to "c-chart" in calls)
    }

    /**
     * The iPhone's footer (INF-2794): a live note has no choices, only its one button, Done or Got it, which sends
     * `inf:cards:note-done` with the card and its submission. The live proof found Android drawing no button on a note.
     */
    @Test fun aNoteShowsItsOneButtonAndPressingItSendsNoteDone() {
        val note = PhoneJson.obj(
            "id" to JsonPrimitive("c-note"), "title" to JsonPrimitive("The tide note"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>The next tide is in the morning.</p>"), "actions" to JsonArray(emptyList()),
            "noteDone" to PhoneJson.obj("label" to JsonPrimitive("Got it"), "restWords" to JsonPrimitive("Got it · the note stays saved"),
                "closesTask" to JsonPrimitive(false)),
            "lifecycleId" to JsonPrimitive("life-note-1"), "offerId" to JsonPrimitive("offer-note-1"),
        )
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(note)))
        val before = computer.invokes.size
        compose.onNodeWithTag("note-done").assertIsDisplayed()
        compose.onNodeWithText("Got it").performClick()
        until { computer.invokes.size > before }

        val done = computer.invokes.last()
        assertEquals(PhoneCardRequest.`noteDone`.raw, done["channel"].text)
        assertEquals("c-note", done["args"].list[0].text)
        assertEquals("offer-note-1", done["args"].list[1]["offerId"].text)
        until { session.cards.value.none { it.id == "c-note" } }
    }

    /**
     * The iPhone's choice wraps a label wider than the row instead of cutting it. The live proof found Android cutting
     * "Move the four newest builds to the backlog", a choice the desktop's test home offers, after its first line.
     */
    @Test fun aChoiceWiderThanTheRowWrapsItsWholeLabel() {
        val label = "Move the four newest builds to the backlog"
        val card = PhoneJson.obj(
            "id" to JsonPrimitive("c-flip"), "title" to JsonPrimitive("Crewmates are waiting in the test line"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>Four builds wait behind one long check.</p>"),
            "actions" to JsonArray(listOf(
                PhoneJson.obj("id" to JsonPrimitive("backlog"), "label" to JsonPrimitive(label)),
                PhoneJson.obj("id" to JsonPrimitive("drain"), "label" to JsonPrimitive("Let it drain"), "default" to JsonPrimitive(true)),
            )),
            "lifecycleId" to JsonPrimitive("life-flip-1"), "offerId" to JsonPrimitive("offer-flip-1"),
        )
        inReach(StandInComputer(), cards = JsonArray(listOf(card)))
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(label).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        assertTrue("The long choice's label is drawn whole", !layouts.single().hasVisualOverflow)
        assertTrue("The long choice's label takes more than one line", layouts.single().lineCount > 1)
    }

    @Test fun aChoiceLeavesAtTheTapAndARefusalBringsItBackWithTheComputersWords() {
        val computer = StandInComputer()
        val session = inReach(computer)
        val before = computer.invokes.size
        compose.onNodeWithTag("card-action-publish").performClick()
        until { computer.invokes.size > before }

        val act = computer.invokes.last()
        assertEquals(PhoneCardRequest.`act`.raw, act["channel"].text)
        assertEquals(listOf("c-chart", "publish", "chrome"), act["args"].list.take(3).map { it.text })
        // Shown at the tap: the stage moves to the next card before the computer answers.
        until { session.cards.value.none { it.id == "c-chart" } }
        compose.onNodeWithText("The buoy count is in").assertIsDisplayed()

        // The desktop refuses a choice inside its answer (`inf:cards:act` in src/core/dispatcher.ts), in these words.
        val words = "This action changed or still waits for other work. Read its current card before confirming."
        computer.frame("t" to "result", "id" to act["id"].whole, "ok" to true, "value" to mapOf("refusal" to words))
        until { session.cards.value.any { it.id == "c-chart" } }
        compose.onNodeWithTag("change-notice").assertIsDisplayed()
        compose.onNodeWithText(words).assertIsDisplayed()
        picture("home-refused")
    }

    /**
     * Swipes a lone note's card down at its left edge, as the journeys do, then presses its minus with the clock held
     * `framesAfterLift` frames after the finger lifts. The note has nothing to scroll, yet the swipe leaves the card's
     * fling at its edge and then the row's settle in progress for a frame or two, and a scroll in progress takes the next
     * press to stop itself; INF-11922 found the minus lost such a press.
     */
    private fun pressTheMinusRightAfterASwipe(framesAfterLift: Int): StandInComputer {
        val note = PhoneJson.obj(
            "id" to JsonPrimitive("c-tide"), "title" to JsonPrimitive("The tide note"), "author" to JsonPrimitive("firstmate"),
            "body" to JsonPrimitive("<p>The next tide is in the morning.</p>"), "actions" to JsonArray(emptyList()),
            "noteDone" to PhoneJson.obj("label" to JsonPrimitive("Got it"), "restWords" to JsonPrimitive("Got it · the note stays saved"),
                "closesTask" to JsonPrimitive(false)),
            "lifecycleId" to JsonPrimitive("life-tide-1"), "offerId" to JsonPrimitive("offer-tide-1"),
        )
        val computer = StandInComputer()
        inReach(computer, cards = JsonArray(listOf(note)))
        until { compose.onAllNodesWithTag("card-c-tide").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("card-aside").assertIsEnabled()
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag("card-c-tide").performTouchInput {
            val x = left + 6.dp.toPx()
            swipe(Offset(x, top + height / 4f), Offset(x, top + height * 3 / 4f), durationMillis = 200)
        }
        repeat(framesAfterLift) { compose.mainClock.advanceTimeByFrame() }
        compose.onNodeWithTag("card-aside").performClick()
        compose.mainClock.autoAdvance = true
        until { computer.invokes.any { it["channel"].text == PhoneCardRequest.`minimize`.raw } }
        return computer
    }

    @Test fun theMinusPutsTheCardAsideAsASwipeThatMovedNothingEnds() {
        val computer = pressTheMinusRightAfterASwipe(framesAfterLift = 0)
        val minimize = computer.invokes.single { it["channel"].text == PhoneCardRequest.`minimize`.raw }
        assertEquals(listOf("c-tide"), minimize["args"].list.take(1).map { it.text })
        until { compose.onAllNodesWithTag("card-c-tide").fetchSemanticsNodes().isEmpty() }
    }

    @Test fun theMinusShowsTheComputersRefusalAFrameAfterASwipeThatMovedNothing() {
        val computer = pressTheMinusRightAfterASwipe(framesAfterLift = 1)
        val minimize = computer.invokes.single { it["channel"].text == PhoneCardRequest.`minimize`.raw }
        computer.frame("t" to "result", "id" to minimize["id"].whole, "ok" to false, "error" to "The tide note stays on the stage")
        until { compose.onAllNodesWithTag("change-notice").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("The tide note stays on the stage").assertIsDisplayed()
        compose.onNodeWithTag("card-c-tide").assertIsDisplayed()
    }

    /**
     * INF-11812's steer: a card that comes back under its id opens at its top, not at the place its earlier
     * opening was scrolled to. The computer opens a card that is off the stack again under a new lifecycle
     * (docs/card-evidence.md), so the chart leaves the stack scrolled to its last choice and comes back as a new opening.
     */
    @Test fun aCardThatComesBackAsANewOpeningOpensAtItsTop() {
        val computer = StandInComputer()
        val buoys = StandInComputer.home.list.single { it["id"].text == "c-buoys" }
        val session = inReach(computer, cards = JsonArray(listOf(tallChart("life-chart-1"), buoys)))
        val chart = hasTestTag("card-scroll") and hasAnyDescendant(hasText("Chart the northern entrance"))
        compose.onNode(hasTestTag("card-action-berth-14") and hasAnyAncestor(chart)).performScrollTo()
        compose.waitForIdle()
        assertTrue("The chart scrolled to its last choice", scrolled(chart) > 0f)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(listOf(buoys)))
        until { session.cards.value.none { it.id == "c-chart" } }
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:cards", "payload" to JsonArray(listOf(tallChart("life-chart-2"), buoys)))
        until { session.cards.value.any { it.id == "c-chart" } }
        compose.waitForIdle()
        assertEquals(0f, scrolled(chart))
    }

    /** The fixture's chart card with a choice for each of fourteen berths, taller than the room under its bar. */
    private fun tallChart(lifecycle: String): JsonElement {
        val chart = StandInComputer.home.list.single { it["id"].text == "c-chart" }.jsonObject
        val berths = (1..14).map { berth -> PhoneJson.obj("id" to JsonPrimitive("berth-$berth"), "label" to JsonPrimitive("Publish the chart for berth $berth")) }
        return JsonObject(chart + mapOf("lifecycleId" to JsonPrimitive(lifecycle), "actions" to JsonArray(berths)))
    }

    /** How far the card's scroller is scrolled down from its top, in pixels. */
    private fun scrolled(scroller: SemanticsMatcher): Float =
        compose.onNode(scroller).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
    /**
     * An alert's tap shows its card (docs/android.md, "Card alerts"). The cards that came while the app was away reach Home
     * with the tap's ask, and the window coming back for the tap can measure Home only after the row starts to turn. Here
     * the tide card comes back from aside into the place of the buoy card the row rests on, and the row still comes to
     * rest on the tide card.
     */
    @Test fun aCardShownBeforeTheWindowMeasuresTheCardsThatCameWithItComesUp() {
        val computer = StandInComputer()
        var measures by mutableStateOf(true)
        val session = inReach(computer, measures = { measures })
        fun position(at: Int, of: Int) = PhoneMessages.`phoneCardsPagerPosition`(`position` = "$at", `total` = "$of")
        session.show("c-buoys")
        until { compose.onAllNodesWithText(position(2, of = 2)).fetchSemanticsNodes().isNotEmpty() }
        val (chart, buoys, tide) = StandInComputer.home.list
        measures = false
        compose.waitForIdle()
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(listOf(chart, JsonObject(tide.jsonObject - "minimized"), buoys)))
        until { computer.answer(); session.cards.value.map { it.id to it.minimized } == listOf("c-chart" to false, "c-tide" to false, "c-buoys" to false) }
        session.show("c-tide")
        compose.waitForIdle()
        measures = true
        compose.waitForIdle()
        // Taken before the checks, so a build that leaves the row on the buoy card pictures it there.
        picture("home-shown-card-moved")
        compose.onNodeWithText(position(2, of = 3)).assertIsDisplayed()
        compose.onNodeWithText("Tide tables for next week").assertIsDisplayed()
    }
}
