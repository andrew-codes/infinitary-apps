package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `cards-form` part (scripts/android-test-plan.ts), what the iPhone's `testCardForm` checks: a card's body runs
 * inside its boundary, where an effect, the network, its parent and native code all refuse it, its scripts find no
 * WebRTC connection to make in its frame or in frames they make, its own library runs the compiled engine it names, and a
 * press that tries to leave the card goes nowhere;
 * the card's own controls keep a full touch area; the default choice waits for the
 * required answer; a sideways swipe on the head or the body changes cards, while a sideways drag on the body's own slider
 * moves the slider, one straight up from it scrolls the card and leaves the slider as it was, and an upward drag leaves
 * the card where it is; a held press on a choice's words picks it; the answers and the staged value given before
 * paging away and back leave together with the choice; and a card's choices and a note's button take no press until
 * its body has drawn, then light, and the default still waits for the body's required answer. Revising the same
 * decision keeps its height but withholds the signal and the default until the replacement draws.
 *
 * Data: the disposable test home's cards fixture: the harbour choice with its required question, slider and staged
 * chart, the chart card and the tide note; then a crewmate's decision and note whose bodies wait for their project
 * typeface, which the home holds. Completion: the computer records the choice with North Basin and the chart staged at
 * zoom 2, nothing leaked out of the body, and no press on an undrawn card reached the computer.
 */
@RunWith(AndroidJUnit4::class)
class CardsFormJourney : Journey() {
    @Test fun cardForm() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("cards-fixture")
        val choice = fixture.getString("choice")
        val chart = fixture.getString("conversation")
        showCard(choice)
        // The shown card is told by its own frame, which keeps the card's name; the scroller under its bar is named alike
        // on every card.
        val choiceCard = shownCard()?.resourceName ?: throw AssertionError("The choice has no frame of its own\n${dump()}")
        reveal(By.text(BOUNDARY), "the body's boundary words")
        // Revealing the words can scroll the head, and its minus, off the card.
        toTop()

        // The card's own controls keep Android's 48 dp touch area, as the iPhone's keep 44 points.
        val least = (48 * instrumentation.targetContext.resources.displayMetrics.density).toInt() - 1
        fun roomy(bounds: Rect, what: String) =
            assertTrue("$what is ${bounds.width()} by ${bounds.height()} px, under 48 dp\n${dump()}", bounds.width() >= least && bounds.height() >= least)
        roomy(requireVisible(By.res("card-aside"), "the card's minus").visibleBounds, "The minus")
        val pager = requireVisible(By.res("card-pager"), "the pager")
        assertTrue("The pager is ${pager.visibleBounds.height()} px tall\n${dump()}", pager.visibleBounds.height() >= least)
        // Between the chevrons the count opens the stack's menu (INF-13695), a press of its own.
        val count = requireVisible(By.res("card-pager-count"), "the pager's count")
        roomy(count.visibleBounds, "The count")
        val chevrons = pager.children.filter { it.isClickable && it.resourceName != "card-pager-count" }
        assertEquals("The pager has its two chevrons\n${dump()}", 2, chevrons.size)
        chevrons.forEach { roomy(it.visibleBounds, "A chevron") }
        picture("card-form-before-answer")

