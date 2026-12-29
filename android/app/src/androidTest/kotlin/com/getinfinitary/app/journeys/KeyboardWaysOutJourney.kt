package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/**
 * The `keyboard-ways-out` part (scripts/android-test-plan.ts), what the iPhone's `testKeyboardWaysOut` checks for INF-3106,
 * the report: "replying to a card/thread, the keyboard could not be closed", and the captain's Approve and build of
 * direction B: a keyboard-down button inside the field beside the send arrow, a pull down anywhere on the card, its head
 * included, and a tap on the card's head, on its face and on its back.
 *
 * Data: the first mate card with two choices and a two-message thread (`flip-card`), with the first mate's reading note
 * beside it. Completion: while the keyboard is up for the card's reply, on its face and its thread, or for the message
 * box, the button shows before send on send's center line, at one line and two; each way out closes the keyboard and
 * the typed words stay; the button is gone once the keyboard is down, and the pager and message box are back (INF-3468).
 */
@RunWith(AndroidJUnit4::class)
class KeyboardWaysOutJourney : KeyboardJourney() {
    @Test fun closesTheKeyboardEachWay() {
        launchFresh()
        join()
        val title = home("flip-card").getString("title")
        cardTitle(title)
        withANeighbour(title)
        waitForShownBodyRevealed()
        requireAbsent(By.res("hide-keyboard"), "The keyboard-down button shows with the keyboard down")

        revealForProbe("card-reply")
        focus("card-reply")
        typeInto("card-reply", "Hold the four builds")
        hideButtonBesideSend("face, one line", "card-send")
        picture("1-face-reply-one-line")
        typeInto("card-reply", "\nuntil the check ends")
        hideButtonBesideSend("face, two lines", "card-send")
        picture("2-face-reply-two-lines")
        wayOut("face, the keyboard-down button", "card-reply", "Hold the four builds") { pressHide() }
        if (!waitForGone(By.res("hide-keyboard"), 5_000)) failed("KEYBOARD BUTTON the keyboard-down button stays with the keyboard down")
        focus("card-reply")
        wayOut("face, a pull down from the head", "card-reply", "Hold the four builds", heads = HEAD) { at ->
            drag(at.first, at.second, at.first, at.second + dp(160), millis = 400, holdMillis = 100, pressMillis = 100)
        }
        focus("card-reply")
        wayOut("face, a tap on the head", "card-reply", "Hold the four builds", heads = HEAD) { at -> device.tapWhenStill(at.first, at.second) }

        revealForProbe("thread-cue")
        press("thread-cue")
        waitForLook("the card's back with its thread") { it.part("card-thread")?.shown?.isEmpty == false && it.part("thread-cue") == null }
        focus("card-reply")
        hideButtonBesideSend("thread", "card-send")
        // INF-3468, the captain: "hide pager and everything below the card"; the back's reply steps them aside as the
        // face's does, which leaves its head room to stay at its top.
        if (waitForLookOrNull { it.part("message-box") == null && it.part("card-pager") == null } == null) {
            failed("KEYBOARD ASIDE thread: the pager or the message box stayed in view while the back's reply typed")
        }
        picture("3-thread-reply")
        wayOut("thread, the keyboard-down button", "card-reply", "Hold the four builds") { pressHide() }
        focus("card-reply")
        wayOut("thread, a pull down from the head", "card-reply", "Hold the four builds", heads = BACK_HEAD) { at ->
            drag(at.first, at.second, at.first, at.second + dp(160), millis = 400, holdMillis = 100, pressMillis = 100)
        }
        focus("card-reply")
        wayOut("thread, a tap on the head", "card-reply", "Hold the four builds", heads = BACK_HEAD) { at -> device.tapWhenStill(at.first, at.second) }
        headDown()
        press("thread-return")
        waitForLook("the card's face with its thread's latest line, back from the thread") { it.part("thread-cue") != null && it.part("card-back") == null }

        focus("message-input")
        typeInto("message-input", "Check the north buoy")
        hideButtonBesideSend("message box", "send-button")
        picture("4-message-box")
        wayOut("message box, the keyboard-down button", "message-input", "Check the north buoy") { pressHide() }
        finishKeyboardChecks()
    }

    /** The button shows before send, inside the field, on send's own center line. */
    private fun hideButtonBesideSend(situation: String, send: String) {
        val look = waitForLookOrNull { it.part("hide-keyboard")?.shown?.isEmpty == false && it.part(send) != null }
        val hide = look?.part("hide-keyboard")
        val sent = look?.part(send)
        if (look == null || hide == null || sent == null) {
            failed("KEYBOARD BUTTON $situation: no keyboard-down button before send")
            return
        }
        val line = "KEYBOARD BUTTON $situation: hide ${hide.shown} send ${sent.shown}"
        note(line)
        if (abs(hide.shown.centerY() - sent.shown.centerY()) > dp(1) || hide.shown.right > sent.shown.left + dp(1)) failed(line)
    }

