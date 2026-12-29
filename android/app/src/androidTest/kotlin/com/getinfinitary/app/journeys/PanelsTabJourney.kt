package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.children
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import com.getinfinitary.app.CardBody
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * The `panels` part (scripts/android-test-plan.ts), what the iPhone's `testPanelsTab` checks (INF-3830 pieces 2 and 3,
 * INF-6295, INF-10410 and the Batches controls' plan): the computer's panels on a fourth tab, opened with Ctrl+4, each
 * drawn in a System WebView page under its title with no owner word on the captain's own.
 *
 * Data: the test home's real core serves the fixture panels (tests/fixtures/phone-panels: phone-tally, phone-shy,
 * phone-desk), their built files and the panel library this checkout builds, a runbook's panel, the app's own Automation
 * panel once a rule is saved and the Batches panel on a batched project.
 * Completion: the tab is absent with no panel; a library file the build did not make leaves the panel's place saying so
 * and none of its code runs; the panel draws, reads the board and the computer's music, follows a write, runs one press
 * exactly once, comes back to a computer that started again with a re-read, draws again after a new link joins the
 * same computer, stays folded across a relaunch, shows the computer's stop as a dot on the title's line whose details hold Retry, and leaves with the tab once removed; as on the
 * desktop, it starts no sound before its first tap, which the computer keeps as its press, so its page after the
 * relaunch may start sound with no tap while its note on Home still may not (docs/live-prototype-security.md, "Sound"); its title
 * row's buttons ask it and put its note on Home, which follows a write while it shows, counts a second put-up and leaves
 * on Hide; its taps open the seeded task's record and start a message; the self-deciding panel opens the tab only once it
 * says it shows, and its frame reaches neither the message bridge, the network, the parent page's origin nor a socket;
 * the runbook and Automation panels draw with Tasks and Activity left out; the desk's unasked change writes
 * nothing and its tap queues the task naming the panel; Batches' Pause and Resume change the computer's record; a panel whose page's process ended twice on another tab and twice while the app was
 * away draws again each time with no Retry, and one whose page ends twice in view offers Retry, which draws it.
 *
 * Where Android departs from the iPhone (docs/android.md, "Panels"): a tablet opens in the wide layout and stays there,
 * so on it every step reads the sidebar's Panels choice (`tabRes`), where the iPad turns to its side for two sidebar
 * steps; and the typing probe of a panel card's text box stays with the keyboard
 * parts, which own where a field sits against the keyboard.
 *
 * On a phone, reading the column steps the top bar aside and back while the panels' titles move with the finger alone.
 */
@RunWith(AndroidJUnit4::class)
class PanelsTabJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun panelsTab() {
        launchJoined()
        requireAbsent(panelsTabSelector(), "With no panel on the computer, the bar is as it was")

