package com.getinfinitary.app.journeys

import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import com.getinfinitary.kit.HomeControl
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.net.URL
import java.util.Collections
import java.util.regex.Pattern

/**
 * The Android side of the iPhone's `testBigHome`, INF-18846, the person's ask: "along with the fix we need to figure out
 * why our testing didn't catch major problems like this". Every screen opens, and the screens rest under a working
 * crew's updates, on a home of the size that froze the Tasks tab (docs/ios.md, "The check on a home of real size").
 *
 * Android has no hold probe: the main thread's own processor time is read around each message of its looper, which is
 * the same unbroken stretch of work. The app's processor use is its process's and its web pages' renderers'.
 */
@RunWith(AndroidJUnit4::class)
class BigHomeJourney : TalkJourney() {
    /** Each main thread message of 1 ms or more: when it began on the uptime clock, and its processor milliseconds. */
    private val holds = Collections.synchronizedList(mutableListOf<Pair<Long, Long>>())

    @After fun stopReadingTheMainThread() {
        instrumentation.runOnMainSync { Looper.getMainLooper().setMessageLogging(null) }
    }

    private fun readTheMainThread() {
        instrumentation.runOnMainSync {
            var began = 0L
            var at = 0L
            Looper.getMainLooper().setMessageLogging { line ->
                // The looper prints ">>>>> Dispatching" before a message and "<<<<< Finished" after it.
                if (line.startsWith(">")) {
                    began = SystemClock.currentThreadTimeMillis()
                    at = SystemClock.uptimeMillis()
                } else if (at != 0L) {
                    val held = SystemClock.currentThreadTimeMillis() - began
                    if (held >= 1) holds.add(at to held)
                }
            }
        }
    }

    @Test fun bigHome() {
        launchFresh()
        // Filled before the join, so the app's start reads it once and no screen's reading counts its arrival.
        home("empty-cards")
        // Longer than a control's usual budget: the home writes 1,715 tasks and builds six panels.
        val seeded = homeFor("big-home", "{}", SEED_MS)
        assertEquals(1715, seeded.getInt("tasks"))
        assertEquals(25, seeded.getInt("cards"))
        assertEquals(11, seeded.getInt("aside"))
        requireThat(seeded.getInt("asideCharacters") >= 448_000, "The put-aside bodies are short: $seeded")
        join()
        readTheMainThread()

        val opened = mutableListOf<Pair<String, Long>>()
        fun open(screen: String, shown: BySelector, rest: () -> Unit = {}, press: () -> Unit) {
            val began = SystemClock.uptimeMillis()
            press()
            // Far past the limit, so a screen that freezes is read and named rather than only not found.
            requireVisible(shown, "$screen opened", OPEN_MS)
            rest()
            // The screen's later layouts land after its first element, so read once no long hold began in the last second.
            CardNodes.waitUntil(SETTLE_MS) {
                val since = SystemClock.uptimeMillis() - 1_000
                synchronized(holds) { holds.none { it.first >= since && it.second >= 50 } }
            }
            val held = synchronized(holds) { holds.filter { it.first >= began }.map { it.second } }
            val worst = held.maxOrNull() ?: 0
            home("big-home-reading", body = "open $screen: longest hold $worst ms, all holds ${held.sum()} ms")
            opened += screen to worst
        }

        val workingRow = By.res("task-big-working-0")
        val asideRow = By.res("task-big-card-task-0")
        open("Tasks", By.res(Pattern.compile("group-.*"))) { tab("tasks") }
        // The waiting rows come first; the row of a working task, which no card stands for, opens its record.
        scrollTo(workingRow, Direction.DOWN)
        open("a task", By.res("task-record-title")) { tap(workingRow) }
        tap(By.res("record-back"))

        open("Activity", By.res("activity-text")) { tab("activity") }
        open("Panels", By.res("panel-header-big-tally-1")) { tab("panels") }
        requireSoon("A panel reads the computer's board", PAGE_MS) { pageParts().any { it.words.endsWith(" tasks", ignoreCase = true) } }
        // A wide screen keeps Home beside the sidebar's lists, and its Settings button with it.
        open("Settings", By.res("settings-sheet")) { tap(By.res("settings-button")) }
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Back closes Settings")
        if (!isWide()) open("Home", By.res("card-title")) { tab("home") }

        // A put-aside card's task brings its long card to Home, which is then the card opened.
        tab("tasks")
        scrollTo(asideRow, Direction.UP)
        // The long body is drawn well after its title, and until then a reading of the card at rest reads that drawing.
        val longBodyDrawn = {
            val began = SystemClock.uptimeMillis()
            waitForShownBodyRevealed(OPEN_MS, "card-${seeded.getString("asideId")}")
            home("big-home-reading", body = "the long card was drawn ${SystemClock.uptimeMillis() - began} ms after its title")
            Unit
        }
        open("a card", By.res("card-title").text(seeded.getString("asideTitle")), longBodyDrawn) { tap(asideRow) }
        picture("big-home-card")

        val resting = mutableListOf<Pair<String, Double>>()
        fun used(screen: String): Pair<Double, Int> {
            val before = processorMillis()
            val started = SystemClock.uptimeMillis()
            // The home answers once the window is over.
            val updates = home("big-home-window", body = "{\"seconds\":$REST_SECONDS}").getInt("updates")
            val used = processorMillis().entries.sumOf { (pid, millis) -> millis - (before[pid] ?: 0) }
            val percent = used * 100.0 / (SystemClock.uptimeMillis() - started)
            home("big-home-reading", body = "$screen: $percent% of one core, $updates updates")
            return percent to updates
        }
        fun rest(screen: String) {
            val (percent, updates) = used("updates on $screen")
            // A reading with no updates arriving would pass an app that redraws everything on each one.
            requireThat(updates >= 20, "The updates arrived while $screen was read: $updates")
            resting += screen to percent
        }
        // The long body can go on painting after it reports drawn. This window lets that end and records it.
        used("a card before the updates")
        home("big-home-updates")
        rest("a card")
        tab("tasks")
        rest("Tasks")
        // INF-20376, the person's "it freezes the entire UI for a split second", once a minute with no touch: whole card
        // lists arrive while panels run out of sight, for longer than the minute between the turns that hand them on.
        homeFor("big-home-deciding", "{}", SEED_MS)
        val list = home("big-home-lists")
        requireThat(list.getInt("bytes") >= 880_000, "The card list is short: $list")
        home("big-home-window", body = "{\"seconds\":10}")
        val idle = SystemClock.uptimeMillis()
        val arrived = homeFor("big-home-window", "{\"seconds\":75}", 120_000)
        requireThat(arrived.getInt("lists") >= 5, "The card lists arrived while the phone lay idle: $arrived")
        val idleHolds = synchronized(holds) { holds.filter { it.first >= idle }.map { it.second } }.sortedDescending()
        val idleWorst = idleHolds.firstOrNull() ?: 0
        val idleLimit = maxOf(IDLE_FLOOR, 3 * (idleHolds.getOrNull(7) ?: 0L))
        home("big-home-reading", body = "idle: longest holds ${idleHolds.take(8)} ms")
        home("big-home-quiet")

        // Asserted together, after every reading, so one run names each screen past its limit.
        val past = opened.filter { it.second > 1_000 }.map { "${it.first} held the main thread for ${it.second} ms" } +
            resting.filter { it.second > 35 }.map { "${it.first} used ${it.second}% of one core under the updates" } +
            listOf(idleWorst).filter { it > idleLimit }.map { "the idle phone held the main thread for $it ms" }
        requireThat(past.isEmpty(), "Past the limit of 1,000 ms, 35% or $idleLimit ms idle: ${past.joinToString("; ")}\nAll readings: $opened $resting")
    }

