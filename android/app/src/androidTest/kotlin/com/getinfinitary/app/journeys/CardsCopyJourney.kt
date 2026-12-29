package com.getinfinitary.app.journeys

import android.content.ClipboardManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-copy` part (scripts/android-test-plan.ts), what the iPhone's `testCardBlockCopy` checks: outside request
 * #501, a card held a ready-to-send block of text, and its author expected one press to copy that exact block without
 * selecting it by hand (docs/card-authoring.md, "Text to take out").
 *
 * Data: the home's `copy-card`, a first mate's card on the home's real core whose body holds a terminal's commands in one
 * block marked `data-inf-copy` of several lines, a blank line, an indented line and a tabbed one, beside words outside the
 * block. Completion: the block draws Copy, and after one tap on it the device's clipboard holds exactly the fixture's
 * block text. It fails when the phone draws no Copy, its tap puts nothing on the clipboard, or the copy loses a line, a
 * blank line or an indent, takes the Copy word or the words outside the block with it.
 */
@RunWith(AndroidJUnit4::class)
class CardsCopyJourney : Journey() {
    @Test fun blockCopiesWhole() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("copy-card")
        val title = fixture.getString("title")
        val text = fixture.getString("text")
        requireVisible(By.res("card-title").text(title), "the card with a block to take out", REACH_MS)

        // The body's page names the bridge's Copy by its aria-label; the word drawn beside it is its stylesheet's own.
        val copy = { CardNodes.topmost(instrumentation).firstOrNull { it.className == "Button" && it.label == COPY && !it.bounds.isEmpty } }
        val bounds = CardNodes.reveal(device) { copy()?.bounds }
            ?: run { fail("The block to take out drew no Copy\n${CardNodes.tree(instrumentation)}"); error("unreachable") }
        picture("card-block-copy")
        device.tapWhenStill(bounds.centerX(), bounds.centerY())

        // The page copies through the web view, or hands the text to the app, which writes the clipboard on its next turn.
        // SystemUI's copied-text preview can open over the app meanwhile, so the read waits past the preview's own stay.
        var copied: String? = null
        val read = {
            instrumentation.runOnMainSync {
                copied = instrumentation.targetContext.getSystemService(ClipboardManager::class.java).primaryClip
                    ?.getItemAt(0)?.text?.toString()
            }
            copied
        }
        CardNodes.waitUntil(CLIPBOARD_MS) { read() == text }
        assertEquals("The clipboard after one tap on Copy holds the block's text\n${dump()}", text, copied)
    }

    private companion object {
        const val COPY = "Copy"
        /** Past SystemUI's copied-text preview, which leaves on its own about six seconds after a copy (AddressJourney). */
        const val CLIPBOARD_MS = 20_000L
    }
}
