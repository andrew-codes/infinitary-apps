package com.getinfinitary.kit

import com.getinfinitary.kit.PhoneGlanceSaves.Change
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The widget's record saved off the UI thread (docs/android.md, "The home screen widget"; INF-17652's approved plan,
 * "save the widget record on a background queue, newest wins, in order with removal"), checked over every case up to a
 * small bound on the real kit code, as the iPhone's `PhoneGlanceSavesTests` does. The expected record of each case is
 * worked out from the rule's own words.
 */
class PhoneGlanceSavesTest {
    private fun record(pin: String?, at: Double, waiting: Int = 0) =
        PhoneGlance.make(pin?.let { PhoneGlance.Computer(it, "Computer $it") }, at, waiting, 0, 0, emptyList(), emptyList(), null)

    private val none = record(null, at = 9.0)
    private val changes = listOf(
        Change.Shown(record("a", at = 1.0, waiting = 1)), Change.Shown(record("a", at = 2.0, waiting = 2)), Change.Shown(record("b", at = 1.0, waiting = 3)),
        Change.None(none), Change.Forgot("a", none), Change.Forgot("b", none),
        Change.Pushed(record("a", at = 3.0, waiting = 4)), Change.Pushed(record("a", at = 4.0, waiting = 5)), Change.Pushed(record("b", at = 3.0, waiting = 6)),
    )

    /** The two slots as the plain rules leave them after `change`, made at once. */
    private fun Pair<PhoneGlance?, PhoneGlance?>.after(change: Change): Pair<PhoneGlance?, PhoneGlance?> {
        val (app, push) = this
        return when (change) {
            is Change.Shown -> change.glance to push
            is Change.None -> change.none to null
            is Change.Forgot -> if (app?.computer?.pin == change.pin) change.none to null else if (push?.computer?.pin == change.pin) app to null else this
            is Change.Pushed -> {
                val pin = change.glance.computer!!.pin
                if (app?.computer?.pin != pin || (push?.computer?.pin == pin && push.at >= change.glance.at)) this else app to change.glance
            }
        }
    }

    private class Kept : PhoneGlanceSaves.Slots {
        var app: PhoneGlance? = null
        var push: PhoneGlance? = null
        var saves = 0
        var redraws = 0
        /** Each write fails, as when the disk is full. */
        var refuses = false
        private val line = ArrayDeque<() -> Unit>()
        val saver = PhoneGlanceSaves(this, run = { line.addLast(it) }, redraw = { redraws += 1 })
        override fun read(slot: PhoneGlance.Slot) = if (slot == PhoneGlance.Slot.App) app else push
        override fun save(glance: PhoneGlance, slot: PhoneGlance.Slot) { check(!refuses); saves += 1; if (slot == PhoneGlance.Slot.App) app = glance else push = glance }
        override fun forget(slot: PhoneGlance.Slot) { check(!refuses); if (slot == PhoneGlance.Slot.App) app = null else push = null }

        /** The queue makes the change at its front. */
        fun step() { line.removeFirstOrNull()?.invoke() }
    }

    // Rule: once the saves catch up, both slots hold what making each change at once, in the order asked, would have left.
    // Every order of up to 4 changes, with the queue making none, one or all that wait after each.
    @Test fun theRecordEndsAsIfEachChangeWasMadeAtOnce() {
        var cases = 0
        fun check(picked: List<Int>) {
            val expected = picked.fold(Pair<PhoneGlance?, PhoneGlance?>(null, null)) { slots, index -> slots.after(changes[index]) }
            repeat(picked.fold(1) { paces, _ -> paces * 3 }) { pace ->
                val kept = Kept()
                var left = pace
                for (index in picked) {
                    kept.saver.add(changes[index])
                    repeat(listOf(0, 1, picked.size)[left % 3]) { kept.step() }
                    left /= 3
                }
                repeat(picked.size) { kept.step() }
                assertEquals("changes $picked, pace $pace", expected, kept.app to kept.push)
                cases += 1
            }
        }
        fun grow(picked: List<Int>) {
            if (picked.isNotEmpty()) check(picked)
            if (picked.size < 4) changes.indices.forEach { grow(picked + it) }
        }
        grow(emptyList())
        assertEquals(27 + 729 + 19_683 + 531_441, cases)
    }

    // The plan: "newest wins". Facts that wait behind a slow write are passed over for the newest, and each asker still
    // hears that its change is over, since a push's message is held open until it is.
    @Test fun factsStillWaitingGiveWayToTheNewest() {
        val kept = Kept()
        var done = 0
        for (index in 0..2) kept.saver.add(changes[index]) { done += 1 }
        assertNull("Nothing is written on the asker's thread", kept.app)
        kept.step()
        assertEquals(record("b", at = 1.0, waiting = 3), kept.app)
        assertEquals(1, kept.saves)
        assertEquals(1, kept.redraws)
        assertEquals(3, done)
    }

    // Live scenario `widget-record-order` of INF-17771, "a save the store refuses": the asker still hears that its change is
    // over, nothing is drawn for it, the changes behind it are made, and the refused facts are written when asked again.
    @Test fun aRefusedSaveEndsAndTheNextOneIsMade() {
        val kept = Kept()
        var done = 0
        fun make(index: Int) { kept.saver.add(changes[index]) { done += 1 }; kept.step() }
        make(0)
        kept.refuses = true
        make(3)
        make(2)
        assertEquals(3, done)
        assertEquals(1, kept.redraws)
        assertEquals(record("a", at = 1.0, waiting = 1), kept.app)
        kept.refuses = false
        make(2)
        assertEquals(record("b", at = 1.0, waiting = 3), kept.app)
        assertEquals(4, done)
        assertEquals(2, kept.redraws)
    }
}
