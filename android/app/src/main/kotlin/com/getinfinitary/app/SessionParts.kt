package com.getinfinitary.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.flow.StateFlow

/**
 * The part of one of the session's records a page shows, which draws the page again only when that part changes, never at
 * every arrival (docs/android/ui-thread.md). `part` is kept from the first composition with these
 * `keys`, so name in them whatever else it reads.
 */
@Composable
internal fun <T, R> StateFlow<T>.collectPart(vararg keys: Any?, part: (T) -> R): State<R> {
    val whole by collectAsState()
    return remember(this, *keys) { derivedStateOf { part(whole) } }
}

/**
 * Hears `workspace`, `deck` or a card's id each time the workspace, Swipe to decide's deck or that card's page is drawn
 * again, `page:` with its id as a card's page is made, and `body:` with it as the page takes the place its WebView is made
 * in. Only a test counts them.
 */
internal val LocalDrawn = staticCompositionLocalOf<(String) -> Unit> { {} }

/**
 * Tells [LocalDrawn] of `what` once for as long as the caller keeps this place. A composable of its own: remembering the
 * call's empty answer inside a card's page gave the shrunk release build a page Android's verifier refuses, and the app
 * closed as it opened, which no test of the plain build sees.
 */
@Composable
internal fun CountsMaking(what: String) {
    val drawn = LocalDrawn.current
    DisposableEffect(Unit) { drawn(what); onDispose {} }
}
