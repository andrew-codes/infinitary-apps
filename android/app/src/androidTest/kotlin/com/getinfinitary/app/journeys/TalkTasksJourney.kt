package com.getinfinitary.app.journeys

import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.Window
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger

/**
 * The `talk-tasks` part (scripts/android-test-plan.ts), what the iPhone's `testTasksAndSteer` checks: Tasks after a dark
 * and light relaunch pair; a group with no tasks does not show; a row's long press offers the Mac's moves, a move that
 * cannot run dim with the Mac's reason, and Drop task asks in the record's words before the Mac drops it; a long press
 * that goes down while the app's main thread is busy past the press's usual length still offers them; a row's Start
 * and the long press's Start each send the Mac's start with no ask, and a refusal says why; a start that could not begin
 * says so in the record's bar; Pin lists a row, an open one or a Done one, under Pinned above every group; the search
 * opens by its button and by Ctrl+Shift+F, keeps the groups, and shows the project's tag row, whose tag narrows the list
 * and lets go when the search closes; the record names the task's tags; Start reads Starting at the tap; Stop interrupts
 * the turn and Continue runs it again; a steer with a library photo shows at the tap and reaches the Mac with its photo;
 * and the notice of a new card opens that card, where a wide window counts the card beside Home's pager instead.
 *
 * Data: the disposable test home's harbour task and the row moves fixture's tasks. Completion: each move reached the Mac
 * as the home's record of writes shows it, and the crewmate's report came back after the steer.
 */
