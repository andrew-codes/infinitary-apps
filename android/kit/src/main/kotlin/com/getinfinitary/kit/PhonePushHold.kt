package com.getinfinitary.kit

/**
 * The computer's pushes that wait while a card moves under a finger or on its way off the deck (INF-17652's approved plan:
 * "hold pushes that change cards while a card moves, at most 0.9 seconds, applied in order, never answers to the phone's
 * own requests"; docs/android/ui-thread.md). The pushes are numbered one after another, so once one waits, every push
 * behind it waits too. The iPhone's `PhonePushHold` keeps the same rules.
 */
class PhonePushHold<Frame> {
    enum class Kind {
        /** A push that changes a card or its thread. */
        Cards,
        /** Any other push. */
        Push,
        /**
         * A read of the whole card list or board, which holds what the pushes before it changed: applied after them, since
         * an older push applied on top of it would take the newer list back.
         */
        WholeRead,
        /** Every other frame, the answers to the phone's own requests among them. */
        Other,
    }

    var moving = false
    private val held = mutableListOf<Frame>()
    val waiting: List<Frame> get() = held

    /** When the first push waiting must be applied, whether or not the card still moves. */
    var due: Long? = null
        private set

    /** What to apply now that `frame` arrived, in order; a frame left out waits. */
    fun takes(frame: Frame, kind: Kind, now: Long): List<Frame> = when (kind) {
        Kind.Other -> listOf(frame)
        Kind.WholeRead -> drain() + frame
        Kind.Cards, Kind.Push -> {
            val ready = letGo(now)
            if (held.isEmpty() && !(moving && kind == Kind.Cards)) ready + frame
            else {
                if (held.isEmpty()) due = now + AT_MOST_MS
                held += frame
                ready
            }
        }
    }

    /** The pushes to apply once the card rests or the first of them has waited its longest. */
    fun letGo(now: Long): List<Frame> {
        val by = due ?: return emptyList()
        return if (!moving || now >= by) drain() else emptyList()
    }

    fun drain(): List<Frame> = held.toList().also { held.clear(); due = null }

    companion object { const val AT_MOST_MS = 900L }
}
