package com.getinfinitary.app.journeys

import android.app.Instrumentation
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import java.io.File
import com.getinfinitary.app.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `stylus` part (scripts/android-test-plan.ts), what the iPad's Apple Pencil checks do for the goal that gives Android
 * a stylus's message box (docs/android.md, "The message box and the Conversation"): a stylus held over the window moves
 * Home's message box to the top of its column, Move the message box for a stylus shows in Appearance once a stylus was
 * seen and starts on, a stylus stroke on the message box, a card's reply and a task's steer box takes the field for
 * handwriting, a finger on the message box puts it back at the foot, and the switch turned off keeps it there.
 *
 * Fixture: the sample's photo card and its started newsletter task, with no computer joined, on the tablet shape's
 * emulator in its wide pose. The stylus is injected through the system's input path as a stylus sends it. Completion: the
 * message box's and the card's frames and each field's focus, read from the app's semantics.
 */
@RunWith(AndroidJUnit4::class)
class StylusJourney {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    private val photo = hasTestTag("card-sample-photo")

    @Test fun aStylusMovesTheMessageBoxAndWrites() {
        compose.onNodeWithTag("open-sample").tapWhenStill(compose)
        waitFor("the sample's photo card") { exists(photo) }
        assertTrue("At first the message box sits under the card", boxTop() > cardTop())
        assertTrue("Before a stylus, Appearance has no stylus switch", !switchShown())

        // A stylus held over the window moves the box to the top of Home's column, above the card.
        hover(window().center.x, window().center.y)
        waitFor("a stylus moves the message box above the card") { boxTop() < cardTop() }
        picture("stylus-top")

        // A stroke takes each field for handwriting, which a stroke over the stage would otherwise end by putting the
        // keyboard down. Taken by the stylus, the box stays at the top.
        stroke(bounds(hasTestTag("message-input")))
        waitFor("a stylus stroke takes the message box") { focused(hasTestTag("message-input")) }
        endWriting()
        val reply = hasTestTag("card-reply") and hasAnyAncestor(photo)
        compose.onNode(reply).performScrollTo()
        stroke(bounds(reply))
        waitFor("a stylus stroke takes the card's reply") { focused(reply) }
        picture("stylus-card-reply")
        endWriting()
        // While the keyboard is up for a card's reply the box steps aside, its frame empty at the window's top, and the card
        // rises above where the box stood (docs/android.md, "Home"). The keyboard comes up at no set moment after the focus,
        // so a box read before it and the card read after it put the card above the box. With the keyboard down the layout
        // holds still and the box shows where the stylus left it.
        assertTrue("Written in by a stylus, the box stays at the top", boxTop() < cardTop())

        // A finger on the message box puts it back at the foot.
        compose.onNodeWithTag("message-input").tapWhenStill(compose)
        waitFor("a finger puts the message box back under the card") { boxTop() > cardTop() }

        // The steer box of the sample's started task, in its record's Crewmate tab.
        key(KeyEvent.KEYCODE_2, KeyEvent.META_CTRL_ON)
        waitFor("Tasks with the newsletter task") { exists(hasTestTag("task-sample-3")) }
        compose.onNodeWithTag("task-sample-3").tapWhenStill(compose)
        waitFor("the newsletter task's record") { exists(hasTestTag("record-tab-crewmate")) }
        compose.onNodeWithTag("record-tab-crewmate").tapWhenStill(compose)
        waitFor("the steer box") { exists(hasTestTag("steer-box")) }
        stroke(bounds(hasTestTag("steer-box")))
        waitFor("a stylus stroke takes the steer box") { focused(hasTestTag("steer-box")) }
        picture("stylus-steer")
        key(KeyEvent.KEYCODE_ESCAPE)
        key(KeyEvent.KEYCODE_1, KeyEvent.META_CTRL_ON)

        // Appearance shows the switch, on; off, a stylus leaves the box at the foot.
        assertTrue("Move the message box for a stylus shows once a stylus was seen", switchShown())
        openAppearance()
        compose.onNodeWithTag("phone-stylus-top").performScrollTo()
        assertEquals("The switch starts on", true, toggled())
        picture("stylus-switch")
        compose.onNodeWithTag("phone-stylus-top").tapWhenStill(compose)
        waitFor("a tap turns the switch off") { toggled() == false }
        closeSettings()
        hover(window().center.x, window().center.y)
        CardNodes.awaitSettled(compose)
        CardNodes.staysTrue(STILL_MS, "Off, a stylus moved the message box") { boxTop() > cardTop() }
        assertTrue("Off, a stylus leaves the message box under the card", boxTop() > cardTop())
    }

