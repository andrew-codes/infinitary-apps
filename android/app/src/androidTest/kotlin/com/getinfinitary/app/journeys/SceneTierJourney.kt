package com.getinfinitary.app.journeys

import android.app.ActivityManager
import android.app.UiAutomation
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityManager
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.json.JSONObject
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `scene-tier` part (scripts/android-test-plan.ts), approved Android plan part android-device-tiers (INF-10381) and
 * item 4 of docs/android.md's "Quality without a phone of our own": the crew scene runs on each emulator shape and holds the
 * level that shape names, low Lean or better, mid Light or better, and high, foldable and tablet Full.
 *
 * Fixture: the emulator the runner made for the shape (scripts/android-devices.ts), whose memory, refresh rate and width
 * class the journey first checks against what the runner was told, then the app joined to a test home with twenty-four
 * crewmates (`tests/helpers/phoneSceneDrift.ts`, as `scene-drift`), the scene on the stage for a minute after the drift
 * card leaves it with no accessibility service listening, in a process that read the animator scale while animations were
 * still off.
 * Completion: the level the scene keeps at the end is the shape's floor or better, and the windows of frames the renderer
 * logs (`CrewScene`, `FrameTally`) after its start back on the stage show the shape's frame budget held. A pass says the
 * scene's pacing and level logic holds on that memory, screen and rate with the emulator's software graphics driver and no
 * heat; it says nothing of a real phone's graphics chip (docs/android.md, "What a pass proves").
 */
@RunWith(AndroidJUnit4::class)
class SceneTierJourney : Journey() {
    private val levels = listOf("full", "light", "lean")

    @Test fun theSceneHoldsItsTierLevelOnTheEmulatorShape() {
        val shape = requireNotNull(argument("shape")) { "shape names the emulator shape" }
        val floor = requireNotNull(argument("sceneFloor")) { "$shape names no scene floor; this part runs on the tiers only" }
        val problems = emulatorIsTheShape(shape)

        // The journey runs in the app's own process, which reaches the window manager here, while animations are still
        // off, as the app's own start can before a person turns them on: a scene that read the process's copy of the
        // animator scale rather than the setting would then stand still for the whole minute (docs/android.md,
        // "The crew scene").
        ViewConfiguration.get(instrumentation.targetContext)
        // The emulator action turns animations off for steady journeys; the scene draws nothing then, so give them back.
        for (scale in listOf("animator_duration_scale", "transition_animation_scale", "window_animation_scale")) {
            device.executeShellCommand("settings put global $scale 1")
        }
        device.executeShellCommand("logcat -c")
        launchFresh()
        join()
        val pressedAt = pressDriftCard(home("scene-drift-card"))
        requireVisible(By.res("crew-scene"), "the crew scene")
        watchWithNoAccessibility()?.let { problems += it }

        // Epoch times, which System.currentTimeMillis shares, place each window before or after the card's press.
        val log = device.executeShellCommand("logcat -d -v epoch -s CrewScene:I")
        val windows = log.lines().mapNotNull { Window.of(it) }
        val kept = log.lines().mapNotNull { Regex("kept (\\w+)").find(it)?.groupValues?.get(1) }
        // The scene draws on Home's empty stage from the join until the card takes it, for however long the test home
        // and the runner take to raise the card, and draws nothing while the card holds the stage, since it leaves
        // composition then. So a window logged after the press holds only frames from the scene's return.
        val back = windows.filter { it.atMs > pressedAt }
        println("SCENE TIER $shape floor $floor, kept changes $kept, ${windows.size - back.size} windows before the card's press")
        for (window in windows) println("SCENE TIER $shape $window")
        if (back.size < 6) fail("The scene logged only ${back.size} windows of frames in the minute after the card's press\n$problems\n$log")

        val final = windows.last().level
        if (levels.indexOf(final) !in 0..levels.indexOf(floor)) problems += "$shape kept $final; its floor is $floor (changes $kept)"
        // The first two windows after the press hold the scene's start back on the stage, the first frames on its new
        // surface among them, where windows on the emulators reach 2.1 s; when the scene drew before the card, the
        // first of them is the window the card's time on the stage split.
        val steady = back.drop(2)
        val slowest = steady.maxOf { it.workP95Us }
        val budget = argument("workP95BudgetUs")?.toLongOrNull()
        if (budget != null && slowest > budget) problems += "$shape's frame work p95 reached $slowest us, over its budget of $budget us"
        // Every problem is read from the same run, so a shape built wrong and a scene that misses its floor show together.
        if (problems.isNotEmpty()) fail(problems.joinToString("\n") + "\n$log")
    }

