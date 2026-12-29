package com.getinfinitary.app.journeys

import android.content.ComponentName
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Rect
import android.os.SystemClock
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import com.getinfinitary.app.PhoneApp
import com.getinfinitary.app.PhoneGlanceStore
import com.getinfinitary.app.PhoneHome
import com.getinfinitary.app.ShortcutActivity
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneShortcut
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import kotlin.math.abs

/**
 * The `shortcuts` part (scripts/android-test-plan.ts), the app shortcuts of docs/android.md, "App shortcuts": each of the
 * three is started from the emulator's own launcher before any join and says to join, then, joined to the test home,
 * Message your first mate ends each way a send can end, Check what's waiting answers from the computer and from the
 * record, Open a waiting card and a waiting card's own shortcut open their cards, a placed card shortcut loses its title
 * once its card no longer waits, and Leave takes every card shortcut away.
 *
 * Data: the test home's reading note and a card `homes-card` adds wait on Home; `talk-fixture` seeds the task whose talk
 * state counts the messages the first mate kept; `lose-reply`, `offline` and `online` take the answer or the computer
 * away. Joined, the shortcuts are started by the intents Android keeps for them, the same ones the launcher starts.
 * Completion: each check reads the panel's words, the stage, Android's shortcut lists or the test home's talk state.
 */
@RunWith(AndroidJUnit4::class)
class ShortcutsJourney : CardLayoutJourney() {
    private val context get() = instrumentation.targetContext
    private val shortcuts get() = context.getSystemService(ShortcutManager::class.java)!!
    private val home get() = (context.applicationContext as PhoneApp).home
    private val store get() = PhoneGlanceStore(context.noBackupFilesDir)
    /** Whether this journey took the test home's connection away, so its end brings it back. */
    private var away = false

    @After fun bringTheComputerBack() {
        if (away) home("online")
    }

