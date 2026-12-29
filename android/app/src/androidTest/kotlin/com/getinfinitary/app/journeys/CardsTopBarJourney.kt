package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * The `cards-top-bar` part (scripts/android-test-plan.ts), what the iPhone's `testCardTopBar` checks. INF-6136, the
 * captain: "now the header area is sticky and takes a massive vertical space, leaving not much space for card content,
 * and the bottom action buttons area can't even show. i do appreciate a sticky header but i think it should limit to only
 * the top bar to provide the minimize button row (whose Y offset seems off too, but vertically centered on the same line
 * as the text line)".
 *
 * Data: a crewmate's decision with the tallest head a card draws, a body several screens long with a required question,
 * three choices and a thread, beside a short first mate card (`top-bar-card`). Completion, upright, for both cards, as
 * each first shows and after the thread and a revision, a choice pressed with the question unanswered, a swipe to the
 * neighbour and back, and a turn onto the side and back: only one 48 dp bar stays in place, the minus's centre sits on
 * its line's centre, the title scrolls away with the body, and every choice can be pressed at rest or after one scroll
 * to the body's end. Each step's problems are gathered and reported together, so a failing run names every step that
 * broke.
 */
@RunWith(AndroidJUnit4::class)
class CardsTopBarJourney : CardLayoutJourney() {
    @Test fun cardTopBar() {
        launchFresh()
        join()
        cardTitle(JOIN_NOTE)
        val fixture = home("top-bar-card")
        val title = fixture.getString("title")
        val shortTitle = fixture.getString("shortTitle")
        val problems = mutableListOf<String>()
        showCard(title)
        val tall = listed(title)
        val short = listed(shortTitle)
        waitForBody(tall)
        problems += topBarProblems("1 first shown", tall)
        picture("top-bar-hero")

        // The thread's latest line on the face, above the card's reply row and choices, the crewmate's revision while it
        // shows, then the card's own words again. The cue is one control with no words of its own to a reader.
        reveal(tall, By.res("thread-cue"), "the thread's latest line on the card's face")
        val added = home("top-bar-card-revise").getString("added")
        reveal(tall, By.text(added), "the revision's added words in the body")
        problems += topBarProblems("2 thread, revision and Card", tall)

        // A choice pressed with the required question unanswered keeps the card and says the question waits.
        reveal(tall, By.res("card-action-both"), "the default choice", whole = true).tapWhenStill()
        requireVisible(By.res("change-notice"), "the notice that the required question waits")
        // The card keeps the place the press left it, with its title scrolled out of view, so the row is read by its frame.
        val kept = runCatching { frame(tall)?.visibleBounds?.width() }.getOrNull()?.let { it > device.displayWidth / 2 } == true
        if (!kept || title !in listed()) problems += "3: the default choice was sent with its required question unanswered\n${dump()}"
        problems += topBarProblems("3 choice with the question unanswered", tall)

        // A swipe to the neighbour, whose short card keeps the same bar, and back.
        swipeRow(left = place()?.startsWith("1 ") == true)
        if (!restsOn(shortTitle)) requireVisible(By.res("card-title").text(shortTitle), "the short neighbour alone after a swipe")
        waitForBody(short)
        problems += topBarProblems("4a the short neighbour", short)
        swipeRow(left = place()?.startsWith("1 ") == true)
        if (!restsOn(title)) requireVisible(By.res("card-title").text(title), "the tall card alone after a swipe back")
        waitForBody(tall)
        problems += topBarProblems("4b back from the neighbour", tall)

        // On its side and upright again.
        try {
            device.setOrientationLandscape()
            requireVisible(By.res("card-aside"), "the minus on the card turned on its side")
            picture("top-bar-on-its-side")
            device.setOrientationNatural()
        } finally {
            device.unfreezeRotation()
        }
        val shown = requireVisible(By.res("card-title"), "a card after the turn back upright").text
        val after = listed(shown)
        waitForBody(after)
        problems += topBarProblems("5 turned on its side and back", after)
        // Last, so showing a new neighbour on the way leaves the steps above reading the deck as they always have.
        problems += readingFullScreenProblems(tall)

        requireNoProblems(problems)
    }

