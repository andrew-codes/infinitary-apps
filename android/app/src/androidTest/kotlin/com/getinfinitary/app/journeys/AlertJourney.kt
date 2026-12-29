package com.getinfinitary.app.journeys

import android.Manifest
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.test.uiautomator.By
import com.getinfinitary.app.CardAlerts
import org.junit.Assert.assertTrue

/** What the parts that read a card's alert share: the notification question and the alerts showing on the Cards channel. */
abstract class AlertJourney : CardLayoutJourney() {
    protected val context get() = instrumentation.targetContext

    /**
     * Says Allow to the question Android 13 and later asks once the person says Turn on, again while the question stays
     * up without the app holding the permission. The question's window can show before the system routes touches to
     * it, and the system then drops a tap ("Not sending touch gesture to ... GrantPermissionsActivity because it has
     * config NO_INPUT_CHANNEL") and leaves the question up. The permission is read before each tap, since the system
     * grants it before the question's window goes, so a tap that landed is never followed by one on Home underneath.
     */
    protected fun allowNotifications() {
        var allow = waitFor(By.res(ALLOW), WAIT_MS)
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (allow != null && !notificationsAllowed() && SystemClock.uptimeMillis() < deadline) {
            allow.tapWhenStill()
            waitForGone(By.res(ALLOW), RETAP_MS)
            allow = device.findObject(By.res(ALLOW))
        }
        assertTrue("Allow on Android's notification question never granted the app the permission\n${dump()}", notificationsAllowed())
    }

    /** What the app's own ask reads: Android before 13 has no notification permission to grant. */
    protected fun notificationsAllowed(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /**
     * The card ids of the alerts showing on the Cards channel, from the extra the app puts on each; the alert's own title
     * is the push's ask line, such as Decision, not the card's title.
     */
    protected fun posted(): List<String> = context.getSystemService(NotificationManager::class.java).activeNotifications
        .filter { it.notification.channelId == CardAlerts.CHANNEL }
        .mapNotNull { it.notification.extras.getString(CardAlerts.CARD) }

    protected companion object {
        const val ALLOW = "com.android.permissioncontroller:id/permission_allow_button"
        /** How long a tap on Allow has to close the question before the journey taps again. */
        const val RETAP_MS = 2_000L
    }
}
