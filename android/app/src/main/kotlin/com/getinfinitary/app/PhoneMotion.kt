package com.getinfinitary.app

import android.content.pm.ApplicationInfo
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView

/** In-process instrumentation reads on the UI thread. A disposed page must not keep a new activity waiting. */
internal object PhoneMotion {
    private val signals = mutableSetOf<() -> Boolean>()
    val settled: Boolean get() = signals.all { it() }

    @Composable
    fun Scroll(state: ScrollableState) {
        Signal(state) { !state.isScrollInProgress }
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    fun Keyboard() {
        val view = LocalView.current
        if (view.context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        val density = LocalDensity.current
        val current = WindowInsets.ime
        val target = WindowInsets.imeAnimationTarget
        // Visibility switches at the start of the slide. The inset only reaches its destination at the end.
        Signal(density) { !view.hasWindowFocus() || current.getBottom(density) == target.getBottom(density) }
    }

    @Composable
    fun Signal(owner: Any, ready: () -> Boolean) {
        val view = LocalView.current
        if (view.context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        DisposableEffect(view, owner) {
            val signal = { !view.isShown || ready() }
            signals.add(signal)
            onDispose { signals.remove(signal) }
        }
    }
}
