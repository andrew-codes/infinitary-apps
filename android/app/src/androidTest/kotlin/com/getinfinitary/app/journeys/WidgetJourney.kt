package com.getinfinitary.app.journeys

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.app.InfinitaryWidgetReceiver
import com.getinfinitary.app.JoinedStore
import com.getinfinitary.app.MainActivity
import com.getinfinitary.app.PhoneGlanceStore
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceLink
import com.getinfinitary.kit.PhoneMessages
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.regex.Pattern

/**
 * The `widget` part (scripts/android-test-plan.ts), the home screen widget of docs/android.md, "The home screen widget":
 * the widget placed on the emulator's own launcher draws the computer shown from the app's sealed record, follows a new
 * card without waiting for its half-hourly refresh, opens the card a tap names, and says to join once the phone shows no
 * computer. The sample writes nothing.
 *
 * Android places a pinned widget at its default size, two cells by two, which draws the small layout: the first waiting
 * card in Home's order and the totals. The task row and the message box live on the medium and large sizes, which a person reaches by
 * resizing; the journey opens their links (`PhoneGlanceLink`), the same explicit intent each tap sends.
 *
 * Data: the test home's reading note, a card `homes-card` adds and a task `task-list-seed` adds, which the journey starts
 * from its row: the stand-in model holds its crewmate's turn open, so it counts as working now. Completion: each
 * check below reads what the launcher draws or what the app keeps in its no-backup folder.
 */
@RunWith(AndroidJUnit4::class)
class WidgetJourney : CardLayoutJourney() {
    private val context get() = instrumentation.targetContext
    private val widgets get() = AppWidgetManager.getInstance(context)
    private val provider get() = ComponentName(context, InfinitaryWidgetReceiver::class.java)
    private val store get() = PhoneGlanceStore(context.noBackupFilesDir)

