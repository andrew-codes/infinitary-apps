package com.getinfinitary.app

import android.content.Context
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneError
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `web-view-frost` part (scripts/android-test-plan.ts): the app stays open while a frosted surface draws the screen
 * under it and a web view with no layer of its own lies outside that surface, the path on which Google Play recorded
 * the app ending in Android's render thread (`GLFunctorDrawable::onDraw`). The emulator's OpenGL renderer is what it
 * proves.
 *
 * Fixture: one web view the app draws, in a raised, rounded card as Home's are, taller than the GPU's largest texture, so
 * it gets no layer, and a floating surface over the red band above the card. Completion: the page and the frost both
 * drew, by their colors, through frames that draw both again. Without [ClippedWebView]'s clip the process ends in the
 * render thread and the part fails with it.
 */
@RunWith(AndroidJUnit4::class)
class WebViewUnderFrostTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun aCardBodysWebViewKeepsTheAppOpen() = drawsOutsideTheFrost { PressWebView(it).apply { loadBlue() } }

    @Test fun aPanelsWebViewKeepsTheAppOpen() = drawsOutsideTheFrost { PressWebView(it, ownLayer = true).apply { loadBlue() } }

    @Test fun aPicturesWebViewKeepsTheAppOpen() = drawsOutsideTheFrost {
        PassiveMediaView(it, PhoneCardAssets(read = { _, _ -> throw PhoneError.InvalidReply }, font = { null }), null)
            .apply { show("data:,", "", "rgb(0,0,255)") }
    }

    private fun WebView.loadBlue() = loadDataWithBaseURL(null, "<body style='background:#00f'></body>", "text/html", "utf-8", null)

    private fun drawsOutsideTheFrost(web: (Context) -> WebView) {
        val haze = HazeState()
        val scroll = ScrollState(0)
        val palette = PhonePalette.Dark
        val tall = PhoneGpu.largestTexture + 1_000
        lateinit var page: WebView
        compose.setContent {
            Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                Column(Modifier.fillMaxSize().hazeSource(haze)) {
                    Box(Modifier.fillMaxWidth().height(BAND).background(Color.Red))
                    Box(Modifier.fillMaxSize().testTag("stage")) {
                        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(8.dp)) {
                            val card = RoundedCornerShape(16.dp)
                            Box(Modifier.shadow(8.dp, card).clip(card)) {
                                AndroidView(
                                    factory = { web(it).also { made -> page = made } },
                                    modifier = Modifier.fillMaxWidth().height((tall / compose.density.density).dp),
                                )
                            }
                        }
                    }
                }
                Box(Modifier.align(Alignment.TopCenter).padding(8.dp).size(SURFACE).floating(haze, RoundedCornerShape(8.dp), palette, frosted = true).testTag("frost"))
            }
        }
        compose.waitUntil(30_000) { middle("stage").let { it.blue > 0.9f && it.red < 0.1f } }
        assertTrue("The web view is ${page.height} px tall, so it fits a layer", page.height > PhoneGpu.largestTexture)

        repeat(FRAMES) {
            compose.runOnIdle { scroll.dispatchRawDelta(1f) }
            compose.waitForIdle()
        }

        val frost = middle("frost")
        assertTrue("The frost shows $frost, not the red band under it", frost.red > palette.panel.red + 0.1f)
        assertEquals("The page left the stage", Color.Blue, middle("stage"))
    }

    /** The pixel the window shows in the middle of a part, which the render thread answers once its frames are drawn. */
    private fun middle(tag: String): Color {
        val pixels = compose.onNodeWithTag(tag).captureToImage().toPixelMap()
        return pixels[pixels.width / 2, pixels.height / 2]
    }

    private companion object {
        /** Far enough under the surface that its blur, which reads past its edge, never reaches the card. */
        val BAND = 260.dp
        val SURFACE = 48.dp
        const val FRAMES = 30
    }
}
