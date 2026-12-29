package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSwipeDecideMotion
import com.getinfinitary.kit.PhoneSwipeToDecide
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/**
 * Swipe to decide on Android (INF-10381's part android-swipe, docs/android.md "Swipe to decide"), on the iPhone kit's own
 * Home fixture: "Chart the northern entrance" with Publish the chart as its main choice and Hold it beside it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardDeckTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView

    private fun swipeOn(): PhoneAppearance {
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(true, saved)
        return PhoneAppearance(saved)
    }

    private fun acts(computer: StandInComputer, after: Int) = computer.invokes.drop(after).filter { it["channel"].text == PhoneCardRequest.`act`.raw }

    /** The task: "a switch under Settings, Appearance, off by default and kept on this device alone". */
    private fun theSwitch(look: String, dark: Boolean = false) {
        inReach(StandInComputer(), dark = dark, appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-language"))
        repeat(3) { compose.onNodeWithTag("settings-sheet").performTouchInput { swipeUp() } }
        picture("settings-appearance-end-$look")
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("phone-swipe-to-decide"))
        compose.onNodeWithTag("phone-swipe-to-decide").assertIsOff()
        compose.onNodeWithTag("phone-swipe-to-decide").performClick()
        compose.onNodeWithTag("phone-swipe-to-decide").assertIsOn()
        assertTrue(PhoneSwipeToDecide.saved(PreferencesSaved(context)))
    }

    @Test fun theSwitchSitsUnderAppearanceOffUntilTurnedOn() = theSwitch("light")
    @Test @Config(qualifiers = "+night") fun theSwitchInDark() = theSwitch("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun theSwitchInArabic() = theSwitch("arabic")

    /**
     * The task: "a sideways throw that presses the main choice", "the 4-second hold with Undo", and "The card must follow
     * the finger in right-to-left languages". The main side is the main button's: the right, and the left in Arabic.
     */
    private fun aThrowIsHeldThenSent(look: String, dark: Boolean = false, rtl: Boolean = false) {
        val computer = StandInComputer()
        inReach(computer, dark = dark, appearance = swipeOn())
        compose.onNodeWithTag("card-deck").assertExists()
        compose.onAllNodesWithTag("card-row").fetchSemanticsNodes().let { assertTrue("the row gives way to the deck", it.isEmpty()) }
        picture("home-deck-$look")
        val toMain = if (rtl) -1f else 1f
        val before = computer.invokes.size
        val card = compose.onNodeWithTag("card-c-chart")
        val rest = card.getBoundsInRoot().left
        card.performTouchInput { down(center); repeat(12) { moveBy(Offset(toMain * 60f, 0f)) } }
        assertTrue("the card follows the finger", (card.getBoundsInRoot().left - rest).value * toMain > 0)
        compose.onNodeWithTag("swipe-bookmark").assertTextEquals("Publish the chart")
        picture("home-deck-throw-$look")
        // The clock stands still from the lift, so the 4-second hold is read before it runs out.
        compose.mainClock.autoAdvance = false
        card.performTouchInput { up() }
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithTag("swipe-undo").assertExists()
        assertEquals(
            listOf(PhoneMessages.`phoneCardsSwipeUndoChoice`(`choice` = "Publish the chart")),
            compose.onNodeWithTag("swipe-undo").fetchSemanticsNode().config[SemanticsProperties.ContentDescription],
        )
        compose.onNodeWithText("The buoy count is in").assertIsDisplayed()
        assertTrue("nothing goes while the choice is held", acts(computer, before).isEmpty())
        picture("home-deck-undo-$look")

        // The hold runs out and the choice goes as its button's press would send it.
        compose.mainClock.advanceTimeBy(PhoneSwipeDecideMotion.UNDO_HOLD_MS + 200)
        compose.mainClock.autoAdvance = true
        until { acts(computer, before).isNotEmpty() }
        assertEquals(listOf("c-chart", "publish", "chrome"), acts(computer, before).single()["args"].list.take(3).map { it.text })
    }

    @Test fun aThrowTowardTheMainChoiceIsHeldForUndoThenSent() = aThrowIsHeldThenSent("light")
    @Test @Config(qualifiers = "+night") fun aThrowInDark() = aThrowIsHeldThenSent("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun aThrowInArabicFollowsTheFinger() = aThrowIsHeldThenSent("arabic", rtl = true)

    /** The task: "the 4-second hold with Undo and Ctrl+Z": both bring the card back and nothing is sent. */
    @Test fun undoAndCtrlZTakeBackTheHeldChoice() {
        val computer = StandInComputer()
        inReach(computer, appearance = swipeOn())
        val before = computer.invokes.size
        fun throwIt() {
            compose.mainClock.autoAdvance = true
            compose.onNodeWithTag("card-c-chart").performTouchInput { down(center); repeat(12) { moveBy(Offset(60f, 0f)) } }
            compose.mainClock.autoAdvance = false
            compose.onNodeWithTag("card-c-chart").performTouchInput { up() }
            compose.mainClock.advanceTimeBy(600)
            compose.onNodeWithTag("swipe-undo").assertExists()
        }
        throwIt()
        compose.onNodeWithTag("swipe-undo").performClick()
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        throwIt()
        compose.mainClock.autoAdvance = true
        press(window, KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON)
        compose.onNodeWithText("Chart the northern entrance").assertIsDisplayed()
        compose.onAllNodesWithTag("swipe-undo").fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
        compose.mainClock.autoAdvance = false
        compose.mainClock.advanceTimeBy(PhoneSwipeDecideMotion.UNDO_HOLD_MS + 200)
        compose.mainClock.autoAdvance = true
        assertTrue("an undone choice never goes", acts(computer, before).isEmpty())
    }

    /** The task: "a button sends a held choice at once", here the next card's minus. */
    @Test fun aButtonsTapSendsTheHeldChoiceAtOnce() {
        val computer = StandInComputer()
        inReach(computer, appearance = swipeOn())
        val before = computer.invokes.size
        compose.onNodeWithTag("card-c-chart").performTouchInput { down(center); repeat(12) { moveBy(Offset(60f, 0f)) } }
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag("card-c-chart").performTouchInput { up() }
        compose.mainClock.advanceTimeBy(600)
        assertTrue(acts(computer, before).isEmpty())
        // The clock stays well inside the 4-second hold, so only the tap's flush can have sent the held choice.
        compose.onNode(hasTestTag("card-aside") and hasAnyAncestor(hasTestTag("card-c-buoys"))).performClick()
        compose.mainClock.advanceTimeBy(300)
        compose.waitForIdle()
        assertEquals("publish", acts(computer, before).firstOrNull()?.get("args")?.list?.get(1)?.text)
    }

    /**
     * The task's "the menu", with the iPhone's INF-11143 rule (docs/ios.md, "Swipe to decide"): a card arriving while a
     * throw's menu is open never takes the place of the card drawn underneath at the throw, which comes up once a row is
     * picked. The arrival lands right after the thrown card, where the deck's next card would otherwise be read from.
     */
    @Test fun aCardArrivingWhileTheMenuIsOpenLeavesTheCardDrawnUnderneath() {
        val (chart, buoys) = StandInComputer.home.list.take(2)
        fun card(id: String, title: String, actions: List<Map<String, Any>>) = JsonObject(chart.jsonObject + mapOf(
            "id" to JsonPrimitive(id), "title" to JsonPrimitive(title), "actions" to StandInComputer.json(actions),
            "lifecycleId" to JsonPrimitive("life-$id"), "offerId" to JsonPrimitive("offer-$id"), "currentUpdateId" to JsonPrimitive("update-$id"),
        ))
        val plan = card("c-plan", "Plan the harbour clean-up", listOf(
            mapOf("id" to "abandon", "label" to "Abandon", "declines" to true), mapOf("id" to "defer", "label" to "Save and defer"),
            mapOf("id" to "approve", "label" to "Approve and build", "default" to true),
        ))
        val pilot = card("c-pilot", "Answer the pilot's call", listOf(
            mapOf("id" to "not-now", "label" to "Not now", "declines" to true), mapOf("id" to "answer", "label" to "Answer", "default" to true),
        ))
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(plan, chart, buoys)), appearance = swipeOn())
        compose.onNodeWithTag("card-c-plan").performTouchInput { down(center); repeat(12) { moveBy(Offset(-60f, 0f)) }; up() }
        compose.onNodeWithTag("swipe-menu-row-defer").assertExists()

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(listOf(plan, pilot, chart, buoys)))
        until { computer.answer(JsonArray(listOf(plan, pilot, chart, buoys))); session.cards.value.any { it.id == "c-pilot" } }
        // The menu's rows wake 300 ms after it opens by the system's clock, which the test's frame clock does not move.
        ShadowSystemClock.advanceBy(Duration.ofMillis(PhoneSwipeDecideMotion.MENU_WAKE_MS + 100))
        compose.onNodeWithTag("swipe-menu-row-defer").performClick()
        until { compose.onAllNodesWithTag("swipe-undo").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("card-c-chart").assertExists()
        compose.onNodeWithTag("card-c-pilot").assertDoesNotExist()
    }

    /**
     * The captain: "the first time i swiped it, it came back by itself after a few seconds. and i had to swipe again". On
     * the merge card the iPhone kit recorded (`PhoneCardStrip.json`), the computer rewriting only the checks line leaves the
     * Discard question and a held choice as they stood, and the choice goes when its 4 seconds end.
     */
    @Test fun aRewrittenChecksLineLeavesTheQuestionAndTheHeldChoice() {
        val recorded = StandInComputer.recorded("PhoneCardStrip.json")
        val buoys = StandInComputer.home.list[1]
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(recorded["before"]!!, buoys)), appearance = swipeOn())
        val tag = "card-${recorded["before"]["id"].text}"
        var seq = 0
        fun push(name: String) {
            val cards = JsonArray(listOf(recorded[name]!!, buoys))
            computer.frame("t" to "push", "seq" to ++seq, "channel" to "inf:cards", "payload" to cards)
            until { computer.answer(cards); session.cards.value.first().body == recorded[name]["body"].text }
        }
        compose.onNodeWithTag("card-action-discard").performScrollTo().performClick()
        compose.onNodeWithTag("card-discard-cancel").assertExists()
        push("stripRewritten")
        compose.waitForIdle()
        compose.onNodeWithTag("card-discard-cancel").performClick()

        val before = computer.invokes.size
        compose.onNodeWithTag(tag).performTouchInput { down(center); repeat(12) { moveBy(Offset(60f, 0f)) } }
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag(tag).performTouchInput { up() }
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithTag("swipe-undo").assertExists()
        push("before")
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithTag("swipe-undo").assertExists()
        assertTrue("nothing goes while the choice is held", acts(computer, before).isEmpty())
        compose.mainClock.advanceTimeBy(PhoneSwipeDecideMotion.UNDO_HOLD_MS)
        compose.mainClock.autoAdvance = true
        until { acts(computer, before).isNotEmpty() }
        assertEquals("merge", acts(computer, before).single()["args"].list[1].text)
    }

    /**
     * The cards-swipe journey's steps 16 and 17 (#426, "Critique on plan cards"), with the send-away rule
     * (docs/card-threads.md): a Critique tap takes the plan off the deck and the card behind comes up; once the critique
     * is in, the computer sends the redrawn plan back under the shown card, and once the deck is turned to it a throw
     * toward the main choice holds its default for Undo.
     */
    @Test fun aThrowAfterACritiqueTapHoldsThePlansDefault() {
        val (chart, buoys) = StandInComputer.home.list.take(2)
        fun plan(offer: String, critique: String) = JsonObject(chart.jsonObject + mapOf(
            "id" to JsonPrimitive("c-plan"), "title" to JsonPrimitive("Plan: post the tide board each morning"),
            "body" to JsonPrimitive("<p>The plan posts the next day's tides on the harbour board.</p>$critique"),
            "actions" to StandInComputer.json(listOf(
                mapOf("id" to "abandon", "label" to "Abandon", "declines" to true),
                mapOf("id" to "approve", "label" to "Approve and build", "default" to true),
                mapOf("id" to "critique", "label" to "Critique", "critique" to true),
            )),
            "lifecycleId" to JsonPrimitive("life-plan"), "offerId" to JsonPrimitive(offer), "currentUpdateId" to JsonPrimitive("update-$offer"),
        ))
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(plan("offer-plan-1", ""), buoys)), appearance = swipeOn())
        val before = computer.invokes.size
        compose.onNodeWithTag("card-action-critique").performScrollTo().performClick()
        until { acts(computer, before).isNotEmpty() }
        val act = acts(computer, before).single()
        assertEquals("critique", act["args"].list[1].text)
        until { compose.onAllNodesWithTag("card-c-plan").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithTag("card-c-buoys").assertExists()
        computer.frame("t" to "result", "id" to act["id"].whole, "ok" to true, "value" to null)
        val revised = listOf(plan("offer-plan-2", "<p>Critique: not run.</p>"), buoys)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(revised))
        until { computer.answer(JsonArray(revised)); session.cards.value.firstOrNull { it.id == "c-plan" }?.offerId == "offer-plan-2" }
        compose.waitForIdle()
        // The returned plan arrives under the shown card, as any arrival does, so the person turns the deck to it.
        press(window, KeyEvent.KEYCODE_RIGHT_BRACKET, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        compose.onNodeWithText("Plan: post the tide board each morning").assertIsDisplayed()

        compose.onNodeWithTag("card-c-plan").performTouchInput { down(center); repeat(12) { moveBy(Offset(60f, 0f)) }; up() }
        until { compose.onAllNodesWithTag("swipe-undo").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(
            listOf(PhoneMessages.`phoneCardsSwipeUndoChoice`(`choice` = "Approve and build")),
            compose.onNodeWithTag("swipe-undo").fetchSemanticsNode().config[SemanticsProperties.ContentDescription],
        )
    }

    /**
     * Ctrl+Shift+] and Ctrl+Shift+[ turn the deck round the cards it shows now (docs/android.md, "Keyboard"), after the
     * computer changed the stack while the deck stayed on screen. The bug: the chords walked the cards and the shown card
     * the deck first drew, so with a card arriving after the chart the first press skipped it, and a second press stayed.
     */
    @Test fun ctrlShiftBracketsTurnTheCardsTheDeckShowsAfterTheStackChanges() {
        val (chart, buoys) = StandInComputer.home.list.take(2)
        val plan = JsonObject(chart.jsonObject + mapOf(
            "id" to JsonPrimitive("c-plan"), "title" to JsonPrimitive("Plan the harbour clean-up"),
            "lifecycleId" to JsonPrimitive("life-c-plan"), "offerId" to JsonPrimitive("offer-c-plan"), "currentUpdateId" to JsonPrimitive("update-c-plan"),
        ))
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(chart, buoys)), appearance = swipeOn())
        val stack = listOf(chart, plan, buoys)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(stack))
        until { computer.answer(JsonArray(stack)); session.cards.value.map { it.id } == listOf("c-chart", "c-plan", "c-buoys") }
        compose.waitForIdle()
        val ctrlShift = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        fun shows(title: String, position: Int) {
            compose.onNodeWithText(title).assertIsDisplayed()
            compose.onNodeWithTag("card-pager-count").assertTextEquals(PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "3"))
        }
        shows("Chart the northern entrance", 1)
        press(window, KeyEvent.KEYCODE_RIGHT_BRACKET, ctrlShift)
        // Taken before the check, so a build without the fix pictures the card the press left the deck on.
        picture("home-deck-turn-keys")
        shows("Plan the harbour clean-up", 2)
        press(window, KeyEvent.KEYCODE_RIGHT_BRACKET, ctrlShift)
        shows("The buoy count is in", 3)
        press(window, KeyEvent.KEYCODE_RIGHT_BRACKET, ctrlShift)
        shows("Chart the northern entrance", 1)
        press(window, KeyEvent.KEYCODE_LEFT_BRACKET, ctrlShift)
        shows("The buoy count is in", 3)
    }

    /** The switch off leaves the row as it was. */
    @Test fun theSwitchOffKeepsTheRow() {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("card-row").assertExists()
        assertFalse(compose.onAllNodesWithTag("card-deck").fetchSemanticsNodes().isNotEmpty())
    }
}
