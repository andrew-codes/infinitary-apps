package com.getinfinitary.app

import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import com.getinfinitary.kit.PhoneTyping
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/**
 * The card's face as its scroller shows it: the scroll, the heights its body and its status line are laid out at,
 * whether a box on it or the keyboard is in use (`typing`), and where a part of the card stands in its content, all in
 * pixels.
 */
internal class CardFacePlace(
    val scroll: ScrollState,
    val body: () -> Int,
    val line: () -> Int,
    val typing: () -> Boolean,
    val of: (LayoutCoordinates) -> Rect?,
)

/** A part and the room it is read in, taken together so that each change is judged against the one before. */
private data class InView(
    val box: Rect, val body: Int, val line: Int, val from: Int, val room: Int, val reach: Int, val scrolling: Boolean, val typing: Boolean,
) {
    val whole get() = box.top >= from - 1 && box.bottom <= from + room + 1

    /** The card lost room or its status line changed height since `before`, and neither its body nor a scroll moved it. */
    fun followsFrom(before: InView) = (room < before.room || line != before.line) && body == before.body &&
        !scrolling && !typing && from == minOf(before.from, reach) // A shorter reach cuts the scroll with no one scrolling.
}

/**
 * Keeps a part that was wholly in view on the card's face there when the card loses room or its status line changes
 * height: on a small phone a new card arriving can give the pager a row of its own, which takes 48 dp from the card, and
 * the question before Discard then ended with its buttons below the screen.
 *
 * Nothing else moves the card. A fold opened or a body still growing above the part must not move what the person reads,
 * as on the iPhone (`showsWhole`), and a box being typed in rests by its own rule (`RestsTypedBox`). Either
 * one, or a scroll, that takes the part out of view lets it go until it is wholly in view again.
 */
internal suspend fun CardFacePlace.keepsInView(box: () -> Rect?) {
    var before: InView? = null
    snapshotFlow {
        box()?.takeIf { scroll.viewportSize > 0 }?.let { InView(it, body(), line(), scroll.value, scroll.viewportSize, scroll.maxValue, scroll.isScrollInProgress, typing()) }
    }.collect { now ->
        val last = before
        before = now
        if (now == null || last == null || !last.whole || now.whole || !now.followsFrom(last)) return@collect
        val to = PhoneTyping.rest(floor(now.box.top).toInt(), ceil(now.box.bottom).toInt(), now.from, now.room, now.reach, margin = 0)
        // A finger that takes the card in this frame cancels the move, and only the move.
        if (to != now.from) try { scroll.scrollTo(to) } catch (_: CancellationException) { currentCoroutineContext().ensureActive() }
    }
}
