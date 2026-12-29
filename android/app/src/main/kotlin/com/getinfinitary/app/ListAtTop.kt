package com.getinfinitary.app

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember

/**
 * The scroll of a list whose newest rows arrive at its top. A lazy list keeps the item it shows first in place when
 * items arrive before it, so a list resting at its top would leave new work out of sight above. Asked in composition,
 * the scroll lands in the same measure as the new items, so a list at rest at its top stays there, as the iPhone's does;
 * a list scrolled away keeps its rows. Call it from the composable that reads the rows, which new rows then recompose.
 */
@Composable
internal fun rememberListAtTop(): LazyListState {
    val scroll = rememberLazyListState()
    // Read through derivedStateOf, so a scroll recomposes the caller only when the list reaches or leaves its top.
    val atRestAtTop by remember(scroll) {
        derivedStateOf { scroll.firstVisibleItemIndex == 0 && scroll.firstVisibleItemScrollOffset == 0 && !scroll.isScrollInProgress }
    }
    if (atRestAtTop) scroll.requestScrollToItem(0)
    return scroll
}
