package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The window reads a card sound's clock as time, then length, in every language (docs/i18n.md, "Right to left"); in
 * Arabic the phone's strip read a clip at 7 seconds of 20 as 0:20 / 0:07. Its clock draws the time first, on the left.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class CardSoundClockTest : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window, so the window lays out right to left.
    init {
        RuntimeEnvironment.setQualifiers("ar-ldrtl-xhdpi")
    }

    @Test fun anArabicClockReadsTimeThenLength() {
        compose.setContent {
            PhoneLook(dark = false) {
                CardSoundStrip("The harbour bell at the north entrance.", CardSound.State.Playing, 7.0, 20.0, onToggle = {}, onSeek = {})
            }
        }
        val laid = mutableListOf<TextLayoutResult>()
        val read = compose.onNodeWithTag("card-sound-time").fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        assertTrue("The clock gave no layout to read", read)
        val clock = laid.single()
        val text = clock.layoutInput.text.text
        val time = clock.getBoundingBox(text.indexOf("0:07")).left
        val length = clock.getBoundingBox(text.indexOf("0:20")).left
        assertTrue("$text draws its length at $length, left of its time at $time", time < length)
    }
}
