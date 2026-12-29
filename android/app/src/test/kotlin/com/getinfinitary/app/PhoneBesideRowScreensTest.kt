package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.requestFocus
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.StandInComputer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The captain's full-screen cards (`docs/android/reading-nearly-full-screen.md`): on an upright compact phone showing a
 * card, the pager's pill stands at the left of the bottom row and the message box starts 8 dp after it, reading "Ask
 * first mate" on one line; focused, the box takes the whole row and the pill steps aside. Drawn at a Pixel 9 Pro XL's
 * 412 by 915 dp, on the Home fixture whose stage holds two cards.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w412dp-h915dp-xxhdpi")
class PhoneBesideRowScreensTest : PhoneScreenFixture() {
    private fun bounds(tag: String) = compose.onNode(hasTestTag(tag), useUnmergedTree = true).getBoundsInRoot()

    @Test fun thePillStandsBesideANarrowerMessageBox() {
        inReach(StandInComputer())
        until { showing("card-pager-pill") }
        val pill = bounds("card-pager-pill")
        val box = bounds("message-box")
        assertEquals("The pill keeps the 16 dp gutter", 16f, pill.left.value, 1f)
        // `message-box` names the capsule's content, inside its 8 dp padding.
        assertEquals("The box starts 8 dp after the pill", pill.right.value + 8f + 8f, box.left.value, 1f)
        assertEquals("The box reaches the 16 dp gutter at the right", 412f - 16f - 8f, box.right.value, 1f)
        assertTrue("The pill and the box share one row: $pill, $box", pill.top < box.bottom && box.top < pill.bottom)
        // The row's measured room keeps the card's scroller above the box, never over it.
        // The stage builds its neighbour too, so the shown card's scroller is the leftmost.
        val scrollers = compose.onAllNodes(hasTestTag("card-scroll"), useUnmergedTree = true)
        val card = (0 until scrollers.fetchSemanticsNodes().size).map { scrollers[it].getBoundsInRoot() }.minBy { it.left.value }
        assertTrue("The card's words end above the box: $card, $box", card.bottom.value <= box.top.value + 0.5f)
        compose.onNodeWithText(PhoneMessages.`phoneComposerAskPlaceholder`()).assertIsDisplayed()
        // Beside a pill reading "1 new" the box's room still holds the short hint whole, never cut to "Ask fir…".
        assertFalse("The box reads its hint whole", wordsCut(PhoneMessages.`phoneComposerAskPlaceholder`()))
        assertFalse("At rest the box offers no Photos", showing("photos-button"))
        picture("home-beside-row")
    }

    @Test fun aFocusedBoxTakesTheWholeRow() {
        inReach(StandInComputer())
        until { showing("card-pager-pill") }
        compose.onNode(hasTestTag("message-input")).requestFocus()
        until { !showing("card-pager-pill") }
        val box = bounds("message-box")
        assertEquals("The box takes the row from the 16 dp gutter, its content 8 dp inside", 16f + 8f, box.left.value, 1f)
        compose.onNodeWithText(PhoneMessages.`phoneComposerPlaceholder`()).assertIsDisplayed()
        picture("home-beside-row-focused")
    }

    /**
     * The bug a compact phone's journey showed: keyboard focus that lands in the box's column without passing through the
     * field, as on Call, opened the box and sent the pill under the card.
     */
    @Test fun focusOnCallKeepsTheRow() {
        val computer = StandInComputer(CallScreensTest.OFFERS)
        val session = inReach(computer, changes = listOf(PhoneContract.callsOffered))
        until { computer.answer(); session.homeOffersCalls.value && showing("call-start") && showing("card-pager-pill") }
        compose.onNode(hasTestTag("call-start"), useUnmergedTree = true).requestFocus()
        compose.waitForIdle()
        assertTrue("Focus on Call keeps the pill beside the box", showing("card-pager-pill"))
        compose.onNodeWithText(PhoneMessages.`phoneComposerAskPlaceholder`()).assertIsDisplayed()
    }

    /** The bug the journey's Tab showed: focus moving from the field to Call beside it hid the box's open row. */
    @Test fun focusMovingOnFromTheFieldKeepsTheBoxOpen() {
        val computer = StandInComputer(CallScreensTest.OFFERS)
        val session = inReach(computer, changes = listOf(PhoneContract.callsOffered))
        until { computer.answer(); session.homeOffersCalls.value && showing("call-start") && showing("card-pager-pill") }
        compose.onNode(hasTestTag("message-input")).requestFocus()
        until { !showing("card-pager-pill") }
        compose.onNode(hasTestTag("call-start"), useUnmergedTree = true).requestFocus()
        compose.waitForIdle()
        assertFalse("Focus on Call after the field keeps the box open", showing("card-pager-pill"))
        compose.onNodeWithText(PhoneMessages.`phoneComposerPlaceholder`()).assertIsDisplayed()
    }
}
