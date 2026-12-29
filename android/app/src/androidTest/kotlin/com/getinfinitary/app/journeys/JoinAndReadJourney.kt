package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.kit.PhoneMessages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `join-read` part (scripts/android-test-plan.ts), what the iPhone's `testJoinAndRead` checks: a link that names a
 * different computer is refused with nothing sent; the typed link joins; the first mate's card and a review finding are
 * read; the computer lists the phone as a viewing Android phone; Settings opens at Your computer through the keyboard and
 * the bar; the system's font scale grows a card's words; and an idle phone keeps its one connection.
 *
 * Data: the disposable test home's join card and a review finding. Completion: the phone reads both cards and its own
 * Settings and keeps its connection when idle or streamed to.
 */
@RunWith(AndroidJUnit4::class)
class JoinAndReadJourney : Journey() {
    // One test: the join link works once, so the steps below read the one home the first step joined.
    @Test fun joinsAndReads() {
        joinAndReadTheCards()
        keepOneConnectionWhenIdleOrStreamedTo()
        growWithTheSystemFontScale()
    }

    private fun joinAndReadTheCards() {
        launchFresh()
        seeText("Welcome aboard Infinitary")
        submitLink(linkFrom("wrong-link"), typed = true)
        seeText("This is not the computer your link names. Nothing was sent.")
        assertEquals("A refused link joins nothing", 0, state().getJSONArray("devices").length())
        picture("wrong-mac")

        // The typed join, so a pasted link's whole way in stays checked.
        join(typed = true)
        cardTitle("Your phone is reading your Mac")

        // The review finding: the first mate's card is its own, so its head carries no task key.
        home("review-finding")
        showCard("Review the phone connection finding")
        requireAbsent(By.text("Check the phone connection"), "unexpected")
        seeText("The review needs your choice on the Mac.")
        requireVisible(By.res("card-action-keep"), "A native choice sits at the card's foot")
        picture("review-finding")
        tap(By.res("card-aside"))
        cardTitle("Your phone is reading your Mac")

        val devices = state().getJSONArray("devices")
        assertEquals(1, devices.length())
        assertEquals("view", devices.getJSONObject(0).getString("kind"))
        assertEquals("android", devices.getJSONObject(0).getString("system"))
        requireAbsent(By.text("Merge"), "A phone that only reads offers no Merge")
        seeText("This card belongs to the disposable test home.")
        picture("cards")

        // Settings: the bar's leading button opens the list at its First mate side (INF-14041), whose first row is the
        // computer, by its name and reach, with no General or Devices row.
        tap(By.res("settings-button"))
        requireVisible(By.res("settings-sheet"), "By.res(\"settings-sheet\")")
        requireVisible(By.res("settings-side-computer").hasDescendant(By.text(PhoneMessages.`phoneSettingsSideFirstMate`())), "The switch's First mate side")
        requireVisible(By.res("settings-side-phone").hasDescendant(By.text(PhoneMessages.`phoneSettingsThisPhone`())), "The switch's This phone side")
        requireVisible(By.res("settings-computer").hasDescendant(By.text("Test Mac mini")), "The computer's row names it")
        requireVisible(By.res("settings-computer").hasDescendant(By.text("Live")), "The computer's row says its reach")
        requireAbsent(By.res("settings-appearance"), "Appearance waits on the This phone side")
        requireAbsent(By.res("settings-devices"), "No Devices row")
        picture("settings-first-mate")
        tapSettingsRow("settings-computer")
        requireVisible(By.res("computer-row"), "By.res(\"computer-row\")")
        seeText("Test Mac mini")
        seeText("Live")
        requireVisible(By.textStartsWith("127.0.0.1:"), "The route reached is an address on this phone's side of the bridge")
        requireVisible(By.res("computer-leave"), "By.res(\"computer-leave\")")
        picture("computer-details")
        // Under the computers, what this phone may do there, which Devices held.
        settingsReveal(By.res("this-phone-capability"), "What this phone may do, on Your computer")
        tap(By.res("settings-back"))
        // Back shows the First mate side it came from; This phone holds Appearance and About with the version.
        requireVisible(By.res("settings-computer"), "Back shows the First mate side")
        showThisPhoneSide()
        seeText("Theme: Device")
        picture("settings-this-phone")
        tapSettingsRow("settings-appearance")
        requireVisible(By.res("phone-theme"), "By.res(\"phone-theme\")")
        tap(By.res("settings-back"))
        settingsReveal(By.res("settings-about"), "Back shows the This phone side").tapWhenStill()
        settingsReveal(By.res("settings-version"), "About holds the version")
        settingsReveal(By.res("privacy-policy"), "About holds the privacy policy")
        tap(By.res("settings-back"))
        // While a page is open the system Back returns to the list, so a press before the list shows is spent there and
        // Settings stays open.
        settingsReveal(By.res("settings-about"), "Back from About shows the This phone side")
        back()
        assertTrue("Settings closes", waitForGone(By.res("settings-sheet")))
        assertTrue("Home is the lit tab", waitFor(By.res(if (isWide()) "message-box" else "tab-home")) != null)
    }

    private fun keepOneConnectionWhenIdleOrStreamedTo() {
        // No product traffic for longer than both former pairing deadlines.
        val idle = home("idle")
        assertEquals("An idle phone keeps its existing connection", idle.getJSONObject("before").getInt("connections"), idle.getJSONObject("after").getInt("connections"))
        val stream = home("stream")
        seeText("Streaming finished")
        val streamed = readings()
        assertEquals("Streaming does not change Activity", stream.getJSONObject("before").getInt("feed"), streamed.getInt("feed"))
        assertEquals("The push already carries the card snapshot", stream.getJSONObject("before").getInt("cards"), streamed.getInt("cards"))
        home("stream-reset")
        cardTitle("Your phone is reading your Mac")
    }

    private fun growWithTheSystemFontScale() {
        val words = waitForText("This card belongs to the disposable test home.")!!
        val standard = words.visibleBounds.height()
        try {
            device.executeShellCommand("settings put system font_scale 1.5")
            val words = "This card belongs to the disposable test home."
            // The activity restarts for the new scale, so each reading finds the words again rather than keeping a node.
            fun height() = runCatching { waitFor(By.text(words), 2000)?.visibleBounds?.height() }.getOrNull() ?: 0
            CardNodes.waitUntil(WAIT_MS) { height() > standard }
            assertTrue("At 150% the card's words grow past ${standard}px", height() > standard)
            tap(By.res("settings-button"))
            requireVisible(By.res("settings-sheet"), "Settings stays pressable at the largest size")
            back()
            assertTrue(waitForGone(By.res("settings-sheet")))
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
        }
    }
}