    /**
     * INF-16351's approved plan, the captain: "allow the cards to be more "full screen" and those persistent elements become
     * more floating and can disappear when not needed" (`docs/android/reading-nearly-full-screen.md`). On the
     * long card beside its short neighbour, at rest the pager's pill stands at the left of the bottom row with the message
     * box 8 dp after it (its words, Ask first mate, are `PhoneBesideRowScreensTest`'s); from there a drag as the bar leaves
     * and as it returns moves a line by the finger's travel alone (`fingerHoldsTheLine`); a slow drag through the words steps
     * the top bar and that row aside and shows the count on the card's bar, a Tab press brings them back, and a short drag
     * back after a second read does too. The end of the words brings everything back, and on its side the phone keeps the
     * row. The card is left at its top.
     */
    private fun readingFullScreenProblems(card: Listed): List<String> {
        val problems = mutableListOf<String>()
        fun say(words: String) { problems += "full screen: $words" }
        // Beside "1 new" a 320 dp phone leaves the box less than its least width, so the pager stays under the card
        // (`BOX_LEAST`); showing the new card once clears it, then the long card is brought back if it is not the one shown.
        device.findObject(By.res("card-new"))?.let { new ->
            new.tapWhenStill()
            device.wait(Until.gone(By.res("card-new")), 5_000)
        }
        if (!restsOn(card.title, 2_000)) {
            chevron(next = place()?.startsWith("1 ") == true)
            if (!restsOn(card.title)) requireVisible(By.res("card-title").text(card.title), "${card.title} again after its new neighbour")
        }
        waitForBody(card)
        val pill = requireVisible(By.res("card-pager-pill"), "the pager's pill beside the message box").visibleBounds
        val box = requireVisible(By.res("message-box"), "the message box beside the pill").visibleBounds
        if (pill.centerX() >= device.displayWidth / 2) say("the pager's pill is not at the row's left")
        if (box.left < pill.right) say("the message box does not start after the pill")
        if (abs(box.centerY() - pill.centerY()) > dp(8f)) say("the pill and the message box do not share a row")
        picture("full-screen 1 at rest")
        // The plan's "the words do not move on screen while the edges move": a line under the finger travels as far as the
        // finger, as the drag steps the top bar aside and as a drag back brings it again, rather than the bar's height further.
        // They run from rest, before the Tab press below can leave focus in the message box, where the chrome holds still.
        problems += fingerHoldsTheLine(card, up = true)
        problems += fingerHoldsTheLine(card, up = false)

        val area = scroller(frame(card) ?: return problems + "full screen: no frame for ${card.title}\n${dump()}").visibleBounds
        device.swipe(area.centerX(), area.top + area.height() * 2 / 3, area.centerX(), area.top + area.height() / 3, SLOW_STEPS)
        CardNodes.awaitSettled()
        if (!device.wait(Until.gone(By.res("settings-button")), 5_000)) say("the top bar stayed while the words were read")
        val left = device.findObject(By.res("message-box"))?.visibleBounds
        if (left != null && left.top < device.displayHeight && left.height() > 0) say("the message box stayed while the words were read")
        if (!device.wait(Until.hasObject(By.res("card-head-count")), 5_000)) say("the card's bar shows no count")
        picture("full-screen 2 reading")
        // Keyboard focus moving while the chrome is aside brings it back.
        device.pressKeyCode(KeyEvent.KEYCODE_TAB)
        if (!device.wait(Until.hasObject(By.res("settings-button")), 5_000)) say("a Tab press while the chrome was aside did not bring it back")
        device.swipe(area.centerX(), area.top + area.height() * 2 / 3, area.centerX(), area.top + area.height() / 3, SLOW_STEPS)
        CardNodes.awaitSettled()

        device.swipe(area.centerX(), area.top + area.height() / 3, area.centerX(), area.top + area.height() / 2, SLOW_STEPS)
        CardNodes.awaitSettled()
        if (!device.wait(Until.hasObject(By.res("settings-button")), 5_000)) say("the top bar did not come back on a drag back")
        if (!device.wait(Until.hasObject(By.res("message-box")), 5_000)) say("the message box did not come back on a drag back")
        picture("full-screen 3 back")
        // At the end of the words everything is back: the top bar and the row.
        for (attempt in 0 until 12) {
            device.swipe(area.centerX(), area.top + area.height() * 4 / 5, area.centerX(), area.top + area.height() / 5, 10)
            CardNodes.awaitSettled()
            if (device.hasObject(By.res("settings-button"))) break
        }
        if (!device.hasObject(By.res("settings-button"))) say("the end of the words did not bring the top bar back")
        picture("full-screen 4 at the end")
        settle(card, up = false)
        // On its side the phone keeps the same row: the pill at the left, the box after it.
        device.setOrientationLeft()
        val sidePill = device.wait(Until.findObject(By.res("card-pager-pill")), 10_000)?.visibleBounds
        val sideBox = device.findObject(By.res("message-box"))?.visibleBounds
        if (sidePill == null || sideBox == null) say("on its side the pill or the box went missing")
        else if (sideBox.left < sidePill.right || abs(sideBox.centerY() - sidePill.centerY()) > dp(8f)) say("on its side the pill and the box do not share the row")
        picture("full-screen 5 on its side")
        device.setOrientationNatural()
        device.wait(Until.hasObject(By.res("card-pager-pill")), 10_000)
        return problems
    }

