package com.getinfinitary.app.journeys

import android.app.Activity
import android.view.KeyEvent
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import com.getinfinitary.kit.PhoneMessages
import java.util.regex.Pattern
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `keys` part (scripts/android-test-plan.ts): the keyboard commands docs/android.md, "Keyboard", adds to match
 * docs/keyboard.md and the iPhone, each pressed as a hardware keyboard sends it on the tablet. Ctrl+Alt+Shift+] shows the
 * next new card, Ctrl+Shift+M puts the shown card aside, Ctrl+Shift+K puts the on-screen keyboard down and keeps the
 * draft, Ctrl+Alt+Shift+P shows all projects, Ctrl+[ goes back from a task's record and from a Settings page, the arrows
 * move among Settings' rows, and Android's own shortcut list names the commands in the catalog's words.
 *
 * Data: the test home's three projects and their tasks (`project-filter-fixture`), then four new cards on an emptied
 * stack (`new-cards-fixture`). Completion: each command's effect, read from the screen, and the system list's rows.
 */
@RunWith(AndroidJUnit4::class)
class KeysJourney : CardLayoutJourney() {
    @Test fun eachCommandByKeys() {
        assertEquals("This part runs on the tablet shape only", "tablet", argument("shape"))
        launchFresh()
        join()

        // Show all projects: a focused project, then Ctrl+Alt+Shift+P takes the focus away.
        val projects = home("project-filter-fixture").getJSONArray("projects")
        val north = projects.getJSONObject(0).getString("id")
        tap(By.res("project-filter"))
        sheetRow(By.res("filter-$north"), "the Filter sheet's first project").tapWhenStill()
        requireVisible(By.res("focus-row"), "A picked project shows the focus row")
        settleFocus()
        chord(KeyEvent.KEYCODE_P, CTRL or ALT or SHIFT)
        if (!waitForGone(By.res("focus-row"))) fail("Ctrl+Alt+Shift+P shows all projects\n${dump()}")

        // Ctrl+[ from a task's record, opened in the panel's place beside the wide layout's sidebar. The row's press brings
        // its waiting card forward, so the long press's Open record opens the record.
        tab("tasks")
        requireVisible(By.res("task-project-filter-spr-0"), "south-pier's task row").holdWhenStill()
        tap(By.text(PhoneMessages.`phoneRowMoveOpenRecord`()))
        requireVisible(By.res("task-record"), "the task's record")
        picture("keys-record")
        settleFocus()
        chord(KeyEvent.KEYCODE_LEFT_BRACKET, CTRL)
        if (!waitForGone(By.res("task-record"))) fail("Ctrl+[ goes back from the record\n${dump()}")
        tab("home")

        // Ctrl+Alt+Shift+] shows the next new card, and the count falls.
        val fixture = home("new-cards-fixture", body = """{"round":1,"slowFirst":false}""")
        val titles = fixture.getJSONArray("titles").let { list -> (0 until list.length()).map { list.getString(it) } }
        requireVisible(By.res("card-title").text(titles[0]), "the first new card, ${titles[0]}", 15_000)
        requireVisible(By.res("card-new"), "N new, counting the new cards after ${titles[0]}")
        settleFocus()
        chord(KeyEvent.KEYCODE_RIGHT_BRACKET, CTRL or ALT or SHIFT)
        if (!restsOn(titles[1])) fail("Ctrl+Alt+Shift+] showed ${shownTitles()}, not ${titles[1]}\n${dump()}")
        picture("keys-next-new")

        // Ctrl+Shift+M puts the shown card aside: it leaves the stack, which shows another.
        chord(KeyEvent.KEYCODE_M, CTRL or SHIFT)
        until("Ctrl+Shift+M puts ${titles[1]} aside") { shownTitles().takeIf { it.size == 1 && it[0] != titles[1] } }
        picture("keys-put-aside")

        // Ctrl+Shift+K puts the on-screen keyboard down from the message box, and the draft stays.
        tap(By.res("message-input"))
        device.findObject(By.res("message-input")).text = DRAFT
        until("the on-screen keyboard comes up for the message box") { if (keyboardShown()) true else null }
        picture("keys-keyboard-up")
        chord(KeyEvent.KEYCODE_K, CTRL or SHIFT)
        until("Ctrl+Shift+K puts the keyboard down") { if (!keyboardShown()) true else null }
        // The window's insets read the keyboard down as its hide animation starts, and until it ends the message box can
        // be missing from the tree UiAutomator reads, so the draft is read once the box is back.
        val kept = until("the message box shows as the keyboard goes down") { device.findObject(By.res("message-input"))?.let { it.text.orEmpty() } }
        assertTrue("The draft stays: \"$kept\"", kept.contains(DRAFT))
        picture("keys-keyboard-down")

        // Settings: Down takes the first row, Your computer, and moves on; Up comes back; Enter opens the row, and Ctrl+[
        // comes back to the list. Each key waits for the sheet's window to hold the focus, since a key sent before then
        // reaches the workspace's.
        chord(KeyEvent.KEYCODE_COMMA, CTRL)
        requireVisible(By.res("settings-computer"), "the first Settings row").whenStill()
        until("the Settings sheet holds the focus") { device.findObject(By.focused(true).hasDescendant(By.res("settings-computer"))) }
        chord(KeyEvent.KEYCODE_DPAD_DOWN)
        until("Down focuses Your computer") { device.findObject(By.res("settings-computer").focused(true)) }
        chord(KeyEvent.KEYCODE_DPAD_DOWN)
        val next = until("Down moves to the next row") { device.findObject(By.focused(true))?.takeIf { it.resourceName != null && !it.resourceName.endsWith("settings-computer") } }
        println("KEYS Down moved to ${next.resourceName}")
        picture("keys-settings-arrows")
        chord(KeyEvent.KEYCODE_DPAD_UP)
        until("Up comes back to Your computer") { device.findObject(By.res("settings-computer").focused(true)) }
        chord(KeyEvent.KEYCODE_ENTER)
        if (!waitForGone(By.res("settings-computer"))) fail("Enter opens Your computer's page\n${dump()}")
        chord(KeyEvent.KEYCODE_LEFT_BRACKET, CTRL)
        requireVisible(By.res("settings-computer"), "Ctrl+[ comes back to the Settings list")
        chord(KeyEvent.KEYCODE_ESCAPE)
        if (!waitForGone(By.res("settings-computer"))) fail("Escape closes Settings\n${dump()}")

        // Android's own shortcut list, as Meta+/ opens it, names the commands in the catalog's words.
        // The list is the system's own window, which stays over the next part's app unless Back closes it.
        instrumentation.runOnMainSync { resumed()?.requestShowKeyboardShortcuts() }
        try {
            requireVisible(shortcut(PhoneMessages.`shellProjectShowAll`()), "the shortcut list's row ${PhoneMessages.`shellProjectShowAll`()}")
            picture("keys-shortcut-list")
            for (words in listOf(PhoneMessages.`commandCardsMinimize`(), PhoneMessages.`uiCardStackShowNew`(), PhoneMessages.`phoneAppHideKeyboard`())) {
                shortcutRow(words)
            }
        } finally {
            back()
        }
    }

    /** Scrolls the system's shortcut list down until a row names `words`, which a row past the window's foot needs. */
    private fun shortcutRow(words: String) {
        repeat(SCROLLS) {
            if (device.hasObject(shortcut(words))) return
            device.findObjects(By.scrollable(true)).maxByOrNull { it.visibleBounds.height() }?.scroll(Direction.DOWN, 0.8f)
            CardNodes.awaitSettled()
        }
        requireVisible(shortcut(words), "the shortcut list's row $words")
    }

    /** A row of the system's shortcut list, which speaks its command's words and then its keys, as "Home, Press key Ctrl plus 1". */
    private fun shortcut(words: String) = By.desc(Pattern.compile(Pattern.quote(words) + ", .*"))

    /** A key pressed with these modifiers, through the system's input path to the focused window. */
    private fun chord(code: Int, meta: Int = 0) {
        device.pressKeyCode(code, meta)
        CardNodes.awaitSettled()
    }

    /** Waits for the app's own window to hold the focus again after a tap or a sheet, so the next key reaches it. */
    private fun settleFocus() {
        until("the app's window holds the focus") { if (instrumentation.run { var held = false; runOnMainSync { held = resumed()?.hasWindowFocus() == true }; held }) true else null }
    }

    private fun keyboardShown(): Boolean {
        var shown = false
        instrumentation.runOnMainSync {
            val insets = resumed()?.window?.decorView?.rootWindowInsets ?: return@runOnMainSync
            shown = WindowInsetsCompat.toWindowInsetsCompat(insets).isVisible(WindowInsetsCompat.Type.ime())
        }
        return shown
    }

    private fun resumed(): Activity? = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()

    /** Reads `read` until it answers, or fails with `why` and the screen's tree. */
    private fun <T : Any> until(why: String, read: () -> T?): T {
        return eventually(why, SETTLE_MS, read)
    }

    private companion object {
        const val SETTLE_MS = 20_000L
        const val SCROLLS = 10
        const val CTRL = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        const val SHIFT = KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        const val ALT = KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        const val DRAFT = "kept as the keyboard goes down"
    }
}