        reveal(By.text("Day chart"), "the body's light-theme words")
        // INF-14701: no way the card's own scripts run finds a WebRTC connection, and the STUN and TURN server they name
        // hears nothing.
        val webRtc = runCatching { reveal(By.text(WEBRTC_REFUSED), "the body's WebRTC line", timeout = 20_000) }
        val before = home("card-state", method = "GET")
        val heard = before.getJSONArray("webrtc")
        assertTrue("The body's WebRTC line never read $WEBRTC_REFUSED; its server heard $heard\n${dump()}", webRtc.isSuccess)
        assertEquals("The body's WebRTC server heard $heard", 0, heard.length())
        // INF-17658's plan, section 3: the body's own library runs the compiled engine it names, and is given no other file.
        reveal(By.text(ENGINE_COUNTED), "the body's engine line", timeout = 20_000)
        assertEquals("Nothing left the body before a press", 0, before.getInt("leaks"))
        eventually("The shown card is marked seen on the computer") { channels().contains("inf:cards:seen-update") }
        reveal(By.text("Try to leave the card"), "the body's leave button").tapWhenStill()
        // A loaded body cannot navigate away or reach the loopback address; the form below still works.
        reveal(By.text(BOUNDARY), "the boundary words after the leave press")
        assertEquals("A press that tries to leave the card leaks nothing", 0, home("card-state", method = "GET").getInt("leaks"))
        assertTrue("Nothing was chosen\n${dump()}", "inf:cards:act" !in channels())

        // The default choice waits for the required harbour.
        reveal(By.res("card-action-choose"), "the default choice").tapWhenStill()
        seeText("Answer each required question first.")
        assertTrue("A refused default sends no choice", home("card-state", method = "GET").isNull("choice"))

        // The pager keeps each card's scroll, and the harness's showCard reads the head, so the card goes back to its top.
        toTop()
        showCard(chart)
        showCard(choice)
        // A sideways swipe on the head brings the next card, and one inside the body the card before.
        val first = place()
        swipe(requireVisible(By.res("card-title").text(choice), "the choice's title").visibleBounds.centerY(), 0.9f, 0.1f)
        waitForRow(chart) { place() != first }
        val body = requireVisible(By.clazz("android.webkit.WebView").hasDescendant(By.text(CHART_WORDS)), "the chart card's body")
        val second = place()
        swipe(body.visibleBounds.top + dp(24), 0.3f, 0.95f)
        waitForRow(choice) { place() != second }
        picture("card-row")

        // A drag that starts on the body's own slider moves the slider and never the card. The finger rests on the slider
        // for 50 ms, then drags slowly for 600 ms, as the iPhone's press and slow drag do.
        val shownPlace = place()
        val depth = sliderOnCard()
        requireVisible(By.text("Chart depth 8"), "the slider at the fixture's depth before the drag", 2_000)
        val from = Point(depth.left + depth.width() * 8 / 10, depth.centerY())
        val to = depth.left + depth.width() / 20
        device.swipe(arrayOf(from, from) + (1..12).map { Point(from.x + (to - from.x) * it / 12, from.y) }, 10)
        CardNodes.awaitSettled()
        assertEquals("A drag on the body's slider changed cards\n${dump()}", choiceCard, shownCard()?.resourceName)
        assertEquals("A drag on the body's slider changed cards\n${dump()}", shownPlace, place())
        val moved = requireVisible(By.text(Pattern.compile("Chart depth (?!8$)\\d+")), "the slider at a new depth after the drag", 2_000).text
        // A drag straight up that starts on the slider at 80%, away from where the drag above left it, scrolls the card
        // and leaves the slider at its new depth, as on the iPhone, whose slider takes only a drag that starts on its thumb.
        val track = sliderOnCard()
        val unscrolled = shownWords(shownColumn() ?: throw AssertionError("The choice has no column\n${dump()}"))
        val up = track.left + track.width() * 8 / 10
        device.swipe(up, track.centerY(), up, track.centerY() - 200, 40)
        CardNodes.awaitSettled()
        assertTrue("A drag up from the slider left the card unscrolled\n${dump()}", shownColumn()?.let { shownWords(it) } != unscrolled)
        assertEquals("A drag up from the slider changed cards\n${dump()}", choiceCard, shownCard()?.resourceName)
        val after = reveal(By.text(Pattern.compile("Chart depth \\d+")), "the slider's depth after a drag up from it").text
        assertEquals("A drag up from the slider set its value\n${dump()}", moved, after)
        // The upward drag and the picks below read the card from its top, where the harbour choices show.
        toTop()
        val row = requireVisible(By.res("card-row"), "the card row").visibleBounds
        device.swipe(row.centerX(), row.top + row.height() * 6 / 10, row.centerX() - 30, row.top + row.height() * 6 / 10 - 160, 40)
        CardNodes.awaitSettled()
        assertEquals("An upward drag on the card changed cards\n${dump()}", choiceCard, shownCard()?.resourceName)
        assertEquals("An upward drag on the card changed cards\n${dump()}", shownPlace, place())