    /** What is wrong with the emulator as the shape it was dealt: a mislabeled emulator would make the level a pass says false. */
    private fun emulatorIsTheShape(shape: String): MutableList<String> {
        val context = instrumentation.targetContext
        val memory = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        val wanted = argument("memoryMb")!!.toLong()
        val seen = memory.totalMem / (1024 * 1024)
        val rate = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).refreshRate
        val width = context.resources.configuration.smallestScreenWidthDp
        println("SCENE TIER $shape memory $seen MiB of $wanted, $width dp wide, $rate Hz of ${argument("refreshHz")}")
        val problems = mutableListOf<String>()
        if (seen !in (wanted * 8 / 10)..wanted) problems += "$shape has $seen MiB of the $wanted MiB it was made with"
        if (argument("wide")!!.toBoolean() != width >= 600) problems += "$shape is $width dp wide, which is the wrong width class"
        // Measured on the runner: a made rate of 90 reads 45 and 120 reads 60, so the emulator's display never reaches
        // the rate a phone with that panel would; the reading is printed, not asserted.
        return problems
    }

    /**
     * Watches the scene for [WATCH_MS] with the journey's UiAutomation off accessibility, and answers what kept a service
     * listening, if anything did.
     * UiAutomator is an accessibility service, and while one listens the stage lays out a control per crewmate ten times a
     * second (`CrewStage`), each a frame of the whole window that the emulator draws in software beside the scene: with it
     * on, the scene drew a quarter to a half fewer frames, each with up to twice the work, and a few slow seconds of the
     * runner took phone-high past its budget (INF-15026). So the minute runs as on a phone with no accessibility service, and
     * UiAutomator's next call connects its UiAutomation with accessibility again.
     */
    private fun watchWithNoAccessibility(): String? {
        val accessibility = instrumentation.targetContext.getSystemService(AccessibilityManager::class.java)
        instrumentation.getUiAutomation(UiAutomation.FLAG_DONT_USE_ACCESSIBILITY)
        val asked = SystemClock.uptimeMillis()
        if (!CardNodes.waitUntil(QUIET_MS, 50) { !accessibility.isEnabled }) {
            return "An accessibility service still listened ${QUIET_MS / 1000} s after the journey's UiAutomation let go of accessibility"
        }
        println("SCENE TIER no accessibility service listens ${SystemClock.uptimeMillis() - asked} ms after the ask")
        CardNodes.staysTrue(WATCH_MS, "An accessibility service listened during the watch, so the stage refreshed its controls beside the scene", 1_000) {
            !accessibility.isEnabled
        }
        return null
    }

    /** Presses the raised card's one choice, which leaves the stage to the scene, and answers the press's epoch time in ms. */
    private fun pressDriftCard(fixture: JSONObject): Long {
        val title = fixture.getString("title")
        requireVisible(By.res("card-title").text(title), "The card $title", 20_000)
        val choice = requireVisible(By.res("card-action-${fixture.getString("action")}").enabled(true), "The card's Got it can be pressed")
        var pressedAt = 0L
        choice.tapWhenStill(before = { pressedAt = System.currentTimeMillis() })
        if (!waitForGone(By.res("card-title").text(title), 20_000)) fail("The card $title never left\n${dump()}")
        return pressedAt
    }

    /** One logged window: when it was logged, the level the scene kept and how its frames went. */
    private data class Window(val atMs: Long, val level: String, val drawn: Int, val late: Int, val workP50Us: Long, val workP95Us: Long, val workMaxUs: Long) {
        companion object {
            /** Reads a `logcat -v epoch` line, which leads with the seconds since 1970 and their milliseconds. */
            fun of(line: String): Window? {
                val at = Regex("^\\s*(\\d+)\\.(\\d{3})").find(line) ?: return null
                val match = Regex("frames level=(\\w+) hz=\\S+ drawn=(\\d+) late=(\\d+) workP50Us=(\\d+) workP95Us=(\\d+) workMaxUs=(\\d+)").find(line) ?: return null
                val (level, drawn, late, p50, p95, max) = match.destructured
                val atMs = at.groupValues[1].toLong() * 1000 + at.groupValues[2].toLong()
                return Window(atMs, level, drawn.toInt(), late.toInt(), p50.toLong(), p95.toLong(), max.toLong())
            }
        }
    }

    private companion object {
        const val WATCH_MS = 60_000L
        const val QUIET_MS = 10_000L
    }
}
