package com.getinfinitary.benchmark

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.ExperimentalMetricApi
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.TraceSectionMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import com.getinfinitary.benchmark.TestHome.clearStage
import com.getinfinitary.benchmark.TestHome.join
import com.getinfinitary.benchmark.TestHome.swipeToDecide
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The goal's frame-timing journeys (INF-10376): "Macrobenchmark journeys record frame timing for an idle 24-crew scene,
 * a card swipe and a Tasks scroll". The scene draws on its own thread, outside Compose's frames, so its journey reads
 * the renderer's own `CrewScene#frame` sections; the card swipe and the Tasks scroll read Compose's frames.
 */
@OptIn(ExperimentalMetricApi::class)
@RunWith(AndroidJUnit4::class)
class HomeBenchmarks {
    @get:Rule val rule = MacrobenchmarkRule()

    @Test fun idleCrewScene() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Average),
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Max),
                TraceSectionMetric("CrewScene#frame", TraceSectionMetric.Mode.Count),
            ),
            compilationMode = CompilationMode.Partial(),
            // Cold: a process already running when the trace starts records the renderer's sections only some of the
            // time (12 to 417 of about 400 frames across warm passes on the emulator); one started under the trace
            // records every frame.
            startupMode = StartupMode.COLD,
            iterations = 5,
            setupBlock = {
                join()
                // Seeds 24 crewmates and raises one card, which the journey answers so the stage holds the scene alone.
                TestHome.post("scene-drift-card")
                clearStage()
                pressHome()
            },
        ) {
            startActivityAndWait()
            device.wait(Until.hasObject(By.res("settings-button")), 10_000)
            Thread.sleep(IDLE_MILLIS)
        }
    }

    @Test fun cardSwipe() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = {
                join()
                // Three cards in the row, the second a long decision.
                TestHome.postOnce("revised-scroll-card")
                pressHome()
                startActivityAndWait()
                check(device.wait(Until.hasObject(By.res("card-row")), 30_000)) { "Home's card row never showed" }
            },
        ) {
            val row = device.findObject(By.res("card-row"))
            row.setGestureMargin(device.displayWidth / 5)
            repeat(2) { row.fling(Direction.RIGHT); device.waitForIdle() }
            repeat(2) { row.fling(Direction.LEFT); device.waitForIdle() }
        }
    }

    @Test fun tasksScroll() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = {
                join()
                // 24 working crewmates fill Tasks past one screen; the card it raises is answered so Home is clear.
                TestHome.postOnce("scene-drift-card")
                clearStage()
                pressHome()
                startActivityAndWait()
                device.findObject(By.res("tab-tasks")).click()
                check(device.wait(Until.hasObject(By.res("tasks-list")), 10_000)) { "Tasks never showed its list" }
            },
        ) {
            val list = device.findObject(By.res("tasks-list"))
            list.setGestureMargin(device.displayHeight / 5)
            repeat(2) { list.fling(Direction.DOWN); device.waitForIdle() }
            repeat(2) { list.fling(Direction.UP); device.waitForIdle() }
        }
    }

    /**
     * INF-17652's approved plan: "a timed arrival and a sent choice on request". The UI thread's work in one frame is its
     * `Choreographer#doFrame` section, whose longest is held to 16.7 ms (docs/android/ui-thread.md).
     */
    private val holds = listOf(FrameTimingMetric(), TraceSectionMetric("Choreographer#doFrame%", TraceSectionMetric.Mode.Max))

    private fun MacrobenchmarkScope.fullList(swipe: Boolean) {
        join()
        TestHome.post("full-list")
        pressHome()
        startActivityAndWait()
        if (swipe) swipeToDecide()
        check(device.wait(Until.hasObject(By.res(if (swipe) "card-deck" else "card-row")), 30_000)) { "Home's cards never showed" }
        // The cards beside the shown one draw their bodies after it.
        Thread.sleep(SETTLE_MILLIS)
    }

    @Test fun cardArrives() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = holds,
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = { fullList(swipe = false) },
        ) {
            TestHome.post("full-list-card")
            check(device.wait(Until.hasObject(By.res("card-new")), 10_000)) { "Home never counted the new card" }
            Thread.sleep(SETTLE_MILLIS)
        }
    }

    @Test fun choiceSent() {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = holds,
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = {
                fullList(swipe = true)
                throwCard(steps = 12)
            },
        ) {
            // The choice goes once its 4 seconds for Undo are over, which the measuring starts within.
            check(device.wait(Until.gone(By.res("swipe-undo")), 8_000)) { "The held choice never went" }
            Thread.sleep(SETTLE_MILLIS)
            check(TestHome.post("full-list-choices").contains("start")) { "The computer never had the choice" }
        }
    }

    /** Throws the shown card toward its main choice, over `steps` of 5 ms each, until its choice is held for Undo. */
    private fun MacrobenchmarkScope.throwCard(steps: Int) {
        val y = device.displayHeight / 3
        device.swipe(device.displayWidth / 4, y, device.displayWidth * 9 / 10, y, steps)
        check(device.wait(Until.hasObject(By.res("swipe-undo")), 5_000)) { "The throw never held its choice" }
    }

    /**
     * INF-17652's approved plan: "a timed decided swipe and a card arriving mid-swipe", from the touch until the next card is
     * in place and the one after it is prepared, inside the 4 seconds the choice is held.
     */
    private fun swiped(arrives: Boolean) {
        TestHome.require()
        rule.measureRepeated(
            packageName = TestHome.PACKAGE,
            metrics = holds,
            compilationMode = CompilationMode.Partial(),
            startupMode = StartupMode.WARM,
            iterations = 5,
            setupBlock = { fullList(swipe = true) },
        ) {
            // The arrival is asked for as the finger comes down, which then stays on the card for 0.8 s.
            val arrival = if (arrives) Thread { TestHome.post("full-list-card") }.apply { start() } else null
            throwCard(steps = if (arrives) 160 else 12)
            arrival?.join()
            Thread.sleep(SETTLE_MILLIS)
        }
    }

    @Test fun cardSwiped() = swiped(arrives = false)

    @Test fun cardArrivesMidSwipe() = swiped(arrives = true)

    companion object {
        private const val SETTLE_MILLIS = 2_000L

        /** Long enough for the governor to read heat twice and the scene to settle. */
        const val IDLE_MILLIS = 6_000L
    }
}