    @Test fun startEachShortcut() {
        // Android lists the three, in order, in the catalog's words, each opening the shortcuts' panel.
        val fixed = shortcuts.manifestShortcuts.sortedBy { it.rank }
        assertEquals(listOf("message", "check", "open"), fixed.map { it.id })
        assertEquals(
            listOf(PhoneMessages.`phoneShortcutMessageTitle`(), PhoneMessages.`phoneShortcutCheckTitle`(), PhoneMessages.`phoneShortcutOpenTitle`()),
            fixed.map { it.shortLabel.toString() },
        )
        fixed.forEach { assertEquals(ShortcutActivity::class.java.name, it.intent!!.component!!.className) }
        // The panel never asks to show over the lock screen, and only the app's own shortcuts start it.
        val panel = context.packageManager.getActivityInfo(ComponentName(context, ShortcutActivity::class.java), 0)
        assertEquals("The panel never shows over the lock screen", 0, panel.flags and SHOW_WHEN_LOCKED)
        assertFalse("Only the app's shortcuts start the panel", panel.exported)

        // Before any join, each says to open Infinitary and join a computer, started as a person starts it.
        launchFresh()
        for (label in fixed.map { it.shortLabel.toString() }) {
            fromLauncher(label)
            assertEquals(PhoneMessages.`phoneWidgetJoin`(), answer())
            picture("shortcut-join-${fixed.first { it.shortLabel.toString() == label }.id}")
            close()
        }
        assertTrue("No card is offered before a join", shortcuts.dynamicShortcuts.isEmpty())

        // Joined: two cards wait, and the first mate's talk state counts the messages it kept.
        home("talk-fixture")
        launch()
        join()
        home("homes-card")
        val pin = shown().mac.value.pin
        val record = recordWhere("holds two waiting cards") { it.computer?.pin == pin && it.cards.size >= 2 }
        val computer = record.computer!!.name

        // Message your first mate: Sent only once the computer kept the message, which it kept once; the panel closes.
        device.pressHome()
        val sentWords = "Ask the harbour master when the night ferry sails."
        val sent = send(sentWords)
        assertEquals(PhoneMessages.`phoneShortcutSent`(computer), sent.words)
        assertTrue("The panel closes after Sent", waitForGone(By.res("shortcut-panel"), WAIT_MS))
        assertEquals("The computer kept the message once", 1, kept(sentWords))

        // The answer is lost after the computer took the message: it says to check, and never sends again.
        home("lose-reply")
        away = true
        val lostWords = "Count the buoys past the breakwater."
        assertEquals(PhoneMessages.`phoneShortcutUnconfirmed`(computer), send(lostWords).words)
        picture("shortcut-message-unconfirmed")
        close()
        online()
        assertEquals("The lost answer's message arrived once and never again", 1, kept(lostWords, settleMs = SETTLE_MS))

        // The computer holds its answer past the limit: the panel gives up at 15 seconds and never sends again.
        home("lose-reply", body = """{"holdMs":$HELD_MS}""")
        val heldWords = "Ring the fog bell at the harbour mouth."
        val held = send(heldWords)
        assertEquals(PhoneMessages.`phoneShortcutUnconfirmed`(computer), held.words)
        assertTrue("It waits the whole limit: ${held.waitedMs} ms", held.waitedMs >= PhoneShortcut.SEND_LIMIT_MS - LOOK_SLACK_MS)
        assertTrue("It gives up at the limit: ${held.waitedMs} ms", held.waitedMs < PhoneShortcut.SEND_LIMIT_MS + LATE_MS)
        close()
        assertEquals("The held message arrived once and never again", 1, kept(heldWords, settleMs = HELD_MS - held.waitedMs + SETTLE_MS))

        // Out of reach for the whole limit: nothing was sent, and nothing goes once the computer is back.
        home("offline")
        away = true
        val outWords = "Light the lamp on the north pier."
        val out = send(outWords, outOfReach = true)
        assertEquals(PhoneMessages.`phoneShortcutOutOfReach`(computer), out.words)
        assertTrue("It tries the whole limit: ${out.waitedMs} ms", out.waitedMs >= PhoneShortcut.SEND_LIMIT_MS - LOOK_SLACK_MS)
        assertTrue("It gives up at the limit: ${out.waitedMs} ms", out.waitedMs < PhoneShortcut.SEND_LIMIT_MS + LATE_MS)
        picture("shortcut-message-out-of-reach")

        // Check what's waiting from the record while the computer is still away: its time and facts, within 8 seconds.
        close()
        val recorded = store.shown()!!
        val fromRecord = check()
        assertTrue("It answers within the check limit: ${fromRecord.waitedMs} ms", fromRecord.waitedMs < PhoneShortcut.CHECK_LIMIT_MS + LATE_MS)
        assertEquals(PhoneShortcut.said(recorded, live = false), fromRecord.words)
        picture("shortcut-check-from-record")
        close()
        val cameBack = System.currentTimeMillis().toDouble()
        online()
        assertEquals("The message sent out of reach never arrived", 0, kept(outWords, settleMs = SETTLE_MS))

        // Check what's waiting with the computer in reach: facts heard since it came back, which the widget's record holds
        // too. A record's time is when the computer was last heard, so it moves only when the computer says something new.
        val live = check()
        val fresh = store.shown()!!
        assertTrue("The record holds facts heard since the computer came back: ${fresh.at} < $cameBack", fresh.at >= cameBack)
        assertEquals(PhoneShortcut.said(fresh, live = true), live.words)
        assertTrue(live.words, live.words.contains(fresh.cards.first().title))
        picture("shortcut-check-live")
        close()

        // Open a waiting card opens the record's first card; a waiting card's own shortcut opens that card.
        val offered = recordWhere("still holds two cards") { it.cards.size >= 2 }
        start(fixed.first { it.id == "open" })
        assertTrue("Open a waiting card opened the first card\n${dump()}", restsOn(offered.cards[0].title, REACH_MS))
        val cards = shortcuts.dynamicShortcuts.sortedBy { it.rank }
        assertEquals("Each waiting card is offered, in Home's order", offered.cards.map { it.title }, cards.map { it.shortLabel.toString() })
        device.pressHome()
        start(cards[1])
        assertTrue("The card's own shortcut opened its card\n${dump()}", restsOn(offered.cards[1].title, REACH_MS))

        // A card shortcut placed on the home screen keeps no title once its card no longer waits.
        val placed = cards[0]
        assertTrue("The launcher takes a pinned shortcut", shortcuts.isRequestPinShortcutSupported)
        assertTrue(shortcuts.requestPinShortcut(ShortcutInfo.Builder(context, placed.id).build(), null))
        tap(By.text(ADD).clickable(true), REACH_MS)
        assertTrue("The card shortcut was placed", until { shortcuts.pinnedShortcuts.any { it.id == placed.id } })
        bringBack()
        closeEveryWaitingCard(pin)
        assertTrue("No card is offered with none waiting", until { shortcuts.dynamicShortcuts.isEmpty() })
        val retired = shortcuts.pinnedShortcuts.first { it.id == placed.id }
        assertFalse("The placed card shortcut is turned off", retired.isEnabled)
        assertEquals("The placed card shortcut keeps no title", PhoneMessages.`phoneShortcutOpenTitle`(), retired.shortLabel.toString())

        // With no card waiting, Open a waiting card opens Home and says so.
        device.pressHome()
        start(fixed.first { it.id == "open" })
        assertEquals(PhoneMessages.`cardOverlayNothing`(), answer(WAIT_MS))
        picture("shortcut-open-none")
        close()
        requireVisible(By.res("settings-button"), "Home under the panel", REACH_MS)

        // Leave: the record names no computer, and the shortcuts say to join again.
        tap(By.res("settings-button"))
        tapSettingsRow("settings-computer")
        tap(By.res("computer-leave"))
        tap(By.res("computer-leave-confirm"))
        requireVisible(By.res("join-paste"), "Leaving returns to the join screen", REACH_MS)
        recordWhere("names no computer after Leave") { it.computer == null }
        assertTrue("No card is offered after Leave", shortcuts.dynamicShortcuts.isEmpty())
        device.pressHome()
        start(fixed.first { it.id == "check" })
        assertEquals(PhoneMessages.`phoneWidgetJoin`(), answer())
        close()
    }

