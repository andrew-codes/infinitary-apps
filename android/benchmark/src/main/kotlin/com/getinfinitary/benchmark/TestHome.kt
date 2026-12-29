package com.getinfinitary.benchmark

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeTrue
import java.net.HttpURLConnection
import java.net.URL
import java.util.regex.Pattern

/**
 * The disposable test home the journeys join (`scripts/phone-test-home.ts`), named by two instrumentation arguments:
 * `joinLink`, an `infinitary://join` link, and `control`, its control address. Both reach the phone through
 * `adb reverse`, so they name 127.0.0.1. Without them a journey is skipped: it measures nothing without a computer.
 */
object TestHome {
    const val PACKAGE = "com.getinfinitary.app"
    private val arguments get() = InstrumentationRegistry.getArguments()
    val joinLink: String? get() = arguments.getString("joinLink")
    private val control: String? get() = arguments.getString("control")

    fun require() = assumeTrue("joinLink and control name the test home", joinLink != null && control != null)

    /** Sends one of the test home's controls, such as `scene-drift-card`, and returns its answer. */
    fun post(name: String): String {
        val connection = URL("${control!!.trimEnd('/')}/$name").openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.outputStream.use { it.write("{}".toByteArray()) }
        return connection.inputStream.bufferedReader().use { it.readText() }.also { connection.disconnect() }
    }

    private val posted = mutableSetOf<String>()

    /**
     * Sends a control once per run: a control that raises fixed cards, such as `revised-scroll-card`, refuses a second
     * call because its tasks already exist, and the cards it raised stay for the next iteration.
     */
    fun postOnce(name: String) { if (posted.add(name)) post(name) }

    private var joined = false

    /**
     * Joins the test home on a run's first call and brings Home up on every later one. The link's key joins once, and
     * an app that already joined answers the link again with Add another computer and the same question, so a later
     * call starts the app instead. Fails when Home never shows: a journey that stopped at the join screen would time
     * and profile the wrong screen.
     */
    fun MacrobenchmarkScope.join() {
        if (joined) {
            startActivityAndWait()
            awaitHome("Home never showed after starting", askMillis = 2_000)
            return
        }
        // Opened as a browser opens it, in a new task only: startActivityAndWait also clears the task, and the app then
        // stays backgrounded after the join (the old window's stop lands after the new one's start).
        // No shell reads the command: it splits on spaces, so the link goes unquoted, `&` and all.
        device.executeShellCommand("am start -W -a android.intent.action.VIEW -d $joinLink $PACKAGE")
        // The question's title is "Join <host>?"; its button reads "Join <host>", a label inside the clickable button.
        // A busy computer's emulator has taken over 5 seconds to show it after a fresh install.
        val question = device.wait(Until.findObject(By.text(Pattern.compile("Join [^?]+"))), 30_000)
        checkNotNull(question) { "The app never asked to join this test home" }.click()
        joined = true
        awaitHome("Home never showed after joining", askMillis = 15_000)
    }

    /**
     * Waits up to 30 seconds for Home, answering the card alert ask with Not now. Where Play services are there the
     * app asks after a join and on every later start until answered; the ask can come before Home's settings button is
     * in reach or over 10 seconds after it, its dialog would take the journeys' taps, and an alert ask belongs to no
     * timed screen. [askMillis] is how long Home waits for a late ask.
     */
    private fun MacrobenchmarkScope.awaitHome(failure: String, askMillis: Long) {
        val home = By.res("settings-button")
        val notNow = By.res("push-not-now")
        val until = System.currentTimeMillis() + 30_000
        // One reading decides: the ask can cover Home between a second look and the first.
        var shown = false
        while (!shown && System.currentTimeMillis() < until) {
            shown = device.hasObject(home)
            if (!shown) device.wait(Until.findObject(notNow), 1_000)?.click()
        }
        check(shown) { failure }
        device.wait(Until.findObject(notNow), askMillis)?.click()
        device.waitForIdle()
    }

    private var swipes = false

    /** Turns Swipe to decide on under Settings, Appearance, which the app then keeps for the rest of the run. */
    fun MacrobenchmarkScope.swipeToDecide() {
        if (swipes) return
        for (tag in listOf("settings-button", "settings-side-phone", "settings-appearance")) press(tag)
        val sheet = device.wait(Until.findObject(By.res("settings-sheet")), 5_000)
        sheet.setGestureMargin(device.displayHeight / 5)
        repeat(3) { if (!device.hasObject(By.res("phone-swipe-to-decide"))) sheet.fling(Direction.DOWN) }
        press("phone-swipe-to-decide")
        swipes = true
        pressHome()
        startActivityAndWait()
        repeat(3) { if (device.hasObject(By.res("settings-sheet"))) device.pressBack().also { device.waitForIdle() } }
    }

    private fun MacrobenchmarkScope.press(tag: String) =
        checkNotNull(device.wait(Until.findObject(By.res(tag)), 5_000)) { "$tag never showed" }.click()

    /** Answers the card on the stage with its Got it, leaving the stage to the crew scene. */
    fun MacrobenchmarkScope.clearStage() {
        repeat(4) {
            val gotIt = device.wait(Until.findObject(By.text("Got it")), 3_000) ?: return
            gotIt.click()
            device.waitForIdle()
        }
    }
}
