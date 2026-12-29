package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.kit.PhoneMessages
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `move-reach` part (scripts/android-test-plan.ts), what the iPhone's `testMoveReachFromThePhone` checks (outside
 * request #386: a computer's window was left empty after a move its home could reach but that computer could not). The
 * phone checks the computer a move goes to, as every other device does, and while its computer is out of reach it takes
 * another address, kept only once that computer's own key answered there.
 *
 * Data: the test home's real core asks the phone through its own window ask (`devicesReach`); the computer the move goes
 * to is the core's own reach listener with a key of its own (tests/helpers/phoneMoveReach.ts), and the runner forwards
 * each listener's port to the emulator. Completion: the phone answers each asked address with the computer's own why,
 * then, out of reach, keeps no address another key or nothing answered at, and is Live at the address it was given and
 * gives that address to the computer.
 */
@RunWith(AndroidJUnit4::class)
class MoveReachJourney : SecretsJourney() {
    @Test fun moveReachFromThePhone() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")

        // The runner's bridge carries each listener's port to the emulator, and the home tells which it has; the ask dials them
        // at once, so it waits for all of them.
        val asked = home("move-reach-listen").getJSONArray("addresses").strings()
        val listening = asked.take(2).map { it.substringAfterLast(':').toInt() }
        eventually("The runner never forwarded the computers a move could go to", 30_000) {
            home("reach-forwarded", method = "GET").getJSONArray("forwarded").ints().containsAll(listening)
        }
        // The home asks the phone, before a move, to dial where the new computer listens, where another computer's key
        // answers and a port nothing listens on.
        val checked = home("move-reach-ask")
        val answer = checked.getJSONObject("answer").getJSONArray("addresses")
        assertEquals("$checked", listOf(asked[0], asked[1], asked[2]), (0 until answer.length()).map { answer.getJSONObject(it).getString("address") })
        assertEquals("$checked", listOf(null, "other-key", "refused"), (0 until answer.length()).map { answer.getJSONObject(it).optString("why").ifEmpty { null } })
        assertEquals("$checked", "reached", checked.getJSONObject("found").getString("kind"))

        // The home now answers at a port the phone does not keep, so the phone loses it.
        val start = home("reach-another-start")
        val otherKey = start.getString("otherKey")
        val closed = start.getString("closed")
        val moved = start.getString("moved")
        requireVisible(
            By.res("reach-line").hasDescendant(By.textStartsWith(PhoneMessages.`phoneReachOutOfReach`())),
            "the reach line saying out of reach", OUT_OF_REACH_MS,
        ).tapWhenStill()
        requireVisible(By.res("add-computer"), "the Your computer sheet", 20_000)
        // The offer sits in the computer's row, above Add another computer, and opens the field there.
        val section = requireVisible(By.res("reach-another"), "Reach it at another address in the computer's row", 20_000)
        val add = device.findObject(By.res("add-computer")).visibleBounds
        assertTrue("The link sits above Add another computer\n${dump()}", section.visibleBounds.bottom <= add.top + 1)
        picture("reach-another-link")
        // The field takes the keyboard, which leaves a half-open sheet a few pixels above it on a 320 by 640 screen: pull the
        // sheet fully open first, as a person with a small phone does.
        device.findObject(By.desc("Drag handle"))?.let { handle ->
            val top = handle.visibleBounds
            device.swipe(top.centerX(), top.centerY(), top.centerX(), 0, 12)
            CardNodes.awaitSettled()
        }
        tap(By.res("reach-another-open"))
        requireVisible(By.res("reach-another-address"), "the address field")
        // The field takes the keyboard as it opens and must stay in sight above it, so a person sees what they type.
        eventually("No keyboard came for the address field") { CardNodes.keyboard(instrumentation) != null }
        eventually("The keyboard covers the address field") {
            val keyboard = CardNodes.keyboard(instrumentation)
            keyboard != null && device.findObject(By.res("reach-another-address")).visibleBounds.bottom <= keyboard.top
        }
        picture("reach-another-offer")

        // Another computer's key answers there, then nothing does: neither is kept, and the words say which.
        typeAddress(otherKey)
        said(PhoneMessages.`phoneReachOtherKey`(`address` = otherKey, `name` = "Test Mac mini"))
        picture("reach-another-other-key")
        typeAddress(closed)
        said(PhoneMessages.`phoneReachNoAnswer`(`address` = closed))
        picture("reach-another-no-answer")

        // The computer's own key answers at the address it was given: the phone keeps it and is Live there, and the computer
        // holds only that address, none of the two no key answered at.
        typeAddress(moved)
        if (!waitForGone(By.res("reach-another"), 30_000)) fail("The offer stayed after the computer answered at $moved\n${dump()}")
        picture("reach-another-reached")
        // The phone gives the computer the address it kept, as a computer's window does, and the computer keeps it as this phone's.
        val given = home("reach-another-given", method = "GET")
        val phone = given.getString("phone")
        val kept = given.getJSONArray("kept")
        assertEquals("$given", 1, kept.length())
        assertEquals("$given", moved, kept.getJSONObject(0).getString("address"))
        assertEquals("$given", phone, kept.getJSONObject(0).getString("by"))
        requireVisible(By.res("computer-row").hasDescendant(By.text(PhoneMessages.`phoneReachLive`())), "the Your computer sheet saying Live", REACH_MS + 10_000)
    }

    /** Replaces the field's words with `address` and presses Try it. */
    private fun typeAddress(address: String) {
        requireVisible(By.res("reach-another-address"), "the address field").text = address
        // The words about the last address leave as the text changes, and what is under them moves up: a press placed
        // before then lands on Add another computer, which takes Try it's place.
        if (!waitForGone(By.res("reach-another-said"))) fail("The words about the last address stayed after the text changed\n${dump()}")
        tap(By.res("reach-another-try").enabled(true))
    }

    /** The line above the field says `words`, once the try ends. */
    private fun said(words: String) {
        requireVisible(By.res("reach-another-said").text(words), "the words \"$words\"", 20_000)
    }

    private fun JSONArray.ints(): List<Int> = (0 until length()).map { getInt(it) }
}