    /**
     * Drags the card's words up a third of its scroller, which steps the top bar aside, or down a sixth, which brings it back, and
     * says whether a line in view moved by the finger's travel alone. The finger holds still before it lifts, so no fling
     * moves the words after it.
     */
    private fun fingerHoldsTheLine(card: Listed, up: Boolean): List<String> {
        val step = if (up) "the drag that stepped the top bar aside" else "the drag back that brought the top bar again"
        val barShows = device.wait(Until.hasObject(By.res("settings-button")), 5_000)
        if (barShows != up) return listOf("full screen: the top bar was ${if (up) "away" else "there"} before $step")
        val scroll = frame(card)?.let { runCatching { scroller(it) }.getOrNull() }
            ?: return listOf("full screen: no scroller for ${card.title} before $step")
        val area = scroll.visibleBounds
        val travel = area.height() / if (up) 3 else 6
        // The finger goes down on the line it measures, one of the scroller's own words standing whole in the half the drag
        // leaves from, so the line has the travel's room ahead of it and stays in view to be read again.
        val line = scroll.findObjects(By.text(Pattern.compile("\\S.{3,}"))).firstOrNull { node ->
            val at = runCatching { node.visibleBounds }.getOrNull() ?: return@firstOrNull false
            at.height() > 0 && at.left >= area.left && at.right <= area.right &&
                at.top > area.top + dp(8f) && at.bottom < area.bottom - dp(8f) && (at.centerY() > area.centerY()) == up
        } ?: return listOf("full screen: no line of the words stood in view before $step")
        val words = line.text
        val before = line.visibleBounds
        val x = before.centerX()
        val from = before.centerY()
        val to = if (up) from - travel else from + travel
        device.swipe(arrayOf(Point(x, from), Point(x, to), Point(x, to)), 60)
        CardNodes.awaitSettled()
        val problems = mutableListOf<String>()
        if (device.wait(Until.hasObject(By.res("settings-button")), 5_000) == up) problems += "full screen: $step left the top bar as it was"
        // The words scroll by the bar's own move while it animates, which is no scroll `awaitSettled` waits for.
        val after = runCatching {
            stableTarget<Rect>(interval = 250) {
                device.findObjects(By.text(words)).mapNotNull { runCatching { it.visibleBounds }.getOrNull() }
                    .minByOrNull { abs(it.centerX() - before.centerX()) }
            }
        }.getOrNull()
        // Compose takes its few dp of touch slop from the travel; the bar's height is several times that.
        val moved = after?.let { it.top - before.top }
        if (moved == null) problems += "full screen: the line \"$words\" left the screen under $step"
        else if (abs(abs(moved) - travel) > dp(16f) || (moved < 0) != up) {
            problems += "full screen: under $step a line moved $moved px for the finger's ${if (up) -travel else travel}"
        }
        return problems
    }

