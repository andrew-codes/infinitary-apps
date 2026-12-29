package com.getinfinitary.kit

/** A stopped body permits fallback presses but is not evidence that the card was read. */
enum class PhoneCardDraw {
    Waiting, Drawn, Unsupported, Stopped;

    val ready: Boolean get() = this != Waiting
    val countsAsRead: Boolean get() = this == Drawn || this == Unsupported

    companion object {
        fun of(supported: Boolean, drawn: Boolean, stopped: Boolean): PhoneCardDraw = when {
            stopped -> Stopped
            !supported -> Unsupported
            drawn -> Drawn
            else -> Waiting
        }
    }
}
