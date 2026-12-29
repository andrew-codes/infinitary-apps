package com.getinfinitary.app.journeys

import android.net.Uri
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.app.PhoneApp
import com.getinfinitary.app.PhoneHome
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneTailscaleStandIn
import com.getinfinitary.kit.PhoneTailscaleState
import com.getinfinitary.kit.StandInSocks5
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.first
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `tailscale` part (scripts/android-test-plan.ts), what the iPhone's `testTailscaleInApp` checks of Tailscale in this
 * app (docs/android.md, "Tailscale in this app"), with a stand-in device in place of the Go library: the journey runs in
 * the app's own process, so it builds the app's `PhoneHome` on `PhoneTailscaleStandIn`, whose proxy is a real
 * authenticated SOCKS5 port (`StandInSocks5`) that carries the computer's Tailscale address, `100.64.0.99`, to the test
 * home. The stand-in runs signed in at `100.64.0.42`, as the iPhone's `INFINITARY_TEST_TAILSCALE=running` does.
 *
 * Data: the test home, its links rewritten to name an address that refuses (`127.0.0.1:1`) and its Tailscale address.
 * Completion: a join no route answers while Tailscale in this app is off offers to turn it on, from the keyboard too,
 * and then joins through the device and reads Live over Tailscale, with the computer's own device list saying the phone
 * runs Tailscale in this app; Your computer shows the device's address when on and the free account's link when off;
 * a link that also answers directly joins and connects directly with nothing kept through the device; and an expired key
 * offers Sign in again.
 */
@RunWith(AndroidJUnit4::class)
class TailscaleJourney : Journey() {
    private val socks = StandInSocks5(PASSWORD) { asked -> if (asked.startsWith("$TAILNET_ADDRESS:")) asked.substringAfterLast(':').toInt() else null }
    private val tailscale = PhoneTailscaleStandIn(proxy = socks.proxy)
    private lateinit var phone: PhoneHome

    /** Set once the link joined answers directly, so the device's turn waits for that answer. */
    @Volatile private var answersDirectly = false

    @After fun closeTheProxy() = socks.close()

    @Test fun testTailscaleInApp() {
        useStandIn()
        launchFresh()

        // A join no route answers, with Tailscale in this app off as it starts, offers to turn it on.
        submitLink(tailscaleOnly(linkFrom("link")))
        requireVisible(By.res("join-turn-on-tailscale"), "A join no route answered offers Turn on Tailscale in this app", REACH_MS)
        picture("tailscale-join-offer")
        // Tab reaches the offer and Enter presses it; the unspent link then joins through the device.
        press(By.res("join-turn-on-tailscale"))
        requireVisible(By.res("settings-button"), "Home shows once the link joins through the device", REACH_MS)
        assertTrue("The connection went through the device's SOCKS5 port", socks.forwarded > 0)
        tap(By.res("settings-button"))
        says("settings-computer", "Test Mac mini", "Settings names the computer", REACH_MS)
        says("settings-computer", "Live over Tailscale", "Settings says the computer is in reach over Tailscale", REACH_MS)
        phoneOnTailscaleInApp()

        // The computer's page: the device's own address while on, and the free account's link while off. Tailscale in this
        // app ends the page, below the fold on a small phone, so each control is paged into view before it is read.
        tapSettingsRow("settings-computer")
        settingsReveal(By.res("tailscale-toggle"), "Tailscale in this app on the computer's page")
        says("tailscale-state", "100.64.0.42", "Tailscale in this app names the signed-in device's address")
        picture("tailscale-settings-on")
        tap(By.res("tailscale-toggle"))
        settingsReveal(By.res("tailscale-signup"), "Off, it offers a free Tailscale account")
        says("tailscale-state", "Join your Tailscale network inside Infinitary", "Off, it says what it does")
        picture("tailscale-settings-off")
        tap(By.res("tailscale-toggle"))
        says("tailscale-state", "100.64.0.42", "On again, it names the device's address")

        // A link that answers directly as well joins and connects directly, before the device's turn, with nothing through it.
        val through = socks.forwarded
        settingsReveal(By.res("add-computer"), "Add another computer under the computer's row")
        tap(By.res("add-computer"))
        answersDirectly = true
        submitLink(directAndTailscale(linkFrom("link")))
        reach()
        tap(By.res("settings-button"))
        says("settings-computer", "Live", "Settings says the computer is in reach", REACH_MS)
        requireAbsent(By.textContains("Live over Tailscale"), "A direct answer wins before the device's turn")
        nothingKeptThroughTheDevice(since = through)

        // An expired key asks for a new sign-in.
        tailscale.current = PhoneTailscaleState.KeyExpired(null)
        tapSettingsRow("settings-computer")
        settingsReveal(By.res("tailscale-toggle"), "Tailscale in this app on the computer's page")
        tap(By.res("tailscale-toggle"))
        tap(By.res("tailscale-toggle"))
        settingsReveal(By.res("tailscale-sign-in-again"), "An expired key offers Sign in again")
        picture("tailscale-settings-expired")
    }

