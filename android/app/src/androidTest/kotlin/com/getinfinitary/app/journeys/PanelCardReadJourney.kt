package com.getinfinitary.app.journeys

import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A panel's card on Home reaches accessibility whole each time its page is made
 * (docs/android/words-drawn-after-an-empty-read.md), so the Show button drawn on it is there for TalkBack (INF-17590,
 * after `PanelFilesJourney` lost it three times). Android System WebView 133 at times kept an element of the panel as it
 * was first read, still empty, and the card then read as its title alone. An Android-only part, since the iPhone's web
 * view keeps no such copies, and on the tablet, whose emulator lost the button in 44 of 96 such reads where the compact
 * one lost it in 4 of 96.
 */
@RunWith(AndroidJUnit4::class)
class PanelCardReadJourney : TalkJourney() {
    @Test fun eachPanelCardReadsWholeEveryTime() {
        launchJoined()
        val show = "Show ${home("panel-reports-seed").getString("name")}"
        requireVisible(By.res(tabRes("panels")), "the Panels tab", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireWordsOnPage("Show", "The panel draws its Show", 60_000)

        val missed = mutableListOf<String>()
        fun read(moment: String) {
            page = null
            if (CardNodes.waitUntil(READ_MS, interval = 1, tolerateRedraw = true) { cardPage()?.let { says(it, show) } == true }) return
            missed += moment
            picture("panel-card-unread-${missed.size}")
        }
        repeat(ROUNDS) { round ->
            tap(By.res("panel-button-phone-reports-shelf"), 20_000)
            read("round $round: as the card opened")
            // Android makes the window, and the card's page in it, again for each new look.
            night(true)
            read("round $round: in dark")
            night(false)
            read("round $round: back in light")
            tap(By.res("panel-card-hide"), 20_000)
            requireThat(waitForGone(By.res(CARD)), "The panel's card never left Home")
        }
        requireThat(missed.isEmpty(), "The panel's card was on screen but \"$show\" never reached accessibility:\n${missed.joinToString("\n")}")
    }

    private var page: AccessibilityNodeInfo? = null

    /**
     * The web page in the card. It is kept between reads: finding it walks every window, and reads that far apart pass
     * over the moment the panel stands empty, whose read is the one Android keeps.
     */
    private fun cardPage(): AccessibilityNodeInfo? {
        page?.takeIf { it.refresh() }?.let { return it }
        var card: AccessibilityNodeInfo? = null
        eachNode { node -> if (node.viewIdResourceName == CARD) card = node; card == null }
        page = card?.let(::webPage)
        return page
    }

    private fun webPage(node: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        if (node.className?.toString() == "android.webkit.WebView") node else children(node).firstNotNullOfOrNull(::webPage)

    private fun says(node: AccessibilityNodeInfo, words: String): Boolean =
        node.refresh() && (node.text?.toString() == words || node.contentDescription?.toString() == words || children(node).any { says(it, words) })

    private fun children(node: AccessibilityNodeInfo) = (0 until node.childCount).asSequence().mapNotNull(node::getChild)

    private companion object {
        const val CARD = "panel-card-phone-reports-shelf"

        /** Without the rebuild the tablet missed the button in 8 of these 12 reads. */
        const val ROUNDS = 4

        /** A card read whole did so within 5 s of its page being made; a missed one never came back in 60 s. */
        const val READ_MS = 10_000L
    }
}