    @Test fun placeReadAndOpen() {
        // Android's own record of the provider: home screen only, kept off the lock screen, a half-hourly refresh at most.
        val info = widgets.installedProviders.firstOrNull { it.provider == provider }
        assertNotNull("Android lists the Infinitary widget", info)
        assertEquals("The widget refreshes on its own at most every 30 minutes", 30 * 60_000, info!!.updatePeriodMillis)
        assertTrue("The widget is offered for the home screen", info.widgetCategory and AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN != 0)
        assertEquals("The widget is never offered for the lock screen", 0, info.widgetCategory and AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD)
        if (Build.VERSION.SDK_INT >= 36) {
            assertTrue("Android 16 is told to keep the widget off the lock screen", info.widgetCategory and NOT_KEYGUARD != 0)
        }

        // Before any join, and with the sample open, the widget says to join and the app keeps no record.
        launchFresh()
        placeWidget()
        device.pressHome()
        onHome(By.text(PhoneMessages.`phoneWidgetJoin`()), "the widget's join line before any join")
        picture("widget-join")
        launch()
        tap(By.res("open-sample"))
        assertTrue("The sample's Home shows", waitFor(By.res("leave-sample"), REACH_MS) != null)
        device.pressHome()
        onHome(By.text(PhoneMessages.`phoneWidgetJoin`()), "the widget's join line with the sample open")
        // A phone that shows no computer keeps a record naming none, which the sample leaves as it is.
        val beforeJoin = store.read(PhoneGlance.Slot.App)
        assertTrue("The sample writes no computer or card: $beforeJoin", beforeJoin == null || (beforeJoin.computer == null && beforeJoin.cards.isEmpty()))
        assertNull("The sample writes no pushed record", store.read(PhoneGlance.Slot.Push))
        launch()
        tap(By.res("leave-sample"))
        requireVisible(By.res("join-paste"), "the first screen after leaving the sample")

        // Joined: the widget draws the first waiting card in Home's order and the totals from the sealed record.
        home("task-list-seed", body = JSONObject().put("prefix", "widget").put("backlog", 1).put("startable", true).toString())
        join()
        // Started from its row, as a person starts it, so its crewmate's turn runs on the computer and it works now.
        tab("tasks")
        requireVisible(By.res("group-backlog"), "the Backlog header", REACH_MS)
        if (waitFor(By.res("task-$WORKING_ID"), 3_000) == null) tap(By.res("group-backlog"))
        tap(By.res("row-start-$WORKING_ID"))
        tab("home")
        val pin = JoinedStore(context.noBackupFilesDir).read().shown!!.pin
        val first = recordWhere("names the joined computer, its working task and a waiting card") { glance ->
            glance.computer?.pin == pin && glance.tasks.any { it.id == WORKING_ID } && glance.cards.isNotEmpty()
        }
        assertEquals("The record names the computer shown", "Test Mac mini", first.computer!!.name)
        assertTrue("The record counts the working task", first.working >= 1)
        val front = first.cards.first()
        val sealedBytes = sealed(PhoneGlance.Slot.App)
        assertTrue("The record is in the no-backup folder", sealedBytes.parentFile == context.noBackupFilesDir)
        assertFalse("The record holds no card title in plain bytes", contains(sealedBytes.readBytes(), front.title.toByteArray()))
        assertFalse("The record holds no task title in plain bytes", contains(sealedBytes.readBytes(), WORKING_TITLE.toByteArray()))

        device.pressHome()
        val drawn = onHome(By.text(front.title), "the first waiting card on the widget")
        onHome(By.text(count(first.waiting)), "the waiting total ${first.waiting} on the widget")
        picture("widget-placed")

        // A tap on the card opens the app on Home with that card on the stage.
        drawn.tapWhenStill()
        assertTrue("The widget's card opened on the stage\n${dump()}", restsOn(front.title, REACH_MS))
        picture("widget-opened-card")

        // A new card while the app shows reaches the widget at once, with no wait for the refresh.
        val added = home("homes-card").getString("title")
        val second = recordWhere("holds the card added") { glance -> glance.cards.any { it.title == added } }
        // The card is the first mate's, with no task, so it adds to the cards Home holds open while the headline, the
        // total of tasks waiting on you, stays as it was.
        assertEquals("The record counts the card added among the open cards", first.open + 1, second.open)
        assertEquals("The total of tasks waiting on you holds", first.waiting, second.waiting)
        // The waiting total reads the same before and after, so the added card's title is the drawn proof that the widget
        // redrew. Home orders cards by priority, then task rank, then oldest first; the added card is first because it is
        // the one open card with a button, which ranks it over the notes.
        assertEquals("The record lists the card added first, as the one open card with a button", added, second.cards.first().title)
        device.pressHome()
        onHome(By.text(count(second.waiting)), "the waiting total ${second.waiting} after the card was added")
        onHome(By.text(added), "the card added on the widget")
        picture("widget-follows")

        // A link opens only on the computer it names: one naming a computer the phone does not keep leaves the stage
        // as it was, and the same card on the kept computer comes forward.
        bringBack()
        val other = second.cards.first { it.title != front.title }
        showCard(front.title)
        opens(PhoneGlanceLink.Card(other.id, UNKNOWN_PIN))
        CardNodes.staysTrue(SETTLE_MS, "An unknown computer opened a different card") {
            shownTitles().none { it == other.title }
        }
        assertTrue("A card link naming an unknown computer opened nothing\n${dump()}", restsOn(front.title))
        opens(PhoneGlanceLink.Card(other.id, pin))
        assertTrue("The card link opened its card\n${dump()}", restsOn(other.title, REACH_MS))

        // The working task's row opens its record in Tasks; the message box opens Home ready to type.
        opens(PhoneGlanceLink.Task(WORKING_ID, pin))
        requireVisible(By.res("task-record-title").text(WORKING_TITLE), "the working task's record", REACH_MS)
        opens(PhoneGlanceLink.Message)
        requireVisible(By.res("message-input").focused(true), "the message box ready to type", REACH_MS)
        assertTrue("No keyboard came for the message box\n${dump()}", CardNodes.waitUntil(WAIT_MS) { CardNodes.keyboard(instrumentation) != null })
        // Back sent before the keyboard is up reaches Home, which leaves the app for the launcher, so the keyboard-down
        // button, drawn only while the box holds the keyboard, puts it down.
        tap(By.res("hide-keyboard"))
        assertTrue("The keyboard stayed up after its keyboard-down button\n${dump()}", CardNodes.waitUntil(WAIT_MS) { CardNodes.keyboard(instrumentation) == null })

        // Leaving the computer empties the record, and the widget says to join again.
        tap(By.res("settings-button"))
        tapSettingsRow("settings-computer")
        tap(By.res("computer-leave"))
        tap(By.res("computer-leave-confirm"))
        requireVisible(By.res("join-paste"), "Leaving returns to the join screen", REACH_MS)
        val left = recordWhere("names no computer after Leave") { it.computer == null }
        assertTrue("The record after Leave holds no card", left.cards.isEmpty() && left.tasks.isEmpty())
        assertNull("Leave empties the pushed record", store.read(PhoneGlance.Slot.Push))
        assertFalse("The record after Leave holds no card title", contains(sealed(PhoneGlance.Slot.App).readBytes(), front.title.toByteArray()))
        device.pressHome()
        onHome(By.text(PhoneMessages.`phoneWidgetJoin`()), "the widget's join line after Leave")
        requireAbsentOnHome(By.text(front.title), "The widget keeps no card of the computer left")
        picture("widget-left")
    }

