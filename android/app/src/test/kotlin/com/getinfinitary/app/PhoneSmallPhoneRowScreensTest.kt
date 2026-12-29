package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import com.getinfinitary.kit.StandInComputer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The full-screen cards' bottom row on a 320 dp phone, the journeys' emulator
 * (`docs/android/reading-nearly-full-screen.md`): the box beside the pill keeps at least [BOX_LEAST], and where the
 * pill would leave it less the pager stays under the card above a whole-width box. A defect this guards: on that phone
 * the box was squeezed to a few pixels, and the pager then flipped between the row and its place under the card on
 * every frame, so a press on it found nothing.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w320dp-h640dp-xhdpi")
class PhoneSmallPhoneRowScreensTest : PhoneScreenFixture() {
    private fun bounds(tag: String) = compose.onNode(hasTestTag(tag), useUnmergedTree = true).getBoundsInRoot()

    @After fun back() = RuntimeEnvironment.setFontScale(1f)

    @Test fun thePagerKeepsOnePlaceAndTheBoxItsLeastWidth() {
        inReach(StandInComputer())
        until { showing("card-pager") }
        compose.mainClock.autoAdvance = false
        val inRow = showing("card-pager-pill")
        repeat(30) { frame ->
            frames(1) { false }
            assertEquals("Frame $frame moved the pager between the row and its place under the card", inRow, showing("card-pager-pill"))
            if (inRow) {
                // `message-box` names the capsule's content, inside its 8 dp padding on each side.
                val box = bounds("message-box")
                assertTrue("The box keeps $BOX_LEAST dp beside the pill: $box", box.right.value - box.left.value + 16f >= BOX_LEAST - 0.5f)
            }
        }
        compose.mainClock.autoAdvance = true
    }

    @Test fun aPillTooWideLeavesThePagerUnderTheCard() {
        // Twice the text size widens the pager's count past what a 320 dp row holds beside the box.
        RuntimeEnvironment.setFontScale(2f)
        inReach(StandInComputer())
        until { showing("card-pager") }
        compose.mainClock.autoAdvance = false
        repeat(30) { frame ->
            frames(1) { false }
            assertFalse("Frame $frame drew the pill in the row", showing("card-pager-pill"))
            assertTrue("Frame $frame lost the pager under the card", showing("card-pager"))
        }
        compose.mainClock.autoAdvance = true
        assertEquals("The box takes the row from the 16 dp gutter, its content 8 dp inside", 16f + 8f, bounds("message-box").left.value, 1f)
        picture("home-small-phone-large-text")
    }
}
