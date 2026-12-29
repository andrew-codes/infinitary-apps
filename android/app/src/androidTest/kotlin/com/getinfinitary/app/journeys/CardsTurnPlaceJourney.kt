package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import org.junit.After
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/**
 * The `cards-turn-place` part (scripts/android-test-plan.ts): a Home card keeps its place through a turn of the phone and a
 * new look (`docs/android.md`, "Home"). A new look makes the app's window again; a turn keeps the window and lays it out
 * again (`android:configChanges`, docs/android.md, "Tablets and foldables"). INF-13708, from INF-13689's emulator
 * reading on main: with a card read at its Send, `cmd uimode night yes` moved the queued notes' count from 197 to 295 px
 * and left Send off the screen, and a turn and back did the same. The iPhone keeps its window through both, so this part
 * is Android's alone.
 *
 * Data: a crewmate's decision with a body several screens long holding a question part way down, a reply and three
 * choices, beside a short first mate card (`top-bar-card`). Completion: read in the body with the question's legend in
 * view, and read again at the card's end with Send in view, the card shows the legend, then Send, at the same height
 * after the look turns dark, after it turns light again, and after a turn onto its side and back upright; on its side
 * the body stands at the view's top while the card is read in the body, and the card rests at its end while it is read
 * there. Each step's problems are gathered and reported together, so a failing run names every step that broke.
 */
@RunWith(AndroidJUnit4::class)
class CardsTurnPlaceJourney : CardLayoutJourney() {
    @Test fun cardKeepsItsPlaceThroughANewWindow() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)
        val title = home("top-bar-card").getString("title")
        showCard(title)
        val card = listed(title)
        waitForBody(card)
        val problems = mutableListOf<String>()

        // The legend comes into view from below, with several screens of body above it, so the view's top stands in the body.
        // Reading there steps the top bar and the row aside, and a new window brings them back over the card's foot
        // (docs/android/reading-nearly-full-screen.md), so the legend is read with them standing, high enough that
        // their row leaves it whole.
        val foot = frame(card)?.let { scroller(it).visibleBounds.bottom } ?: run { fail("The card is gone\n${dump()}"); error("unreachable") }
        val row = device.displayHeight - foot
        if (CardNodes.reveal(device) { words(LEGEND)?.let { Rect(it.left, it.top, it.right, it.bottom + row) } } == null) fail("The question's legend never showed\n${dump()}")
        chromeBack()
        problems += kept(card, "the question's legend, read in the body", "body", body().hasDescendant(By.text(WORDS))) { words(LEGEND) }

        settle(card, up = true)
        if (inScroller(card) { send() } == null) fail("Send is not in view at the card's end\n${dump()}")
        problems += kept(card, "Send, read at the card's end", "end", By.res("card-action-both")) { send() }

        requireNoProblems(problems)
    }

    // The job's next journey runs on the same emulator, which keeps its look and its turn.
    @After fun putTheEmulatorBack() {
        device.executeShellCommand("cmd uimode night no")
        runCatching { device.setOrientationNatural(); device.unfreezeRotation() }
    }

    /**
     * Reads where `place` shows, then makes the window again three ways, a dark look, a light look and a turn onto the side
     * and back, and answers each way that showed it somewhere else. `drawn` shows on the card once the part read is drawn
     * again: the body's words while it is read in the body, and the last choice while it is read at its end, where the body
     * is scrolled away.
     */
    private fun kept(card: Listed, what: String, step: String, drawn: BySelector, place: () -> Rect?): List<String> {
        CardNodes.awaitSettled()
        val read = inScroller(card, place) ?: return listOf("$what is not in view before the window is made again\n${dump()}")
        picture("turn-place-$step-0-read")
        val problems = mutableListOf<String>()
        fun check(after: String) {
            val now = inScroller(card, place)
            Log.i("CardJourney", "TURN PLACE $what: read at $read, after $after at $now")
            if (now == null) problems += "after $after, $what left the view; it stood at $read\n${dump()}"
            else if (abs(now.top - read.top) > SLACK_PX) problems += "after $after, $what stands at $now; it stood at $read\n${dump()}"
        }
        remade(card, "the look turned dark", drawn) { device.executeShellCommand("cmd uimode night yes") }
        picture("turn-place-$step-1-dark")
        check("the look turned dark")
        remade(card, "the look turned light", drawn) { device.executeShellCommand("cmd uimode night no") }
        check("the look turned light")
        try {
            remade(card, "the turn onto its side", drawn, remakes = false) { device.setOrientationLeft() }
            picture("turn-place-$step-2-on-its-side")
            onItsSide(card, step)?.let { problems += it }
            remade(card, "the turn back upright", drawn, remakes = false) { device.setOrientationNatural() }
        } finally {
            device.unfreezeRotation()
        }
        picture("turn-place-$step-3-upright-again")
        check("a turn onto its side and back")
        return problems
    }

    /**
     * On its side the same part of the card stands at the view's top: the body, or the card's end. A fling toward the end
     * that moves nothing shows the end; it is the last step on the side, since a scroll of the card's own sets its place.
     */
    private fun onItsSide(card: Listed, step: String): String? {
        val frame = frame(card) ?: return "on its side the card is gone\n${dump()}"
        val area = scroller(frame).visibleBounds
        if (step == "end") {
            val moved = settle(card, up = true)
            return if (moved == 0) null else "on its side, read at its end, the card moved $moved flings on toward its end\n${dump()}"
        }
        val body = runCatching { frame.findObject(body())?.visibleBounds }.getOrNull()
        return if (body != null && body.top <= area.top + SLACK_PX && body.bottom > area.top) null
        else "on its side, read in its body, the body stands at $body, not at the top of the view $area\n${dump()}"
    }

    /**
     * Runs `change`, which makes the window again, or with `remakes` false turns the screen under the same window, then
     * waits for the card to show `drawn` and rest. A card that came back somewhere else may never show `drawn`; the checks
     * after the wait name where it stands.
     */
    private fun remade(card: Listed, why: String, drawn: BySelector, remakes: Boolean = true, change: () -> Unit) {
        val before = resumedActivity()
        val rotation = device.displayRotation
        change()
        if (remakes && !CardNodes.waitUntil(REACH_MS) { resumedActivity().let { it != null && it !== before } })
            fail("The window was never made again after $why\n${dump()}")
        if (!remakes && !CardNodes.waitUntil(REACH_MS) { device.displayRotation != rotation })
            fail("The screen never turned after $why\n${dump()}")
        waitForBody(card, REACH_MS)
        waitFor(By.res("card-${card.id}").hasDescendant(drawn), REACH_MS)
        CardNodes.awaitSettled()
    }

    /** The bounds `place` reads, only while they stand wholly inside the card's scroller. */
    private fun inScroller(card: Listed, place: () -> Rect?): Rect? {
        val area = frame(card, 2_000)?.let { runCatching { scroller(it).visibleBounds }.getOrNull() } ?: return null
        return place()?.takeIf { inside(it, area, whole = true) }
    }

    /** Where the shown card's words that read exactly `words` stand, or null while none show. */
    private fun words(words: String): Rect? =
        CardNodes.topmost(instrumentation).firstOrNull { it.label == words && it.visible && !it.bounds.isEmpty }?.bounds

    private fun send(): Rect? = CardNodes.bounds(instrumentation, "card-send")

    private companion object {
        /** The legend of the body's question, part way down the body. */
        const val LEGEND = "Which fix goes first?"
        /** A pixel either way for a layout's rounding. */
        const val SLACK_PX = 1
    }
}
