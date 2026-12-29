package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `fold-control` part (scripts/android-test-plan.ts), approved Android plan part android-device-tiers (INF-10381): the
 * emulator's fold, half fold and unfold, driven from a journey through the runner's device control, which is how the fold
 * parts that follow (`fold` on the iPhone) will fold the foldable. It checks the control, not a layout: after each pose the
 * system reports a device state of its own, the app stays in front and its first screen still shows.
 *
 * Fixture: the foldable shape's emulator (`7.6in Foldable`, scripts/android-devices.ts), the app on its join screen.
 * Completion: closed, half open and open each commit a different device state, the open state returns after unfolding, and
 * the join screen shows after every move.
 */
@RunWith(AndroidJUnit4::class)
class FoldControlJourney : Journey() {
    @Test fun theEmulatorFoldsHalfFoldsAndUnfolds() {
        assertEquals("This part runs on the foldable shape only", "foldable", argument("shape"))
        launchFresh()
        val open = committedState()
        println("FOLD CONTROL open: state $open, ${device.displayWidth} by ${device.displayHeight}")

        val closed = moveTo(FoldPose.Closed, notIn = setOf(open))
        val half = moveTo(FoldPose.Half, notIn = setOf(open, closed))
        val again = moveTo(FoldPose.Open, notIn = setOf(closed, half))
        assertEquals("Unfolding comes back to the state the emulator started in", open, again)
    }

    /** Puts the emulator in `pose`, waits for a committed state outside `notIn`, and answers it once the app shows. */
    private fun moveTo(pose: FoldPose, notIn: Set<Int>): Int {
        fold(pose)
        val state = CardNodes.observe(SETTLE_MS, ::committedState) { it !in notIn }
        assertTrue("$pose never committed a new device state; still $state\n${dump()}", state !in notIn)
        println("FOLD CONTROL $pose: state $state, ${device.displayWidth} by ${device.displayHeight}")
        assertNotNull("The app's join screen is gone after $pose\n${dump()}", waitFor(By.res("join-paste"), LAUNCH_MS))
        return state
    }

    /** The committed device state's identifier, from the system's own `cmd device_state state`. */
    private fun committedState(): Int {
        val said = device.executeShellCommand("cmd device_state state")
        val id = Regex("Committed state:.*?identifier=(\\d+)", RegexOption.DOT_MATCHES_ALL).find(said)?.groupValues?.get(1)?.toInt()
        return checkNotNull(id) { "device_state names no committed state: $said" }
    }

    private companion object {
        const val SETTLE_MS = 20_000L
    }
}