    private fun openAppearance() {
        windowHoldsFocus()
        key(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON)
        // Settings opens on its First mate side; Appearance is on the This phone side (INF-14041).
        waitFor("Settings' side switch") { exists(hasTestTag("settings-side-phone")) }
        compose.onNodeWithTag("settings-side-phone").tapWhenStill(compose)
        waitFor("Settings' Appearance row") { exists(hasTestTag("settings-appearance")) }
        compose.onNodeWithTag("settings-appearance").tapWhenStill(compose)
    }

    /** Whether Appearance shows the stylus switch, read by opening it and closing Settings again. */
    private fun switchShown(): Boolean {
        openAppearance()
        waitFor("Appearance") { exists(hasTestTag("phone-theme")) }
        val shown = exists(hasTestTag("phone-stylus-top"))
        closeSettings()
        return shown
    }

    private fun closeSettings() {
        key(KeyEvent.KEYCODE_ESCAPE)
        key(KeyEvent.KEYCODE_ESCAPE)
        waitFor("Settings to close") { !exists(hasTestTag("settings-sheet")) }
        // The sheet's window leaves a moment after its content does; a key sent before the workspace's window takes focus
        // back goes to the leaving sheet and is lost.
        windowHoldsFocus()
    }

    /**
     * Waits for the workspace's window to hold the system's input focus, which a key from a hardware keyboard goes to. The
     * window can be shown and resumed without it, and Compose's own clicks never give it: a key sent then reaches no window
     * of the app and is lost. A wait that ends without it names the window the system has focused instead.
     */
    private fun windowHoldsFocus() {
        try {
            compose.waitUntil(WAIT_MS) { compose.runOnUiThread { compose.activity.hasWindowFocus() } }
        } catch (_: ComposeTimeoutException) {
            val focus = UiDevice.getInstance(instrumentation).executeShellCommand("dumpsys window").lineSequence()
                .map { it.trim() }.filter { it.startsWith("mCurrentFocus=") || it.startsWith("mFocusedApp=") }.distinct().joinToString("; ")
            throw AssertionError("Timed out waiting for the app's window to hold the input focus; the system's focus: $focus")
        }
    }

    private fun toggled(): Boolean? = runCatching<Boolean?> {
        val key: SemanticsPropertyKey<ToggleableState> = SemanticsProperties.ToggleableState
        val state: ToggleableState? = compose.onNodeWithTag("phone-stylus-top").fetchSemanticsNode().config.getOrElseNullable(key) { null }
        state?.let { it == ToggleableState.On }
    }.getOrNull()

    /**
     * While the keyboard's handwriting session lasts, the system's handwriting window over the screen takes every stylus
     * stroke for the keyboard's ink, so a stroke on another field reaches the app only once the session ends. Ctrl+Shift+K
     * puts the keyboard down, and the keyboard ends its session on its own up to seconds later: a stroke sent once the
     * keyboard's insets had gone but before that end was written into the old session, and its field never took focus.
     */
    private fun endWriting() {
        waitFor("the keyboard comes up for the handwriting") { keyboardShown() }
        key(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON)
        waitFor("Ctrl+Shift+K puts the keyboard down") { !keyboardShown() }
        waitFor("the keyboard's handwriting session to end, its window back to watching strokes") {
            handwritingWindowFlags()?.contains("SPY") == true
        }
    }