    /**
     * Asks the launcher to place the widget and says Add on its question, as a person does from the widget picker.
     * Android names the button Add to home screen; older launchers say Add automatically.
     */
    private fun placeWidget() {
        assertTrue("The launcher takes a widget pinned from the app", widgets.isRequestPinAppWidgetSupported)
        assertTrue("Android took the request to place the widget", widgets.requestPinAppWidget(provider, null, null))
        tap(By.text(ADD).clickable(true), REACH_MS)
        CardNodes.waitUntil(WAIT_MS) { widgets.getAppWidgetIds(provider).isNotEmpty() }
        assertNotEquals("The launcher placed one widget", 0, widgets.getAppWidgetIds(provider).size)
    }

    /**
     * What the launcher shows, on the page the widget was placed: a launcher with no room left on its first page puts it
     * on the next, so the journey looks a page further at a time.
     */
    private fun onHome(selector: BySelector, why: String): UiObject2 {
        waitFor(selector, WAIT_MS)?.let { return it }
        repeat(PAGES) {
            device.swipe(device.displayWidth * 9 / 10, device.displayHeight / 2, device.displayWidth / 10, device.displayHeight / 2, 20)
            waitFor(selector, 2_000)?.let { return it }
        }
        fail("The home screen never showed $why\n${dump()}")
        error("unreachable")
    }

    private fun requireAbsentOnHome(selector: BySelector, why: String) {
        if (waitFor(selector, 2_000) != null) fail("$why\n${dump()}")
    }

    /** The app's record once it holds what `what` asks, read with the app's own key as the widget reads it. */
    private fun recordWhere(what: String, holds: (PhoneGlance) -> Boolean): PhoneGlance {
        return CardNodes.readUntil(REACH_MS) { store.read(PhoneGlance.Slot.App)?.takeIf(holds) }
            ?: throw AssertionError("The widget's record never $what: ${store.read(PhoneGlance.Slot.App)}")
    }

    private fun sealed(slot: PhoneGlance.Slot) = File(context.noBackupFilesDir, if (slot == PhoneGlance.Slot.App) "glance-app.sealed" else "glance-push.sealed")

    /** The explicit intent a widget tap sends (`InfinitaryWidget`'s `opens`). */
    private fun opens(link: PhoneGlanceLink) {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(link.url)).setClass(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    private fun count(waiting: Int) = android.icu.text.NumberFormat.getIntegerInstance().format(waiting)

    private fun contains(haystack: ByteArray, needle: ByteArray): Boolean =
        needle.isNotEmpty() && (0..haystack.size - needle.size).any { start -> needle.indices.all { haystack[start + it] == needle[it] } }

    private companion object {
        /**
         * `task-list-seed`'s startable backlog task (tests/helpers/phoneTaskFixtures.ts) for the prefix `widget`. Only a
         * task whose turn runs works now (`PhoneProjectFocus.light`): a seeded running task, or one `task-list-op` marks
         * running, has no turn, rests idle, and the widget, like Home's ember, leaves it out.
         */
        const val WORKING_ID = "task-list-widget-b-0"
        const val WORKING_TITLE = "Backlog task 0 maps the channel markers near the old pier"
        const val UNKNOWN_PIN = "0000000000000000000000000000000000000000000000000000000000000000"
        /** Android 16's `WIDGET_CATEGORY_NOT_KEYGUARD`, read as a number so the journey builds against an older SDK too. */
        const val NOT_KEYGUARD = 8
        const val PAGES = 3
        /** How long a link the app refuses is given to change the stage, were it to. */
        const val SETTLE_MS = 2_000L
        val ADD: Pattern = Pattern.compile("(?i)add( to home screen| automatically)?")
    }
}
