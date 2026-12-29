package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/**
 * Hands one panel's page what the computer pushed, in the order it came, with each push written as JSON off the UI thread
 * (docs/ios.md, "Panels"). The iPhone's `PhonePanelHandover` keeps the same rule. [scope] runs on the UI thread, where
 * [hand] takes a JSON list of pushes, each its `channel` and `payload`.
 */
class PhonePanelHandover(
    private val scope: CoroutineScope,
    private val writing: CoroutineDispatcher = Dispatchers.Default,
    private val hand: (String) -> Unit,
) {
    private var last: Job? = null
    /** Counts the pages, so nothing still being written for one that closed reaches the next. */
    private var page = 0

    /** These pushes, in one call. */
    fun pushes(list: List<PhonePanelPush>) {
        val written = scope.async(writing) { list.joinToString(",", "[", "]") { it.written } }
        val mine = page
        next {
            val text = written.await()
            if (mine == page) hand(text)
        }
    }

    /** Runs once every push before it was handed over. */
    fun then(act: () -> Unit) = next { act() }

    /** The page closed: it is handed nothing more. */
    fun clear() { page += 1; last = null }

    private fun next(act: suspend () -> Unit) {
        val before = last
        val mine = page
        last = scope.launch {
            before?.join()
            if (mine == page) act()
        }
    }
}
