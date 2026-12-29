package com.getinfinitary.app

import android.app.Application
import android.content.Context
import android.view.View
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A card's body that holds focus as Home draws it again must not end the app at the card's next scroll. The bug: Android
 * build 17 closed in use with "LayoutNode should be attached to an owner", placed from the card's scroll (INF-16622). A
 * body takes focus as a press lifts in it (`PressWebView`), and drawing it again, for a new offer, a theme or a new
 * renderer, replaces the keyed box that holds it in the card's scroll. Its view leaving with focus makes Compose measure
 * the row's pages at once while that box is still in the scroll, and the scroll kept it.
 *
 * The row and the page are Home's shape (`CardRow`, `CardPage`): a pager keyed by card with a neighbour on each side, a
 * page whose scroll holds the head, the body in its keyed box and what follows, and no field after the body, as on a card
 * with no reply field. Chromium's WebView cannot run on the JVM, so a focusable view stands in for the body.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardScrollBodyLeavesTest {
    @get:Rule val compose = createComposeRule()

    private class Card(val id: String) {
        var offer by mutableIntStateOf(0)
        lateinit var scroll: ScrollState
        var body: View? = null
    }

    /** Takes focus in touch mode, as Chromium's WebView does. */
    private class Body(context: Context) : View(context) {
        init {
            isFocusable = true
            isFocusableInTouchMode = true
        }
    }

    private val cards = listOf(Card("deploy-check"), Card("release-notes"), Card("phone-pictures"))

    @Composable
    private fun Page(card: Card, keepsBody: Boolean) {
        card.scroll = rememberScrollState()
        val measuresAgain = remember { MeasuresAgain() }
        val inputMode = LocalInputModeManager.current
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(card.scroll).measuresAgain(measuresAgain)) {
                Text("Deploy the docs site", Modifier.padding(16.dp))
                if (!keepsBody) Box(Modifier.fillMaxWidth().height(320.dp))
                else key(card.offer) {
                    Box(Modifier.fillMaxWidth()) {
                        AndroidView(
                            factory = { Body(it).also { body -> card.body = body } },
                            modifier = Modifier.fillMaxWidth().height(320.dp).padding(horizontal = 16.dp)
                                .focusLeavesPageOnPress(inputMode),
                            onRelease = { measuresAgain.now() },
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

    @Test
    fun aFocusedBodyDrawnAgainLeavesTheScrollItWasIn() {
        val pager = PagerState(currentPage = 0) { cards.size }
        compose.setContent {
            HorizontalPager(
                state = pager, key = { cards[it].id }, contentPadding = PaddingValues(horizontal = 16.dp),
                pageSpacing = 8.dp, beyondViewportPageCount = 1, modifier = Modifier.fillMaxSize(),
            ) { index ->
                val card = cards[index]
                key(card.id) { Page(card, keepsBody = abs(pager.currentPage - index) <= 1) }
            }
        }
        compose.waitForIdle()
        val card = cards[0]
        compose.runOnIdle { card.scroll.dispatchRawDelta(40f) }
        frames()
        val pressed = card.body!!
        compose.runOnIdle { assertTrue("the body took focus", pressed.requestFocus()) }
        frames()

        compose.runOnIdle { card.offer += 1 }
        frames(1)
        compose.runOnIdle { card.scroll.dispatchRawDelta(60f) }
        frames()

        compose.runOnIdle {
            assertEquals(100, card.scroll.value)
            assertFalse("the body drawn before left the window", pressed.isAttachedToWindow)
            val drawn = card.body!!
            assertTrue("the body drawn again is in the window", drawn !== pressed && drawn.isAttachedToWindow)
        }
    }
}
