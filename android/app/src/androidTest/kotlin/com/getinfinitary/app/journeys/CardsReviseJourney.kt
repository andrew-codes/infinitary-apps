package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `cards-revise` part (scripts/android-test-plan.ts), what the iPhone's `testRevisionKeepsTheThreadShowing`
 * checks for INF-2565, the captain: "when the card content gets updated, it will automatically flip to the card side,
 * which is disruptive when the user is reading the chat thread. i don't think we should auto flip. at most we should
 * show an indicator near the "< card" button to show there's an update". Then the captain's ask that a card showing its
 * thread still offers its minus: the back's head carries the face's minus, with its words, and a press of it there puts
 * the card aside.
 *
 * Data: a first mate card with two choices and a two-message thread, then the first mate's revision of its body,
 * which carries its answer to the captain's question. Completion: the revision's thread line and its answer reach the
 * back while it shows, Card carries the update's mark and turns to a face that draws the revised body, and the back's
 * minus minimizes the card on the computer.
 */
@RunWith(AndroidJUnit4::class)
class CardsReviseJourney : Journey() {
    @Test fun revisionKeepsTheThreadShowing() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("flip-card")
        val title = fixture.getString("title")
        val mate = fixture.getString("mate")
        cardTitle(title)
        seeText(BODY)
        val card = shownCard()?.resourceName ?: throw AssertionError("The card has no page of its own\n${dump()}")
        val asideWords = requireVisible(By.res("card-aside").hasAncestor(By.res(card)), "the face's minus").contentDescription
        // The thread is on the card's back: the latest line at the face's foot turns the card over.
        reveal(By.res("thread-cue"), "the thread's latest line on the card's face").tapWhenStill()
        requireVisible(By.res("card-back"), "the card's back")
        requireVisible(By.text(mate).hasAncestor(By.res("card-back")), "the first mate's handoff in the thread")
        headDown()
        assertEquals("The back counts the thread\n${dump()}", "THREAD · 2", requireVisible(By.res("thread-count")).text)
        picture("1-thread-open-before-revision")

        val revised = home("flip-card-revise")
        val added = revised.getString("added")
        assertNotEquals("The revision kept its offer", fixture.optString("offerId"), revised.optString("offerId"))
        // The revision has reached the phone once the thread counts its "revised:" line and the answer after it, on
        // whichever side shows.
        eventually("The revision's thread lines never reached the phone", REVISION_MS) {
            device.findObject(By.res("thread-count"))?.text == "THREAD · 4" ||
                device.findObject(By.res("thread-cue"))?.contentDescription?.endsWith("4") == true
        }
        picture("2-after-revision")
        assertTrue("A revision turned the card to its face while its thread showed\n${dump()}", exists(By.res("card-back")))
        assertFalse("The face's latest line shows after the revision, so the card turned to its face\n${dump()}", exists(By.res("thread-cue")))
        requireVisible(By.text(ANSWER).hasAncestor(By.res("card-back")), "the revision's answer in the thread")
        headDown()
        val cardButton = requireVisible(By.res("thread-return"), "the back's Card after the revision")
        assertEquals("Card carries no mark for the revision behind the thread\n${dump()}", "updated",
            cardButton.accessibilityNodeInfo.stateDescription?.toString())
        cardButton.tapWhenStill()
        reveal(By.text(added), "the revised body on the face")
        reveal(By.res("thread-cue"), "the thread's latest line on the face")
        picture("3-face-after-revision")

        reveal(By.res("thread-cue"), "the thread's latest line on the face").tapWhenStill()
        requireVisible(By.res("card-back"), "the card's back")
        headDown()
        val threadAside = requireVisible(By.res("card-aside").hasAncestor(By.res("card-back")), "the minus on the card's back")
        assertEquals("The back's minus names what the face's does", asideWords, threadAside.contentDescription)
        picture("4-thread-minus")
        threadAside.tapWhenStill()
        if (!waitForGone(By.res("thread-title").text(title))) throw AssertionError("The back's minus left the card on Home\n${dump()}")
        eventually("The back's minus did not minimize the card on the computer") {
            val cards = home("card-state", method = "GET").getJSONArray("cards")
            (0 until cards.length()).map { cards.getJSONObject(it) }
                .firstOrNull { it.optString("title") == title }?.optBoolean("minimized") == true
        }
        picture("5-after-thread-minus")
    }

    /**
     * Brings the back's head, Card, the count and the minus over the card's title, into view. On a small phone under its
     * last turn the room between the head and the foot is short of the thread's floor, so the head stands above the card's
     * top edge and the back scrolls as a whole (CardBack.kt); a drag down the back's margin from its foot, under the
     * thread's own scroller, brings it down.
     */
    private fun headDown() {
        if (device.hasObject(By.res("thread-count"))) return
        val back = requireVisible(By.res("card-back"), "the card's back").visibleBounds
        val thread = requireVisible(By.res("card-thread"), "the card's thread").visibleBounds
        val x = back.left + dp(6)
        device.swipe(x, thread.bottom + dp(8), x, back.bottom - dp(4), 40)
        CardNodes.awaitSettled()
        requireVisible(By.res("thread-count"), "the back's head, dragged down")
    }

    /**
     * Finds what matches on the shown card, scrolling the card down and then up until it shows: UiAutomator reads only
     * what is on the screen.
     */
    private fun reveal(selector: BySelector, why: String, timeout: Long = 2_000): UiObject2 {
        waitFor(selector, timeout)?.let { return it }
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until 12) {
                device.findObject(selector)?.let { return it }
                if (!scrollCard(direction)) break
            }
        }
        return requireVisible(selector, why, 2_000)
    }

    /**
     * Drags the shown card one step in `direction`, answering false once nothing on it moved. The drag runs down the
     * card's own margin, beside the body: Chromium sets a range input to wherever a touch lands on it, so a drag through
     * the body would move its slider, and a vertical drag never pages the row.
     */
    private fun scrollCard(direction: Direction): Boolean {
        val column = shownColumn() ?: return false
        val bounds = column.visibleBounds
        val before = shownWords(column)
        val x = bounds.left + dp(6)
        val low = bounds.top + bounds.height() * 3 / 4
        val high = bounds.top + bounds.height() / 4
        if (direction == Direction.DOWN) device.swipe(x, low, x, high, 60) else device.swipe(x, high, x, low, 60)
        CardNodes.awaitSettled()
        return shownWords(shownColumn() ?: return false) != before
    }

    /**
     * The shown card's page: the widest `card-<id>` on the row that holds a card's scroller, since the neighbours' edges
     * peek in beside it.
     */
    private fun shownCard(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.res(Pattern.compile("card-.+")).hasChild(By.res("card-scroll")))
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    /** The shown card's scroller, under its bar. */
    private fun shownColumn(): UiObject2? = runCatching { shownCard()?.findObject(By.res("card-scroll")) }.getOrNull()

    private fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(Pattern.compile(".+"))).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    private companion object {
        const val BODY = "Four builds wait in the Mac mini's test line behind one long check."
        const val ANSWER = "No: it has memory to spare. I added that to the card."
        /** The iPhone's 20 seconds for the revision to reach the phone. */
        const val REVISION_MS = 20_000L
    }
}