    /** Asks the test home for what takes longer than a control's usual budget. */
    private fun homeFor(command: String, body: String, budget: Int): JSONObject {
        val answer = HomeControl.ask(URL("${control.trimEnd('/')}/$command"), "POST", body, budget)
        assertEquals("The test home refused $command: ${answer.body}", 200, answer.status)
        return JSONObject(answer.body)
    }

    /** Swipes the Tasks list until `row` shows. */
    private fun scrollTo(row: BySelector, way: Direction) {
        repeat(MOST_SWIPES) {
            if (exists(row)) return
            device.findObject(By.res("tasks-list"))?.scroll(way, 1f)
        }
        requireVisible(row, "$row in the Tasks list")
    }

    /** The processor time each of the app's process and the web pages' renderers has used, in milliseconds, by id. */
    private fun processorMillis(): Map<Int, Long> {
        val tick = Os.sysconf(OsConstants._SC_CLK_TCK)
        val pages = device.executeShellCommand("ps -A -o PID,NAME").lines().filter { "sandboxed_process" in it }
            .mapNotNull { it.trim().substringBefore(' ').toIntOrNull() }
        val used = mutableMapOf(Process.myPid() to Process.getElapsedCpuTime())
        for (pid in pages) {
            // The name, in parentheses, can hold spaces; utime and stime are the 14th and 15th fields.
            val fields = device.executeShellCommand("cat /proc/$pid/stat").substringAfterLast(") ").split(' ')
            if (fields.size > 12) used[pid] = (fields[11].toLong() + fields[12].toLong()) * 1000 / tick
        }
        return used
    }

    private companion object {
        const val SEED_MS = 300_000
        const val OPEN_MS = 120_000L
        const val SETTLE_MS = 10_000L
        const val PAGE_MS = 60_000L
        const val REST_SECONDS = 20
        /** The iPhone's rule (`idleFloor`): the freeze passes this and three times the run's own eighth longest hold. */
        const val IDLE_FLOOR = 250L
        const val MOST_SWIPES = 60
    }
}
