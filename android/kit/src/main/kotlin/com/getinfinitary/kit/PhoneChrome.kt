package com.getinfinitary.kit

/**
 * The captain's full-screen cards (INF-16351's approved plan): while a card's words are read on an upright phone, Home's
 * top bar and its bottom row step aside and the card takes their room. One pure rule shared by every view that moves
 * with it, fed the card scroller's readings and the signals that bring the chrome back. Travel is counted in dp since
 * the last change of direction, so a resting, trembling thumb does nothing. The iPhone keeps the same rule in
 * `PhoneChrome.swift`, and both apps' bounded checks hold it.
 */
class PhoneChrome {
    /**
     * What holds the whole chrome shown: an assistive service (TalkBack, Switch Access), Undo, the reason pill, the swipe
     * menu, or a live call, whose row and chip say the call is on (docs/live-voice.md).
     */
    enum class Pin { Assistive, Undo, Reason, Menu, Call }

    /**
     * One reading of the card's scroller, in dp: how far the words are scrolled from their top, the furthest they scroll in
     * the layout the reading was taken in, how far they overflow the rest layout's room, the end zone over which the
     * bottom row rides back in, and the scroll's speed in dp a second, downward positive, when known. `lift` is how far
     * the offset drops when the top bar steps aside: the app scrolls the words by the room the bar leaves, so they keep
     * their place on screen, and the rule hides only where that drop still leaves the words past the top's slack, or the
     * top would bring the bar straight back.
     */
    data class Reading(
        val offset: Double, val travel: Double, val overflow: Double, val zone: Double, val speed: Double? = null, val lift: Double = 0.0,
    )

    /** Whether the chrome has stepped aside for reading. */
    var hidden = false
        private set
    /** While hidden, how far the bottom row has ridden back in at the end zone, from 0 to 1. */
    var ride = 0.0
        private set
    private val held = mutableSetOf<Pin>()
    val pins: Set<Pin> get() = held
    /** The reach line shows: the top bar stays while the bottom row may still step aside. */
    var barHeld = false
        private set
    private var last: Double? = null
    /** Signed travel since the last change of direction, downward positive. */
    private var run = 0.0

    val barHidden: Boolean get() = hidden && !barHeld
    /** How far the bottom row stands out of place, from 0 (in place) to 1 (fully aside). */
    val aside: Double get() = if (hidden) 1 - ride else 0.0

    fun scrolled(reading: Reading) {
        val delta = reading.offset - (last ?: reading.offset)
        last = reading.offset
        if (delta > 0) run = if (run > 0) run + delta else delta else if (delta < 0) run = if (run < 0) run + delta else delta
        val distance = reading.travel - reading.offset
        if (held.isNotEmpty() || reading.overflow < LEAST_OVERFLOW || reading.offset <= TOP_SLACK || distance <= END_SLACK) {
            appear(keepingRun = true)
            return
        }
        if (!hidden) {
            if (run >= HIDE_TRAVEL && distance > reading.zone && reading.offset - reading.lift > TOP_SLACK) {
                hidden = true; ride = 0.0; run = 0.0
            }
            return
        }
        if (run <= -SHOW_TRAVEL || (reading.speed ?: 0.0) <= -SHOW_FLICK) {
            appear(keepingRun = false)
            return
        }
        ride = if (reading.zone > 0) (1 - distance / reading.zone).coerceIn(0.0, 1.0) else 0.0
    }

    /** A signal that brings everything back: a tap on the card's head, focus moving to a control, a shortcut, the app coming forward. */
    fun show() = appear(keepingRun = false)

    /** The shown card changed: its words start at their top, and the chrome shows. */
    fun cardChanged() {
        appear(keepingRun = false)
        last = null
    }

    /**
     * The words moved without the finger, as when the app scrolls them by the room the top bar leaves or takes back: the next reading
     * measures travel from there, so the chrome's own move never counts as a scroll that undoes it.
     */
    fun rebase() { last = null }

    /** Holds or releases one pin; holding one shows the chrome until every pin is gone. */
    fun pin(pin: Pin, on: Boolean) {
        if (on) { held += pin; appear(keepingRun = false) } else held -= pin
    }

    /** The reach line comes or goes: the chrome shows, and the top bar stays while the line shows. */
    fun reach(lineShows: Boolean) {
        if (lineShows != barHeld) appear(keepingRun = false)
        barHeld = lineShows
    }

    private fun appear(keepingRun: Boolean) {
        hidden = false
        ride = 0.0
        if (!keepingRun) run = 0.0
    }

    companion object {
        const val HIDE_TRAVEL = 40.0
        const val SHOW_TRAVEL = 24.0
        const val SHOW_FLICK = 600.0
        const val TOP_SLACK = 8.0
        const val END_SLACK = 1.0
        const val LEAST_OVERFLOW = 120.0
    }
}