        // A finger held on a choice's words picks it, however long it stays down; the tap on North Basin then moves
        // the pick, so the answer that leaves is North Basin.
        reveal(By.text("South Basin"), "South Basin").tapWhenStill(1_500)
        home("draft-wait", body = """{"card":"choice","answers":{"harbour":["south"]}}""")
        reveal(By.text("North Basin"), "North Basin").tapWhenStill()
        reveal(By.text("Move the marker"), "the marker button").tapWhenStill()
        reveal(By.text("Marker inside the harbour"), "the moved marker")
        // The phone's draft holds the pick before paging can rebuild the body.
        home("draft-wait", body = """{"card":"choice","answers":{"harbour":["north"]}}""")
        picture("card-form-picked")
        toTop()
        chevron(next = true)
        cardTitle(chart)
        chevron(next = false)
        cardTitle(choice)

        reveal(By.res("card-action-choose"), "the default choice").tapWhenStill()
        assertTrue("The chosen card left Home\n${dump()}", waitForGone(By.res(choiceCard)))
        val past = eventually("The computer recorded the choice") { home("card-state", method = "GET").optJSONObject("choice") }
        val answers = past.getJSONArray("answers")
        assertEquals("The answer that left is North Basin: $past", listOf("north"), values(answers, "harbour"))
        val staged = values(answers, "chart").firstOrNull() ?: throw AssertionError("The staged chart did not leave with the choice: $past")
        assertEquals("The chart left staged at zoom 2: $past", 2, JSONObject(staged).getInt("zoom"))
        assertEquals("choose", past.getJSONObject("ending").getString("actionId"))

        // INF-14156: a card's choices and a note's button take no press until its body has drawn at its height. Each
        // body here waits for its project typeface, which the home holds, so both stand undrawn until it lets the font go.
        home("hold-card-action", body = """{"channel":"inf:cards:typeface"}""")
        val late = home("late-font-cards")
        val decision = late.getString("decision")
        val note = late.getString("note")
        val lateCards = cardIds(decision, note)
        showCard(decision)
        home("card-action-held")
        val send = requireVisible(By.res("card-action-send"), "the undrawn decision's default")
        val wait = requireVisible(By.res("card-action-wait"), "the undrawn decision's Not now")
        assertTrue("The held decision reported readiness", !device.hasObject(By.res("frame-drawn")))
        picture("card-form-undrawn-decision")
        assertTrue("The default takes a press before its body drew\n${dump()}", !send.isEnabled)
        assertTrue("Not now takes a press before its body drew\n${dump()}", !wait.isEnabled)
        wait.tapWhenStill()
        showCard(note)
        val gotIt = requireVisible(By.res("note-done"), "the undrawn note's button")
        assertTrue("The held note reported readiness", !device.hasObject(By.res("frame-drawn")))
        picture("card-form-undrawn-note")
        assertTrue("The note's button takes a press before its body drew\n${dump()}", !gotIt.isEnabled)
        gotIt.tapWhenStill()
        CardNodes.awaitSettled()
        assertEquals("A press before the body drew sent a change", emptyList<String>(), sentFor(lateCards))
        home("release-card-action")