    private class Answered(val words: String, val waitedMs: Long)

    /**
     * Starts Message your first mate, types `words` and presses Send over the keyboard, as a person does; the answer and how
     * long it took.
     * With `outOfReach`, it first waits until the session the panel started has lost the computer.
     */
    private fun send(words: String, outOfReach: Boolean = false): Answered {
        start(shortcuts.manifestShortcuts.first { it.id == "message" })
        val field = requireVisible(By.res("shortcut-words"), "the message field")
        if (outOfReach) assertTrue("The computer went out of reach", until(OUT_OF_REACH_MS) { !shown().canMessage.value })
        field.text = words
        waitForPanelOverKeyboard(words)
        val started = SystemClock.uptimeMillis()
        tap(By.res("shortcut-send"))
        val said = answer(PhoneShortcut.SEND_LIMIT_MS + LATE_MS)
        return Answered(said, SystemClock.uptimeMillis() - started)
    }

    /**
     * Waits until the panel holds `words` and stands in the middle of the room the keyboard leaves it, its last move before
     * Send. The keyboard can come more than a second after the field asked for it, and an emulator with animations off moves
     * the panel in one step as it comes, so a panel that stands still may be one the keyboard has yet to move: a tap sent to
     * where Send stood then lands outside the panel and closes it with nothing sent.
     */
    private fun waitForPanelOverKeyboard(words: String) {
        var room: Rect? = null
        var panel: Rect? = null
        val rests = until {
            room = roomOverKeyboard()
            panel = runCatching {
                device.findObject(By.res("shortcut-panel").hasDescendant(By.res("shortcut-words").text(words)))?.visibleBounds
            }.getOrNull()
            // The room left over is split in whole pixels, so the two sides can differ by one.
            room?.let { free -> panel?.let { abs((it.top - free.top) - (free.bottom - it.bottom)) <= 1 } } ?: false
        }
        if (!rests) fail("The panel never came to rest over the keyboard: panel ${panel ?: "without the words"}, room ${room ?: "unknown, the keyboard is down"}\n${dump()}")
    }

