package com.getinfinitary.app.journeys

import android.app.Activity
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.getinfinitary.app.CardAlerts
import com.getinfinitary.kit.HomeControl
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import java.io.File
import java.net.URL
import java.util.regex.Pattern
import android.view.InputDevice
import android.view.MotionEvent

/**
 * The base every emulator journey shares (docs/testing.md, "The Android check on request"): the disposable test home
 * the journey joins, the waits and the helpers the iPhone's `PhoneJourney` gives its parts. Each journey class is one
 * part of `scripts/android-test-plan.ts` and runs from its own fresh test home through `scripts/android-journeys.ts`,
 * which names the home to the test through two instrumentation arguments: `joinLink`, an `infinitary://join` link that
 * joins once, and `control`, the home's control address. Both name the emulator's 127.0.0.1, which the runner's bridge
 * (`EmulatorLoopbackBridge` in the kit's test fixtures) carries to the computer over the emulator's network.
 *
 * The app is driven through UiAutomator, since a card's body lives in a WebView that Compose's own test rule cannot
 * read, and the app's tags are the resource names its Compose tree publishes (`testTagsAsResourceId`).
 */
abstract class Journey {
    protected val instrumentation = InstrumentationRegistry.getInstrumentation()
    protected val device: UiDevice = UiDevice.getInstance(instrumentation)
    private val arguments = InstrumentationRegistry.getArguments()

    private val joinLink: String get() = requireNotNull(arguments.getString("joinLink")) { "joinLink names the test home's link" }
    protected val control: String get() = requireNotNull(arguments.getString("control")) { "control names the test home" }

    /** An instrumentation argument the runner passed, such as the emulator shape this journey was dealt (`shapeArguments`). */
    protected fun argument(name: String): String? = arguments.getString(name)

    /**
     * Folds the emulator through the runner's device control, which sends the emulator console's `fold`, `posture 2` and
     * `unfold` (scripts/android-device-control.ts). The console answers before Android has settled into the new state, so
     * a journey waits for what it reads after (`FoldControlJourney`). Only a foldable shape accepts them.
     */
    protected fun fold(pose: FoldPose): JSONObject = home(pose.path, at = requireNotNull(argument("deviceControl")) { "deviceControl names the runner's emulator control" })

    protected enum class FoldPose(val path: String) { Closed("fold"), Half("half-fold"), Open("unfold") }

    // The journey runs inside the app's own process, so it never force-stops the app: a stop would end the test too.
    // A "relaunch" is a new activity from the launcher with the old task cleared.
    @Before fun startFromTheHomeScreen() {
        CardAlerts.isolated = true
        device.pressHome()
        // A class run before this one can leave the soft keyboard up, which squeezes a bottom sheet to a few pixels and
        // hides its fields from the next class.
        keyboardDownIfUp()
    }

    /** Puts the soft keyboard down with Back where it is up; Back with no keyboard up would leave the screen. */
    protected fun keyboardDownIfUp() {
        if (imeUp()) {
            device.pressBack()
            assertTrue("The previous keyboard stayed open", CardNodes.waitUntil(WAIT_MS) {
                !device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")
            })
        }
    }

    /** Whether the soft keyboard is up, as the input method service reads it. */
    protected fun imeUp(): Boolean = device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")

    /**
     * Asks the test home for one of its controls, as the iPhone's `home(_:)` does, and reads its JSON answer. A refused
     * control fails the journey with the home's own words. `at` names another home's control, such as the second
     * computer's (`second-home`).
     */
    protected fun home(command: String, method: String = "POST", body: String? = null, at: String = control): JSONObject {
        val target = URL("${at.trimEnd('/')}/$command")
        val answer = HomeControl.ask(target, method, if (method == "GET") "" else body ?: "{}", CONTROL_BUDGET_MS)
        assertEquals("The test home refused $command: ${answer.body}", 200, answer.status)
        return JSONObject(answer.body)
    }

