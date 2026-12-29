package com.getinfinitary.app

import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalConfiguration
import com.getinfinitary.kit.PhoneCardScroll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Keeps a Home card's place with its page's saved state (`PhoneCardScroll`; docs/android.md, "Home"). A turn of the phone
 * and a new look make the window again, and the pager makes again a card it let go; the page made again lays its card out
 * before the body draws, and after a turn at another width, so the scroll the scroller restored alone is cut to a card
 * that is not yet as tall as it will be, and lands on another part of it (INF-13708).
 *
 * A page made again follows its kept place instead as its layout comes in, the body's drawing included, until the card
 * moves by a scroll of its own, a person's drag, a step to a question or a note, or a field takes the focus. While it
 * follows, the page keeps the place it was made with, so a turn and a turn back show the place the card had, whatever the
 * turned layout let the card show. A page that was never left opens where its scroller starts, at the card's top.
 *
 * A turn, a fold and a resize keep the window (`android:configChanges`), so the page is not made again: it follows the
 * place the card showed at the last window size the same way, read in the composition that first sees the new size,
 * which comes before the new size's layout moves the scroll. A field holding the keyboard keeps its own box in view
 * through the turn instead (`PhoneTyping`), and a focused field with the keyboard down follows the place as the rest do.
 *
 * `body` reads the body's top and foot down the scroller's content, in pixels, as laid out now; `typing` says a field on
 * the card holds the focus; `holdsKeyboard` says that field holds the keyboard too.
 */
@Composable
internal fun KeepCardPlace(scroll: ScrollState, typing: Boolean, holdsKeyboard: Boolean, body: () -> Pair<Int, Int>) {
    val span by rememberUpdatedState(body)
    val focused by rememberUpdatedState(typing)
    val kept = rememberSaveable(saver = KeptPlace.Saver) { KeptPlace(null) }
    SideEffect {
        kept.now = {
            val room = scroll.viewportSize
            if (room <= 0) null else span().let { (top, foot) -> PhoneCardScroll.at(scroll.value, top, foot, scroll.maxValue + room, scroll.maxValue) }
        }
    }
    val window = LocalConfiguration.current.let { it.screenWidthDp to it.screenHeightDp }
    val size = remember { arrayOf(window) }
    val resized = remember(window) {
        if (size[0] != window && !holdsKeyboard) kept.following = kept.following ?: kept.now()
        size[0] = window
        Any()
    }
    // Only a field that takes the focus after the following began ends it; one focused before keeps the place followed.
    val focusedAtStart = remember(resized) { focused }
    LaunchedEffect(kept, resized) {
        val place = kept.following ?: return@LaunchedEffect
        // The page's own moves to its place are scrolls too, so they are told apart from the card's other scrolls.
        var moving by mutableStateOf(false)
        coroutineScope {
            val follow = launch {
                snapshotFlow { Triple(span(), scroll.maxValue, scroll.viewportSize) }.collect { (body, reach, room) ->
                    if (room <= 0) return@collect
                    val to = place.scroll(body.first, body.second, reach + room, reach)
                    if (to == scroll.value) return@collect
                    moving = true
                    try { scroll.scrollTo(to) } finally { moving = false }
                }
            }
            snapshotFlow { (scroll.isScrollInProgress && !moving) || (focused && !focusedAtStart) }.first { it }
            follow.cancel()
        }
        kept.following = null
    }
    // A revision in place can grow the head, as its first "Revised" line does; the words being read stay where they are.
    LaunchedEffect(scroll) {
        var top = 0
        snapshotFlow { span().first }.collect { now ->
            val from = top
            top = now
            // A raw move, so a scroll under the finger goes on through it.
            if (from in 1..scroll.value && kept.following == null) scroll.dispatchRawDelta((now - from).toFloat())
        }
    }
}

/** The place a page made again follows, or null once the card moved; `now` reads the place the card shows. */
private class KeptPlace(var following: PhoneCardScroll?) {
    var now: () -> PhoneCardScroll? = { null }

    companion object {
        val Saver: Saver<KeptPlace, Any> = Saver(
            save = { kept -> (kept.following ?: kept.now())?.let { arrayListOf<Any>(it.part.name, it.through) } },
            restore = { saved ->
                KeptPlace((saved as? List<*>)?.let { place ->
                    PhoneCardScroll.Part.entries.firstOrNull { it.name == place[0] }?.let { PhoneCardScroll(it, place[1] as Double) }
                })
            },
        )
    }
}