@RunWith(AndroidJUnit4::class)
class TalkTasksJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun tasksAndSteer() {
        val fixture = launchWithLastTurn()
        relaunchPair()
        tab("tasks")
        requireVisible(By.res("group-backlog"), "Tasks shows its list after the relaunch pair")
        picture("tasks")
        for (empty in listOf("waiting", "working", "queued", "landed")) {
            fact("A group with no tasks does not show: $empty") { requireAbsent(By.res("group-$empty"), "$empty has no tasks") }
        }
        if (!exists(By.res("task-phone-work"))) tap(By.res("group-backlog"))
        requireVisible(By.res("task-phone-work"), "Backlog lists the harbour task")
        picture("tasks-backlog")
        val seeded = rowMoves()
        failedStartRecord(seeded)
        pinRow("phone-work")
        movesThroughABusyMoment("phone-work")
        pinDoneRow(seeded.getString("done"))
        search()
        tagRowAndRecord()
        startStopAndSteer(fixture)
        noticeOpensItsCard()
        requireEveryFact()
    }

    private fun rowMoves(): JSONObject {
        val seeded = home("row-moves-fixture")
        val id = seeded.getString("id")
        val reason = seeded.getString("startReason")
        requireVisible(By.res("task-$id"), "the row the moves fixture seeds")
        // The Mac's row shows a Start that cannot run dim while the pointer rests on it; this app's row shows Start at rest
        // only when it can run, and the long press below says why it cannot (TasksPane's TaskRow).
        fact("A Start that cannot run is no row Start at rest") { requireAbsent(By.res("row-start-$id"), "A Start that cannot run shows on the row") }
        openMoves(id)
        requireVisible(move("Drop task"), "Drop task among the row's moves")
        fact("Queue it runs at once, as on the Mac") { requireThat(moveEnabled("Queue it"), "Queue it is dim") }
        fact("The long press's Start is dim with the Mac's reason") {
            requireThat(!moveEnabled("Start"), "Start runs while the task it waits on is open")
            requireVisible(By.textContains(reason), "the Mac's reason under Start")
        }
        fact("One Start, the row's, in the board's Start now's place") { requireAbsent(move("Start now"), "Start now shows beside Start") }
        picture("task-moves")
        tap(move("Drop task"))
        val ask = requireVisible(By.res("row-ask"), "Drop task's ask")
        fact("Drop task asks in the record's words") { requireThat(wordsIn(ask) == seeded.getString("drop"), "Drop task asked \"${wordsIn(ask)}\"") }
        picture("task-drop-ask")
        tap(By.res("row-ask-confirm"))
        val dropped = writes(home("row-moves-dropped"))
        fact("Drop task sends the Mac's drop with what it asked about") {
            requireThat(dropped.any { write ->
                val args = write.optJSONArray("args")
                write.optString("channel") == "inf:task:run" && args != null && args.length() == 3 &&
                    args.optString(0) == id && args.optString(1) == "drop-task"
            }, "No drop of $id among $dropped")
        }

        // A Start that can run: one press sends the Mac's start, with no ask, and its refusal says why.
        val start = requireVisible(By.res("row-start-phone-work"), "the harbour task's row Start, which can run")
        requireThat(control(start).isEnabled, "The row's Start that can run is dim")
        picture("task-row-start")
        home("refuse-next-change", body = """{"channel":"inf:task:run","words":"$REFUSAL"}""")
        tap(By.res("row-start-phone-work"))
        requireVisible(By.res("change-notice"), "the refusal's notice")
        requireVisible(By.text(REFUSAL), "the refusal's words")
        fact("The row's Start is the Mac's start") { requireThat(starts() == 1, "The Mac heard ${starts()} starts") }
        // The notice leaves by itself after four seconds (PhoneWorkspace), where the iPhone's leaves at a tap.
        requireThat(waitForGone(By.res("change-notice"), 15_000), "The refusal's notice never left")
        openMoves("phone-work")
        fact("The long press's Start runs where the row's does") { requireThat(moveEnabled("Start"), "The long press's Start is dim") }
        picture("task-moves-start")
        home("refuse-next-change", body = """{"channel":"inf:task:run","words":"$REFUSAL"}""")
        tap(move("Start"))
        requireVisible(By.res("change-notice"), "the refusal's notice after the long press's Start")
        fact("The long press's Start asks nothing, as the Mac's row does not") { requireAbsent(By.res("row-ask"), "The long press's Start asked") }
        fact("The long press's Start is the Mac's start") { requireThat(starts() == 2, "The Mac heard ${starts()} starts") }
        requireThat(waitForGone(By.res("change-notice"), 15_000), "The refusal's notice never left")
        return seeded
    }

    private fun starts(): Int = writes(home("talk-state", method = "GET")).count { stringArgs(it) == listOf("phone-work", "start-task") }

    private fun failedStartRecord(seeded: JSONObject) {
        tap(By.res("task-${seeded.getString("startFailed")}"))
        val notice = requireVisible(By.res("record-start-notice"), "why the start could not begin")
        fact("The bar says why in the Mac's record's words") {
            requireThat(wordsIn(notice) == seeded.getString("startNotice"), "The bar said \"${wordsIn(notice)}\"")
        }
        val drop = requireVisible(By.res("drop-task"), "Drop task beside the notice")
        fact("The notice sits above the bar's buttons") {
            requireThat(notice.visibleBounds.bottom <= drop.visibleBounds.top, "The notice at ${notice.visibleBounds} runs into Drop task at ${drop.visibleBounds}")
        }
        fact("The pill says nothing beside it") { requireAbsent(By.res("task-record-reason"), "The status pill gives a reason too") }
        fact("The record keeps its notice through a change of appearance") {
            appearances("task-record-could-not-start", By.res("record-start-notice"), "the record's start notice")
        }
        tap(By.res("record-back"))
        requireThat(waitForGone(By.res("record-start-notice")), "The record stayed open")
        // The iPhone's next step presses the harbour row at once: its Backlog is still open when the record closes.
        fact("Back from the record, Backlog is still open") { requireVisible(By.res("task-phone-work"), "the harbour row under Backlog after the record closed") }
        if (!exists(By.res("task-phone-work"))) tap(By.res("group-backlog"))
    }

    /** Pin lists a row once, under Pinned above every group, and Unpin lists it under its state again. */
    private fun pinRow(id: String) {
        requireAbsent(By.res("group-pinned"), "Nothing is pinned yet")
        openMoves(id)
        tap(move("Pin"))
        val pinned = requireVisible(By.res("group-pinned"), "Pinned after Pin")
        val row = requireVisible(By.res("task-$id"), "the pinned row")
        val backlog = requireVisible(By.res("group-backlog"), "Backlog below Pinned")
        fact("Pinned sits above every group, with the row under it") {
            requireThat(pinned.visibleBounds.top < backlog.visibleBounds.top, "Pinned at ${pinned.visibleBounds} is not above Backlog at ${backlog.visibleBounds}")
            requireThat(pinned.visibleBounds.top < row.visibleBounds.top, "The row at ${row.visibleBounds} is not under Pinned at ${pinned.visibleBounds}")
        }
        fact("The row lists once") { requireThat(count(By.res("task-$id")) == 1, "The pinned row lists ${count(By.res("task-$id"))} times") }
        picture("tasks-pinned")
        openMoves(id)
        tap(move("Unpin"))
        requireThat(waitForGone(By.res("group-pinned")), "Pinned stayed after Unpin")
        requireVisible(By.res("task-$id"), "Unpinned, the row lists under its state again")
    }

    /**
     * INF-16624: on run 51136300494 the tablet's stage drew frames of over 700 ms as a row's long press went down, the app
     * read the press's lift before its long press timer ran and the row's moves never showed. The same order here: the
     * app's main thread is busy for STALL_MS as the down arrives, and the moves still show.
     */
    private fun movesThroughABusyMoment(id: String) {
        busyAsTheFingerGoesDown { openMoves(id) }
        closeMoves()
    }

    /**
     * Runs `press` with the app's main thread kept busy for STALL_MS when the first touch down reaches the activity's
     * window, before the app reads it. Every touch on the window enters through its callback, so the stall sits there.
     * A stall that starts only after the app read the down proves nothing: Android holds back the lift until the app has
     * taken the moves sent before it, which it does at its next frame, after the long press timer has run.
     */
    private fun busyAsTheFingerGoesDown(press: () -> Unit) {
        val window = requireNotNull(resumedActivity()) { "No resumed activity to keep busy" }.window
        val original = window.callback
        val downs = AtomicInteger()
        val busy = object : Window.Callback by original {
            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                if (event.actionMasked == MotionEvent.ACTION_DOWN && downs.getAndIncrement() == 0) SystemClock.sleep(STALL_MS)
                return original.dispatchTouchEvent(event)
            }
        }
        instrumentation.runOnMainSync { window.callback = busy }
        try {
            press()
        } finally {
            instrumentation.runOnMainSync { window.callback = original }
        }
        requireThat(downs.get() == 1, "The press went down ${downs.get()} times on the window kept busy")
    }

    /** A Done row, which the Mac's board offers no menu for, keeps Open record and pins from its long press. */
    private fun pinDoneRow(id: String) {
        requireVisible(By.res("group-landed"), "Done, now that the fixture finished a task")
        if (!exists(By.res("task-$id"))) tap(By.res("group-landed"))
        requireVisible(By.res("task-$id"), "the Done row")
        openMoves(id)
        requireVisible(move("Pin"), "Pin on a Done row")
        fact("A Done row keeps Open record") { requireVisible(move("Open record"), "Open record on a Done row") }
        picture("task-moves-done")
        tap(move("Pin"))
        val pinned = requireVisible(By.res("group-pinned"), "Pinned after pinning the Done row")
        val row = requireVisible(By.res("task-$id"), "the pinned Done row")
        fact("The Done row lists under Pinned") {
            requireThat(pinned.visibleBounds.top < row.visibleBounds.top, "The Done row at ${row.visibleBounds} is not under Pinned at ${pinned.visibleBounds}")
        }
        openMoves(id)
        requireVisible(move("Unpin"), "Unpin on the pinned Done row")
        fact("A pinned Done row keeps Open record") { requireVisible(move("Open record"), "Open record on a pinned Done row") }
        picture("task-moves-pinned-done")
        tap(move("Unpin"))
        requireThat(waitForGone(By.res("group-pinned")), "Pinned stayed after unpinning the Done row")
        requireVisible(By.res("task-$id"), "Unpinned, it lists under Done again")
    }

    /** The search waits above the list until asked for, and Find a task's keys open it, as on the Mac. */
    private fun search() {
        requireAbsent(By.res("tasks-search"), "The search shows before it is asked for")
        tap(By.res("tasks-search-open"))
        requireVisible(By.res("tasks-search"), "the search its button opens")
        tap(By.res("tasks-search-close"))
        requireThat(waitForGone(By.res("tasks-search")), "Close search left the search open")
        pressCtrl(KeyEvent.KEYCODE_F, shift = true)
        fact("Ctrl+Shift+F opens the search after Close search, as Find a task does on the Mac") {
            requireVisible(By.res("tasks-search"), "the search Ctrl+Shift+F opens")
        }
        // The facts after the key still get checked when it missed: the search's own button opens it.
        if (!exists(By.res("tasks-search"))) tap(By.res("tasks-search-open"))
        type(By.res("tasks-search"), "harbour")
        requireVisible(By.res("task-phone-work"), "the harbour task the search finds")
        fact("A search keeps the groups and opens them, as the Mac's does") { requireVisible(By.res("group-backlog"), "Backlog's group while searching") }
        picture("task-search")
    }

    /** One chip of the search's tag row, by the tag's name its words start with. */
    private fun tagChip(name: String) =
        device.findObjects(By.res(java.util.regex.Pattern.compile("tag-chip-.*"))).firstOrNull { wordsIn(it).startsWith(name) }

    private fun tagRowAndRecord() {
        home("tags-fixture")
        requireVisible(By.res("tag-chip-all"), "The tag row shows once the project has tags")
        // A narrow screen holds the row's first chips only; the row scrolls to its end, where No tag is the last chip.
        runCatching { device.findObject(By.res("tag-row"))?.scroll(Direction.RIGHT, 4f) }
        CardNodes.awaitSettled()
        fact("No tag ends the row") {
            val last = requireVisible(By.res("tag-chip-none"), "No tag").visibleBounds
            val after = device.findObjects(By.res(java.util.regex.Pattern.compile("tag-chip-.*"))).filter { it.visibleBounds.left > last.left }.map { wordsIn(it) }
            requireThat(after.isEmpty(), "Chips after No tag: $after")
        }
        runCatching { device.findObject(By.res("tag-row"))?.scroll(Direction.LEFT, 4f) }
        CardNodes.awaitSettled()
        requireSoon("No bug chip") { tagChip("bug") != null }
        tagChip("bug")!!.tapWhenStill()
        fact("bug leaves out the task tagged feature") { requireThat(waitForGone(By.res("task-phone-work")), "The task tagged feature stayed under bug") }
        tagChip("feature")!!.tapWhenStill()
        requireVisible(By.res("task-phone-work"), "feature lists the task tagged feature")
        fact("The pressed chip reads as pressed") { requireSoon("feature does not read as pressed") { tagChip("feature")!!.isSelected } }
        fact("The tag row keeps its pressed tag through a change of appearance") {
            appearances("task-search-tags", By.res("tag-row"), "the tag row")
        }
        tap(By.res("tasks-search-close"))
        requireThat(waitForGone(By.res("tasks-search")), "Close search left the search open while a tag was pressed")
        tap(By.res("tasks-search-open"))
        requireVisible(By.res("tag-chip-all"), "the tag row, opened again")
        fact("Closing the search let go of feature") {
            requireSoon("All tags is not the pressed chip") { device.findObject(By.res("tag-chip-all")).isSelected }
            requireThat(tagChip("feature")?.isSelected == false, "feature is still pressed")
        }
        type(By.res("tasks-search"), "harbour")
        tap(By.res("task-phone-work"))
        recordStandsStill()
        // The Tags row sits below Goal and Project, past the record's first screen. The facts' scroller is found by its
        // class: it reads as scrollable only while its facts overrun it, and the tabs above it are a HorizontalScrollView.
        fun record() = device.findObject(By.res("task-record"))?.findObject(By.clazz("android.widget.ScrollView"))
        fun tags() = reveal(By.res("task-record-tags"), "The record shows a Tags row") { record() }
        tags()
        fact("The record names the task's tag") {
            // A read that lands after the find draws the facts again, so the row is found again where it then stands.
            val words = withLatest("The record's Tags row", find = ::tags) { wordsIn(it) }
            requireThat(words == "feature", "The Tags row reads \"$words\"")
        }
        picture("task-record-tags")
        // The record's tabs sit above Goal, so the steps after this read them from the record's top again.
        runCatching { record()?.scroll(Direction.UP, 4f) }
        CardNodes.awaitSettled()
    }

    /**
     * Waits until the open record's tagged parts keep their places for [RECORD_STILL_MS]. The record opens on the board's
     * row, then grows as its own read lands and as the search's keyboard closes under it, and UiAutomator's waitForIdle
     * waits for neither (docs/testing.md, "The Android check on request"). Looking while it grew once found no scroller
     * under the record and then waited, without scrolling, for a Tags row the read had pushed below the record's view.
     * Only the tops of tagged parts count: the record draws its ages again each second.
     */
    private fun recordStandsStill() {
        fun places() = device.findObject(By.res("task-record"))
            ?.findObjects(By.res(java.util.regex.Pattern.compile("(task-)?record-.+")))?.map { it.resourceName to it.visibleBounds.top }
        var last: List<Pair<String?, Int>>? = null
        var since = SystemClock.uptimeMillis()
        requireSoon("The record's facts never stood still", 4 * WAIT_MS) {
            val now = runCatching { places() }.getOrNull()
            if (now == null || now != last) {
                last = now
                since = SystemClock.uptimeMillis()
            }
            now != null && SystemClock.uptimeMillis() - since >= RECORD_STILL_MS
        }
    }

    private fun startStopAndSteer(fixture: JSONObject) {
        requireVisible(By.res("start-task"), "the record's Start")
        picture("task-before-start")
        // A start the computer still holds already reads Starting on the record.
        home("hold-card-action", body = """{"channel":"inf:task:run"}""")
        tap(By.res("start-task"))
        home("card-action-held")
        fact("A start shows at the tap, before the computer answers") {
            requireWords(By.res("task-record-status"), "Starting", "The record's status at the tap")
        }
        picture("task-start-at-tap")
        home("release-card-action")
        val started = home("talk-started")
        fact("The Mac started the task") { requireThat(started.optDouble("startedAt", 0.0) > 0, "No start time: $started") }
        fact("The phone starts work on its Mac, never on the phone") {
            requireThat(started.has("executionDeviceId") && started.isNull("executionDeviceId"), "It ran on ${started.opt("executionDeviceId")}")
        }
        requireThat(started.getJSONArray("cards").length() > 0, "talk-started answers once the crewmate's card is on the Mac's record")
        requireVisible(By.res("record-tab-cards"), "the record's Cards tab, once the crewmate's card came")
        recordTab("record-tab-crewmate", Direction.RIGHT)
        requireVisible(By.res("crew-stop"), "Stop on the working crewmate's status line")
        fact("The status line carries Stop, the Mac's word for Interrupt") { requireWords(By.res("crew-stop"), "Stop", "The crewmate's Stop") }
        picture("crewmate-working")
        tap(By.res("crew-stop"))
        val interrupted = home("talk-interrupted")
        fact("Stop interrupts the turn as the captain") {
            requireThat(objects(interrupted.getJSONArray("events")).any { it.optString("kind") == "interrupted" && it.optString("actor") == "captain" },
                "No interruption by the captain: $interrupted")
        }
        fact("Interrupt stops the turn and keeps it steerable") { requireThat(interrupted.optString("activity") == "idle", "Activity ${interrupted.optString("activity")}") }
        home("talk-resumable")
        recordTab("record-tab-info", Direction.LEFT)
        fact("The record reads Interrupted") { requireWords(By.res("task-record-status"), "Interrupted", "The record's status") }
        requireVisible(By.res("continue-task"), "Continue in the record's bar")
        picture("task-interrupted")
        tap(By.res("continue-task"))
        recordTab("record-tab-crewmate", Direction.RIGHT)
        requireVisible(By.res("crew-stop"), "Stop once Continue ran the turn again", 20_000)

        val steer = fixture.getString("steer")
        choosePhoto(By.res("steer-photos"), "steer-photo-chip")
        type(By.res("steer-box"), steer)
        fact("The steer box keeps its photo and words through a change of appearance") {
            appearances("task-steer-photo", By.res("steer-photo-chip"), "the steer's photo")
            requireWords(By.res("steer-box"), steer, "The steer box after a change of appearance")
        }
        // The fact above keeps its own failure; the steer still goes with a photo and its words, so the Mac's side is read.
        if (!exists(By.res("steer-photo-chip"))) choosePhoto(By.res("steer-photos"), "steer-photo-chip")
        if (wordsIn(device.findObject(By.res("steer-box"))) != steer) type(By.res("steer-box"), steer)
        home("hold-card-action", body = """{"channel":"inf:task:steer"}""")
        tap(By.res("steer-task"))
        home("card-action-held")
        fact("A steer shows in the transcript at the tap, before the computer answers") {
            requireVisible(By.res("crew-transcript").hasDescendant(By.text(steer)), "the steer's words in the transcript")
        }
        fact("The steer box clears at the tap") { requireSoon("The steer box kept its words") { wordsIn(device.findObject(By.res("steer-box"))) != steer } }
        fact("The steer box lets go of its photo at the tap") { requireThat(count(By.res("steer-photo-chip")) == 0, "The steer box kept its photo") }
        picture("task-steer-at-tap")
        home("release-card-action")
        val steered = home("talk-steered")
        fact("The crewmate's report came back after the steer") {
            requireThat(steered.getJSONObject("task").optString("outcome") == fixture.getString("report"), "Outcome ${steered.getJSONObject("task").optString("outcome")}")
        }
        val all = writes(steered)
        fact("Every move went as the captain") {
            requireThat(all.all { it.optJSONObject("actor")?.optString("kind") == "captain" }, "A write went as someone else: $all")
        }
        fact("Continue is the Mac's continue") {
            requireThat(all.any { it.optString("channel") == "inf:task:run" && stringArgs(it)?.lastOrNull() == "continue-task" }, "No continue among $all")
        }
        val steerWrite = all.lastOrNull { it.optString("channel") == "inf:task:steer" }
        requireThat(steerWrite != null, "No steer reached the Mac: $all")
        val args = steerWrite!!.getJSONArray("args")
        fact("The steer carries its words") { requireThat(args.optString(1) == steer, "The steer said ${args.optString(1)}") }
        fact("The steer carries the photo added to its box, as a JPEG") {
            val images = (args.opt(args.length() - 1) as? JSONObject)?.optJSONArray("images")
            requireThat(images?.length() == 1, "The steer carried ${images?.length() ?: 0} photos")
            requireThat(images!!.getJSONObject(0).optString("mimeType") == "image/jpeg", "The photo went as ${images.getJSONObject(0).optString("mimeType")}")
            requireThat(images.getJSONObject(0).optInt("bytes") > 0, "The photo went empty")
        }
        picture("crewmate-steered")
        tap(By.res("record-back"))
    }

    /**
     * The notice of a new card is a quiet pill under the bar on a compact window's Tasks, and a tap opens its card. Turned
     * on its side, a phone's strip stays in the bar; upright again, the notice comes back.
     *
     * A tablet's natural pose is the wide layout, the iPad's turned one: Home stands beside the sidebar and counts the new
     * card beside its pager, with no pill. Turned on its side the tablet is compact, and the strip comes back from nowhere
     * with the notice under it on Tasks.
     */
    private fun noticeOpensItsCard() {
        val startsWide = isWide()
        if (startsWide) {
            fact("A wide window counts the new card beside Home's pager instead of a pill") {
                val fresh = requireVisible(By.res("card-new"), "N new beside the pager")
                val count = fresh.contentDescription.orEmpty()
                requireThat(Regex("[1-9][0-9]* new").matches(count), "N new reads \"$count\"")
                requireAbsent(By.res("phone-notice"), "A pill shows beside N new")
                val sidebar = requireVisible(By.res("phone-sidebar"), "the sidebar")
                requireThat(fresh.visibleBounds.left >= sidebar.visibleBounds.right, "N new at ${fresh.visibleBounds} is not beside the sidebar at ${sidebar.visibleBounds}")
                picture("notice-wide")
            }
            device.setOrientationLeft()
            requireVisible(By.res("phone-tabs"), "the strip once the tablet is on its side")
            // The sidebar's picker chose Tasks beside Home; the compact window shows the tab its strip last chose, Home.
            tab("tasks")
        }
        fact("A new card's notice shows on Tasks, under the bar") {
            val notice = requireVisible(By.res("phone-notice"), "the new card's notice")
            val tabs = requireVisible(By.res("phone-tabs"), "the tab strip")
            requireThat(notice.visibleBounds.top >= tabs.visibleBounds.bottom, "The notice at ${notice.visibleBounds} covers the strip at ${tabs.visibleBounds}")
            picture("foreground-notice")
        }
        if (!startsWide) {
            device.setOrientationLeft()
            fact("On its side the strip stays in the bar") { requireVisible(By.res("tab-home"), "the strip on its side") }
            picture("on-its-side")
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
        fact(if (startsWide) "On its side, the unread notice opens its own card" else "Upright, the unread notice returns and opens its own card") {
            val notice = requireVisible(By.res("phone-notice"), "the unread notice")
            val noticed = wordsIn(notice)
            notice.tapWhenStill()
            requireThat(waitForGone(By.res("phone-notice")), "The notice stayed after its tap")
            // Home comes back on its row's first page and then turns to the card. While the row turns, the title of a page
            // being left can be found and then go stale or name the wrong card; at rest the row holds one title, the card's.
            var titles = emptyList<String>()
            val opened = soon {
                titles = device.findObjects(By.res("card-title")).mapNotNull { it.text?.takeIf(String::isNotEmpty) }
                titles.size == 1 && noticed.contains(titles.single())
            }
            requireThat(opened, "The notice \"$noticed\" opened $titles")
        }
        tab("home")
        requireVisible(By.res("card-title"), "Home's card")
        focusMessageBox()
        requireVisible(By.res("last-turn-you"), "Home's last turn")
    }

    /** The record's Timeline tab makes the tab strip wider than a 320 dp screen, so it scrolls toward a tab before the tap. */
    private fun recordTab(tag: String, toward: Direction) {
        runCatching { requireVisible(By.res("record-tabs"), "the record's tabs").scroll(toward, 1f) }
        tap(By.res(tag))
    }

    companion object {
        /** Longer than the second between the record's own reads, so a hold spans one of them. */
        private const val RECORD_STILL_MS = 1_500L
        /**
         * Past the row's 400 ms long press timeout and UiAutomator's fixed lift 600 ms after its down, which the failing
         * run's busy emulator stretched to 880 ms, and short of the 5 s Android gives an app to take a touch before it
         * reports the app as not responding.
         */
        private const val STALL_MS = 2_000L
        private const val REFUSAL = "This task changed on your computer. Look at it again."
    }
}
