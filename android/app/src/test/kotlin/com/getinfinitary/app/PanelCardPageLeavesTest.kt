package com.getinfinitary.app

import android.app.Application
import android.content.Context
import android.view.View
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A panel's card on Home whose page mounts again while that page holds focus must not end the app. The bug: the page's
 * view takes focus as a press lifts in it (`PressWebView`), and a new version of the panel, a changed grant or a renderer
 * Android ended mounts the page again (`PanelPage.remount`), which replaces the view keyed on the page's generation
 * (`PanelView`). Its view leaving with focus made Compose measure the row's pages while it was still in the card's body
 * column, and that column then placed it after it had gone: "LayoutNode should be attached to an owner" (INF-16661, as
 * Home's text card did in INF-16622).
 *
 * The page is Home's panel card (`PanelCardPage`): a card that scrolls when its page is taller than the row, or one that
 * fills the row, holding the edge, the title row and the body column with the keyed view, in a pager keyed by card with
 * a neighbour on each side. Chromium's WebView cannot run on the JVM, so a focusable view stands in for the page.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PanelCardPageLeavesTest {
    @get:Rule val compose = createComposeRule()

    private class Card(val id: String, val panel: Boolean, val fill: Boolean = false) {
        var generation by mutableIntStateOf(0)
        var drawn by mutableStateOf(true)
        var scroll: ScrollState? = null
        var view: View? = null
    }

    /** Takes focus in touch mode, as Chromium's WebView does. */
    private class Page(context: Context) : View(context) {
        init {
            isFocusable = true
            isFocusableInTouchMode = true
        }
    }

    @Composable
    private fun PanelCard(card: Card) {
        val shape = RoundedCornerShape(16.dp)
        val bodyMeasuresAgain = remember { MeasuresAgain() }
        BoxWithConstraints(Modifier.fillMaxSize().padding(vertical = 8.dp)) {
            val room = maxHeight
            val scroll = rememberScrollState().also { card.scroll = it }
            Column(
                Modifier.fillMaxWidth().shadow(8.dp, shape).clip(shape).background(Color.White).border(1.dp, Color.LightGray, shape)
                    .then(if (card.fill) Modifier.height(room) else Modifier.heightIn(max = room).verticalScroll(scroll)),
            ) {
                Box(Modifier.fillMaxWidth().height(4.dp).background(Color.Gray))
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Deploys this week", maxLines = 2)
                        Text("Release panel", maxLines = 1)
                    }
                    IconButton(onClick = {}, modifier = Modifier.size(48.dp)) { Box(Modifier.size(18.dp)) }
                }
                Column(
                    Modifier.fillMaxWidth().then(if (card.fill) Modifier.weight(1f) else Modifier)
                        .padding(start = 16.dp, end = 16.dp, bottom = 12.dp).measuresAgain(bodyMeasuresAgain),
                ) {
                    key(card.id, card.generation) {
                        AndroidView(
                            factory = { Page(it).also { view -> card.view = view } },
                            modifier = Modifier.fillMaxWidth().then(if (card.fill) Modifier.weight(1f) else Modifier.height(1100.dp))
                                .alpha(if (card.drawn) 1f else 0f),
                            onRelease = { bodyMeasuresAgain.now() },
                        )
                    }
                }
            }
        }
    }

    /** A text card beside it, as `CardPage` draws one with no reply field. */
    @Composable
    private fun TextCard(card: Card) {
        val inputMode = LocalInputModeManager.current
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
                Text("Release notes for 0.2.3", Modifier.padding(16.dp))
                key(card.generation) {
                    Box(Modifier.fillMaxWidth()) {
                        AndroidView(
                            factory = { Page(it).also { view -> card.view = view } },
                            modifier = Modifier.fillMaxWidth().height(320.dp).padding(horizontal = 16.dp).focusLeavesPageOnPress(inputMode),
                        )
                    }
                }
                Text("Sent by the docs crewmate", Modifier.padding(16.dp))
                Spacer(Modifier.height(1200.dp))
            }
        }
    }

    private fun frames(count: Int = 3) = repeat(count) {
        compose.mainClock.advanceTimeByFrame()
        compose.waitForIdle()
    }

    private fun mountAgainWhileFocused(fill: Boolean): Card {
        val panel = Card("release-panel", panel = true, fill = fill)
        val cards = listOf(Card("deploy-check", panel = false), panel, Card("phone-pictures", panel = false))
        val pager = PagerState(currentPage = 1) { cards.size }
        compose.setContent {
            HorizontalPager(
                state = pager, key = { cards[it].id }, contentPadding = PaddingValues(horizontal = 16.dp),
                pageSpacing = 8.dp, beyondViewportPageCount = 1, modifier = Modifier.fillMaxSize(),
            ) { index ->
                val card = cards[index]
                key(card.id) { if (card.panel) PanelCard(card) else TextCard(card) }
            }
        }
        compose.waitForIdle()
        if (!fill) {
            compose.runOnIdle { panel.scroll!!.dispatchRawDelta(40f) }
            frames()
        }
        val pressed = panel.view!!
        compose.runOnIdle { assertTrue("the page took focus", pressed.requestFocus()) }
        frames()

        compose.runOnIdle {
            panel.generation += 1
            panel.drawn = false
        }
        frames(1)
        if (!fill) {
            compose.runOnIdle { panel.scroll!!.dispatchRawDelta(60f) }
            frames()
        }
        compose.runOnIdle { panel.drawn = true }
        frames()

        compose.runOnIdle {
            assertFalse("the view mounted before left the window", pressed.isAttachedToWindow)
            val drawn = panel.view!!
            assertTrue("the view mounted again is in the window", drawn !== pressed && drawn.isAttachedToWindow)
        }
        return panel
    }

    @Test
    fun aFocusedPageMountedAgainLeavesTheScrollingCardItWasIn() {
        val panel = mountAgainWhileFocused(fill = false)
        compose.runOnIdle { assertEquals(100, panel.scroll!!.value) }
    }

    @Test
    fun aFocusedPageMountedAgainLeavesTheFillingCardItWasIn() {
        mountAgainWhileFocused(fill = true)
    }
}
