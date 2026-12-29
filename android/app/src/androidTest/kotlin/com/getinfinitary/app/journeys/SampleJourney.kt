package com.getinfinitary.app.journeys

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getinfinitary.app.JoinedStore
import com.getinfinitary.app.MainActivity
import com.getinfinitary.app.PhoneKeys
import com.getinfinitary.kit.PhoneKeptMacs
import com.getinfinitary.kit.PhoneMessages
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore

/**
 * The first screen's sample (docs/android.md, "The sample"; the iPhone's `testSample`): made-up cards, tasks and
 * Activity drawn by the app's own views, with no computer joined. Data: the sample's own English words from the
 * catalog. Completion: the first screen says the app needs Infinitary on a computer and links the downloads page; a
 * hardware keyboard opens the sample; a card's Report sends nothing and says so; a message and a reply get the sample's
 * fixed answer; an answered card leaves and its task is done; a started task's Crewmate tab reads; pinning a task from
 * its row's long press is refused in the sample's words; Settings names the sample; Your computer and the line under the bar each leave to the first screen;
 * and the phone keeps no joined computer and makes no key. The `sample` part of the Android check
 * (scripts/android-test-plan.ts). The emulator starts with the app's data cleared, so nothing is joined.
 */
@RunWith(AndroidJUnit4::class)
class SampleJourney {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    private var viewing: Viewing? = null

