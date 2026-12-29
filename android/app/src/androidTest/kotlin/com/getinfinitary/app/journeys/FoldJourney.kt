package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `fold` part (scripts/android-test-plan.ts), what the iPhone's `testLayoutFollowsTheFold` checks on the Duo, for the
 * goal that gives Android foldables the iPhone Duo's layouts (docs/android.md, "Tablets and foldables"). Open like a book
 * the sidebar reaches the fold and the card sits beyond it; a card folds the panels, Show panels brings them back and
 * Maximize card takes the window; a draft and the shown card stay through closing and opening; half folded and turned on
 * its side the card stays above the fold with the panel and the message box below it; and Split at the fold, shown once a
 * fold was seen, turned off lays the window out as a tablet of its shape.
 *
 * Fixture: the foldable shape's emulator (`7.6in Foldable`, scripts/android-devices.ts), open, with the test home's empty
 * board and then its hero card. Completion: each pose's frames, read from the screen, and the draft's words.
 */
@RunWith(AndroidJUnit4::class)
class FoldJourney : KeyboardJourney() {
    @Test fun theLayoutFollowsTheFold() {
        assertEquals("This part runs on the foldable shape only", "foldable", argument("shape"))
        launchFresh()
        join()
        home("empty-cards")
        try {
            val middle = device.displayWidth / 2
            val book = until("open like a book, the sidebar reaches the fold") { sidebar()?.takeIf { near(it.right, middle) } }
            println("FOLD book: sidebar $book, display ${device.displayWidth} by ${device.displayHeight}")
            requireAbsent(By.res("toggle-phone-panels"), "Without a card there is no Fold panels")
            picture("fold-book-no-card")

            val hero = home("hero-card").getString("title")
            showCard(hero)
            until("a card folds the panels on an open foldable") { if (sidebar() == null) true else null }
            tap(By.res("toggle-phone-panels"))
            until("Show panels brings the sidebar back to the fold") { sidebar()?.takeIf { near(it.right, middle) } }
            val title = until("the card sits beyond the fold") { bounds("card-title")?.takeIf { it.left >= middle } }
            println("FOLD book with panels: card title $title")
            picture("fold-book-panels-shown")

            tap(By.res("card-size"))
            until("Maximize card takes the window from the message box") { if (bounds("message-input") == null) true else null }
            requireAbsent(By.res("phone-sidebar"), "A maximized card leaves no sidebar")
            picture("fold-book-maximized")
            tap(By.res("card-size"))
            until("Restore brings the message box and the sidebar back") { bounds("message-input")?.takeIf { sidebar() != null } }

            focus("message-input")
            typeInto("message-input", DRAFT)
            dismissKeyboard()

            fold(FoldPose.Closed)
            until("closed, the foldable shows one column") { bounds("message-input")?.takeIf { sidebar() == null } }
            keeps(hero, "closed")
            picture("fold-closed")

            fold(FoldPose.Open)
            until("open again, the sidebar reaches the fold") { sidebar()?.takeIf { near(it.right, middle) } }
            keeps(hero, "open again")

            fold(FoldPose.Half)
            device.setOrientationLeft()
            val (card, panel) = until("half folded on its side, the card is above the fold and the panel below") {
                val card = bounds("card-title") ?: return@until null
                val panel = sidebar() ?: return@until null
                val box = bounds("message-input") ?: return@until null
                if (card.bottom <= panel.top && box.top >= panel.top) card to panel else null
            }
            println("FOLD half on its side: card title $card, panel $panel")
            keeps(hero, "half folded on its side")
            picture("fold-half-on-its-side")
            device.setOrientationNatural()
            fold(FoldPose.Open)
            until("open like a book again") { sidebar()?.takeIf { near(it.right, middle) } }

            tap(By.res("settings-button"))
            showThisPhoneSide()
            tapSettingsRow("settings-appearance")
            val split = until("Split at the fold shows once a fold was seen") { scrolledTo("phone-fold-split") }
            assertTrue("Split at the fold starts on", split.isChecked)
            split.tapWhenStill()
            until("a tap turns Split at the fold off") { device.findObject(By.res("phone-fold-split"))?.takeIf { !it.isChecked } }
            while (exists(By.res("settings-sheet")) || exists(By.res("settings-back"))) { back(); CardNodes.awaitSettled() }
            // Off, the window lays out as a tablet of its shape: wider than tall keeps a tablet's sidebar, short of the
            // fold; taller than wide, as the emulator's open inner screen is, has one column whose message box crosses it.
            val off = if (device.displayWidth > device.displayHeight) {
                until("off, the sidebar keeps a tablet's share, short of the fold") { sidebar()?.takeIf { it.right < middle - SLACK_PX } }
            } else {
                until("off, one column with no sidebar and the message box across the fold") {
                    bounds("message-input")?.takeIf { sidebar() == null && it.left < middle - SLACK_PX && it.right > middle + SLACK_PX }
                }
            }
            println("FOLD split off: $off")
            picture("fold-book-split-off")
        } finally {
            upright()
            runCatching { fold(FoldPose.Open) }.onFailure { println("FOLD could not unfold after the journey: $it") }
        }
    }

    private fun sidebar(): Rect? = bounds("phone-sidebar")

    private fun bounds(tag: String): Rect? = runCatching { device.findObject(By.res(tag))?.visibleBounds }.getOrNull()

    private fun near(at: Int, to: Int) = kotlin.math.abs(at - to) <= SLACK_PX

    private fun keeps(title: String, pose: String) {
        assertEquals("The shown card stays $pose\n${dump()}", title, card()?.text)
        val words = device.findObject(By.res("message-input"))?.text.orEmpty()
        assertTrue("The draft stays $pose: \"$words\"", words.contains(DRAFT))
    }

    private fun scrolledTo(tag: String): UiObject2? {
        device.findObject(By.res(tag))?.let { return it }
        device.findObject(By.scrollable(true))?.scroll(androidx.test.uiautomator.Direction.DOWN, 0.8f)
        return device.findObject(By.res(tag))
    }

    /** Reads `read` until it answers, or fails with `why` and the screen's tree. */
    private fun <T : Any> until(why: String, read: () -> T?): T {
        return eventually(why, SETTLE_MS, read)
    }

    private companion object {
        const val SETTLE_MS = 20_000L
        /** A fold's line, the sidebar's divider and rounding to whole pixels stay within this. */
        const val SLACK_PX = 24
        const val DRAFT = "kept through the fold"
    }
}