    /**
     * The input flags of the system's handwriting window, read from the input dispatcher's window list, or null while the
     * list holds no such window. Between sessions the window only watches stylus strokes, flagged SPY; once the keyboard
     * takes a stroke the window loses that flag and passes to the keyboard's process, and the session's end makes a new
     * watching window (Android's HandwritingEventReceiverSurface and HandwritingModeController). The keyboard's own
     * onStartStylusHandwriting is no sign of a session: it runs before the system checks the stroke is still under way.
     * No public call tells an app whether a session is on.
     */
    private fun handwritingWindowFlags(): Set<String>? =
        UiDevice.getInstance(instrumentation).executeShellCommand("dumpsys input").lineSequence()
            .map { it.trim() }
            .firstOrNull { it.contains("name=$HANDWRITING_WINDOW") && it.contains("inputConfig=") }
            ?.substringAfter("inputConfig=")?.substringBefore(",")
            ?.split("|")?.map { it.trim() }?.toSet()

    private fun keyboardShown(): Boolean = compose.runOnUiThread {
        compose.activity.window.decorView.rootWindowInsets?.let {
            WindowInsetsCompat.toWindowInsetsCompat(it).isVisible(WindowInsetsCompat.Type.ime())
        } == true
    }

    private fun boxTop(): Float = bounds(hasTestTag("message-input")).top

    private fun cardTop(): Float = bounds(photo).top

    private fun window(): Rect = compose.onAllNodes(SemanticsMatcher("the root") { it.parent == null }).fetchSemanticsNodes().first().boundsInWindow

    private fun bounds(matcher: SemanticsMatcher): Rect = compose.onNode(matcher, useUnmergedTree = true).fetchSemanticsNode().boundsInWindow

    private fun focused(matcher: SemanticsMatcher): Boolean = runCatching {
        compose.onAllNodes(matcher and SemanticsMatcher.expectValue(SemanticsProperties.Focused, true), useUnmergedTree = true)
            .fetchSemanticsNodes().isNotEmpty()
    }.getOrDefault(false)

    private fun exists(matcher: SemanticsMatcher): Boolean =
        compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Where the window's top left corner sits on the screen, which injected events are placed against. */
    private fun origin(): Pair<Float, Float> {
        val at = IntArray(2)
        instrumentation.runOnMainSync { compose.activity.window.decorView.getLocationOnScreen(at) }
        return at[0].toFloat() to at[1].toFloat()
    }

    /** A stylus held just above the screen at a point of the window, entering and moving as a pen does. */
    private fun hover(x: Float, y: Float) {
        val (left, top) = origin()
        val start = SystemClock.uptimeMillis()
        for ((index, action) in listOf(MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE, MotionEvent.ACTION_HOVER_EXIT).withIndex()) {
            inject(stylusEvent(start, start + index * 16L, action, left + x + index * 4, top + y))
        }
        CardNodes.awaitSettled(compose)
    }

    /** A stylus stroke across the left half of a field, past the slop that starts handwriting. */
    private fun stroke(field: Rect) {
        val (left, top) = origin()
        val at = System.currentTimeMillis()
        val y = top + field.center.y
        val from = left + field.left + field.width * 0.2f
        val start = SystemClock.uptimeMillis()
        inject(stylusEvent(start, start, MotionEvent.ACTION_DOWN, from, y))
        for (step in 1..STROKE_STEPS) {
            inject(stylusEvent(start, start + step * 16L, MotionEvent.ACTION_MOVE, from + step * field.width * 0.3f / STROKE_STEPS, y))
        }
        inject(stylusEvent(start, start + (STROKE_STEPS + 1) * 16L, MotionEvent.ACTION_UP, from + field.width * 0.3f, y))
        CardNodes.awaitSettled(compose)
        closeStylusLesson(at)
    }

    /**
     * A stroke the keyboard never took for handwriting reaches its field as a stylus tap, which happens now and then on a
     * busy emulator. On such a tap Gboard may open its own stylus lesson, "Try out your stylus", over the app a second or
     * two later, a window whose own text field then takes every key, so Ctrl+Shift+K never reaches the app. A stroke ends
     * in the keyboard's handwriting session, which takes the handwriting window's SPY flag away (`handwritingWindowFlags`),
     * or in Gboard's decision on the lesson: it shows, closed here with its Cancel, or its log tells that none is coming
     * (`noLessonComingSince`). A session can also start and end before the first look here, which leaves only the log.
     * No public call tells an app either.
     */
    private fun closeStylusLesson(strokeAt: Long) {
        waitFor("the stroke to start a handwriting session or Gboard to answer the stylus tap") {
            handwritingWindowFlags()?.contains("SPY") == false || stylusLessonCancel() != null || noLessonComingSince(strokeAt)
        }
        stylusLessonCancel()?.let { cancel ->
            cancel.tapWhenStill()
            waitFor("Gboard's stylus lesson closes") { stylusLessonCancel() == null }
        }
    }

