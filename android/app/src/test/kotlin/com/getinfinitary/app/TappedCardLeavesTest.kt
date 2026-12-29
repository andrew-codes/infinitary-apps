package com.getinfinitary.app

import android.app.ActivityManager
import android.app.Application
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.list
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The app stays open as Home's row takes away the card whose page holds focus, as a tap in it leaves it (INF-20101). The
 * bug: Google Play's crash report "pending composition has not been applied", which ended the app as Android asked the
 * window to focus again in the middle of Compose's changes. What Compose threw is thrown out of the frame that hit it, so
 * a frame that returns is the app staying open. On a hardware keyboard the same search focused the leaving card's reply
 * field instead, which held the row on that card, though every feature works from the keyboard (AGENTS.md).
 *
 * Data: the iPhone kit's Home fixture chart card, once for each place in the row.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi", instrumentedPackages = ["androidx.webkit"],
    shadows = [StandInWebView::class, StandInMessages::class, StandInFeatures::class],
)
class TappedCardLeavesTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView
    private val chart = StandInComputer.home.list[0]
    private val computer = StandInComputer()
    private var sent = 0

    private fun card(id: String, new: Boolean = false, version: Int = 1) = JsonObject(chart.jsonObject + mapOf(
        "id" to JsonPrimitive(id), "title" to JsonPrimitive("Chart $id"), "lifecycleId" to JsonPrimitive("life-$id"),
        "offerId" to JsonPrimitive("offer-$id-$version"), "body" to JsonPrimitive("<p>The chart, version $version.</p>"),
        "currentUpdateId" to JsonPrimitive("update-$id"), "currentUpdateSeen" to JsonPrimitive(!new),
    ))

    /** Home with these cards, turned once by `key` and at rest there, every later frame the test's own. */
    private fun home(cards: List<JsonObject>, key: Int) {
        // An ordinary phone's memory, with which the row keeps the pages beside the shown one; Robolectric's own keeps none.
        shadowOf(context.getSystemService(ActivityManager::class.java)).setMemoryClass(256)
        inReach(computer, cards = JsonArray(cards), decoding = Dispatchers.Main)
        // The row takes the turn only once it has composed, which a stopped clock would hold off.
        compose.waitForIdle()
        turn(key)
        compose.mainClock.autoAdvance = false
    }

    private fun push(cards: List<JsonObject>) = computer.frame("t" to "push", "seq" to ++sent, "channel" to "inf:cards", "payload" to JsonArray(cards))

    /** Long enough for the row's longest turn to come to rest. */
    private fun settle() { frames(60) { compose.waitForIdle(); false } }

    /** A finger on the shown card's page, which then holds focus. */
    private fun tapTheShownCard(): CardBody {
        enterTouchMode(window)
        val page = cardPages(window).single { it.front }
        compose.runOnUiThread {
            // Chromium makes a page focusable as it opens one.
            page.isFocusable = true
            page.isFocusableInTouchMode = true
            val began = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(began, began, action, page.width / 2f, page.height / 2f, 0)
                page.dispatchTouchEvent(event)
                event.recycle()
            }
        }
        assertTrue("The tapped page holds focus", page.hasFocus())
        return page
    }

    private fun turn(key: Int) =
        press(window, key, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)

    private fun stands(position: Int, total: Int) =
        compose.onNodeWithTag("card-pager-count").assertTextEquals(PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "$total"))

    /** Play's own message: every card changes, and new ones come, a frame after the tapped card is turned away from. */
    @Test fun cardsThatChangeAsTheRowTurnsFromATappedCardKeepTheAppOpen() {
        home(List(5) { card("c$it", new = it == 1) }, KeyEvent.KEYCODE_RIGHT_BRACKET)
        stands(2, 5)
        val page = tapTheShownCard()
        turn(KeyEvent.KEYCODE_LEFT_BRACKET)
        frames(1) { false }
        val changed = List(5) { card("c$it", new = it == 1, version = 2) }
        push(listOf(card("n1", new = true), changed[0], card("n0", new = true)) + changed.drop(1))
        settle()
        compose.onNodeWithTag("card-pager-count").assertExists()
        assertFalse("The card left behind holds no focus", page.hasFocus())
    }

    /** The keys that turn the row, pressed while the card's page holds focus out of touch mode, as an arrow key leaves it. */
    @Test fun theKeysTurnTheRowFromACardWhosePageHoldsFocus() {
        home(List(5) { card("c$it") }, KeyEvent.KEYCODE_LEFT_BRACKET)
        stands(5, 5)
        tapTheShownCard()
        leaveTouchMode(window)
        turn(KeyEvent.KEYCODE_LEFT_BRACKET)
        settle()
        turn(KeyEvent.KEYCODE_LEFT_BRACKET)
        settle()
        stands(3, 5)
    }
}
