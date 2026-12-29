package com.getinfinitary.kit

/**
 * The app's changes to the widget's record, made one at a time off the UI thread (docs/android.md, "The home screen
 * widget"), since Android Keystore can keep its caller waiting. Once they catch up, both slots hold what making each
 * change at once, in the order asked, would have left: a computer the phone let go of is never named by an older save
 * landing after its removal. Facts still waiting when newer ones come right behind them are never written.
 *
 * `run` runs each piece of work later, one at a time and in order; `redraw` asks for the widget to be drawn again.
 */
class PhoneGlanceSaves(private val slots: Slots, private val run: (() -> Unit) -> Unit, private val redraw: () -> Unit) {
    sealed interface Change {
        /** What Home shows now. */
        data class Shown(val glance: PhoneGlance) : Change

        /** No computer shows; the record that says so. */
        data class None(val none: PhoneGlance) : Change

        /** A computer the app does not show was forgotten, by its pin, with the record for when the widget still names it. */
        data class Forgot(val pin: String, val none: PhoneGlance) : Change

        /** A push's facts. */
        data class Pushed(val glance: PhoneGlance) : Change
    }

    /** The two slots' reads and writes: the app's sealed files, or a test's. */
    interface Slots {
        fun read(slot: PhoneGlance.Slot): PhoneGlance?
        fun save(glance: PhoneGlance, slot: PhoneGlance.Slot)
        fun forget(slot: PhoneGlance.Slot)
    }

    private class Waiting(val change: Change, val done: List<() -> Unit>)

    private val waiting = ArrayDeque<Waiting>()

    /** The record last written, read and set only by `makeNext`, so the same facts at the same time ask for no redraw. */
    private var last: PhoneGlance? = null

    /** Asks for `change`; `done` runs once it is made, refused or passed over for newer facts. */
    fun add(change: Change, done: (() -> Unit)? = null) {
        val joined = synchronized(waiting) {
            val behind = waiting.lastOrNull()?.takeIf { change is Change.Shown && it.change is Change.Shown }
            if (behind != null) waiting.removeLast()
            waiting.addLast(Waiting(change, behind?.done.orEmpty() + listOfNotNull(done)))
            behind != null
        }
        if (!joined) run(::makeNext)
    }

    private fun makeNext() {
        val next = synchronized(waiting) { waiting.removeFirstOrNull() } ?: return
        // A write that fails, such as when the disk is full, is tried again at the next change.
        val drawn = runCatching { make(next.change) }.onFailure { last = null }.getOrDefault(false)
        if (drawn) redraw()
        next.done.forEach { it() }
    }

    /** True when the widget may have something new to draw. */
    private fun make(change: Change): Boolean = when (change) {
        is Change.Shown -> (change.glance != last).also { if (it) { slots.save(change.glance, PhoneGlance.Slot.App); last = change.glance } }
        is Change.None -> { showNone(change.none); true }
        is Change.Forgot -> {
            var changed = false
            PhoneGlanceSlots.forgot(
                change.pin, { slots.read(PhoneGlance.Slot.App) }, { slots.read(PhoneGlance.Slot.Push) },
                showNone = { showNone(change.none); changed = true },
                forgetPushed = { slots.forget(PhoneGlance.Slot.Push); changed = true },
            )
            changed
        }
        is Change.Pushed -> PhoneGlanceSlots.keepPushed(
            change.glance, { slots.read(PhoneGlance.Slot.App) }, { slots.read(PhoneGlance.Slot.Push) },
        ) { slots.save(it, PhoneGlance.Slot.Push) }
    }

    private fun showNone(none: PhoneGlance) {
        PhoneGlanceSlots.showNone(none, { slots.save(it, PhoneGlance.Slot.App) }, { slots.forget(PhoneGlance.Slot.Push) })
        last = none
    }
}
