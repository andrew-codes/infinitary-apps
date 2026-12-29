package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The top bar's four tabs on phones of every width: each keeps its 20 dp icon and the same width as the others, and the
 * strip stays inside the room the bar leaves between Settings and the filter (its width less 16 dp of padding and two
 * 48 dp buttons). On a 320 dp phone that room is 208 dp, where fixed 56 dp tabs squeezed the last one and lost its icon.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], qualifiers = "w320dp-h640dp-xhdpi")
class TabStripTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun aNarrowPhoneSharesTheRoomEqually() {
        show(room = 208.dp)
        val widths = PhoneTab.entries.map { width(it.tag) }
        widths.forEach { assertEquals("each tab takes an equal share, got $widths", widths.first().value, it.value, 0.5f) }
        assertTrue("a tab narrower than its 48 dp touch target: $widths", widths.first() >= 47.dp)
        PhoneTab.entries.forEach { assertEquals("${it.name}'s icon", 20f, width("${it.tag}-icon").value, 0.5f) }
        assertTrue("the strip overflows its 208 dp", width("phone-tabs") <= 208.dp)
    }

    @Test
    fun aRoomyPhoneKeepsFullTabs() {
        show(room = 299.dp)
        PhoneTab.entries.forEach {
            assertEquals("${it.name} on a 411 dp phone", 56f, width(it.tag).value, 0.5f)
            assertEquals("${it.name}'s icon", 20f, width("${it.tag}-icon").value, 0.5f)
        }
    }

    private fun show(room: Dp) {
        compose.setContent {
            PhoneLook {
                Box(Modifier.width(room)) { TabStrip(PhoneTab.entries, PhoneTab.Panels, remember { HazeState() }, frosted = false, over = null) {} }
            }
        }
    }

    private fun width(tag: String): Dp = compose.onNodeWithTag(tag, useUnmergedTree = true).getBoundsInRoot().let { it.right - it.left }
}