        reveal(By.text(late.getString("line")), "the note's words once its font loaded")
        requireVisible(By.res("frame-drawn").hasDescendant(By.res("note-done")), "the ready note")
        eventually("The note's button never lit once its body drew") { device.findObject(By.res("note-done"))?.isEnabled }
        showCard(decision)
        eventually("The default never lit once its body drew") { device.findObject(By.res("card-action-send"))?.isEnabled }
        requireVisible(By.res("frame-drawn").hasDescendant(By.res("card-action-send")), "the ready decision")
        picture("card-form-drawn-decision")
        // A press once the body drew reads its first answers, so the required reader still stops the default.
        reveal(By.res("card-action-send"), "the drawn decision's default").tapWhenStill()
        seeText("Answer each required question first.")
        assertEquals("A refused default sent a change", emptyList<String>(), sentFor(lateCards))

        toTop()
        // A new offer replaces the WebView but keeps its place. A first mount alone cannot catch a stale draw.
        val original = shownCard()?.resourceName ?: throw AssertionError("Missing survey frame")
        home("hold-card-action", body = """{"channel":"inf:cards:typeface"}""")
        val revision = home("late-font-revision")
        home("card-action-held")
        showCard(revision.getString("decision"))
        assertEquals("The survey must be revised in place", original, shownCard()?.resourceName)
        val bodyHeight = eventually("The revised survey lost the previous body's place") {
            shownColumn()?.findObject(By.clazz("android.webkit.WebView"))?.visibleBounds?.height()?.takeIf { it > dp(48) }
        }
        assertTrue("The revision inherited readiness at $bodyHeight px", !device.hasObject(By.res("frame-drawn")))
        assertTrue("The revised default lit while its font was held", !reveal(By.res("card-action-send"), "the revised default").isEnabled)
        home("release-card-action")
        reveal(By.text(revision.getString("survey")), "the revised survey once its font loaded", WAIT_MS)
        reveal(By.res("card-action-send"), "the revised default after release")
        requireVisible(By.res("frame-drawn").hasDescendant(By.res("card-action-send").enabled(true)), "the ready revised decision")
    }

    /** The ids of the cards with these titles on the computer's stack. */
    private fun cardIds(vararg titles: String): Set<String> {
        val cards = home("card-state", method = "GET").getJSONArray("cards")
        val ids = (0 until cards.length()).map { cards.getJSONObject(it) }.filter { it.optString("title") in titles }.map { it.getString("id") }
        assertEquals("The computer holds the cards ${titles.toList()}", titles.size, ids.size)
        return ids.toSet()
    }

    /** Each choice, close or note's done the phone sent for one of `cards`, as its channel and card. */
    private fun sentFor(cards: Set<String>): List<String> {
        val calls = home("card-state", method = "GET").getJSONArray("calls")
        return (0 until calls.length()).map { calls.getJSONObject(it) }
            .filter { it.getString("channel") in CHANGES && it.getJSONArray("args").optString(0) in cards }
            .map { "${it.getString("channel")} ${it.getJSONArray("args").optString(0)}" }
    }

    /** The channels of every card change the phone sent the home. */
    private fun channels(): List<String> {
        val calls = home("card-state", method = "GET").getJSONArray("calls")
        return (0 until calls.length()).map { calls.getJSONObject(it).getString("channel") }
    }

    private fun values(answers: JSONArray, name: String): List<String> {
        for (index in 0 until answers.length()) {
            val answer = answers.getJSONObject(index)
            if (answer.optString("name") != name) continue
            val values = answer.optJSONArray("values") ?: return emptyList()
            return (0 until values.length()).map { values.getString(it) }
        }
        return emptyList()
    }

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    /** The pager's "N of M", read fresh. */
    /** The shown card's place in the row: the pager's count, or the card bar's own while reading stepped the pager aside. */
    private fun place(): String? = runCatching {
        device.findObject(By.res("card-head-count"))?.text
            ?: waitFor(By.res("card-pager"), 2_000)?.findObject(By.text(Pattern.compile("\\d+ of \\d+")))?.text
    }.getOrNull()

    private fun chevron(next: Boolean) {
        val chevrons = requireVisible(By.res("card-pager"), "the pager").children.filter { it.isClickable }
        (if (next) chevrons.last() else chevrons.first()).tapWhenStill()
    }

    /** A sideways swipe across the card row at `y`, from and to these shares of its width. */
    private fun swipe(y: Int, from: Float, to: Float) {
        val row = requireVisible(By.res("card-row"), "the card row").visibleBounds
        device.swipe((row.left + row.width() * from).toInt(), y, (row.left + row.width() * to).toInt(), y, 12)
    }

    /**
     * Finds what matches on the shown card, scrolling the card down and then up until it lies inside the card's column.
     * A body's nodes report bounds past the column's clip, over the pager and the message box, so a match found there
     * is still hidden and a press on it lands on whatever is drawn over it.
     */
    private fun reveal(selector: BySelector, why: String, timeout: Long = 2_000): UiObject2 {
        waitFor(selector, timeout)
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until 12) {
                onCard(selector)?.let { return it }
                if (!scrollCard(direction)) break
            }
        }
        return onCard(selector) ?: throw AssertionError("Never showed inside the shown card: $why\n${dump()}")
    }

    /** The match lying wholly inside the shown card's column, rather than on a neighbour's edge beside it or under its clip. */
    private fun onCard(selector: BySelector): UiObject2? = runCatching {
        val column = shownColumn()?.visibleBounds ?: return null
        device.findObjects(selector).firstOrNull {
            val bounds = it.visibleBounds
            bounds.centerX() in column.left..column.right && bounds.top >= column.top && bounds.bottom <= column.bottom
        }
    }.getOrNull()

    /**
     * The body's slider, scrolled whole inside the shown card's column first: a body's nodes report bounds past the
     * column's clip, so a slider below the card's fold reads as found while the pager covers it, and a drag there misses it.
     */
    private fun sliderOnCard(): Rect {
        val selector = By.clazz("android.widget.SeekBar")
        reveal(selector, "the body's Chart depth slider")
        val column = shownColumn()?.visibleBounds ?: throw AssertionError("The choice has no column of its own\n${dump()}")
        val slider = CardNodes.reveal(device) {
            runCatching { device.findObjects(selector).firstOrNull { it.visibleBounds.centerX() in column.left..column.right }?.visibleBounds }.getOrNull()
        }
        if (slider == null || slider.top < column.top || slider.bottom > column.bottom) {
            throw AssertionError("The Chart depth slider never came inside the card at $column: $slider\n${dump()}")
        }
        return slider
    }

    /**
     * Drags the shown card one step in `direction`, answering false once nothing on it moved. The drag runs down the
     * card's own margin, beside the body, so it lands on none of the body's controls, whose scripts hear a touch that
     * does, and a vertical drag never pages the row.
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

    private fun toTop() {
        for (step in 0 until 16) if (!scrollCard(Direction.UP)) break
    }

    /** The shown card's frame: the widest card on the row, the one holding a card scroller. */
    private fun shownCard(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.res(Pattern.compile("card-.+")).hasChild(By.res("card-scroll")))
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    /** The shown card's scroller, which holds everything on the card below its bar. */
    private fun shownColumn(): UiObject2? = runCatching { shownCard()?.findObject(By.res("card-scroll")) }.getOrNull()

    private fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(Pattern.compile(".+"))).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    private companion object {
        const val BOUNDARY = "effect refused · network refused · parent refused · native refused"
        /** The body's WebRTC line once every way its scripts tried was refused (tests/e2e/scenarios/cardWebRtc.ts). */
        const val WEBRTC_REFUSED = "WebRTC refused"
        /** The body's engine line once its library ran the engine it names (tests/helpers/phoneChoiceCard.ts). */
        const val ENGINE_COUNTED = "Engine counted 5 · other file refused"
        const val CHART_WORDS = "The survey is ready for your reply."
        val CHANGES = setOf("inf:cards:act", "inf:cards:close", "inf:cards:note-done")
    }
}
