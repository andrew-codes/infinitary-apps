package com.getinfinitary.kit

import com.getinfinitary.kit.PhonePanelStops.Sight
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-19387, the captain's "why custom panels on the phone don't render their text labels in the collapsed state?": a
 * folded header shows what its panel's page said, whole parts only as on the computer, and never lets an old state pass as
 * current (docs/ios.md, "Panels"). The iPhone's `PhonePanelSaidTests` runs the same cases.
 */
class PhonePanelSaidTest {
    private enum class Event { Fold, Open, Away, Change, Cut, Reach, CaughtUp, Turn, Minute, Post, Deliver, End }

    /** What the page posted and native code has not taken: its words' change, and the question it answers. */
    private class Posted(val drawn: Int, val answer: Int?)

    /**
     * A panel, its page and the computer they follow, driven as `PanelPage` drives them. Each change on the computer is
     * counted with its time, and the page's words name the newest change they were made from. It starts folded, its words
     * confirmed.
     */
    private class Phone(val acts: Boolean) {
        val stops = PhonePanelStops()
        private val hold = PhonePanelHold()
        val said = PhonePanelSaid()
        var now = 0L
            private set
        /** When each change happened; the first is the state the phone joined at. */
        val changes = mutableListOf(0L)
        /** The connection carries what the computer sends. Cut in silence, the phone still thinks it is in reach. */
        private var linked = true
        /** What the phone itself holds is the computer's now; not yet so when a new connection opens. */
        private var current = true
        var heard = 0L
            private set
        /** Whether a page is mounted; an ended one out of view waits to be made again. */
        private var page = true
        /** The page was handed something and has not read it. */
        private var reading = false
        private var drawn = 0
        private var question: Int? = null
        private var posted: Posted? = null
        var wrong: String? = null
            private set

        init {
            stops.see(Sight.Header)
            stops.made()
            mount()
            confirm()
            take(Event.Post); take(Event.Deliver)
        }

        private fun hand() { said.handed(); reading = true }

        private fun catchUp() {
            if (!page) return
            val due = hold.take(PhonePanelHold.hears(stops.sight, said = true), PhonePanelHold.takesTurns(stops.sight, acts), inReach = true)
            if (due != PhonePanelHold.Due.Nothing) hand()
        }

        private fun confirm() {
            if (page) said.confirm(stops.sight, current, heard)?.let { question = it }
        }

        /** A new page reads everything the computer holds. */
        private fun mount() { leave(); page = true; reading = true }
        private fun leave() { page = false; reading = false; question = null; posted = null; said.clear(); hold.clear() }

        private fun see(sight: Sight) {
            if (stops.see(sight)) mount() else catchUp()
            confirm()
        }

        private fun turn() {
            now += PhonePanelHold.TURN_MS
            if (linked) heard = now
            if (PhonePanelHold.hears(stops.sight, said = true) || PhonePanelHold.handsOver(1, keepsItselfOff = false, stops.sight)) catchUp()
            confirm()
            look()
        }

        /** The rule, read from the computer's side: a change the words do not hold is at most 45 seconds old. */
        private fun look() {
            val at = said.shown(now)?.parts?.first()?.text?.toInt() ?: return
            val missing = changes.getOrNull(at + 1) ?: return
            if (now - missing > 45_000) wrong = "shows change $at of ${changes.size - 1}, old for ${now - missing} ms"
        }

        /** Whether the event could happen; false leaves the phone as it was. */
        fun take(event: Event): Boolean {
            when (event) {
                Event.Fold, Event.Open -> {
                    val next = if (event == Event.Fold) Sight.Header else Sight.InView
                    if (next == stops.sight) return false
                    see(next)
                }
                Event.Away -> {
                    // Another app or a sleeping phone: a minute passes and the connection dies unnoticed.
                    if (stops.sight == Sight.Hidden) return false
                    see(Sight.Hidden)
                    linked = false; now += 60_000
                }
                Event.Change -> {
                    changes += now
                    if (linked && page) {
                        heard = now
                        if (PhonePanelHold.hears(stops.sight, said = true)) hand()
                        else hold.miss(listOf(PhonePanelPush("inf:tasks", JsonNull)), PhonePanelHold.takesTurns(stops.sight, acts))
                    }
                }
                Event.Cut -> { if (!linked) return false; linked = false }
                Event.Reach -> { if (linked) return false; linked = true; current = false; heard = now }
                Event.CaughtUp -> {
                    if (current || !linked) return false
                    current = true
                    hold.missReload()
                    if (stops.sight != Sight.Hidden) { catchUp(); confirm() }
                }
                Event.Turn -> turn()
                Event.Minute -> repeat(4) { turn() }
                Event.Post -> {
                    // Its reads wait for the computer, so a page that asked draws nothing new while cut off.
                    if (!page || posted != null || !(if (reading) linked else question != null)) return false
                    if (reading) { drawn = changes.size - 1; reading = false }
                    posted = Posted(drawn, question)
                    question = null
                }
                Event.Deliver -> {
                    val message = posted ?: return false
                    posted = null
                    said.say(words(message.drawn))
                    message.answer?.let(said::answered)
                }
                Event.End -> {
                    if (!page) return false
                    if (stops.ended() == PhonePanelStops.Next.Redraw) mount() else leave()
                }
            }
            look()
            return true
        }
    }