    /** The app's home, built on the stand-in device before the app's window opens, as `CardsDraftsJourney` starts again. */
    private fun useStandIn() {
        instrumentation.runOnMainSync {
            val app = instrumentation.targetContext.applicationContext as PhoneApp
            phone = PhoneHome(app, MainScope(), app.packageManager.getPackageInfo(app.packageName, 0).versionName, tailscaleBackend = tailscale, tailscaleTurn = ::directAnswer)
            PhoneApp::class.java.getDeclaredField("home").apply { isAccessible = true }.set(app, phone)
        }
    }

    /**
     * Holds the device's turn on the direct link until its direct answer arrives. An emulator drawing Home brings that
     * answer up to 1.8 s after the round began, past the app's lead, and the app then rightly dials the device beside it.
     * A device dialed without its turn, or still dialed once the direct answer won, is counted as before.
     */
    private suspend fun directAnswer() {
        if (!answersDirectly) return
        val joined = phone.screen.first { it is PhoneHome.Screen.Joined } as PhoneHome.Screen.Joined
        joined.session.reach.first { it == PhoneReach.InReach }
    }

    /** Tab moves through the first screen's controls until `target` holds the focus, then Enter presses it. */
    private fun press(target: androidx.test.uiautomator.BySelector) {
        repeat(MOST_TABS) {
            if (waitFor(target)?.isFocused == true) {
                device.pressKeyCode(KeyEvent.KEYCODE_ENTER)
                return
            }
            device.pressKeyCode(KeyEvent.KEYCODE_TAB)
            CardNodes.awaitSettled()
        }
        fail("Tab never reached $target\n${dump()}")
    }

    /**
     * Every connection through the device since the first `since` is closed. The device's turn comes
     * `PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS` after the direct dial, and a direct dial that takes longer, as one to
     * the test home can on a loaded hosted emulator, also dials through the device, whose connection the phone closes
     * once the direct one wins. `PhoneTailscaleTest` holds under virtual time that a direct answer within the lead leaves
     * the device unasked.
     */
    private fun nothingKeptThroughTheDevice(since: Int) {
        CardNodes.waitUntil(WAIT_MS) { socks.heldAfter(since).isEmpty() }
        assertEquals("Nothing stays connected through the device", emptyList<String>(), socks.heldAfter(since))
    }

    /** The computer's own device list says this phone runs Tailscale in this app (`phone-tailscale`). */
    private fun phoneOnTailscaleInApp() {
        var devices = ""
        if (CardNodes.waitUntil(REACH_MS, 250) {
            val list = state().getJSONArray("devices")
            devices = list.toString()
            val on = (0 until list.length()).map { list.getJSONObject(it) }.any { device ->
                device.optString("system") == "android" && device.optJSONObject("phoneTailscale")?.optBoolean("inApp") == true
            }
            on
        }) return
        fail("The computer's device list never said this phone runs Tailscale in this app: $devices")
    }

    /** Waits until a node tagged `tag`, or one under it, holds `words`. */
    private fun says(tag: String, words: String, why: String, timeout: Long = WAIT_MS) {
        if (CardNodes.waitUntil(timeout) {
            val nodes = runCatching { device.findObjects(By.res(tag)) }.getOrDefault(emptyList())
            nodes.any { node -> runCatching { words(node).any { it.contains(words) } }.getOrDefault(false) }
        }) return
        fail("$why\n${dump()}")
    }

    private fun words(node: UiObject2): List<String> = listOfNotNull(node.text, node.contentDescription) + node.children.flatMap(::words)

    /** The test home's link with an address that refuses for its own, and the computer's Tailscale address beside it. */
    private fun tailscaleOnly(link: String): String = rewrite(link) { port -> "127.0.0.1:1" to "$TAILNET_ADDRESS:$port" }

    /** The test home's link as it is, and the computer's Tailscale address beside it. */
    private fun directAndTailscale(link: String): String = rewrite(link) { port -> null to "$TAILNET_ADDRESS:$port" }

    private fun rewrite(link: String, change: (String) -> Pair<String?, String>): String {
        val uri = Uri.parse(link)
        val at = requireNotNull(uri.getQueryParameter("at"))
        val (direct, also) = change(at.substringAfterLast(':'))
        val out = uri.buildUpon().clearQuery()
        for (name in uri.queryParameterNames) {
            when (name) {
                "at" -> out.appendQueryParameter("at", direct ?: at)
                "also" -> {}
                else -> out.appendQueryParameter(name, uri.getQueryParameter(name))
            }
        }
        return out.appendQueryParameter("also", also).build().toString()
    }

    private companion object {
        const val PASSWORD = "journey-socks-password"
        const val TAILNET_ADDRESS = "100.64.0.99"
        const val MOST_TABS = 12
    }
}
