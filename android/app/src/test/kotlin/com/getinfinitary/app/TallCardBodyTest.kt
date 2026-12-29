package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.list
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The app stays open while a card on Home says it drew taller than Compose can measure (INF-21069): the shown card, its
 * held place once turned away from, its place as its page comes back, and a merge card's status line with the place it
 * keeps while it is drawn again. The bug: Google Play's crash report "Can't represent a width of 0 and height of" more
 * than that. What Compose threw is thrown out of the frame that hit it, so a wait that returns is the app staying open.
 * `PageHeightTest` owns the limit at every height and density.
 *
 * Data: the iPhone kit's Home fixture chart card, once for each place in the row, on a phone of 560 dpi, as one 1440
 * pixels wide is. Its page says the 100,000 dp a page that never stops growing ends at, 350,000 of this phone's pixels.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-560dpi", instrumentedPackages = ["androidx.webkit"],
    shadows = [StandInWebView::class, StandInMessages::class, StandInFeatures::class],
)
class TallCardBodyTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView

    private val cards = List(3) {
        JsonObject(StandInComputer.home.list[0].jsonObject + mapOf("id" to JsonPrimitive("c$it"), "lifecycleId" to JsonPrimitive("life-$it")))
    }

    /** Home at rest on the first of three cards, and that card's page. */
    private fun shownPage(computer: StandInComputer = StandInComputer()): CardBody {
        inReach(computer, cards = JsonArray(cards), decoding = Dispatchers.Main)
        compose.waitForIdle()
        return cardPages(window).single { it.front }
    }

    private fun CardBody.says(message: String) {
        compose.runOnUiThread { posts(message) }
        compose.waitForIdle()
    }

    private fun turnTo(position: Int, key: Int) {
        press(window, key, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        compose.onNodeWithTag("card-pager-count").assertTextEquals(PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "3"))
    }

    private fun nodes(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes()

    private fun tallest(tag: String) = nodes(tag).maxOf { it.size.height }

    @Test fun aCardTallerThanComposeCanMeasureKeepsTheAppOpen() {
        val page = shownPage()
        page.says("""{"type":"drawn","height":100000}""")
        assertEquals("The shown body", TALLEST, tallest("card-body"))

        turnTo(2, KeyEvent.KEYCODE_RIGHT_BRACKET)
        assertEquals("The place of the body beside the shown card", TALLEST, tallest("card-body-held"))

        // Two cards away the row drops the first card's page, so on the way back only its saved height holds its place.
        turnTo(3, KeyEvent.KEYCODE_RIGHT_BRACKET)
        turnTo(2, KeyEvent.KEYCODE_LEFT_BRACKET)
        assertEquals("The saved place beside the shown card", TALLEST, tallest("card-body-held"))
        turnTo(1, KeyEvent.KEYCODE_LEFT_BRACKET)
        scrollsPastTheTallest("The saved place of the body about to draw")
    }

    private fun scrollsPastTheTallest(place: String) {
        val scrolls = nodes("card-scroll").maxOf { it.config[SemanticsProperties.VerticalScrollAxisRange].maxValue() }
        assertTrue("$place: the card scrolls $scrolls pixels", scrolls > TALLEST - window.height)
    }

    /** The one page that came since `before`. */
    private fun pageAfter(before: List<CardBody>): CardBody {
        until { cardPages(window).any { it !in before } }
        return cardPages(window).single { it !in before }
    }

    @Test fun aStatusLineTallerThanComposeCanMeasureKeepsTheAppOpen() {
        val computer = StandInComputer()
        val page = shownPage(computer)
        page.says("""{"type":"mounted","facts":"<p>Checks passed</p>"}""")
        val line = (cardPages(window) - page).single { it.front }
        line.says("""{"type":"drawn","height":100000}""")
        assertEquals(TALLEST, tallest("card-facts"))

        // The computer rewrites the card's words, so its page and then its line are made again.
        val before = cardPages(window)
        val rewritten = JsonObject(cards[0] + ("body" to JsonPrimitive("<p>Checks passed again</p>")))
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(listOf(rewritten) + cards.drop(1)))
        val redrawn = pageAfter(before)
        compose.waitForIdle()
        scrollsPastTheTallest("The line's place until the new page splits it off")
        redrawn.says("""{"type":"mounted","facts":"<p>Checks passed again</p>"}""")
        pageAfter(before + redrawn)
        scrollsPastTheTallest("The line's place until it draws again")
    }

    private companion object {
        /** The most pixels Compose measures a height in: 18 bits, one value of them its infinity. */
        const val TALLEST = (1 shl 18) - 2
    }
}