    /** The panel's window between its top bar and the keyboard, in screen pixels; null while the keyboard is down. */
    private fun roomOverKeyboard(): Rect? {
        var room: Rect? = null
        instrumentation.runOnMainSync {
            val resumed = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)
            val window = resumed.firstOrNull { it is ShortcutActivity }?.window?.decorView ?: return@runOnMainSync
            val insets = ViewCompat.getRootWindowInsets(window)?.takeIf { it.isVisible(WindowInsetsCompat.Type.ime()) } ?: return@runOnMainSync
            val (left, top) = IntArray(2).also { window.getLocationOnScreen(it) }
            room = Rect(
                left,
                top + insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()).top,
                left + window.width,
                top + window.height - insets.getInsets(WindowInsetsCompat.Type.ime()).bottom,
            )
        }
        return room
    }

    /** Starts Check what's waiting and reads its answer once it gives one. */
    private fun check(): Answered {
        val started = SystemClock.uptimeMillis()
        start(shortcuts.manifestShortcuts.first { it.id == "check" })
        val said = answer(PhoneShortcut.CHECK_LIMIT_MS + LATE_MS)
        return Answered(said, SystemClock.uptimeMillis() - started)
    }

    /** The words of the shown panel's answer, once it gives one. */
    private fun answer(timeout: Long = WAIT_MS): String = withLatest("the shortcut's answer", timeout, find = {
        requireVisible(By.res("shortcut-answer"), "the shortcut's answer", timeout)
    }) { it.text }

    /**
     * Presses the panel's Close and waits until the panel has gone. A closed panel's window stays on the screen, its
     * answer readable, for a moment after the press: a shortcut started then finds that answer as its own, and reads
     * either the closed panel's words or, once its window has gone, a node that no longer exists.
     */
    private fun close() {
        tap(By.res("shortcut-close"))
        assertTrue("The panel closed", waitForGone(By.res("shortcut-panel")))
    }

    /** Starts a shortcut by the intent Android keeps for it, which is the one the launcher starts. */
    private fun start(shortcut: ShortcutInfo) {
        context.startActivity(Intent(shortcut.intent!!).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /**
     * Opens the launcher's list of apps, presses and holds the app's icon there, and picks `label` from its shortcuts, as a
     * person does. The list is alphabetical, so the launcher scrolls it a page at a time until the app shows.
     */
    private fun fromLauncher(label: String) {
        device.pressHome()
        CardNodes.awaitSettled()
        device.swipe(device.displayWidth / 2, device.displayHeight * 9 / 10, device.displayWidth / 2, device.displayHeight / 5, 15)
        var icon = waitFor(By.text(APP_NAME), WAIT_MS)
        repeat(PAGES) {
            if (icon != null) return@repeat
            device.swipe(device.displayWidth / 2, device.displayHeight * 4 / 5, device.displayWidth / 2, device.displayHeight / 5, 20)
            icon = waitFor(By.text(APP_NAME), 2_000)
        }
        val found = icon ?: run { fail("The launcher's list of apps never showed Infinitary\n${dump()}"); error("unreachable") }
        found.holdWhenStill()
        tap(By.text(label), WAIT_MS)
    }

    private fun shown() = (home.screen.value as PhoneHome.Screen.Joined).session

    /** The computer comes back; the app is brought to the front so its session reaches it at once, then left again. */
    private fun online() {
        home("online")
        away = false
        bringBack()
        assertTrue("The computer came back in reach", until(REACH_MS) { shown().canChange })
        device.pressHome()
    }

    /** Puts aside every card the record names until none waits, as the computer's own close does. */
    private fun closeEveryWaitingCard(pin: String) {
        repeat(ROUNDS) {
            val waiting = store.shown()?.takeIf { it.computer?.pin == pin }?.cards.orEmpty()
            if (waiting.isEmpty()) return
            waiting.forEach { home("close-titled", body = it.title) }
            until { store.shown()?.cards.orEmpty().none { card -> card.id in waiting.map { it.id } } }
        }
        recordWhere("holds no waiting card") { it.computer?.pin == pin && it.cards.isEmpty() }
    }

    /**
     * How many messages the test home's first mate kept with exactly `words`, after `settleMs` in which a send the phone
     * might wrongly repeat would arrive.
     */
    private fun kept(words: String, settleMs: Long = 0): Int {
        fun count(): Int {
            val asks = home("talk-state", method = "GET").getJSONArray("asks")
            return (0 until asks.length()).count { asks.getJSONObject(it).optString("text") == words }
        }
        val first = count()
        if (settleMs > 0) CardNodes.staysTrue(settleMs, "The message count changed after sending") { count() == first }
        return first
    }

    private fun recordWhere(what: String, holds: (PhoneGlance) -> Boolean): PhoneGlance {
        return CardNodes.readUntil(REACH_MS) { store.shown()?.takeIf(holds) }
            ?: throw AssertionError("The widget's record never $what: ${store.shown()}")
    }

    private fun until(timeout: Long = WAIT_MS, done: () -> Boolean): Boolean {
        return CardNodes.waitUntil(timeout, 200, test = done)
    }

    private companion object {
        // i18n-exempt: the app's name as the launcher shows it
        const val APP_NAME = "Infinitary"
        const val PAGES = 5
        const val ROUNDS = 4
        /**
         * `ActivityInfo.FLAG_SHOW_WHEN_LOCKED`, which a manifest's `android:showWhenLocked` sets; Android hides the name from
         * apps but not the bit in the flags it hands them.
         */
        const val SHOW_WHEN_LOCKED = 0x800000
        /** How long the test home holds the answer: past the 15-second limit, so only the limit ends the wait. */
        const val HELD_MS = 20_000L
        /** A send can leave up to one look (100 ms) after the computer is in reach. */
        const val LOOK_SLACK_MS = 200L
        /** What the emulator adds to a limit before the answer shows: drawing it and UiAutomator's own look. */
        const val LATE_MS = 4_000L
        /** How long a send the phone might wrongly repeat is given to arrive. */
        const val SETTLE_MS = 5_000L
        val ADD: Pattern = Pattern.compile("(?i)add( to home screen| automatically)?")
    }
}
