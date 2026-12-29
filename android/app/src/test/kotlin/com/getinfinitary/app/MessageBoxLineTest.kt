package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.StandInComputer
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-14290, the captain's question on the Android message box: "why the blinking cursor is not vertically centered in
 * the text box?" The field is at least 32 dp tall and Compose set its one 22 dp line at the field's top, while the hint
 * stood centered in the box, so the cursor and a typed line stood 5 dp above the hint. Home reads a stand-in computer
 * through the real session; the pictures go into `build/outputs/roborazzi`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xhdpi")
class MessageBoxLineTest : PhoneScreenFixture() {
    @Test fun theCursorAndATypedLineStandAtTheHintsHeight() {
        inReach(StandInComputer())
        val px = context.resources.displayMetrics.density
        // With Home's card up the box at rest stands beside the pager's pill and reads the short hint.
        val words = PhoneMessages.`phoneComposerAskPlaceholder`()
        val field = compose.onNode(hasTestTag("message-input"), useUnmergedTree = true).getBoundsInRoot()
        val hint = compose.onNode(hasText(words), useUnmergedTree = true).getBoundsInRoot()
        val hintMiddle = ((hint.top + hint.bottom) / 2 - field.top).value * px
        val shown = FieldPixels.of(compose, "message-input")
        // The hint's first half: the cursor stands at the words' start in the empty box and after them once they are typed.
        val columns = shown.inkColumns().let { it.first..(it.first + it.last) / 2 }
        val hintRows = shown.inkRows(columns)

        compose.onNodeWithTag("message-input").performClick().assertIsFocused()
        picture("message-box-cursor")
        val cursor = FieldPixels.of(compose, "message-input").rowsOf(PhonePalette.Light.accent)
        // The hint's own words, so the typed line has the same letters to compare.
        compose.onNodeWithTag("message-input").performTextInput(words)
        picture("message-box-typed")
        val typed = FieldPixels.of(compose, "message-input").inkRows(columns)

        assertEquals("the cursor's middle is the hint's, in pixels", hintMiddle, cursor.middle, px)
        assertEquals("a typed line's top is the hint's, in pixels", hintRows.first.toFloat(), typed.first.toFloat(), px)
        assertEquals("a typed line's foot is the hint's, in pixels", hintRows.last.toFloat(), typed.last.toFloat(), px)
    }
}
