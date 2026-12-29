package com.getinfinitary.app.journeys

import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import java.util.regex.Pattern

/**
 * What the parts reading a card's body share (`cards-reads`, `cards-swipe` and the keyboard parts): the shown card's body, read as the
 * iPhone reads its `card-body` web view.
 *
 * The body's tag stays inside Compose: the WebView it wraps reports itself to UiAutomator by its class alone, under the
 * card's page, with the page's own elements beside it. So the shown body is the WebView inside the shown card's page.
 */
abstract class CardBodyJourney : Journey() {
    protected fun shownPage(): UiObject2? = runCatching {
        shownOf(device.findObjects(By.res(PAGE).clazz("android.widget.ScrollView"))) { it.visibleBounds.width() }
    }.getOrNull()

    /** The shown card's body. A neighbour's body draws the same lines, so only the shown page's is read. */
    protected fun shownBody(): UiObject2? = runCatching { shownPage()?.findObject(By.clazz(WEB_VIEW)) }.getOrNull()

    /** The words the shown body draws, each node's own, as the iPhone reads its body's static texts. */
    protected fun bodyTexts(): List<String> = runCatching {
        shownBody()?.findObjects(By.text(DRAWN))?.mapNotNull { it.text }.orEmpty()
    }.getOrDefault(emptyList())

    companion object {
        private val PAGE = Pattern.compile("card-.+")
        private val DRAWN = Pattern.compile(".*\\S.*", Pattern.DOTALL)
        const val WEB_VIEW = "android.webkit.WebView"
    }
}
