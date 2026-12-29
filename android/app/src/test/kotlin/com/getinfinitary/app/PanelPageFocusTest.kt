package com.getinfinitary.app

import android.app.Application
import android.content.Context
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * On a touch screen, a panel's page that holds focus hands focus to no field when it leaves. The bug (found on
 * INF-16661): a page takes focus as a press lifts in it (`PressWebView`), and when it then mounts again (a new version of
 * the panel, a changed grant, a renderer Android ended), stops and shows Retry, or is released as Home's row turns to
 * another card, its view leaves the window still focused. Compose then searched from it and focused the next field it
 * found, a neighbouring card's reply field on Home or the message box under the Panels tab, which opens the keyboard with
 * nothing pressed, as a card's body did before `focusLeavesPageOnPress` (INF-13233).
 *
 * Home's row is `CardRow`'s: a pager keyed by card with a neighbour on each side, each a text card whose reply field sits
 * under its scroll (`CardPage`), around a panel's card at the row's full height (`PanelCardPage`); as on Home, only the
 * card shown keeps a page. The Panels tab is `PanelsColumn`'s scrolling column over the message box. Each page is in the
 * holder every panel page has (`PanelPageView`). Chromium's WebView cannot run on the JVM, so a focusable view stands in
 * for the pages and the cards' bodies.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PanelPageFocusTest {
    @get:Rule val compose = createComposeRule()

    private sealed interface Entry { val id: String }

    private class TextCard(override val id: String, val title: String) : Entry

    private class Panel(override val id: String) : Entry {
        var page by mutableStateOf<Any?>(Any())
        var generation by mutableIntStateOf(0)
        var unresponsive by mutableStateOf(false)
        var drawn by mutableStateOf(true)
        var view: View? = null
    }

    /** Takes focus in touch mode as a press lifts in it, as Chromium's WebView does. */
    private class Page(context: Context) : View(context) {
        init {
            isFocusable = true
            isFocusableInTouchMode = true
            isClickable = true
        }
    }

    private val panel = Panel("release-panel")
    private val entries = listOf(TextCard("deploy-check", "Deploy the docs site"), panel, TextCard("phone-pictures", "New phone pictures"))
    private lateinit var scope: CoroutineScope
    private lateinit var inputMode: InputModeManager

    @Composable
    private fun PageView(modifier: Modifier, measuresAgain: MeasuresAgain?) {
        val page = panel.page ?: return
        PanelPageView(
            page, panel.generation, modifier.alpha(if (panel.drawn) 1f else 0f).testTag("panel-page"), measuresAgain,
            make = { context -> Page(context).also { panel.view = it } }, update = {},
        )
    }

    @Composable
    private fun TextCardPage(card: TextCard) {
        val input = LocalInputModeManager.current
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
                Text(card.title, Modifier.padding(16.dp))
                AndroidView(
                    factory = ::Page,
                    modifier = Modifier.fillMaxWidth().height(320.dp).padding(horizontal = 16.dp).focusLeavesPageOnPress(input),
                )
                Text("Sent by the docs crewmate", Modifier.padding(16.dp))
            }
            BasicTextField("", {}, Modifier.fillMaxWidth().height(48.dp).testTag("reply-${card.id}"))
        }
    }

    @Composable
    private fun PanelCardPage() {
        val shape = RoundedCornerShape(16.dp)
        val bodyMeasuresAgain = remember { MeasuresAgain() }
        BoxWithConstraints(Modifier.fillMaxSize().padding(vertical = 8.dp)) {
            Column(
                Modifier.fillMaxWidth().shadow(8.dp, shape).clip(shape).background(Color.White).border(1.dp, Color.LightGray, shape)
                    .height(maxHeight),
            ) {
                Box(Modifier.fillMaxWidth().height(4.dp).background(Color.Gray))
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Deploys this week", maxLines = 2)
                        Text("Release panel", maxLines = 1)
                    }
                    IconButton(onClick = {}, modifier = Modifier.size(48.dp)) { Box(Modifier.size(18.dp)) }
                }
                Column(Modifier.fillMaxWidth().weight(1f).padding(start = 16.dp, end = 16.dp, bottom = 12.dp).measuresAgain(bodyMeasuresAgain)) {
                    when {
                        panel.page == null -> Spacer(Modifier.height(48.dp))
                        panel.unresponsive -> Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("This panel stopped responding.")
                            TextButton(onClick = {}) { Text("Try again") }
                        }
                        else -> PageView(Modifier.fillMaxWidth().weight(1f), bodyMeasuresAgain)
                    }
                }
            }
        }
    }

    private fun showHome(pager: PagerState) {
        compose.setContent {
            scope = rememberCoroutineScope()
            inputMode = LocalInputModeManager.current
            // Home keeps a page for the panel card shown alone, and makes one again when the row turns back to it.
            LaunchedEffect(pager.currentPage) {
                entries.forEachIndexed { index, entry ->
                    if (entry is Panel) entry.page = if (index == pager.currentPage) (entry.page ?: Any()) else null
                }
            }
            HorizontalPager(
                state = pager, key = { entries[it].id }, contentPadding = PaddingValues(horizontal = 16.dp),
                pageSpacing = 8.dp, beyondViewportPageCount = 1, modifier = Modifier.fillMaxSize(),
            ) { index ->
                val entry = entries[index]
                key(entry.id) {
                    when (entry) {
                        is Panel -> PanelCardPage()
                        is TextCard -> TextCardPage(entry)
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun showPanelsTab() {
        compose.setContent {
            inputMode = LocalInputModeManager.current
            Column(Modifier.fillMaxSize()) {
                Column(
                    Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(Modifier.fillMaxWidth()) {
                        Text("DEPLOYS", Modifier.heightIn(min = 48.dp).padding(vertical = 16.dp))
                        PageView(Modifier.fillMaxWidth().padding(bottom = 12.dp).height(600.dp), measuresAgain = null)
                    }
                    Text("RELEASES", Modifier.heightIn(min = 48.dp).padding(vertical = 16.dp))
                }
                BasicTextField("", {}, Modifier.fillMaxWidth().height(48.dp).testTag("message-box"))
            }
        }
        compose.waitForIdle()
    }

    private fun frames(count: Int = 3) = repeat(count) {
        compose.mainClock.advanceTimeByFrame()
        compose.waitForIdle()
    }

    private fun pressThePage() {
        compose.onNodeWithTag("panel-page").performTouchInput { click() }
        frames()
        compose.runOnIdle {
            assertEquals("a touch screen", InputMode.Touch, inputMode.inputMode)
            assertTrue("the page took focus", panel.view!!.isFocused)
        }
    }

    /** Shows the panel's card between two text cards on Home and presses in its page. */
    private fun pressThePanelCard(): PagerState {
        val pager = PagerState(currentPage = 1) { entries.size }
        showHome(pager)
        pressThePage()
        return pager
    }

    private fun mountAgain() {
        compose.runOnIdle {
            panel.generation += 1
            panel.drawn = false
        }
        frames()
    }

    private fun focusOnNoReplyField() {
        for (entry in entries) if (entry is TextCard) compose.onNodeWithTag("reply-${entry.id}").assertIsNotFocused()
    }

    @Test
    fun aFocusedPanelCardPageMountedAgainHandsFocusToNoField() {
        pressThePanelCard()
        mountAgain()
        focusOnNoReplyField()
    }

    @Test
    fun aFocusedPanelCardPageThatStopsHandsFocusToNoField() {
        pressThePanelCard()
        compose.runOnIdle { panel.unresponsive = true }
        frames()
        focusOnNoReplyField()
    }

    @Test
    fun aFocusedPanelCardPageReleasedAsTheRowTurnsHandsFocusToNoField() {
        val pager = pressThePanelCard()
        compose.runOnIdle { scope.launch { pager.scrollToPage(2) } }
        frames()
        compose.runOnIdle { assertEquals("the panel's card let its page go", null, panel.page) }
        focusOnNoReplyField()
    }

    @Test
    fun aFocusedPageOnThePanelsTabMountedAgainLeavesTheMessageBoxUnfocused() {
        showPanelsTab()
        pressThePage()
        mountAgain()
        compose.onNodeWithTag("message-box").assertIsNotFocused()
    }
}