    /**
     * The app's own screen: launched fresh, from the launcher, with no earlier join (the runner uninstalls it). A launch
     * clears the app's task, so a window the app already showed closes while the new one opens, and for a moment both
     * are on the screen: a node found on the closing one goes stale once its activity is destroyed, a second later on a
     * slow emulator, and a tap on it throws. So the launch returns only once each window it replaced is gone and the
     * new one is resumed.
     */
    protected fun launch() {
        val intent = instrumentation.targetContext.packageManager.getLaunchIntentForPackage(PACKAGE)!!
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK)
        val launched = intent.component!!.className
        val replaced = openWindows(launched).keys
        instrumentation.targetContext.startActivity(intent)
        if (!CardNodes.waitUntil(LAUNCH_MS, 100) {
                val open = openWindows(launched)
                replaced.none { it in open } && open.any { (window, stage) -> stage == Stage.RESUMED && window !in replaced }
            }) fail("The app's new window never replaced the one it showed: ${openWindows(launched)}")
        assertTrue("The app never came forward", device.wait(Until.hasObject(By.pkg(PACKAGE).depth(0)), LAUNCH_MS))
    }

    /** Each activity named `name` the app has not destroyed, with its stage, read on the main thread that owns the monitor. */
    private fun openWindows(name: String): Map<Activity, Stage> {
        val open = mutableMapOf<Activity, Stage>()
        instrumentation.runOnMainSync {
            val monitor = ActivityLifecycleMonitorRegistry.getInstance()
            for (stage in Stage.values()) {
                if (stage == Stage.DESTROYED) continue
                monitor.getActivitiesInStage(stage).filter { it.javaClass.name == name }.forEach { open[it] = stage }
            }
        }
        return open
    }

    /** Brings the app back from the launcher as a person's tap on its icon does: the same window starts again. */
    protected fun bringBack() {
        val intent = instrumentation.targetContext.packageManager.getLaunchIntentForPackage(PACKAGE)!!
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        instrumentation.targetContext.startActivity(intent)
        assertTrue("The app never came forward", device.wait(Until.hasObject(By.pkg(PACKAGE).depth(0)), LAUNCH_MS))
    }

    /** Waits until no window of the app is started, as the iPhone's journey waits for the app to leave the front. */
    protected fun waitForStop(timeout: Long = WAIT_MS) {
        assertTrue("The app's window never stopped", CardNodes.waitUntil(timeout, 100) {
            var shown = true
            instrumentation.runOnMainSync {
                val monitor = ActivityLifecycleMonitorRegistry.getInstance()
                shown = listOf(Stage.STARTED, Stage.RESUMED, Stage.PAUSED).any { monitor.getActivitiesInStage(it).isNotEmpty() }
            }
            !shown
        })
    }

    /** Starts the app on the join screen: the first thing a person sees before they have a computer. */
    protected fun launchFresh() {
        launch()
        assertNotNull("The join screen never showed", waitFor(By.res("join-paste")))
    }

    /** Joins the test home by the typed way, then waits until the computer is in reach. */
    protected fun join(link: String = joinLink, typed: Boolean = true) {
        submitLink(link, typed)
        reach()
    }

    /** Opens the link as the iPhone's `submitLink` does, typed into the paste field or opened as a link, and confirms it. */
    protected fun submitLink(link: String = joinLink, typed: Boolean = true) {
        if (typed) {
            tap(By.res("join-paste"))
            val field = requireVisible(By.clazz("android.widget.EditText"), "the paste field")
            field.text = link
            // The keyboard can cover the sheet's Continue on a small screen, so Back puts it away first.
            if (!exists(By.text("Continue"))) device.pressBack()
            tap(By.text("Continue"))
        } else {
            device.executeShellCommand("am start -W -a android.intent.action.VIEW -d '$link' $PACKAGE")
        }
        val confirm = waitFor(By.res("join-confirm")) ?: waitFor(By.text(Pattern.compile("Join [^?]+")))
        assertNotNull("The app never asked to join", confirm)
        confirm!!.tapWhenStill()
    }

    /** The test home's counters, as the iPhone's `home("state", method: "GET")`. */
    protected fun state(): JSONObject = home("state", method = "GET")

    protected fun readings(): JSONObject = state().getJSONObject("readings")

    /** Presses a tab of the bar's strip: `home`, `tasks` or `activity`. */
    protected fun tab(name: String) {
        // A wide screen has no strip: the sidebar's picker holds Tasks, Activity and Panels, and Home is always beside it.
        if (waitFor(By.res("phone-sidebar"), 1_500) != null) {
            if (name != "home") tap(By.res("sidebar-tab-$name"))
        } else {
            chromeBack()
            tap(By.res("tab-$name"))
        }
        CardNodes.awaitSettled()
    }

    /** Whether the screen is wide enough for the sidebar, where the strip's tabs are the sidebar picker's and Home is always shown. */
    protected fun isWide(): Boolean = device.findObject(By.res("phone-sidebar")) != null

    /** The resource of a tab's button: the strip's, or on a wide screen the sidebar picker's. */
    protected fun tabRes(name: String): String = if (isWide()) "sidebar-tab-$name" else "tab-$name"

    /**
     * Of the card pages the row draws, the one the stage shows: the widest on screen, by `width`. A neighbour peeks in as
     * a sliver of 16 pixels at the row's edge, and a wide window's row is narrower than half its screen, so no fraction of
     * the screen's width tells them apart.
     */
    protected fun <T> shownOf(pages: Iterable<T>, width: (T) -> Int): T? = pages.filter { width(it) > MIN_PAGE_PX }.maxByOrNull(width)

    /** The card whose title is on the stage, reached through the pager's chevrons the way a person pages. */
    protected fun showCard(title: String) {
        repeat(MOST_CARDS) {
            val shown = runCatching { card()?.text }.getOrNull()
            if (shown == title) return
            // A card back on the stage under its opening keeps the place it was read at, which can hold its title above
            // its view (docs/android.md, "Home"): a shown card with no title in view is read at its top.
            if (shown == null && CardNodes.toTop(device) && runCatching { card()?.text }.getOrNull() == title) return
            val pager = waitFor(By.res("card-pager"), 2_000) ?: return@repeat
            val before = rowPlace()
            // The pager is drawn again as the row of cards changes, and a node gone by then throws before any touch is
            // sent (UiObject2.getAccessibilityNodeInfo), so the next turn of the loop finds the pager again.
            try {
                pager.children.filter { it.isClickable }.lastOrNull()?.tapWhenStill()
            } catch (_: StaleObjectException) {
                return@repeat
            }
            // The chevron turns the row in an animation waitForIdle does not wait for. While it runs both cards' titles
            // show, and the first found is the card being left, which then slides away; read then, it names the wrong
            // card and the next press turns the row back. So the title is read once the pager names the row's new place
            // and one title is left on the stage.
            CardNodes.waitUntil(TURN_MS) { rowPlace() != before && device.findObjects(By.res("card-title")).size <= 1 }
        }
        assertEquals("The card never came to the stage\n${dump()}", title, card()?.text)
    }

    /** The row's place as its pager names it, such as 2 of 3; null while the pager is not drawn. */
    private fun rowPlace(): String? =
        runCatching { device.findObject(By.res("card-pager-count"))?.text }.getOrNull()

    protected fun <T : Any> eventually(why: String, timeout: Long = WAIT_MS, check: () -> T?): T =
        CardNodes.readUntil(timeout) { check()?.takeUnless { it == false } } ?: throw AssertionError("$why\n${dump()}")

    protected fun waitForRow(title: String, atPlace: () -> Boolean) {
        assertTrue("The row never settled on $title", CardNodes.waitUntil(WAIT_MS) {
            atPlace() && device.hasObject(By.res("card-title").text(title)) && CardNodes.settled()
        })
    }

    protected fun waitForShownBodyRevealed(timeout: Long = REACH_MS, page: String? = null) {
        CardNodes.waitForDrawn(timeout) { marker ->
            val target = By.res(marker)
            if (page != null) target.hasDescendant(By.res(page))
            device.hasObject(target)
        }
    }

    /** The shown card's title, or null. */
    protected fun card(): UiObject2? = waitFor(By.res("card-title"), 5_000)

    protected fun cardTitle(title: String): UiObject2 = requireVisible(By.res("card-title").text(title), "the card titled $title")

    /** Fails with the screen's contents when something matching is there. */
    protected fun requireAbsent(selector: BySelector, why: String) {
        if (device.hasObject(selector)) fail("$why\n${dump()}")
    }

    /** Waits for a view with these words and fails with the screen's contents when none shows. */
    protected fun seeText(text: String, timeout: Long = WAIT_MS): UiObject2 = requireVisible(By.text(text), "the words \"$text\"", timeout)

    /** The Android back gesture, which closes a sheet or a record. */
    protected fun back() = device.pressBack()

    /** The link a control makes, as the iPhone's `home("wrong-link")` and others hand one back. */
    protected fun linkFrom(command: String): String = home(command).getString("link")

    /** Waits until the computer is in reach: Home shows and its reach line is not about to change. */
    protected fun reach(timeout: Long = REACH_MS) {
        assertNotNull("Home never showed after joining", waitFor(By.res("settings-button"), timeout))
    }

    /** The first object matching, waiting up to `timeout`, or null. */
    protected fun waitFor(selector: BySelector, timeout: Long = WAIT_MS): UiObject2? = device.wait(Until.findObject(selector), timeout)

    protected fun waitForText(text: String, timeout: Long = WAIT_MS): UiObject2? = waitFor(By.text(text), timeout)

    protected fun waitForGone(selector: BySelector, timeout: Long = WAIT_MS): Boolean = device.wait(Until.gone(selector), timeout)

    /**
     * INF-14041, the captain's picks: Settings shows one side at a time under a switch, First mate (the computer's rows)
     * as it opens and This phone (Notifications, Appearance, Secrets approvals, About), which this shows. A late row moves
     * the switch as it moves a row (`tapSettingsRow`), so the press goes the same way: down once the switch has stood
     * still, lifted only with it still under the finger. The switch stays on screen after the press, so the press counts
     * once the First mate side's computer row has gone.
     */
    protected fun showThisPhoneSide() {
        val side = By.res("settings-side-phone")
        val firstMate = By.res("settings-computer")
        requireVisible(side, "the switch's This phone side")
        val deadline = SystemClock.uptimeMillis() + SETTINGS_ROW_MS
        while (SystemClock.uptimeMillis() < deadline && exists(firstMate)) {
            val place = stillRow(side, deadline) ?: break
            val down = SystemClock.uptimeMillis()
            touch(MotionEvent.ACTION_DOWN, place, down)
            val under = placeOf(side)?.contains(place.centerX(), place.centerY()) == true
            touch(if (under) MotionEvent.ACTION_UP else MotionEvent.ACTION_CANCEL, place, down)
            if (under) waitForGone(firstMate)
        }
        settingsReveal(By.res("settings-about"), "This phone's About row")
    }

    /** True once something matches, without waiting longer than the app takes to draw. */
    protected fun exists(selector: BySelector): Boolean = device.hasObject(selector)

    protected fun tap(selector: BySelector, timeout: Long = WAIT_MS): UiObject2 = tapRedrawn(selector, timeout)

    /**
     * Brings back the top bar and the bottom row where reading a card's words stepped them aside, as a person does with a
     * tap on the card's bar, which shows the card's count while they are aside
     * (docs/android/reading-nearly-full-screen.md).
     */
    protected fun chromeBack() {
        val count = device.findObject(By.res("card-head-count")) ?: return
        count.tapWhenStill()
        if (waitFor(By.res("settings-button"), 5_000) == null) fail("A tap on the card's bar left the top bar aside\n${dump()}")
    }

    /**
     * Opens Home's message box with a tap where it rests, as a person does, which raises the keyboard. Beside a card on a
     * compact phone the box at rest draws no last turn, which shows above it only while the box is focused
     * (docs/android/reading-nearly-full-screen.md); words put in through the field's set-text action, a relaunch, a change of
     * appearance, a tab and a card reply's send all leave the box unfocused.
     */
    protected fun focusMessageBox() {
        chromeBack()
        // The box narrows as a card arriving beside it brings the pager's pill, which also takes Photos out of it, so
        // whether it draws Photos is read once the box stands still.
        withLatest("the message box", find = { requireVisible(By.res("message-input"), "the message box") }) { it.whenStill() }
        // A box that already draws Photos is open, as beside no card or on a wide window, where it draws its last turn too.
        if (device.hasObject(By.res("photos-button"))) return
        tap(By.res("message-input"))
        assertTrue("The message box never took focus\n${dump()}", device.wait(Until.hasObject(By.res("message-input").focused(true)), WAIT_MS))
        if (!CardNodes.waitUntil(WAIT_MS) { imeUp() }) fail("The keyboard never came up for the focused box\n${dump()}")
        CardNodes.awaitSettled()
    }

    /**
     * What `use` reads from or does to the node `find` answers, found again whenever the app replaced that node first, as
     * a card the computer sends again or a body that draws in does. A found node is a reference to what the screen held
     * at the find: UiAutomator waits for the app to settle before each read of it, and a node gone by then throws
     * StaleObjectException before anything is read or any touch is sent (`UiObject2.getAccessibilityNodeInfo`), so a
     * second find never presses anything twice. `find` fails on its own when nothing shows; a node replaced each time it
     * is found fails once `timeout` is spent.
     */
    protected fun <T> withLatest(why: String, timeout: Long = WAIT_MS, find: () -> UiObject2, use: (UiObject2) -> T): T {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (true) {
            try {
                return use(find())
            } catch (gone: StaleObjectException) {
                if (SystemClock.uptimeMillis() >= deadline) throw AssertionError("$why left the window each time it was found\n${dump()}", gone)
            }
        }
    }

    /**
     * Taps a control the app may draw again between its find and the tap, such as the message area's newest round, which
     * the conversation page read at each reach replaces with the page's own round.
     */
    protected fun tapRedrawn(selector: BySelector, timeout: Long = WAIT_MS): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeout
        return withLatest("$selector", timeout, find = {
            waitFor(selector, maxOf(0L, deadline - SystemClock.uptimeMillis()))
                ?: fail("Nothing to tap: $selector\n${dump()}").let { error("unreachable") }
        }) { target -> target.also { it.tapWhenStill() } }
    }

    /**
     * Opens the page of the Settings list's row tagged `tag`. The list gains rows as the computer answers, Integrations
     * among them, and a sheet shorter than the screen grows upward, so a row can move at any moment after Settings opens
     * and a tap sent to where it was read lands on the row below. The finger goes down once the row has stood still, and
     * lifts only with the row still under it: a press another row took is cancelled, and Compose drops the press of a row
     * that moves off before the lift. Either way no page opens, and the row is pressed again where it then stands.
     */
    protected fun tapSettingsRow(tag: String) {
        val row = By.res(tag)
        requireVisible(row, "the Settings row $tag")
        val deadline = SystemClock.uptimeMillis() + SETTINGS_ROW_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val place = stillRow(row, deadline) ?: break
            val down = SystemClock.uptimeMillis()
            touch(MotionEvent.ACTION_DOWN, place, down)
            val under = placeOf(row)?.contains(place.centerX(), place.centerY()) == true
            touch(if (under) MotionEvent.ACTION_UP else MotionEvent.ACTION_CANCEL, place, down)
            if (under && waitForGone(row)) return
        }
        fail("The Settings row $tag opened no page\n${dump()}")
    }

    /**
     * A long press as a person makes one: the finger goes down on `target` and lifts once `shows` has appeared, or once
     * `timeout` is spent with nothing shown. Compose counts a long press from when the app's main thread reads the down,
     * and an up it reads before then makes the press a tap. UiAutomator's `longClick` lifts one and a half long press
     * timeouts after the down it sent, whatever the app is doing, so a main thread busy as the press went down and until
     * past that lift read the down and the lift together and took the press for a tap (INF-16624: frames of over 700 ms on
     * the tablet's stage).
     */
    protected fun longPressUntil(target: BySelector, why: String, shows: BySelector, showsWhy: String, timeout: Long = WAIT_MS) {
        val place = withLatest(why, timeout, find = { requireVisible(target, why, timeout) }) { it.whenStill().visibleBounds }
        val down = SystemClock.uptimeMillis()
        touch(MotionEvent.ACTION_DOWN, place, down)
        val shown = try {
            waitFor(shows, timeout) != null
        } finally {
            touch(MotionEvent.ACTION_UP, place, down)
        }
        if (!shown) fail("Never showed: $showsWhy\n${dump()}")
    }

    private fun stillRow(row: BySelector, deadline: Long): Rect? {
        var last: Rect? = null
        val held = CardNodes.waitUntil(deadline - SystemClock.uptimeMillis(), STILL_MS) {
            val place = placeOf(row)
            (place != null && place == last && CardNodes.settled()).also { last = place }
        }
        return last.takeIf { held }
    }

    /** Where what matches stands on the screen, or null while it is not shown or is drawn again. */
    protected fun placeOf(selector: BySelector): Rect? = try {
        device.findObject(selector)?.visibleBounds
    } catch (_: StaleObjectException) {
        null
    }

    /** One touch event at the middle of `place`, of the press that went down at `down`; it returns once the app took it. */
    private fun touch(action: Int, place: Rect, down: Long) {
        val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, place.exactCenterX(), place.exactCenterY(), 0)
        event.source = InputDevice.SOURCE_TOUCHSCREEN
        instrumentation.uiAutomation.injectInputEvent(event, true)
        event.recycle()
    }

    protected fun requireVisible(selector: BySelector, why: String = "$selector", timeout: Long = WAIT_MS): UiObject2 =
        waitFor(selector, timeout) ?: run { fail("Never showed: $why\n${dump()}"); error("unreachable") }

    /** What the screen holds, one line a part that has a name, for a failure's message. */
    protected fun dump(): String {
        val xml = java.io.ByteArrayOutputStream().also { device.dumpWindowHierarchy(it) }.toString()
        val node = Regex("<node [^>]*>")
        fun attribute(tag: String, name: String) = Regex("""$name="([^"]*)"""").find(tag)?.groupValues?.get(1).orEmpty()
        return node.findAll(xml).map { it.value }.filter { attribute(it, "text").isNotEmpty() || attribute(it, "resource-id").isNotEmpty() || attribute(it, "content-desc").isNotEmpty() }
            .joinToString("\n") { "${attribute(it, "resource-id")} | ${attribute(it, "text")} | ${attribute(it, "content-desc")} | ${attribute(it, "class").substringAfterLast('.')} | ${attribute(it, "bounds")}${if (attribute(it, "focused") == "true") " | focused" else ""}" }
            .take(DUMP_LIMIT)
    }

    /** Keeps a picture of the screen, which the runner copies into the class's reports when it fails (`keepJourneyPictures`). */
    protected fun picture(name: String) {
        val directory = File(instrumentation.targetContext.getExternalFilesDir(null), "journey-pictures").apply { mkdirs() }
        device.takeScreenshot(File(directory, "$name.png"))
    }

    protected fun openLink(link: String) {
        instrumentation.targetContext.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(PACKAGE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /**
     * Finds `selector` in the open Settings sheet, wholly in view: from the sheet's top, it pages the sheet down by its
     * accessibility action, as a screen reader does, since a swipe at the sheet's top would drag the sheet closed. A small
     * phone shows only the first rows. A row cut by the sheet's foot lists only the lines above the cut, and a page down
     * would carry it past the top, so a cut row is brought up by short swipes until it clears the foot.
     */
    protected fun settingsReveal(selector: BySelector, why: String, timeout: Long = WAIT_MS): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeout
        fun foot(): Int? = runCatching { device.findObject(By.res("settings-sheet"))?.visibleBounds?.bottom }.getOrNull()
        fun found(): UiObject2? = runCatching { device.findObject(selector) }.getOrNull()
        // Null when the row was redrawn as it was read; a stale reading says nothing about where it stands.
        fun whole(node: UiObject2): Boolean? = try {
            node.visibleBounds.bottom < (foot() ?: Int.MAX_VALUE)
        } catch (_: StaleObjectException) {
            null
        }
        fun cleared(node: UiObject2): UiObject2 {
            for (attempt in 0 until SETTINGS_NUDGES * 2) {
                val now = found() ?: return node
                when (whole(now)) {
                    true -> return now
                    null -> CardNodes.awaitSettled()
                    false -> {
                        val sheet = device.findObject(By.res("settings-sheet")) ?: return now
                        sheet.setGestureMarginPercentage(0.25f)
                        sheet.scroll(Direction.DOWN, 0.3f)
                        CardNodes.awaitSettled()
                    }
                }
            }
            return found() ?: node
        }
        while (true) {
            waitFor(selector, 500)?.let { if (whole(it) == true) return it }
            settingsToTop()
            for (step in 0 until SETTINGS_SCROLLS) {
                found()?.let { return cleared(it) }
                if (!settingsScroll(forward = true)) break
            }
            found()?.let { return cleared(it) }
            if (SystemClock.uptimeMillis() > deadline) return requireVisible(selector, why, 1_000)
        }
    }

    protected fun settingsToTop() {
        repeat(SETTINGS_SCROLLS) { if (!settingsScroll(forward = false)) return }
    }

    protected fun settingsToBottom() {
        repeat(SETTINGS_SCROLLS) { if (!settingsScroll(forward = true)) return }
    }

    private fun settingsScroll(forward: Boolean): Boolean = settingsSheet()?.let { CardNodes.scroll(it, forward) } ?: false

    protected fun settingsSheet(): AccessibilityNodeInfo? {
        val automation = instrumentation.uiAutomation
        return findSettings(automation.rootInActiveWindow) ?: automation.windows.firstNotNullOfOrNull { findSettings(it.root) }
    }

    /** How many windows show Settings: two while an activity made again for a new configuration replaces the old one. */
    /** The app's resumed activity, or null while none is; read on the main thread, which owns the lifecycle monitor. */
    protected fun resumedActivity(): Activity? {
        var activity: Activity? = null
        instrumentation.runOnMainSync {
            activity = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()
        }
        return activity
    }

    /**
     * The emulator in dark or light, as the iPhone's `appearance-dark` and `appearance-light` set the simulator's. A change
     * makes the activity again, and a key pressed before the new one is resumed goes to the old window, which drops it, so a
     * change waits for a new resumed activity. The resumed activity is compared, not the focused window: an open sheet is a
     * window of its own and holds the focus.
     */
    protected fun night(dark: Boolean) {
        val asked = if (dark) "yes" else "no"
        val before = resumedActivity()
        val changes = !device.executeShellCommand("cmd uimode night").trim().endsWith(asked)
        device.executeShellCommand("cmd uimode night $asked")
        if (before != null && changes) {
            if (!CardNodes.waitUntil(WAIT_MS) { resumedActivity().let { it != null && it !== before } }) fail("The activity was never made again after night mode turned $asked\n${dump()}")
        }
        CardNodes.awaitSettled()
    }

    protected fun settingsWindows(): Int = instrumentation.uiAutomation.windows.count { findSettings(it.root) != null }

    private fun findSettings(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        node ?: return null
        if (node.viewIdResourceName == "settings-sheet") return node
        for (index in 0 until node.childCount) findSettings(node.getChild(index))?.let { return it }
        return null
    }

    /**
     * A row of the open Filter sheet, scrolled to as a person scrolls down it. Only downward: a swipe down at the
     * sheet's top would drag the sheet closed.
     */
    protected fun sheetRow(selector: BySelector, why: String): UiObject2 {
        repeat(SHEET_SCROLLS) {
            waitFor(selector, 1_000)?.let { return it }
            scrollSheet()
        }
        return requireVisible(selector, why)
    }

    /**
     * Moves the open Filter sheet a step down its rows, as a person's quick swipe up does: it first raises a half-open
     * sheet, then scrolls its rows. A fling, since Material's half-open sheet settles back after a drag that stops
     * short of halfway before it lets go, and UiAutomator's scroll is such a drag. The swipe starts a quarter of the
     * sheet above its bottom edge: from UiAutomator's default tenth, a small screen's sheet starts it in the system's
     * gesture strip, which sends the app to the launcher.
     */
    protected fun scrollSheet() {
        waitFor(By.res("filter-sheet"), 1_000)?.apply { setGestureMarginPercentage(0.25f) }?.fling(Direction.DOWN)
    }

    companion object {
        const val PACKAGE = "com.getinfinitary.app"
        const val WAIT_MS = 10_000L
        const val REACH_MS = 20_000L
        /** The phone says Out of reach only after the 20-second grace, so a wait for it allows 35, as the iPhone's does. */
        const val OUT_OF_REACH_MS = 35_000L
        const val LAUNCH_MS = 20_000L
        private const val MOST_CARDS = 12
        /** Narrower than any card page the stage shows, on the smallest emulator turned upright, and wider than a neighbour's sliver. */
        private const val MIN_PAGE_PX = 200
        const val SHEET_SCROLLS = 6
        const val SETTINGS_SCROLLS = 20
        const val SETTINGS_NUDGES = 4
        /** The longest a turn of the row is waited for; on a busy emulator a turn takes about a second. */
        private const val TURN_MS = 5_000L
        private const val CONTROL_BUDGET_MS = 60_000
        private const val DUMP_LIMIT = 8_000
        /** Long enough for a press cancelled by each late row in turn, and for the page a press opened to be drawn. */
        private const val SETTINGS_ROW_MS = 30_000L
        /** The time between two readings of a row that must agree before it is pressed. */
        private const val STILL_MS = 150L
    }
}
