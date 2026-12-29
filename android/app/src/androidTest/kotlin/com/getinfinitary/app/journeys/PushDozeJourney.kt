package com.getinfinitary.app.journeys

import android.app.Notification
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.app.CardAlertStore
import com.getinfinitary.app.CardAlerts
import com.getinfinitary.app.RawFcm
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.net.URL

/**
 * The `push-doze` part (scripts/android-test-plan.ts), the Phase 2 gate (docs/android.md, "The Phase 2 gate"). Intent:
 * a card's alert reaches a phone held idle in Doze within 30 seconds, the relay carries only sealed text and the format
 * number, and once the card is seen its alert goes.
 *
 * Data: no stand-in. The test home sends through Infinitary's live relay (`INFINITARY_LIVE_PUSH_RELAY`, set by
 * `scripts/android-journeys.ts`), the relay through Firebase Cloud Messaging, and the emulator's Google Play services
 * hand the app an FCM token. The debug build keeps the raw data FCM delivered (`RawFcm`).
 * Completion: the home keeps the phone's registration; with the battery unplugged and deep idle forced, a new card
 * posts an alert holding its title within 30 seconds; every raw message holds only `sealed` or `grant` and `v` set to
 * 1, with none of the card's words; the home seeing the card removes its alert; the emulator is restored.
 */
@RunWith(AndroidJUnit4::class)
class PushDozeJourney : AlertJourney() {
    private val controlPort get() = URL(control).port

    @Before fun live() {
        CardAlerts.isolated = false
        CardAlerts.standIn = null
        RawFcm.file(context).delete()
    }

    @After fun restore() {
        shell("dumpsys deviceidle unforce")
        shell("dumpsys battery reset")
        CardAlerts.isolated = true
    }

    @Test fun alertsReachAnIdlePhone() {
        launchFresh()
        submitLink()
        requireVisible(By.res("push-ask"), "the one ask after joining", REACH_MS)
        tap(By.res("push-turn-on"))
        allowNotifications()

        // Firebase hands the app a token and the relay's grant; the app hands both to the computer.
        val registered = pollFor("the home to keep the phone's registration", GRANT_MS) {
            home("push-registered").getBoolean("registered")
        }
        assertTrue("$registered", registered)
        val kept = requireNotNull(CardAlertStore(context.noBackupFilesDir).read()) { "No record read back" }
        assertTrue("A grant is kept: $kept", kept.grant != null)
        reach()

        // Away, idle and unplugged: Doze defers jobs, alarms and ordinary network, but a high-priority FCM message gets through.
        device.pressHome()
        waitForStop()
        shell("dumpsys battery unplug")
        shell("dumpsys deviceidle force-idle")
        val idle = shell("dumpsys deviceidle get deep").trim()
        assertEquals("The emulator is not in deep idle: $idle", "IDLE", idle)

        val title = sendCard()
        val sent = SystemClock.uptimeMillis()
        val first = pollFor("an alert holding \"$title\" within 30 seconds", ALERT_MS) { alerts().any { title in it.second } }
        assertTrue("No alert for \"$title\" in ${ALERT_MS / 1000} s of idle: ${alerts()}", first)
        println("The alert arrived ${SystemClock.uptimeMillis() - sent} ms after the card was sent")
        val id = alerts().first { title in it.second }.first
        picture("push-doze-alert")

        // The relay and FCM carried only sealed text, the format number and nothing of the card.
        val raw = rawMessages()
        assertTrue("FCM delivered no raw message", raw.isNotEmpty())
        for (message in raw) {
            val data = message.getJSONObject("data")
            val keys = data.keys().asSequence().toSet()
            assertTrue("A raw message holds more than the sealed text and the number: $keys", keys == setOf("sealed", "v") || keys == setOf("grant", "v"))
            assertEquals("The format number: $message", "1", data.getString("v"))
            for (word in listOf(title, "new card for the phone")) {
                assertTrue("The raw data holds the card's words \"$word\": $message", !message.toString().contains(word))
            }
        }

        // The home seeing the card withdraws its alert: the relay sends the withdrawal at normal priority, which Doze
        // may hold until a maintenance window, so the journey steps one while it waits.
        home("shared-seen-mark", body = JSONObject().put("title", title).toString())
        val gone = pollFor("the alert for $id to go", WITHDRAW_MS) {
            if (alerts().none { it.first == id }) true else {
                shell("dumpsys deviceidle step deep")
                false
            }
        }
        assertTrue("The alert stays after the card is seen: ${alerts()}", gone)
    }

    /** A new card on the computer. The app's own socket can be refused while idle, so the shell user asks when it is. */
    private fun sendCard(): String {
        runCatching { return home("homes-card").getString("title") }
        val answer = shell("sh /data/local/tmp/doze-post.sh $controlPort homes-card")
        val body = answer.substringAfter("\r\n\r\n", "")
        if (body.isEmpty()) fail("The shell could not reach the test home either: $answer")
        return JSONObject(body).getString("title")
    }

    /** The alerts showing on the Cards channel: each one's card id and its title and text. */
    private fun alerts(): List<Pair<String, String>> = context.getSystemService(android.app.NotificationManager::class.java).activeNotifications
        .filter { it.notification.channelId == CardAlerts.CHANNEL }
        .mapNotNull { shown ->
            val extras = shown.notification.extras
            extras.getString(CardAlerts.CARD)?.let { it to "${extras.getCharSequence(Notification.EXTRA_TITLE)} ${extras.getCharSequence(Notification.EXTRA_TEXT)}" }
        }

    private fun rawMessages(): List<JSONObject> = RawFcm.file(context).takeIf { it.exists() }?.readLines().orEmpty()
        .filter { it.isNotBlank() }.map(::JSONObject)

    private fun shell(command: String): String = device.executeShellCommand(command)

    private fun pollFor(what: String, timeout: Long, done: () -> Boolean): Boolean {
        if (CardNodes.waitUntil(timeout, 500, tolerateRedraw = true, test = done)) return true
        println("Gave up waiting for $what")
        return false
    }

    private companion object {
        /** The gate's budget between the card being sent and its alert showing. */
        const val ALERT_MS = 30_000L
        /** Firebase's token and the relay's grant take a moment on a fresh emulator. */
        const val GRANT_MS = 120_000L
        /** The computer sends a withdrawal within a minute of the card being seen. */
        const val WITHDRAW_MS = 70_000L
    }
}