    private fun walk(acts: Boolean) {
        var orders = 0
        var shown = 0
        fun go(past: List<Event>) {
            if (past.size == 7) return
            for (event in Event.entries) {
                // The rule's objects cannot be copied, so each order starts a new phone from the first event.
                val phone = Phone(acts)
                for (step in past) phone.take(step)
                if (!phone.take(event)) continue
                orders += 1
                if (phone.stops.sight == Sight.Header && phone.said.shown(phone.now) != null) shown += 1
                phone.wrong?.let { throw AssertionError("${past + event}: $it") }
                go(past + event)
            }
        }
        go(emptyList())
        assertTrue("The walk stopped short, after $orders orders, $shown of them showing words", orders > 1_000_000 && shown > 10_000)
    }

    @Test fun noOrderOfUpToSevenEventsShowsWordsOlderThanFortyFiveSeconds() = walk(acts = false)

    @Test fun noOrderShowsOlderWordsOfAPanelThatActsOutOfSight() = walk(acts = true)

    /**
     * Kept in reach, a folded header's words stay, since each turn hands the page what it missed and it answers; out of
     * reach they stop 45 seconds after the computer was last heard.
     */
    @Test fun aFoldedPanelKeepsItsWordsWhileItsPageAnswers() {
        val phone = Phone(acts = false)
        repeat(20) {
            for (event in listOf(Event.Change, Event.Turn, Event.Post, Event.Deliver)) phone.take(event)
            assertEquals(words(phone.changes.size - 1), phone.said.shown(phone.now))
        }
        assertNotNull(phone.said.shown(phone.heard + 44_999))
        assertNull("Nothing heard for 45 seconds", phone.said.shown(phone.heard + 45_000))
    }

    /**
     * The computer's own rule is in src/renderer/src/plugins/SaidParts.test.ts; a phone adds the line under the title.
     * Every one to four parts of three widths, said on rest or not, in every room up to a phone's width.
     */
    @Test fun onlyWholePartsShowInOrderAndTheFirstAlwaysDoes() {
        val choices = listOf(null, 40.0, 90.0, 200.0)
        val dot = 14.0
        var cases = 0
        fun check(widths: List<Double?>) {
            for (step in 0..12) for (below in listOf(120.0, 361.0)) {
                val beside = step * 30.0
                if (below < beside) continue
                cases += 1
                val fit = PhonePanelPartsFit(widths, dot, beside, below)
                val drawable = widths.indices.filter { widths[it] != null }
                val shown = widths.indices.filter { fit.shown[it] }
                val why = "$widths beside $beside, below $below: ${fit.shown}"
                if (drawable.isEmpty()) { assertTrue(why, shown.isEmpty() && !fit.below); continue }
                assertEquals(why, widths[drawable.first()]!! > beside, fit.below)
                assertTrue(why, shown.isNotEmpty() && shown == drawable.take(shown.size))
                val room = if (fit.below) below else beside
                fun taken(count: Int) = drawable.take(count).sumOf { widths[it]!! } + dot * (count - 1)
                assertTrue(why, shown.size == 1 || taken(shown.size) <= room)
                assertTrue(why, shown.size == drawable.size || taken(shown.size + 1) > room)
            }
            if (widths.size < 4) for (next in choices) check(widths + next)
        }
        for (first in choices) check(listOf(first))
        assertTrue(cases > 5_000)
    }

    /** TalkBack reads every part, those left out and those said on rest included, and an age counts on. */
    @Test fun theSpokenWordsHoldEveryPart() {
        val said = PhonePanelSummary.read(listOf(
            PhoneJson.obj("line" to JsonPrimitive("Batch 2050 merged"), "lead" to JsonPrimitive("INF"), "tone" to JsonPrimitive("ok")),
            PhoneJson.obj("text" to JsonPrimitive("2 to review"), "strong" to JsonPrimitive(true)),
            PhoneJson.obj("since" to JsonPrimitive(1_000_000)),
            PhoneJson.obj("text" to JsonPrimitive("NPS 61"), "onRest" to JsonPrimitive(true)),
        ))!!
        assertEquals(PhonePanelSummary.Line("Batch 2050 merged", "INF", "ok"), said.line)
        assertEquals(listOf(true, false, false), said.parts.map { it.strong })
        assertEquals(listOf(false, false, true), said.parts.map { it.onRest })
        assertEquals("INF Batch 2050 merged, 2 to review, 5m, NPS 61", said.spoken(1_000_000 + 5 * 60_000.0))
        assertEquals("INF Batch 2050 merged, 2 to review, 6m, NPS 61", said.spoken(1_000_000 + 6 * 60_000.0))
        assertNull(PhonePanelSummary.read(emptyList()))
    }

    private companion object {
        fun words(change: Int): PhonePanelSummary? = PhonePanelSummary.read(listOf(PhoneJson.obj("text" to JsonPrimitive("$change"))))
    }
}
