package com.getinfinitary.app.journeys

import android.graphics.Bitmap
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2

/** A node can move again as the computer answers, even after Compose reports no scroll or inset animation. */
internal fun <T : Any> stableTarget(
    interval: Long = 100,
    timeout: Long = 10_000,
    compose: ComposeTestRule? = null,
    same: (T, T) -> Boolean = { before, after -> before == after },
    read: () -> T?,
): T {
    CardNodes.awaitSettled(compose)
    var last: T? = null
    // Let a stale node escape to withLatest, which can find it again. No tap is sent in this loop.
    check(CardNodes.waitUntil(timeout, interval) {
        val before = last
        val now = read()
        last = now
        before != null && now != null && same(before, now) && CardNodes.settled()
    }) { "Tap target never stood still: $last" }
    return checkNotNull(last)
}

/** Stretch at a scroll end moves the pixels without changing accessibility bounds. */
private fun stablePixels(area: () -> Rect) {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    stableTarget<Pair<Rect, Bitmap>>(interval = 250, same = { before, now ->
        before.first == now.first && before.second.sameAs(now.second)
    }) {
        val bounds = Rect(area())
        val shot = CardNodes.screen(instrumentation) ?: return@stableTarget null
        if (!bounds.intersect(0, 0, shot.width, shot.height) || bounds.isEmpty) return@stableTarget null
        bounds to Bitmap.createBitmap(shot, bounds.left, bounds.top, bounds.width(), bounds.height())
    }
}

internal fun UiObject2.whenStill(pixels: Boolean = false): UiObject2 {
    if (pixels) stablePixels { visibleBounds } else stableTarget<Rect> { visibleBounds.takeUnless { it.isEmpty } }
    return this
}

internal fun UiObject2.tapWhenStill(duration: Long? = null, before: () -> Unit = {}) {
    whenStill()
    before()
    if (duration == null) click() else click(duration)
}

internal fun UiObject2.holdWhenStill() {
    whenStill()
    longClick()
}

internal fun waitForPoint(x: Int, y: Int) {
    stablePixels { Rect(x - 8, y - 8, x + 9, y + 9) }
}

internal fun AccessibilityNodeInfo.tapWhenStill(): Boolean {
    // A replaced node must not redirect a press to the control that took its place.
    var gone = false
    stableTarget {
        gone = !refresh()
        if (gone) Rect() else Rect().also(::getBoundsInScreen)
    }
    return !gone && performAction(AccessibilityNodeInfo.ACTION_CLICK)
}

internal fun UiDevice.tapWhenStill(x: Int, y: Int): Boolean {
    waitForPoint(x, y)
    return click(x, y)
}

internal fun SemanticsNodeInteraction.tapWhenStill(compose: ComposeTestRule): SemanticsNodeInteraction {
    stableTarget(compose = compose) { fetchSemanticsNode().boundsInWindow.takeUnless { it.isEmpty } }
    return performClick()
}

internal fun SemanticsNodeInteraction.holdWhenStill(compose: ComposeTestRule) {
    stableTarget(compose = compose) { fetchSemanticsNode().boundsInWindow.takeUnless { it.isEmpty } }
    performTouchInput { longClick() }
}