        // A library file that is not the one the build made is never run: the panel's place says so.
        home("panel-library-tamper")
        home("panel-seed")
        requireVisible(panelsTabSelector(), "the Panels tab", 20_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireSoon("Ctrl+4 opens Panels") { selected(panelsTabSelector()) }
        requireVisible(header("phone-tally"), "the tally's title", 20_000)
        requireVisible(By.res("panel-failed-phone-tally"), "the could-not-open line", 30_000)
        requireThat(pageAt("Tally 0") == null, "The panel's code did not run")
        picture("panels-could-not-open")

        // With the library the build made, a fresh launch draws the panel under its title; the captain's own carries no
        // owner word.
        home("panel-library-restore")
        relaunch()
        pressCtrl(KeyEvent.KEYCODE_4)
        val title = wordsIn(requireVisible(header("phone-tally"), "the tally's title", 20_000))
        requireThat(title.contains("TALLY"), "Its title: $title")
        requireThat(pageParts().none { it.words.equals("yours", ignoreCase = true) }, "The captain's own panel names no owner")
        requireWordsOnPage("Tally 0", "The panel draws", 60_000)
        requireWordsOnPage("Sound refused", "A panel never tapped in starts no sound as its page loads", 20_000)
        requireSoon("The panel reads the computer's board", 20_000) { pageParts().any { it.words.endsWith(" tasks", ignoreCase = true) } }
        appearances("panels", header("phone-tally"), "the tally's title")

        home("panel-write")
        requireWordsOnPage("Tally 41", "The panel follows the computer's write", 20_000)

        // The panel reads the computer's settings (`settings.current`): the music turned on there reaches the panel.
        requireWordsOnPage("Music off", "The panel reads the computer's music", 20_000)
        home("panel-music-on")
        requireWordsOnPage("Music on", "The music turned on reaches the panel", 20_000)

        pressPage("Add one")
        requireWordsOnPage("Tally 42", "The press adds one", 20_000)
        requireThat(home("panel-state", method = "GET").optInt("tally") == 42, "One press, one call on the computer")
        // The tap reached the computer as the panel's press, which it keeps for the panel's later pages.
        requireSoon("The computer keeps the tap in the panel's page as its press") {
            home("panel-state", method = "GET").optBoolean("pressed")
        }
        verifyPanelAfterReread()
        // A phone kept hot by its panels: one on a tab that is not showing hears no update, and has missed none once it
        // shows. The tally puts cards on Home, so it is handed its updates in turn.
        whileAway { home("panel-write") }
        requireWordsOnPage("Tally 41", "The write made while Panels was away shows", 20_000)
        pressPage("Add one")
        requireWordsOnPage("Tally 42", "The press adds one after the return", 20_000)
        // A new link for the computer already joined connects afresh, and the panel draws on the new connection.
        tap(By.res("settings-button"))
        tapSettingsRow("settings-computer")
        tap(By.res("add-computer"))
        join(linkFrom("link"))
        tab("panels")
        requireVisible(header("phone-tally"), "the tally's title after joining again", 20_000)
        requireWordsOnPage("Tally 42", "Joined again, the panel draws under its title", 30_000)
        // A page still on the connection the join stopped would show its last tally and never hear the computer again.
        home("panel-write")
        requireWordsOnPage("Tally 41", "Joined again, the panel hears the computer", 20_000)
        pressPage("Add one")
        requireWordsOnPage("Tally 42", "Joined again, the panel's press reaches the computer", 20_000)

        tap(header("phone-tally"))
        requireSoon("Folded, the panel's body leaves the column") { pageAt("Tally 42") == null }
        requireThat(headerState("phone-tally") == "folded", "The title reads folded: ${headerState("phone-tally")}")
        relaunch()
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-tally"), "the tally's title", 20_000)
        requireSoon("The fold survives a relaunch: ${headerState("phone-tally")}") { headerState("phone-tally") == "folded" }
        requireThat(pageAt("Tally 42") == null, "Folded after the relaunch, the body stays out")
        picture("panels-folded")
        tap(header("phone-tally"))
        requireWordsOnPage("Tally 42", "Opened again, the panel draws", 60_000)
        requireWordsOnPage("Sound allowed", "The pressed panel's page after the relaunch starts sound with no tap in it", 20_000)
        verifyPanelPageEnds()
        verifyPanelCards()
        verifyPanelDraftAndSettings()
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-tally"), "the tally's title", 20_000)

        // Background work that ended shows a dot on the title's line; its details hold Retry, which starts the work again
        // there and takes the dot away.
        home("panel-quit")
        val mark = requireVisible(By.res("panel-status-phone-tally"), "the status dot", 20_000)
        val titleRow = requireVisible(header("phone-tally"), "the tally's title")
        requireThat(abs(mark.visibleBounds.centerY() - titleRow.visibleBounds.centerY()) <= 2,
            "The dot sits on the title's line: ${mark.visibleBounds} beside ${titleRow.visibleBounds}")
        picture("panels-stopped")
        mark.tapWhenStill()
        val retry = requireVisible(By.res("panel-status-phone-tally/retry"), "the details' Retry", 20_000)
        picture("panels-stopped-details")
        retry.tapWhenStill()
        requireThat(waitForGone(By.res("panel-status-phone-tally"), 30_000), "Retry took the dot away")
        var retried = JSONObject()
        requireSoon("Retry lifted the stop on the computer: $retried") { retried = home("panel-state", method = "GET"); retried.isNull("stopped") }

        home("panel-remove")
        requireThat(waitForGone(panelsTabSelector(), 20_000), "The tab leaves with the last panel")
        requireSoon("Home shows once Panels leaves") { homeShows() }

        // A panel that decides for itself runs out of sight, and the tab counts it only once it says it shows.
        home("panel-shy-seed")
        home("panel-shy-said-hidden")
        requireAbsent(panelsTabSelector(), "A panel that has said it does not show opens no tab")
        home("panel-shy-show")
        requireVisible(panelsTabSelector(), "the Panels tab for the shy panel", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-shy"), "the shy panel's title", 20_000)
        requireWordsOnPage("Shy is showing", "The shy panel draws", 30_000)
        // The panel's frame tries the message bridge, the network, the parent page's origin and a socket: none answers.
        requireWordsOnPage("Reaches nothing outside", "The shy panel's frame reaches nothing outside its sandbox", 30_000)
        home("panel-shy-hide")
        requireThat(waitForGone(panelsTabSelector(), 30_000), "The tab leaves once its only panel says it does not show")
        home("panel-shy-remove")

        // A runbook of the captain's own that is on shows its panel here too, under the runbook's name.
        home("panel-runbook-on")
        requireVisible(panelsTabSelector(), "the Panels tab for the runbook", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-desk-reading"), "the runbook panel's title", 20_000)
        requireWordsOnPage("The calm interface", "The runbook panel draws", 60_000)
        picture("panels-runbook")
        home("panel-runbook-off")
        requireThat(waitForGone(panelsTabSelector(), 30_000), "The tab leaves once the runbook is off")

        // The app's own panels the computer shows join the tab with no owner word; Tasks and Activity stay their own tabs.
        home("panel-automation-on")
        requireVisible(panelsTabSelector(), "the Panels tab for Automation", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        val automation = wordsIn(requireVisible(header("automation"), "the Automation panel's title", 20_000))
        requireThat(automation.contains("AUTOMATION"), "Its title: $automation")
        requireThat(pageParts().none { it.words.equals("yours", ignoreCase = true) }, "No owner word beside Automation")
        requireSoon("The Automation panel draws the saved rule", 60_000) { pageParts().any { it.words.startsWith("Morning summary") } }
        requireAbsent(header("now"), "Tasks stays its own tab")
        requireAbsent(header("activity"), "Activity stays its own tab")
        appearances("panels-app-automation", header("automation"), "the Automation panel's title")
        // A rule's row opens Settings on that rule's own page, waiting for Automation's reading, though Settings has not
        // been read since the app started (docs/ios.md, "Panels").
        pressPage(Regex("^Morning summary.*"))
        requireVisible(By.res("rule-state"), "The rule's own page, once the computer answered Automation", 30_000)
        requireThat(!exists(By.res("automation-foot")), "The rule's row opened Automation's list, not the rule")
        picture("panel-opens-rule")
        back()
        back()
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Settings never closed after the rule's page")
        home("panel-automation-off")
        requireThat(waitForGone(panelsTabSelector(), 30_000), "The tab leaves once no rule is saved")
        verifyPanelPresses()
    }

    /**
     * "On my phone - why all these?": every panel offered Retry once its page's process had ended twice out of sight. Ends
     * the process Android draws the app's pages in, as Android does under memory pressure (docs/android.md, "Panels").
     */
    private fun verifyPanelPageEnds() {
        repeat(2) { time ->
            val page = panelPage()
            pressCtrl(KeyEvent.KEYCODE_2)
            requireSoon("Ctrl+2 leaves Panels") { !selected(panelsTabSelector()) }
            endProcess(page)
            pressCtrl(KeyEvent.KEYCODE_4)
            requireDrawnAgain(page, "Ended on another tab, time ${time + 1}")
        }
        repeat(2) { time ->
            val page = panelPage()
            device.pressHome()
            waitForStop()
            endProcess(page)
            bringBack()
            requireDrawnAgain(page, "Ended while the app was away, time ${time + 1}")
        }
        picture("panels-ended-out-of-sight")

        val first = panelPage()
        endProcess(first)
        requireDrawnAgain(first, "Ended in view once")
        endProcess(panelPage())
        requireVisible(By.res("panel-unresponsive-phone-tally"), "Retry, once the page ended twice in view", 20_000)
        picture("panels-page-stopped-twice")
        tap(By.text("Retry"))
        requireWordsOnPage("Tally 42", "Retry draws the panel", 60_000)
    }

    /** The panel's page as its window draws it, never the card's body a tablet's Home draws beside the panels. */
    private fun panelPage(): WebView {
        var found: WebView? = null
        requireSoon("The window draws no panel page") {
            instrumentation.runOnMainSync {
                val window = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()?.window
                found = window?.let { pageIn(it.decorView) }
            }
            found != null
        }
        return found!!
    }

    private fun pageIn(view: View): WebView? {
        if (view is WebView) return view.takeIf { it.isShown && it !is CardBody }
        return (view as? ViewGroup)?.children?.firstNotNullOfOrNull(::pageIn)
    }

    /**
     * Ends the page's process and waits until Android no longer lists it. `terminate` only asks, so a page could still
     * answer the app as it comes back and then end in view, which the panel rightly counts. It asks once: the app's pages
     * share one process, so a second ask would end the one Home's card had just started for its fresh page.
     */
    private fun endProcess(page: WebView) {
        val before = pageProcesses()
        var ending = false
        instrumentation.runOnMainSync { ending = page.webViewRenderProcess?.terminate() == true }
        requireThat(ending, "The page's process could not be ended")
        requireSoon("The page's process never ended: $before") { !pageProcesses().containsAll(before) }
    }

    /** The number and name of each process that draws web pages, any other app's among them. */
    private fun pageProcesses(): Set<String> =
        device.executeShellCommand("ps -A -o PID,NAME").lines().map { it.trim() }.filter { "sandboxed_process" in it }.toSet()

    /** The panel's drawing is back on a new page, with no Retry in its place. */
    private fun requireDrawnAgain(old: WebView, why: String) {
        requireSoon("$why: the panel never drew afresh", 60_000) { panelPage() !== old && pageAt("Tally 42") != null }
        requireThat(!exists(By.res("panel-unresponsive-phone-tally")), "$why: the panel offers Retry")
    }

    /**
     * The Batches panel's controls and the desk fixture's task move, each on the captain's tap: a change the desk asks for
     * as it opens, with no tap, writes nothing; its tap queues the task and the task's record names the panel; Pause and
     * Resume change the computer's batch record.
     */
    private fun verifyPanelPresses() {
        home("panel-desk-seed")
        requireVisible(panelsTabSelector(), "the Panels tab for the desk", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("phone-desk"), "the desk's title", 30_000)
        requireWordsOnPage("Settings granted", "The desk reads its granted settings", 60_000)
        requireSoon("The desk's unasked change was answered", 20_000) {
            pageParts().any { it.words.startsWith("Unasked: ") && it.words != "Unasked: " }
        }
        requireThat(pageParts().none { it.words == "Unasked: done" }, "A change with no tap wrote nothing")
        requireThat(home("panel-desk-state", method = "GET").optBoolean("notifications") == true, "Notifications stay on without a tap")

        pressPage(Regex("^Queue .*"))
        requireWordsOnPage("Queued: done", "The tap's move was done", 20_000)
        val queued = home("panel-desk-state", method = "GET")
        requireThat(queued.optString("startPolicy") == "when-ready", "The tap queued the task: $queued")
        requireThat(queued.optString("panel") == "Desk", "The task's record names the panel the tap came from: $queued")
        // The desk does nothing out of sight, so it hears no update there at all and reads again as it shows.
        requireThat(pageAt("Later work is on the board") == null, "The later work is not made yet")
        whileAway { home("panel-desk-later") }
        requireWordsOnPage("Later work is on the board", "Work made while Panels was away shows", 20_000)
        if (!isWide()) verifyColumnHoldsItsPlace()
        home("panel-desk-remove")
        requireThat(waitForGone(panelsTabSelector(), 30_000), "The tab leaves with the desk")

        home("panel-batches-seed")
        requireVisible(panelsTabSelector(), "the Panels tab for Batches", 60_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(header("batches-panel"), "the Batches panel's title", 30_000)
        requireWordsOnPage("Pause", "The Batches panel draws Pause", 60_000)
        requireWordsOnPage("Start now", "The Batches panel draws Start now")
        appearances("panels-batches-controls", header("batches-panel"), "the Batches panel's title")
        val before = home("panel-batches-state", method = "GET")
        requireThat(before.isNull("paused"), "Nothing paused yet: $before")
        pressPage("Pause")
        requireWordsOnPage("Resume", "Paused, the panel offers Resume", 30_000)
        val paused = home("panel-batches-state", method = "GET")
        requireThat(!paused.isNull("paused"), "The tap paused the project's batches: $paused")
        requireThat(paused.optInt("namedPanel") > 0, "Activity names the Batches panel: $paused")
        picture("panels-batches-paused")
        pressPage("Resume")
        requireWordsOnPage("Pause", "Resumed, the panel offers Pause", 30_000)
        val resumed = home("panel-batches-state", method = "GET")
        requireThat(resumed.isNull("paused"), "Resume cleared the pause: $resumed")
        home("panel-batches-remove")
        requireThat(waitForGone(panelsTabSelector(), 30_000), "The tab leaves once the Batches runbook is off")
    }

    /**
     * The approved full-screen plan's "the words do not move on screen while the edges move", on Panels: a slow drag up
     * steps the top bar aside and a shorter one back brings it again, and each moves the panels' titles by the finger's
     * travel alone, not the bar's 56 dp further. A wide window keeps its bar. The desk already shows; the panels added to
     * make the column longer than the screen leave again.
     */
    private fun verifyColumnHoldsItsPlace() {
        // The tally comes last: it draws above the others, whose pages have their height while they still show.
        home("panel-automation-on")
        home("panel-runbook-on")
        requireWordsOnPage("The calm interface", "The runbook panel draws under the desk", 60_000)
        home("panel-seed")
        requireVisible(header("phone-tally"), "the tally's title", 20_000)
        requireWordsOnPage("Add one", "The tally draws above the desk", 60_000)
        picture("panels-reading 1 at rest")
        dragColumn(-device.displayHeight / 3, barAfter = false)
        picture("panels-reading 2 the bar aside")
        dragColumn(device.displayHeight / 6, barAfter = true)
        picture("panels-reading 3 the bar back")
        for (panel in listOf("panel-automation-off", "panel-runbook-off", "panel-remove")) home(panel)
        requireThat(waitForGone(header("phone-tally"), 20_000), "The added panels leave the column")
    }

    /** Drags the column by `travel` px beside its pages, holding still before the finger lifts so no fling follows. */
    private fun dragColumn(travel: Int, barAfter: Boolean) {
        val density = instrumentation.targetContext.resources.displayMetrics.density
        val bar = By.res("settings-button")
        requireThat(device.hasObject(bar) != barAfter, "The top bar was ${if (barAfter) "there" else "aside"} before the drag")
        val before = titles()
        val x = (8 * density).toInt()
        val from = device.displayHeight / 2 - travel / 2
        device.swipe(arrayOf(Point(x, from), Point(x, from + travel), Point(x, from + travel)), 60)
        requireSoon("The top bar is ${if (barAfter) "back" else "aside"} after the drag") { device.hasObject(bar) == barAfter }
        var after = titles()
        requireSoon("The column came to rest") { val now = titles(); (now == after).also { after = now } }
        val moved = before.keys.intersect(after.keys).associateWith { after.getValue(it) - before.getValue(it) }
        requireThat(moved.isNotEmpty(), "A panel's title stays in view through the drag: $before, then $after")
        // Compose takes its few dp of touch slop from the travel; the bar's height is several times that.
        requireThat(moved.values.all { abs(it - travel) <= 16 * density }, "The titles moved $moved px for the finger's $travel")
    }

    /** The top in px of each panel title on the screen; one an edge cuts, shorter than its 48 dp, is left out. */
    private fun titles(): Map<String, Int> {
        val whole = (47 * instrumentation.targetContext.resources.displayMetrics.density).toInt()
        return device.findObjects(By.res(Pattern.compile("panel-header-.*"))).mapNotNull { node ->
            runCatching { node.visibleBounds.takeIf { it.height() >= whole }?.let { node.resourceName to it.top } }.getOrNull()
        }.toMap()
    }

    /**
     * The title row's buttons, the panel's note on Home and its taps that open a task: the asking button reaches the
     * panel's own code once a press and leaves with its body when folded; the note shows on Home, follows a write on the
     * computer while it shows, counts a second put-up and leaves on Hide; the card's and the panel's taps open the seeded
     * task's record.
     */
    private fun verifyPanelCards() {
        val note = By.res("panel-button-phone-tally-note")
        val mark = By.res("panel-button-phone-tally-mark")
        val noteButton = requireVisible(note, "the note button", 20_000)
        requireVisible(mark, "the asking button", 20_000)
        requireThat(noteButton.contentDescription == "Open the note", "The note button's name: ${noteButton.contentDescription}")
        picture("panel-title-buttons")
        tap(mark)
        requireWordsOnPage("Marked 1", "The asking button reached the panel once", 20_000)
        tap(header("phone-tally"))
        requireThat(waitForGone(mark), "Folded, the asking button leaves with the body")
        requireVisible(note, "the note button while folded")
        tap(header("phone-tally"))
        requireVisible(mark, "the asking button, opened again")

        tap(note)
        requireSoon("The note shows on Home") { homeShows() }
        requireVisible(By.res("panel-card-phone-tally-note"), "the note on Home", 20_000)
        requireWords(By.res("panel-card-title"), "Tally note", "The note's title")
        requireWordsOnPage("Note from button", "The note's page draws", 60_000)
        requireWordsOnPage("Put up 1 times", "The note counts one put-up")
        requireWordsOnPage("Sound refused", "A panel's card waits for a tap on every load, its panel pressed or not", 20_000)
        appearances("panel-card-home", By.res("panel-card-title"), "the note's title")

        // The card's page hears the computer's pushes while it shows, as its panel's page does.
        requireWordsOnPage("Noted 0", "The note reads its panel's store", 20_000)
        home("panel-note")
        requireWordsOnPage("Noted 1", "The note follows the computer's write", 20_000)
        requireWordsOnPage("Put up 1 times", "The same card, not put up again")
        picture("panel-card-hears-push")

        pressPage("Open the record")
        requireWords(By.res("task-record-title"), "Check the phone connection", "The note's tap opens the seeded task's record", 20_000)
        picture("panel-opens-record")
        tap(By.res("record-back"))
        requireThat(waitForGone(By.res("task-record-title")), "The record's back closes it")

        pressCtrl(KeyEvent.KEYCODE_4)
        tap(note)
        requireWordsOnPage("Put up 2 times", "A second put-up counts as a revision", 60_000)
        tap(By.res("panel-card-hide"))
        requireThat(waitForGone(By.res("panel-card-phone-tally-note")), "Hide takes the note away")

        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Raise a note")
        requireWordsOnPage("Note from the panel", "The panel's own note shows on Home", 60_000)
        requireVisible(By.res("panel-card-phone-tally-card-1"), "the panel's own note")
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open the task")
        requireWords(By.res("task-record-title"), "Check the phone connection", "The panel's tap opens the seeded task's record", 20_000)
        tap(By.res("record-back"))
        requireThat(waitForGone(By.res("task-record-title")), "The record's back closes it")
    }

    /**
     * `point.draft` and `point.openSettings` from the panel's own presses: the draft's words wait unsent in Home's message
     * box, and Open Automation opens Settings on Automation, not its list, as on the iPhone (docs/ios.md, "Panels").
     */
    private fun verifyPanelDraftAndSettings() {
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Start a message")
        requireSoon("The draft starts the message on Home") { homeShows() }
        requireWords(By.res("message-input"), "Tell me about the tally", "The draft's words wait in the message box")
        picture("panel-draft-message")

        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open Automation")
        requireVisible(By.res("settings-back"), "Settings on Automation", 20_000)
        requireVisible(By.res("automation-foot"), "Automation's page, once the computer answered it", 20_000)
        requireThat(!exists(By.res("settings-computer")), "Settings opened on its list, not on Automation")
        picture("panel-opens-settings")
        back()
        back()
        // Back goes to Settings' list, then puts the sheet away over the panel the press came from.
        requireThat(waitForGone(By.res("settings-sheet")), "Settings never closed")
        requireThat(selected(panelsTabSelector()), "Open Automation left the Panels tab")

        // INF-14041: the phone has no General or Devices, so the desktop's General opens About and Devices the computer's page.
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open General")
        requireVisible(By.res("settings-version"), "General opens About", 20_000)
        requireThat(!exists(By.res("settings-sides")), "Settings opened on About, not its list")
        back()
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Settings never closed after About")
        pressCtrl(KeyEvent.KEYCODE_4)
        pressPage("Open Devices")
        requireVisible(By.res("computer-row"), "Devices opens the computer's page", 20_000)
        requireThat(exists(By.res("this-phone-capability")) || exists(By.res("add-computer")), "The computer's page shows under its row")
        requireThat(!exists(By.res("settings-sides")), "Settings opened on the computer's page, not its list")
        back()
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Settings never closed after the computer's page")
    }

    /**
     * A computer that started its connection again is read again whole: the drawn panel shows the tally written while the
     * phone was away, and the home's board readings grew; a press brings it back to 42.
     */
    private fun verifyPanelAfterReread() {
        home("offline")
        home("panel-write")
        val before = home("routing-state", method = "GET").getJSONObject("readings").getInt("boards")
        home("online")
        requireWordsOnPage("Tally 41", "Back in reach, the panel shows the computer's write", 30_000)
        val after = home("routing-state", method = "GET").getJSONObject("readings").getInt("boards")
        requireThat(after > before, "The phone came back with a re-read, not a replay: $before then $after")
        pressPage("Add one")
        requireWordsOnPage("Tally 42", "The press adds one again", 20_000)
    }

    /** Leaves Panels for Tasks, which a tablet's sidebar shows in Panels' place, does something on the computer and comes back. */
    private fun whileAway(change: () -> Unit) {
        pressCtrl(KeyEvent.KEYCODE_2)
        requireSoon("Ctrl+2 leaves Panels") { !selected(panelsTabSelector()) }
        change()
        pressCtrl(KeyEvent.KEYCODE_4)
        requireSoon("Ctrl+4 opens Panels again") { selected(panelsTabSelector()) }
    }

    private fun header(id: String): BySelector = By.res("panel-header-$id")

    /** A tab or control reads as the bar's current choice. */
    private fun panelsTabSelector(): BySelector = By.res(tabRes("panels"))

    /** Home is the lit tab on the strip; beside the sidebar it is the always-present message box. */
    private fun homeShows(): Boolean = if (isWide()) device.findObject(By.res("message-box")) != null else selected(By.res("tab-home"))

    private fun selected(selector: BySelector): Boolean = device.findObject(selector)?.let { it.isSelected || it.isChecked } == true

    /** The title row's stated fold, `folded` or `open`, read from its accessibility node. */
    private fun headerState(id: String): String? {
        var state: String? = null
        eachNode { node ->
            if (node.viewIdResourceName == "panel-header-$id") state = node.stateDescription?.toString()
            state == null
        }
        return state
    }

    /** Where words show in a panel's page, or null. */
    private fun pageAt(words: String): Rect? = pageParts().firstOrNull { it.words == words }?.place

    /** A press on the page's part saying these words, scrolled into the panels' column first when below it. */
    private fun pressPage(words: String) = pressPage(Regex("^" + Regex.escape(words) + "$"))

    private fun pressPage(words: Regex) {
        for (attempt in 0..6) {
            // Resume can first appear in Pause's old place, before the paused sentence pushes it down.
            // Compare the named row itself half a second apart, even when the surrounding page is already still.
            val at = stableTarget(interval = 500, timeout = 30_000) {
                pageParts().firstOrNull { words.matches(it.words) && it.place.height() > 0 }?.place
            }
            if (attempt == 6 || (at.top >= 0 && at.bottom <= device.displayHeight - BOTTOM_ROOM)) {
                device.tapWhenStill(at.centerX(), at.centerY())
                CardNodes.awaitSettled()
                return
            }
            runCatching { device.findObject(By.res("panels-list").scrollable(true))?.scroll(Direction.DOWN, 0.4f) }
        }
    }

    companion object {
        /** The tab strip and the system bar under the column. */
        private const val BOTTOM_ROOM = 320
    }
}