    /**
     * The shown card's layout after one step: what stays in place, where the minus sits and whether every choice can be
     * pressed; the card is left scrolled back to its top.
     */
    private fun topBarProblems(step: String, card: Listed): List<String> {
        val problems = mutableListOf<String>()
        fun say(words: String) { problems += "$step: $words" }
        settle(card, up = false)
        val frame = frame(card) ?: return listOf("$step: no frame for ${card.title}\n${dump()}")
        val minus = frame.findObject(By.res("card-aside")) ?: return listOf("$step: no minus on ${card.title}\n${dump()}")
        val inside = frame.visibleBounds
        val scroll = scroller(frame).visibleBounds
        val atRest = minus.visibleBounds
        // The bar's line: the kind of card leads it where the card names one, then the task's key, then the title.
        val line = (frame.findObject(By.res("card-kind")) ?: frame.findObject(By.res("card-task-key"))
            ?: card.key?.let { frame.findObject(By.text(it)) } ?: frame.findObject(By.res("card-title")))?.visibleBounds
        val stays = scroll.top - inside.top
        // The bar's own height, with the card's 1 dp top edge drawn above it.
        if (abs(stays - dp(TOUCH_ROW_DP)) > dp(1f) + 1) {
            say("%.1f dp stays in place above the card's scroller, not one %.0f dp bar".format(stays / density, TOUCH_ROW_DP))
        }
        if (line == null) say("no line for the minus to sit on")
        else if (abs(atRest.exactCenterY() - line.exactCenterY()) > dp(1f)) {
            say("the minus's centre is %.1f dp from its line's centre".format((atRest.exactCenterY() - line.exactCenterY()) / density))
        }
        val atRestChoices = card.actions.filter { pressable(card, it) }.toSet()
        if (card.actions.isEmpty()) say("no choice is drawn")
        // A body that runs past the scroller's foot at rest is taller than the room under the bar, so its end hides the title.
        val bodyRunsPast = frame.findObject(body())?.visibleBounds?.let { it.bottom >= scroll.bottom - 1 } == true
        picture("top-bar $step at rest")
        settle(card, up = true)
        picture("top-bar $step at the end")
        val end = frame(card) ?: return problems + "$step: the frame went away at the body's end\n${dump()}"
        val moved = end.findObject(By.res("card-aside"))?.visibleBounds
        if (moved == null) say("the minus scrolled out of view as the body scrolled to its end")
        else if (abs(moved.top - atRest.top) > 1) say("the minus moved %.1f dp as the body scrolled to its end".format((moved.top - atRest.top) / density))
        val titleEnd = end.findObject(By.res("card-title"))?.visibleBounds
        if (bodyRunsPast && titleEnd != null && titleEnd.bottom > scroller(end).visibleBounds.top + 1) {
            say("the title stayed in view with the body scrolled to its end")
        }
        for (choice in card.actions) if (choice !in atRestChoices && !pressable(card, choice)) {
            say("card-action-$choice cannot be pressed at rest or at the body's end")
        }
        settle(card, up = false)
        return problems
    }

    /**
     * Scrolls the card to its end, then back toward its top a little at a time, until `target` shows inside it, whole
     * where `whole`, and answers it. A node the card scrolled past its foot still reads with its place below the card,
     * where a press lands on whatever is drawn there.
     */
    private fun reveal(card: Listed, target: BySelector, why: String, whole: Boolean = false): UiObject2 {
        settle(card, up = true)
        repeat(40) {
            val shown = frame(card, 2_000)
            val area = shown?.let { runCatching { scroller(it).visibleBounds }.getOrNull() }
            if (shown != null && area != null) {
                runCatching { shown.findObject(target)?.takeIf { inside(it.visibleBounds, area, whole) } }.getOrNull()?.let { return it }
                device.swipe(area.centerX(), area.top + area.height() / 3, area.centerX(), area.top + area.height() * 2 / 3, SLOW_STEPS)
                CardNodes.awaitSettled()
            }
        }
        fail("Never showed inside the card: $why\n${dump()}")
        error("unreachable")
    }

    private companion object {
        /** A slow drag, about 200 ms, that moves the card by the drag's own length with little fling. */
        const val SLOW_STEPS = 40
    }
}