    /** Holds the browser a link would open, so the journey reads the address and never visits the site. */
    private class Viewing : Instrumentation.ActivityMonitor() {
        @Volatile var address: String? = null

        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
            if (intent.action != Intent.ACTION_VIEW) return null
            address = intent.dataString
            return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
        }
    }

    @After fun stopViewing() { viewing?.let(instrumentation::removeMonitor) }

    @Test
    fun testSample() {
        // The first screen says the app needs Infinitary on a computer, and links where to get it.
        compose.onNodeWithText("This app works with Infinitary on your computer.").assertExists()
        // Every control is a Tab stop: the link first, which Enter opens, then scan, paste and join by its address, then the
        // sample.
        val viewer = Viewing().also { viewing = it; instrumentation.addMonitor(it) }
        key(KeyEvent.KEYCODE_TAB)
        compose.onNodeWithTag("get-infinitary").assertIsFocused()
        key(KeyEvent.KEYCODE_ENTER)
        waitFor("the downloads link to open the browser") { viewer.address != null }
        // src/shared/sitePages.ts, DOWNLOADS_PAGE.
        assertEquals("https://getinfinitary.com/downloads/", viewer.address)
        repeat(3) { key(KeyEvent.KEYCODE_TAB) }
        compose.onNodeWithTag("join-by-address").assertIsFocused()
        key(KeyEvent.KEYCODE_TAB)
        compose.onNodeWithTag("open-sample").assertIsFocused()
        key(KeyEvent.KEYCODE_ENTER)

        val photo = hasTestTag("card-sample-photo")
        waitFor("the sample's photo card") { exists(photo) }
        compose.onNodeWithText("This is a sample with made-up work.").assertExists()
        compose.onNodeWithTag("leave-sample").assertExists()

        // Report sits in the top bar of a card a model wrote (docs/sharing.md, "A report of a model's words"): Send waits for
        // a reason, and the sample's Send says it sent nothing, then points to /feedback; the head's Done closes the sheet.
        compose.onNode(hasTestTag("card-report") and hasAnyAncestor(photo)).tapWhenStill(compose)
        waitFor("the Report sheet") { exists(hasTestTag("report-sheet")) }
        compose.onNodeWithTag("report-send").assertIsNotEnabled()
        compose.onNodeWithTag("report-reason-offensive").performScrollTo().tapWhenStill(compose)
        compose.onNodeWithTag("report-send").performScrollTo().assertIsEnabled().tapWhenStill(compose)
        waitFor("the sample's line under Send") {
            exists(hasTestTag("report-line") and hasText("This is the sample, so nothing was sent."))
        }
        compose.onNodeWithTag("report-more").assertExists()
        compose.onNodeWithTag("report-send").assertDoesNotExist()
        compose.onNodeWithTag("viewer-done").tapWhenStill(compose)
        waitFor("the Report sheet to close") { !exists(hasTestTag("report-sheet")) }

        // A message to the first mate gets the sample's one fixed reply, and stays on this phone.
        compose.onNodeWithTag("message-input").performTextInput("When is the plant swap?")
        compose.onNodeWithTag("send-button").tapWhenStill(compose)
        waitFor("the sample's reply to the message") {
            exists(hasTestTag("last-turn-reply") and hasText("This is a sample, so your message stayed on this phone.", substring = true))
        }

        // A reply under a card joins its thread with the same fixed answer, and the card turns over to that thread on its back.
        // With the soft keyboard up this small phone leaves the card a strip of its face, and Send can sit just under the
        // strip, where a press reaches nothing and nothing is sent. The keyboard can come up over a second after typing,
        // and the card shrinks as it slides in, so once the keyboard is up and the card holds still, Send is scrolled into
        // the card, as a person scrolls to it, and pressed once it shows and holds still.
        compose.onNode(hasTestTag("card-reply") and hasAnyAncestor(photo)).performTextInput("Which is brighter?")
        val send = hasTestTag("card-send") and hasAnyAncestor(photo)
        keyboardUp()
        CardNodes.awaitSettled(compose)
        compose.onNode(send).performScrollTo()
        compose.onNode(send).tapWhenStill(compose)
        val back = hasTestTag("card-back")
        waitFor("the reply in the photo card's thread") {
            exists(hasAnyAncestor(back) and hasText("This is a sample, so your message stayed on this phone.", substring = true))
        }

        // Answering a card takes it off the stack, and its task moves to Done. The back keeps the card's choices at its foot.
        // Sending put the soft keyboard away, and the workspace follows its slide frame by frame (imePadding), so a press
        // while it moves can land beside the choice and answer nothing: the choice is pressed only once it holds still.
        val sunflowers = hasTestTag("card-action-sunflowers") and hasAnyAncestor(back)
        hideKeyboard()
        compose.onNode(sunflowers).tapWhenStill(compose)
        waitFor("the answered card to leave") { !exists(back) && !exists(photo) }
        key(KeyEvent.KEYCODE_2, KeyEvent.META_CTRL_ON)
        waitFor("Tasks with the newsletter task") { exists(hasTestTag("task-sample-3")) }
        assertTrue("The newsletter row names its task", exists(hasAnyAncestor(hasTestTag("task-sample-3")) and hasText("Write the spring newsletter", substring = true)))
        assertFalse("Nothing waits on you once the photo card is answered", exists(hasTestTag("group-waiting")))

        // A move the sample cannot make, such as pinning a task from its row's long press, is refused in its words.
        compose.onNodeWithTag("task-sample-3").holdWhenStill(compose)
        waitFor("the row's moves") { exists(hasTestTag("row-move-pin")) }
        compose.onNodeWithTag("row-move-pin").tapWhenStill(compose)
        waitFor("the sample's refusal") { exists(hasText("The sample can’t do this. Join your own computer to try it.")) }

        // A started task's record reads its Crewmate tab with no fault line.
        compose.onNodeWithTag("task-sample-3").tapWhenStill(compose)
        waitFor("the newsletter task's record") { exists(hasTestTag("record-tab-crewmate")) }
        compose.onNodeWithTag("record-tab-crewmate").tapWhenStill(compose)
        waitFor("the empty transcript") { exists(hasText("No session lines to show yet.")) }
        assertFalse(exists(hasText("This crewmate's session could not be read.")))
        key(KeyEvent.KEYCODE_ESCAPE)

        key(KeyEvent.KEYCODE_3, KeyEvent.META_CTRL_ON)
        waitFor("the sample's Activity") { exists(hasTestTag("activity-text") and hasText("Started writing the spring newsletter")) }

        // Settings' Your computer row names the sample and says it is one, rather than a reach.
        key(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON)
        waitFor("Settings' Your computer row") { exists(hasTestTag("settings-computer")) }
        assertTrue("The row names the sample", exists(hasAnyAncestor(hasTestTag("settings-computer")) and hasText("Sample computer")))
        assertTrue("The row says it is the sample", exists(hasAnyAncestor(hasTestTag("settings-computer")) and hasText("Sample")))
        // The sheet's window takes focus a moment after the sheet composes; a key sent before then reaches the workspace.
        waitFor("the Settings sheet to hold focus") { exists(isFocused() and hasAnyDescendant(hasTestTag("settings-computer"))) }
        // The sample sets up no notifications, so This phone's side has no Notifications row (INF-14041).
        compose.onNodeWithTag("settings-side-phone").tapWhenStill(compose)
        waitFor("This phone's side") { exists(hasTestTag("settings-about")) }
        assertFalse("The sample offers no Notifications", exists(hasTestTag("settings-notifications")))
        compose.onNodeWithTag("settings-side-computer").tapWhenStill(compose)
        waitFor("the First mate side") { exists(hasTestTag("settings-computer")) }
        key(KeyEvent.KEYCODE_ESCAPE)
        waitFor("Settings to close") { !exists(hasTestTag("settings-computer")) }
        // The sheet's window leaves a moment after its content does; a key sent before the workspace's window takes focus
        // back goes to the leaving sheet and is lost.
        waitFor("the workspace's window to hold focus again") { compose.runOnUiThread { compose.activity.hasWindowFocus() } }

        // Your computer shows only the sample; its Leave the sample has focus as it opens, so Enter leaves.
        key(KeyEvent.KEYCODE_I, KeyEvent.META_CTRL_ON)
        waitFor("Your computer") { exists(hasTestTag("home-name")) }
        compose.onNode(hasTestTag("home-name") and hasText("Sample computer")).assertExists()
        // Under the sample, what this phone may do and that the conversation stays there, with no Tailscale (INF-14041).
        compose.onNodeWithTag("this-phone-capability").assertExists()
        compose.onNodeWithText(PhoneMessages.`phoneSettingsConversationStays`(`computer` = PhoneMessages.`phoneSampleComputer`())).assertExists()
        assertFalse("The sample offers no Tailscale", exists(hasTestTag("tailscale-section")))
        assertFalse("The sample's page leaves no computer", exists(hasTestTag("computer-leave")))
        waitFor("Leave the sample to take focus") { exists(hasTestTag("computer-leave-sample") and isFocused()) }
        key(KeyEvent.KEYCODE_ENTER)
        waitFor("the first screen after leaving") { exists(hasTestTag("join-paste")) }

        // After a tap the phone is in touch mode, which Ctrl+I keeps, so no button takes focus as Your computer opens:
        // Enter still leaves, through the sheet, and a sample opened again starts over. A tap the test injects does not
        // reach Android's touch mode, so the journey sets it.
        compose.onNodeWithTag("open-sample").tapWhenStill(compose)
        waitFor("the photo card back in a new sample") { exists(photo) }
        instrumentation.setInTouchMode(true)
        key(KeyEvent.KEYCODE_I, KeyEvent.META_CTRL_ON)
        // The sheet itself holds focus, not Leave the sample, which a button cannot take in touch mode.
        waitFor("the Your computer sheet to hold focus") { exists(isFocused() and hasAnyDescendant(hasTestTag("computer-leave-sample"))) }
        key(KeyEvent.KEYCODE_ENTER)
        waitFor("the first screen after leaving by Enter") { exists(hasTestTag("join-paste")) }

        // The line under the bar leaves too.
        compose.onNodeWithTag("open-sample").tapWhenStill(compose)
        waitFor("the photo card back again") { exists(photo) }
        compose.onNodeWithTag("leave-sample").tapWhenStill(compose)
        waitFor("the first screen after leaving") { exists(hasTestTag("join-paste")) }

        // The sample kept no computer and made no key: a relaunch shows the first screen.
        val context = instrumentation.targetContext
        assertEquals("No joined computer is kept", PhoneKeptMacs(), JoinedStore(context.noBackupFilesDir).read())
        assertFalse("No joined computers file is written", File(context.noBackupFilesDir, "kept.json").exists())
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertFalse("No phone key is made", keys.containsAlias(PhoneKeys.ALIAS))
    }

    private fun isFocused() = SemanticsMatcher.expectValue(androidx.compose.ui.semantics.SemanticsProperties.Focused, true)

    private fun exists(matcher: SemanticsMatcher): Boolean =
        compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(what: String, condition: () -> Boolean) {
        try {
            compose.waitUntil(WAIT_MS, condition)
        } catch (error: ComposeTimeoutException) {
            throw AssertionError("Waited for $what", error)
        }
    }

    /** Puts the soft keyboard away and waits until the window no longer makes room for it. */
    private fun hideKeyboard() {
        val window = compose.activity.window
        compose.runOnUiThread { WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.ime()) }
        waitFor("the keyboard to close") {
            compose.runOnUiThread { ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) != true }
        }
    }

    /**
     * Waits until the window makes room for the soft keyboard, before checking its target inset.
     */
    private fun keyboardUp() {
        val window = compose.activity.window
        waitFor("the keyboard to come up") {
            compose.runOnUiThread { ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) == true }
        }
    }

    /** One key pressed on a hardware keyboard, through the system's input path to the focused window. */
    private fun key(code: Int, meta: Int = 0) {
        val now = SystemClock.uptimeMillis()
        instrumentation.sendKeySync(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        instrumentation.sendKeySync(KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, meta))
        CardNodes.awaitSettled(compose)
    }

    private companion object {
        const val WAIT_MS = 15_000L
    }
}