    /**
     * Whether Gboard's log tells, since `at` (the device's wall clock in milliseconds), that no stylus lesson is coming. A tap
     * that schedules the lesson logs "Schedule", and then shows it or logs that it does not. Gboard shows the lesson once
     * and keeps that in its settings; from then on most strokes log nothing about it. What every stroke logs is Gboard
     * taking the field, which it does on the same thread right after it decides on the lesson, so a field taken with
     * nothing scheduled has no lesson to wait for.
     */
    private fun noLessonComingSince(at: Long): Boolean {
        val lines = UiDevice.getInstance(instrumentation).executeShellCommand("logcat -d -v epoch -s $LESSON_LOG:I $KEYBOARD_LOG:I").lineSequence()
            .filter { line -> line.trim().substringBefore(" ").toDoubleOrNull()?.let { it * 1000 >= at } == true }
            .toList()
        val scheduled = lines.indexOfLast { "Schedule to show" in it }
        if (scheduled < 0) return lines.any { FIELD_TAKEN in it }
        return lines.drop(scheduled + 1).any { line -> LESSON_DECLINED.any { it in line } }
    }

    /** The Cancel of Gboard's stylus lesson, the one Gboard window that names a dialog's close button, or null. */
    private fun stylusLessonCancel(): UiObject2? =
        UiDevice.getInstance(instrumentation).findObject(By.pkg(GBOARD).res("android:id/closeButton"))

    private fun stylusEvent(down: Long, at: Long, action: Int, x: Float, y: Float): MotionEvent {
        val properties = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS })
        val coords = arrayOf(MotionEvent.PointerCoords().apply { this.x = x; this.y = y; pressure = if (action == MotionEvent.ACTION_UP) 0f else 1f; size = 1f })
        return MotionEvent.obtain(down, at, action, 1, properties, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_STYLUS, 0)
    }

    private fun inject(event: MotionEvent) {
        try {
            assertTrue("The system took the stylus event $event", instrumentation.uiAutomation.injectInputEvent(event, true))
        } finally {
            event.recycle()
        }
    }

    /** One key pressed on a hardware keyboard, through the system's input path to the focused window. */
    private fun key(code: Int, meta: Int = 0) {
        val now = SystemClock.uptimeMillis()
        instrumentation.sendKeySync(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        instrumentation.sendKeySync(KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, meta))
        CardNodes.awaitSettled(compose)
    }

    private fun picture(name: String) {
        val directory = File(instrumentation.targetContext.getExternalFilesDir(null), "journey-pictures").apply { mkdirs() }
        UiDevice.getInstance(instrumentation).takeScreenshot(File(directory, "$name.png"))
    }

    private fun waitFor(why: String, timeout: Long = WAIT_MS, fact: () -> Boolean) {
        try {
            compose.waitUntil(timeout) { runCatching(fact).getOrDefault(false) }
        } catch (_: ComposeTimeoutException) {
            throw AssertionError("Timed out waiting for $why")
        }
    }

    private companion object {
        const val WAIT_MS = 15_000L
        /** Longer than the box's move takes to show, so a box that would move has moved. */
        const val STILL_MS = 2_000L
        const val STROKE_STEPS = 8
        /** The name Android gives the handwriting window on the default display. */
        const val HANDWRITING_WINDOW = "stylus-handwriting-event-receiver-0"
        const val GBOARD = "com.google.android.inputmethod.latin"
        /** Gboard's log tag for its stylus lesson, and its words when it drops a lesson it scheduled. */
        const val LESSON_LOG = "StylusEducationPopupDialog"
        val LESSON_DECLINED = listOf("not shown", "future cancelled")
        /** Gboard's log tag for its keyboard, and its words when it takes a field. */
        const val KEYBOARD_LOG = "AndroidIME"
        const val FIELD_TAKEN = "LatinIme.onActivate()"
    }
}
