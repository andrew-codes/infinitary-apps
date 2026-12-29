package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.app.PhoneLayout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-notes` part (scripts/android-test-plan.ts), what the iPhone's `testCardNotes` checks: INF-3296, the captain:
 * "something closer to lavish-axi where a small popover shows when i annotate something. i can then either queue it
 * as-is, or add a comment along with it. then i can queue multiple things before a final send", and "when i only
 * annotated a range of text, it should be only the range of text that gets highlighted"; INF-3746's "keeping the focused
 * text input in viewport not scrolled away"; INF-4353, Annotate on a card the pager moved to; and "after the "point at"
 * annotation selects an element, we should deactivate annotation"; and INF-19245's "selecting some text in a card and then
 * press annotate no longer works - doesn't do anything", on words in a boxed row; and INF-19379, a cancelled note's
 * words left selected.
 *
 * Data: a first mate card whose body holds two paragraphs, a list, a boxed row and a fold, behind a card shown ahead of
 * it. Completion: the pager moves to the notes card, and words long-pressed there open the note editor from the
 * selection's Annotate, and after its Cancel a long press beside those words opens it again; words long-pressed in the
 * boxed row and in the fold's title each open it naming them; Point at, then a tap on the first paragraph, opens the note editor under it inside the card, which stays whole in view above
 * the keyboard and queues one note with a comment, and Point at is off once it picked; words long-pressed in the second
 * paragraph open it again and it queues as-is; on its side the editor's comment stays in view too; the field counts two
 * notes not sent; one send empties the field's queue, turns the card to its back and gives the computer one captain line
 * holding a paragraph note with its comment and a text note with its range; the thread on the card's back names both
 * notes, and a press on one turns the card to its face and brings its paragraph into view.
 */
@RunWith(AndroidJUnit4::class)
class CardsNotesJourney : Journey() {
    @Test fun notesGoWithAReply() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("note-card")
        val lead = fixture.getString("lead")
        val title = fixture.getString("title")
        val part = fixture.getString("part")
        val words = fixture.getString("words")

        // INF-4353: the pager moves from the card shown first to the notes card, and Annotate works there before
        // anything else on that card is touched.
        requireVisible(By.res("card-title").text(lead), "$lead, the card shown first", REACH_MS)
        showCard(title)
        waitForShownBodyRevealed()
        annotate(words)
        requireVisible(By.res("note-editor"), "Annotate on a card the pager moved to opens the note editor")
        picture("0-annotate-after-paging")
        tap(By.res("note-cancel"))
        assertTrue("Cancel leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))
        // INF-19379: Cancel leaves none of the note's words selected, so a long press beside them opens its menu at once.
        annotate(words, across = 0.2f)
        requireVisible(By.res("note-editor"), "Annotate beside a cancelled note's words opens the note editor")
        tap(By.res("note-cancel"))
        assertTrue("Cancel leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))

        for ((outside, name) in listOf(fixture.getString("row") to "0a-annotate-a-boxed-row", fixture.getString("fold") to "0b-annotate-a-fold-title")) {
            annotate(outside)
            val named = requireVisible(By.res("note-excerpt"), "the words the note names in \"$outside\"").text.orEmpty()
            assertTrue("The editor names \"$named\", not words of \"$outside\"", named.isNotEmpty() && outside.contains(named))
            picture(name)
            tap(By.res("note-cancel"))
            assertTrue("Cancel leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))
        }

        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "point-at") }
        tap(By.res("point-at"))
        if (!CardNodes.waitUntil(WAIT_MS) { device.findObject(By.res("point-at"))?.let { it.isSelected || it.isChecked } == true })
            fail("Point at never turned on\n${dump()}")
        picture("0-point-at-on")
        val paragraph = press(part)
        val editor = requireVisible(By.res("note-editor"), "Point at opens the note editor")
        val comment = requireVisible(By.res("note-comment"), "the note's comment field")
        val excerpt = requireVisible(By.res("note-excerpt"), "the words the note names").text.orEmpty()
        assertTrue("The editor names $excerpt\n${dump()}", excerpt.startsWith("The release window"))
        val card = requireVisible(By.res(CARD_PAGE), "the notes card").visibleBounds
        val frame = editor.visibleBounds
        assertTrue("The editor $frame runs past the card $card", card.left <= frame.left && frame.right <= card.right)
        assertTrue("The editor $frame covers its part $paragraph", frame.top >= paragraph.bottom - 1)
        val heading = editorHeading()?.height() ?: 0
        assertTrue("The editor opened with no heading in view\n${dump()}", heading > 0)
        comment.tapWhenStill()
        commentAboveKeyboard("note comment under its part")
        if (!CardNodes.waitUntil(WAIT_MS) { editorHeading()?.height() == heading })
            fail("The keyboard left the editor's heading ${editorHeading()} cut, $heading px tall when it opened\n${dump()}")
        val said = "Say which check this waits for."
        requireVisible(By.res("note-comment"), "the note's comment field").text = said
        if (!CardNodes.waitUntil(WAIT_MS) { device.findObject(By.res("note-comment"))?.text == said }) fail("The comment never held its words\n${dump()}")
        picture("1-editor-with-a-comment")
        tap(By.res("note-queue"))
        assertTrue("Queue leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))
        assertEquals("1 note not sent", requireVisible(By.res("queued-notes-count"), "the queued notes' count").text)
        assertFalse("Point at stayed on after its pick\n${dump()}", requireVisible(By.res("point-at"), "Point at").let { it.isSelected || it.isChecked })
        picture("1a-point-at-off-after-its-pick")

        annotate(words)
        requireVisible(By.res("note-editor"), "Annotate opens the note editor")
        picture("2-editor-on-selected-words")
        tap(By.res("note-queue"))
        assertTrue("Queue leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))
        if (!CardNodes.waitUntil(WAIT_MS) { device.findObject(By.res("queued-notes-count"))?.text == "2 notes not sent" })
            fail("The count never read 2 notes not sent\n${dump()}")
        // The list comes into view as each note joins, so both rows are on the screen's tree: a row the card has scrolled
        // away is not.
        if (!CardNodes.waitUntil(WAIT_MS) { CardNodes.read(instrumentation).count { it.id == "queued-note" } == 2 })
            fail("The queued list never showed both notes\n${dump()}")

        // The layout a quarter turn shows, read before the turn: the turned window's height is the upright one's width.
        val density = instrumentation.targetContext.resources.displayMetrics.density
        if (device.displayWidth / density < PhoneLayout.REGULAR_HEIGHT) {
            try {
                device.setOrientationLeft()
                assertTrue("Turned, the app shows the layout read before the turn", device.displayWidth > device.displayHeight)
                // The turn makes the window again, so the notes card is back on the pager before anything on it is read.
                requireVisible(By.res(CARD_PAGE), "the notes card on its side", REACH_MS)
                waitForShownBodyRevealed()
                CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "point-at") }
                tap(By.res("point-at"))
                press(part)
                val turned = requireVisible(By.res("note-editor"), "Point at opens the note editor on its side")
                tap(By.res("note-comment"))
                commentAboveKeyboard("note comment, on its side")
                val side = requireVisible(By.res(CARD_PAGE), "the notes card on its side").visibleBounds
                assertTrue("The editor ${turned.visibleBounds} runs past the card $side on its side", side.contains(turned.visibleBounds))
                requireVisible(By.res("note-excerpt"), "the words the note names, on its side")
                picture("3-note-comment-on-its-side")
                if (CardNodes.keyboard(instrumentation) != null) back()
                tap(By.res("note-cancel"))
                assertTrue("Cancel leaves the note editor up\n${dump()}", waitForGone(By.res("note-editor")))
            } finally {
                device.setOrientationNatural()
                device.unfreezeRotation()
            }
            // The turn back makes the window again too, and while it does the screen has no root to read, so a scroll
            // asked for then finds no card and moves nothing. The upright card stands taller than it is wide.
            val upright = CardNodes.waitUntil(REACH_MS) {
                device.findObject(By.res(CARD_PAGE))?.visibleBounds?.let { it.height() > it.width() } == true
            }
            if (!upright) fail("The notes card never stood upright again after the turn back\n${dump()}")
            waitForShownBodyRevealed()
        }

        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-send") }
        tap(By.res("card-send").enabled(true))
        requireVisible(By.res("card-back"), "the card's back, which the send turned to")
        // The queued notes sit right above the field, so with room above the field in view a note left unsent would show.
        val room = (QUEUE_ROOM_DP * density).toInt()
        val unsentGone = CardNodes.waitUntil(WAIT_MS) {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply")?.let { Rect(it.left, it.top - room, it.right, it.bottom) } }
            !device.hasObject(By.res("queued-note")) && !device.hasObject(By.res("queued-notes-count"))
        }
        if (!unsentGone) fail("The sent notes still show as not sent\n${dump()}")
        // On the card's back the sent line names each note. The back draws the thread the computer pushed, so once both
        // show the computer's own line is read once: the part with its comment, the words with their range.
        if (!CardNodes.waitUntil(REACH_MS) { sentNotes(part) != null }) fail("The sent line never named both notes\n${dump()}")
        picture("4-notes-in-the-thread")
        val lines = home("note-thread", method = "GET").getJSONArray("messages")
        val line = (0 until lines.length()).map { lines.getJSONObject(it) }.lastOrNull { it.optString("who") == "captain" }
        val notes = line?.optJSONArray("notes")
        assertNotNull("The reply carried no notes: $line", notes)
        assertEquals("The reply did not carry both notes: $notes", 2, notes!!.length())
        val all = (0 until notes.length()).map { notes.getJSONObject(it) }
        val whole: JSONObject? = all.firstOrNull { !it.has("span") }
        val ranged: JSONObject? = all.firstOrNull { it.has("span") }
        assertEquals(said, whole?.optString("comment"))
        assertEquals("paragraph", whole?.optString("kind"))
        assertEquals("", ranged?.optString("comment"))
        val excerptWords = ranged?.optString("excerpt").orEmpty()
        assertFalse("The text note names no words", excerptWords.isEmpty())
        assertTrue("The text note's words $excerptWords are not in the paragraph", words.contains(excerptWords))
        // The upper row is the paragraph's note, queued first.
        tap(By.res("thread-note"))
        // A note the body could not show says so on the back, which has turned away by then, so the paragraph in view is
        // what says the body showed it.
        assertTrue("The note did not turn the card to its face\n${dump()}", waitForGone(By.res("card-back")))
        if (!CardNodes.waitUntil(WAIT_MS) { textBounds(part) != null }) fail("The noted paragraph is not in view\n${dump()}")
        picture("5-note-revealed-on-the-face")
    }

    /**
     * Long-presses words in the body, so the page selects them, and chooses Annotate from the selection's menu; [across]
     * is how far across their bounds the press lands.
     */
    private fun annotate(words: String, across: Float = 0.5f) {
        val bounds = CardNodes.reveal(device) { textBounds(words) } ?: run { fail("The card never shows \"$words\"\n${CardNodes.tree(instrumentation)}"); error("unreachable") }
        val x = bounds.left + (bounds.width() * across).toInt()
        waitForPoint(x, bounds.centerY())
        device.swipe(x, bounds.centerY(), x, bounds.centerY(), LONG_PRESS_STEPS)
        repeat(MORE_MENUS) {
            waitFor(By.text("Annotate"), 2_000)?.let { it.tapWhenStill(); return }
            val more = waitFor(By.desc("More options"), 1_000) ?: return@repeat
            more.tapWhenStill()
        }
        fail("The selection offers no Annotate\n${dump()}")
    }

    /**
     * Brings both sent notes' rows whole into the back's thread, and answers where they stand, or null while they do not
     * show whole yet. The thread follows its foot, where the sent line comes, and on a small phone the computer's answer
     * under it pushes the line's first note above the thread's top, so each call moves the thread's lines once, by what
     * the row cut at an edge, or the one missing, needs: the paragraph's note, naming [part], comes first. The screen's
     * tree holds only what the thread shows, a row cut at its edge with its cut bounds, so a row counts once its whole
     * press target is on the screen.
     */
    private fun sentNotes(part: String): Rect? {
        val density = instrumentation.targetContext.resources.displayMetrics.density
        val whole = (NOTE_ROW_DP * density).toInt()
        val pad = (ROW_PAD_DP * density).toInt()
        val frame = device.findObject(By.res("card-thread"))?.visibleBounds ?: return null
        val rows = device.findObjects(By.res("thread-note")).map { it.visibleBounds }.filter { !it.isEmpty }.sortedBy { it.top }
        if (rows.isEmpty()) return null
        if (rows.size == 2 && rows.all { it.height() >= whole }) return Rect(rows[0]).apply { union(rows[1]) }
        val upper = rows.first()
        val lower = rows.last()
        val by = when {
            rows.size == 1 && upper.height() >= whole -> {
                val first = device.findObject(By.res("thread-note").hasDescendant(By.textContains(part)))?.visibleBounds == upper
                if (first) -(whole + pad) else whole + pad
            }
            upper.height() < whole && upper.top <= frame.top + 1 -> whole - upper.height() + pad
            else -> -(whole - lower.height() + pad)
        }
        dragThread(frame, by, density)
        return null
    }

    /**
     * Drags the back's thread `by` pixels, its lines down for a positive step, with the finger in the thread's own margin
     * beside its lines. It rests before the lift, so the thread stops where the finger left it instead of flinging on.
     */
    private fun dragThread(frame: Rect, by: Int, density: Float) {
        val x = frame.left + (THREAD_MARGIN_DP * density).toInt()
        val edge = (DRAG_EDGE_DP * density).toInt()
        val travel = kotlin.math.abs(by) + (SLOP_DP * density).toInt()
        val foot = minOf(frame.bottom, CardNodes.gestureTop(instrumentation) ?: frame.bottom)
        val (from, to) = if (by > 0) frame.top + edge to frame.top + edge + travel else foot - edge to foot - edge - travel
        device.swipe(arrayOf(Point(x, from), Point(x, to), Point(x, to)), DRAG_STEPS)
        CardNodes.awaitSettled()
    }

    /** Presses the body's words once the card shows them, and answers where they stood. */
    private fun press(words: String): Rect {
        val bounds = CardNodes.reveal(device) { textBounds(words) } ?: run { fail("The card never shows \"$words\"\n${CardNodes.tree(instrumentation)}"); error("unreachable") }
        device.tapWhenStill(bounds.centerX(), bounds.centerY())
        return bounds
    }

    private fun textBounds(words: String): Rect? =
        CardNodes.topmost(instrumentation).firstOrNull { it.label == words && it.visible && !it.bounds.isEmpty }?.bounds

    /**
     * The open editor's heading as it shows, cut where the card's top cuts it. The emulator's 320 by 640 dp screen has room
     * for the whole editor above the keyboard, so the card keeps it whole there, as it keeps a reply that types.
     */
    private fun editorHeading(): Rect? = device.findObject(By.res("note-editor"))?.findObject(By.textStartsWith("Annotate "))?.visibleBounds

    /** The note's comment field stays in view above the keyboard once it has focus, as the iPhone's viewport probe reads. */
    private fun commentAboveKeyboard(where: String) {
        if (!CardNodes.waitUntil(WAIT_MS) { CardNodes.keyboard(instrumentation) != null }) fail("No keyboard came for the $where\n${dump()}")
        val fits = {
            val keyboard = CardNodes.keyboard(instrumentation)
            val field = device.findObject(By.res("note-comment"))?.visibleBounds
            keyboard != null && field != null && !field.isEmpty && field.bottom <= keyboard.top
        }
        if (!CardNodes.waitUntil(WAIT_MS, fits)) fail("The $where is not in view above the keyboard\n${dump()}")
    }

    private companion object {
        /** The notes card's page alone: the lead card's page, `card-card-fm-phone-notes-lead`, peeks in at the screen's edge. */
        const val CARD_PAGE = "card-card-fm-phone-notes"
        /** About five milliseconds a step: a press held for a second and a half. */
        const val LONG_PRESS_STEPS = 300
        const val MORE_MENUS = 4
        /** A sent note's press target is at least 48 dp tall (`ThreadNotes`). */
        const val NOTE_ROW_DP = 48
        /** How far past the thread's edge a row brought in comes to rest. */
        const val ROW_PAD_DP = 8
        /** The finger's place inside the thread's left edge, in its padding beside the lines. */
        const val THREAD_MARGIN_DP = 6
        /** How far inside the thread's top or foot a drag starts. */
        const val DRAG_EDGE_DP = 4
        /** The distance a finger moves before the thread scrolls, which a drag adds to its travel. */
        const val SLOP_DP = 8
        /** About five milliseconds a step for the move, then as long again resting before the lift. */
        const val DRAG_STEPS = 40
        /** Room above the field that holds a queued note's row, which is right above the field while one waits. */
        const val QUEUE_ROOM_DP = 72
    }
}
