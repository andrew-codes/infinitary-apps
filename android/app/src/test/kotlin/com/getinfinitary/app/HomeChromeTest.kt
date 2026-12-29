package com.getinfinitary.app

import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The captain's full-screen cards (`docs/android/reading-nearly-full-screen.md`): reading a card's words steps the
 * chrome aside, and the top bar's own step, which grows the words' room by its 56 dp and scrolls the face back by as
 * much, never brings it back. The readings are a 320 dp emulator's in the cards top bar journey, offsets and travel in
 * dp, the zone the row's and the lift the bar's alone, as nothing sits under it there. Panels' column holds its words
 * the same way, by the plan's "the words do not move on screen while the edges move".
 */
class HomeChromeTest {
    private fun reading() = HomeChrome().apply { beside = true; topLift = 56f }

    @Test fun theBarsOwnStepAfterAHideIsNoUpwardTravel() {
        val chrome = reading()
        for (offset in listOf(0.0, 10.0, 20.0, 30.0, 40.0, 50.0, 56.0, 59.0, 62.0, 66.0)) chrome.scrolled(offset, 1482.0, 92.0)
        assertTrue("Reading 66 dp down steps the chrome aside", chrome.hidden)
        // The step's scroll lands in the next reading at once: 56 dp up, with 56 dp less travel.
        chrome.scrolled(10.0, 1426.0, 92.0)
        assertTrue("The bar's own step keeps the chrome aside", chrome.hidden)
        chrome.scrolled(14.0, 1426.0, 92.0)
        assertTrue("Reading on keeps it aside", chrome.hidden)
    }

    private fun readingPanels() = HomeChrome().apply { panelsReadable = true; topLift = 56f }

    @Test fun aPanelsColumnThatBarelyOverflowsKeepsTheBarAsideOnceItLeft() {
        val chrome = readingPanels()
        for (offset in listOf(0.0, 20.0, 40.0, 60.0)) chrome.panelsScrolled(offset, 150.0)
        assertFalse("60 dp down, the bar's 56 dp would leave the column at its top, so the bar waits", chrome.panelsBarHidden)
        chrome.panelsScrolled(70.0, 150.0)
        assertTrue("70 dp down steps the bar aside", chrome.panelsBarHidden)
        // The bar's room joins the column's and the words scroll back by it, in one reading.
        chrome.panelsScrolled(14.0, 94.0)
        assertTrue("The bar's own step keeps it aside", chrome.panelsBarHidden)
        chrome.panelsScrolled(20.0, 94.0)
        assertTrue("Reading on keeps it aside", chrome.panelsBarHidden)
    }

    @Test fun theColumnScrollsByTheBarsWholeMoveAndBack() {
        val chrome = readingPanels()
        chrome.readingBar(PhoneTab.Panels, aside = false, fraction = 0f, barHeight = 56f)
        chrome.readingBar(PhoneTab.Panels, aside = true, fraction = 0.25f, barHeight = 56f)
        chrome.readingBar(PhoneTab.Panels, aside = true, fraction = 1f, barHeight = 56f)
        assertEquals(-56f, chrome.topMoved, 0.01f)
        chrome.readingBar(PhoneTab.Panels, aside = false, fraction = 0.5f, barHeight = 56f)
        chrome.readingBar(PhoneTab.Panels, aside = false, fraction = 0f, barHeight = 56f)
        assertEquals(0f, chrome.topMoved, 0.01f)
    }

    /** Leaving a page whose bar is aside brings the bar back over the next page, whose words nobody has read yet. */
    @Test fun aBarReturningFromAnotherPageScrollsNothing() {
        val chrome = readingPanels()
        chrome.readingBar(PhoneTab.Panels, aside = true, fraction = 1f, barHeight = 56f)
        val left = chrome.topMoved
        chrome.panelsReadable = false
        chrome.beside = true
        for (fraction in listOf(1f, 0.5f, 0f)) chrome.readingBar(PhoneTab.Home, aside = false, fraction = fraction, barHeight = 56f)
        assertEquals("The card keeps its place as the bar comes back", left, chrome.topMoved, 0.01f)
        chrome.readingBar(PhoneTab.Home, aside = true, fraction = 1f, barHeight = 56f)
        assertEquals("The card's own reading moves it", left - 56f, chrome.topMoved, 0.01f)
    }

    @Test fun aPanelThatFillsItsRailKeepsItsHeightWhileTheBarIsAside() {
        assertEquals(420, panelFillHeight(600.dp, 0.dp))
        assertEquals(420, panelFillHeight(656.dp, 56.dp))
    }
}