    private fun pressHide(): Boolean {
        val hide = look()?.part("hide-keyboard")?.shown?.takeIf { !it.isEmpty } ?: return false
        device.tapWhenStill(hide.centerX(), hide.centerY())
        return true
    }

    /**
     * Takes one way out while the keyboard is up and records whether it closed the keyboard, kept the words and brought the
     * pager and the message box back. A way out given the `heads` it presses gets the point a thumb presses on that head:
     * the first of them still showing, near its foot, as the iPhone's `shownPart(of:)` presses.
     */
    private fun wayOut(
        situation: String, tag: String, keeps: String, heads: List<String>? = null,
        close: (Pair<Int, Int>) -> Unit,
    ) {
        val tags = heads.orEmpty()
        // After the tap the keyboard rises and the card scrolls its field into view, moving the head: the way out acts on a
        // look that held still with the keyboard-down button showing, as a thumb presses what it sees.
        val (settled, steady) = steadyLook { look ->
            if (look.keyTop == null || look.part("hide-keyboard")?.shown?.isEmpty != false) null else look.keyTop to head(look, tags)
        }
        val look = settled?.takeIf { steady } ?: throw AssertionError("$situation: the keyboard never held still before the way out\n${dump()}")
        val head = head(look, tags)
        if (heads != null && head == null) {
            failed("KEYBOARD WAY OUT $situation: no part of the card's head showed to press")
            putKeyboardDown()
            return
        }
        close(head?.let { it.centerX() to it.bottom - minOf((it.bottom - maxOf(it.top, look.barFoot)) / 2, dp(8)) } ?: (0 to 0))
        val closed = waitForLookOrNull(5_000) { it.keyTop == null } != null
        val after = look() ?: look
        val kept = after.part(tag)?.text?.contains(keeps) == true
        // INF-3468, the captain: the pager and the message box "come back when the keyboard gets collapsed".
        val back = waitForLookOrNull(5_000) { it.part("message-box")?.shown?.isEmpty == false && it.part("card-pager")?.shown?.isEmpty == false } != null
        val line = "KEYBOARD WAY OUT $situation: keyboard " + (if (closed) "closed" else "stayed up") + (if (kept) "" else ", words lost") +
            (if (back) "" else ", the pager or message box did not come back")
        note(line)
        if (!closed || !kept || !back) failed(line)
        // The next way out starts from the keyboard down, as the iPhone's does once each way closed it.
        if (!closed) putKeyboardDown()
    }

    /**
     * Puts the keyboard down after a way out that could not, with the keyboard-down button where it shows. The button
     * takes the focus off the field as each way out does (`rememberKeyboardDown`), where Back leaves the caret in it for
     * the card's turn to carry to the other side's field (`turnOver`): the steps after a failed way out then start where
     * they would after one that closed it, and the test names every failed situation, not a later step that never held.
     */
    private fun putKeyboardDown() {
        if (pressHide() && waitForLookOrNull(5_000) { it.keyTop == null } != null) return
        dismissKeyboard()
    }

    /**
     * The card's head as it shows below the screen's bar: on the face, the card's own bar, which stays over the scrolled
     * card on an upright phone, or its title where the bar scrolls with the card because the keyboard left it too little
     * room; on the back, its head's parts that take no tap of their own.
     */
    private fun head(look: Look, tags: List<String>): Rect? =
        tags.firstNotNullOfOrNull { tag -> look.part(tag)?.shown?.takeIf { !it.isEmpty && it.bottom > look.barFoot } }

    /**
     * Brings the back's head, Card, the count and the minus over the card's title, into view. On a small phone under its
     * last turn the room between the head and the foot is short of the thread's floor, so the head stands above the card's
     * top edge and the back scrolls as a whole (CardBack.kt); a drag down the back's margin from its foot, under the
     * thread's own scroller, brings it down.
     */
    private fun headDown() {
        val look = waitForLook("the card's back with its thread") { it.part("card-back")?.shown?.isEmpty == false && it.part("card-thread")?.shown?.isEmpty == false }
        if (look.part("thread-return")?.shown?.isEmpty == false) return
        val back = look.part("card-back")!!.shown
        val x = back.left + dp(6)
        drag(x, look.part("card-thread")!!.shown.bottom + dp(8), x, back.bottom - dp(4), millis = 300, holdMillis = 100)
        waitForLook("the back's head, dragged down") { it.part("thread-return")?.shown?.isEmpty == false }
    }

    private companion object {
        /** The card bar's kind and task key, then the title under it (CardBar.kt, HomeScreen.kt). */
        val HEAD = listOf("card-kind", "card-task-key", "card-title")

        /**
         * The back's title, then the thread's count, as the iPhone presses its `thread-title`; Card and the minus beside
         * them take taps of their own (CardBack.kt).
         */
        val BACK_HEAD = listOf("thread-title", "thread-count")
    }
}
