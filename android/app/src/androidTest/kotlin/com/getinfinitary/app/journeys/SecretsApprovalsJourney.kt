package com.getinfinitary.app.journeys

import android.os.Build
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `secrets-approvals` part (scripts/android-test-plan.ts), what the iPhone's `testSecretsApprovals` checks in its
 * rest part: this phone offers its own approval key from Settings, the computer's card shows the same code and only a
 * confirmation there enrolls it; one Only this time here, confirmed with the screen lock, runs exactly the use waiting on
 * the computer, and Not now needs no key. Before it is set up, the phone keeps every choice the computer's card carries
 * and says where each allow is made. A shared card's one Allow signs every ticked row, Allow for this task covers the
 * task's later runs, and a bring that hands a kept key to its program and a give of a kept secret to a connection each run
 * on this phone's signed Allow.
 *
 * Data: the real Secrets controller over disposable custody and an invented calendar token; the computer's own
 * confirmation and the calendar are the test home's stand-ins, and the emulator's screen lock PIN stands in for a
 * person's. Completion: the computer's Secrets history reads each use's end, approved by this phone's device.
 */
@RunWith(AndroidJUnit4::class)
class SecretsApprovalsJourney : SecretsJourney() {
    @Test fun secretsApprovals() {
        setScreenLock()
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        home("empty-cards")
        val ready = home("secrets-ready")
        assertEquals("available", ready.getString("availability"))
        val confirmWords = ready.getString("confirm")
        val turnOn = "To allow here, turn on Approves secret uses in Settings. You can also allow on Test Mac mini."
        val onComputer = "Do this on Test Mac mini."

        // A phone not set up keeps every choice the computer's card carries. Only this time says where to set up and the
        // computer's short allowance says to do it on the computer; neither sends anything, and Not now still refuses.
        val unset = home("secrets-request")
        val unsetTitle = unset.getString("title")
        showDrawnCard(unsetTitle)
        val allowHere = passed("allow-once")
        val allowOnComputer = passed("allow-short")
        reveal("approval-deny", "Not now")
        assertEquals("Only this time", wordsOf(allowHere, "Only this time"))
        assertEquals("Allow for 10 minutes", wordsOf(allowOnComputer, "Allow for 10 minutes"))
        assertFalse("Only this time here needs this phone's key first", exists(By.res("approval-allow")))
        waitUntilEnabled(allowHere, "Only this time")
        picture("secrets-use-not-set-up")
        press(allowHere, "Only this time")
        seeText(turnOn)
        press(allowOnComputer, "Allow for 10 minutes")
        seeText(onComputer)
        picture("secrets-use-not-set-up-pressed")
        assertEquals("Neither press decides the use", "waiting", use(unset)?.optString("state"))
        press("approval-deny", "Not now")
        cardGone(unsetTitle)

        // A bring whose program needs a kept key says, before this phone is set up, where to turn approvals on; its Bring
        // runs nothing and asks nothing of the computer, and Don't bring still ends it here.
        val unsetKey = home("secrets-bring-key")
        val keyTitle = unsetKey.getString("title")
        showDrawnCard(keyTitle)
        assertEquals(turnOn, wordsOf("secret-bring-approval-note"))
        val unsetAsked = secretsState().getInt("confirmed")
        picture("secret-bring-key-not-set-up")
        press("card-action-${unsetKey.getString("go")}", "Bring into Secrets")
        sayingTwice(turnOn)
        picture("secret-bring-key-not-set-up-pressed")
        val unsetRan = home("secrets-bring-state", method = "GET")
        assertEquals("A Bring this phone cannot approve runs nothing", 0, unsetRan.getInt("vaultRuns"))
        assertEquals("$unsetRan", "waiting", unsetRan.list("keys").first().getString("state"))
        assertEquals("The press asks nothing of the computer", unsetAsked, secretsState().getInt("confirmed"))
        press("card-action-${unsetKey.getString("dontBring")}", "Don't bring")
        cardGone(keyTitle)

        // While the computer cannot confirm the person, the line under a use and under a key bring, and a press of Only
        // this time or Bring, name the device set up to approve there and never send the person to that computer.
        home("secrets-cannot-confirm")
        val onDevices = "Test Mac mini cannot confirm it is you, so allow this once on Planning iPad."
        val headless = home("secrets-request")
        val headlessTitle = headless.getString("title")
        showDrawnCard(headlessTitle)
        assertEquals(onDevices, wordsOf("approval-note"))
        waitUntilEnabled(allowHere, "Only this time")
        picture("secrets-use-cannot-confirm")
        press(allowHere, "Only this time")
        sayingTwice(onDevices)
        press("approval-deny", "Not now")
        cardGone(headlessTitle)
        val headlessKey = home("secrets-bring-key")
        showDrawnCard(keyTitle)
        assertEquals(onDevices, wordsOf("secret-bring-approval-note"))
        press("card-action-${headlessKey.getString("go")}", "Bring into Secrets")
        sayingTwice(onDevices)
        picture("secret-bring-key-cannot-confirm-pressed")
        press("card-action-${headlessKey.getString("dontBring")}", "Don't bring")
        cardGone(keyTitle)
        assertEquals("Only this phone approves in the rest of the part", 0, home("secrets-can-confirm").getInt("devices"))

        // Settings offers this phone's key when its Approves secret uses switch is turned on; the computer raises its
        // card with the code this phone shows.
        openApprovals()
        val setUp = requireVisible(By.res("approval-switch"), "Approves secret uses")
        assertFalse("The switch starts off", setUp.isChecked)
        picture("secrets-settings")
        setUp.tapWhenStill()
        val shown = requireVisible(By.res("approval-code"), "the approval code", 20_000).text
        assertTrue(shown, Regex("""^\d{4} \d{4}$""").matches(shown))
        picture("secrets-settings-code")
        closeSettings()

        // The enrollment is the computer's to confirm: on this phone its Confirm only says so, and nothing changes.
        val enrollment = secretsState().list("cards").first().getString("title")
        assertTrue(enrollment, enrollment.contains(phoneName()))
        showDrawnCard(enrollment)
        val confirmHere = By.text(confirmWords)
        reveal(confirmHere, "the computer's Confirm")
        picture("secrets-enrollment-card")
        press(confirmHere, "the computer's Confirm")
        seeText(onComputer)
        assertEquals(0, secretsState().getJSONArray("devices").length())
        val confirmed = home("secrets-confirm")
        assertEquals(enrollment, confirmed.getString("title"))
        assertEquals("The computer's card shows the code this phone shows", shown, confirmed.getString("code"))
        assertEquals("Enrolling asked for this computer's own confirmation once", 1, confirmed.getInt("confirmed"))
        val devices = confirmed.list("devices")
        assertEquals(1, devices.size)
        assertEquals(shown, devices.first().getString("code"))
        val enrolled = devices.first().getString("device")
        cardGone(enrollment)
        openApprovals()
        requireVisible(By.res("approval-enrolled"), "the enrolled line", 20_000)
        assertTrue("The switch reads on once the computer confirmed", device.findObject(By.res("approval-switch")).isChecked)
        picture("secrets-settings-enrolled")
        closeSettings()

        val first = home("secrets-request")
        assertEquals("waiting", first.getString("state"))
        val title = first.getString("title")
        showDrawnCard(title)
        val allow = By.res("approval-allow")
        assertEquals("Only this time", wordsOf("approval-allow", "Only this time"))
        assertEquals("Each Allow here asks for your screen lock.", wordsOf("approval-note"))
        // The body's own words (who asks and why) are left to the secrets-use picture; the rows this phone signs are
        // checked on the computer below.
        assertTrue(title, title.contains("the Planning calendar secret to "))
        assertFalse(dump(), exists(By.res("approval-secret-calendar")))
        waitUntilEnabled(allow, "Only this time")
        picture("secrets-use")
        val asked = secretsState().getInt("confirmed")

        // Backing out of the system's question leaves the same use waiting and sends nothing.
        press("approval-allow", "Only this time")
        cancelScreenLock()
        reveal("card-error", "the card's word that nothing was confirmed")
        val refused = secretsState()
        assertEquals("A cancelled confirmation leaves the same use waiting", "waiting", use(first, refused)?.optString("state"))
        assertEquals("An unconfirmed Allow sends nothing", 0, refused.getJSONArray("sent").length())
        assertEquals("A cancelled confirmation does not ask on the computer", asked, refused.getInt("confirmed"))
        picture("secrets-confirmation-cancelled")

        waitUntilEnabled(allow, "Only this time")
        press("approval-allow", "Only this time")
        answerScreenLock()
        cardGone(title, 30_000)
        // Revealing Only this time can scroll the card's title off the screen too, so the title's absence can come before
        // the computer has run the allowed use; the computer's own end of the use is what its completion is read from.
        home("secrets-request-ended")
        picture("secrets-allowed")
        var state = secretsState()
        val allowed = ended(state, first.getString("request"))
        assertEquals("completed", allowed.getString("state"))
        assertEquals("remote", allowed.getString("approval"))
        assertEquals(enrolled, allowed.getString("device"))
        assertEquals("The calendar received the entry once", listOf(true), sent(state))
        assertEquals("An Allow from this phone asks for no confirmation on the computer", asked, state.getInt("confirmed"))

        // Not now needs no screen lock and runs nothing.
        val second = home("secrets-request")
        showDrawnCard(title)
        waitUntilEnabled(By.res("approval-deny"), "Not now")
        press("approval-deny", "Not now")
        cardGone(title)
        // Revealing Not now can scroll the card's title off the screen, so the title's absence can come before the
        // refusal reaches the computer; the computer's own end of the use is what the refusal is read from.
        home("secrets-request-ended")
        state = secretsState()
        assertEquals("denied", ended(state, second.getString("request")).getString("state"))
        assertEquals("A refusal sends nothing", listOf(true), sent(state))
        assertEquals(0, state.getJSONArray("cards").length())

        // Three tasks' uses share one Secrets card, and this phone's one Only this time asks for the screen lock once and
        // signs one list of every ticked row; each runs, approved by this phone, and the computer asks nothing.
        val shared = home("secrets-request-rows")
        val sharedTitle = shared.getString("title")
        val sharedRequests = shared.getJSONArray("requests").strings()
        assertEquals(3, sharedRequests.size)
        showDrawnCard(sharedTitle)
        // Three rows push the card's foot below the fold.
        reveal("approval-allow", "Only this time")
        waitUntilEnabled(allow, "Only this time")
        picture("secrets-shared-card")
        press("approval-allow", "Only this time")
        answerScreenLock()
        cardGone(sharedTitle, 30_000)
        home("secrets-rows-ended")
        state = secretsState()
        assertEquals(listOf("--row-1", "--row-2", "--row-3"), state.getJSONArray("rows").strings())
        val sharedEnds = sharedRequests.map { ended(state, it) }
        assertEquals("$sharedEnds", listOf("completed", "completed", "completed"), sharedEnds.map { it.getString("state") })
        assertTrue("$sharedEnds", sharedEnds.all { it.getString("approval") == "remote" && it.getString("device") == enrolled })
        assertEquals("A shared card allowed on this phone asks for no confirmation on the computer", asked, state.getInt("confirmed"))
        assertEquals(0, state.getJSONArray("cards").length())

        // Allow for this task on a task's first run asks for the screen lock once, and the task's six later runs of the
        // same script run with no card and no confirmation anywhere.
        val series = home("secrets-request-series")
        val seriesTitle = series.getString("title")
        showDrawnCard(seriesTitle)
        val allowTask = "card-action-${series.getString("pass")}"
        waitUntilEnabled(By.res(allowTask), "Allow for this task")
        picture("secrets-task-card")
        press(allowTask, "Allow for this task")
        answerScreenLock()
        cardGone(seriesTitle, 30_000)
        // Revealing Allow for this task can scroll the card's title off the screen too, so the title's absence can come
        // before the computer has the task's allow; the computer keeps it before the first run starts, so that run's end
        // comes after it, and the later runs start only then.
        home("secrets-request-ended")
        val rest = home("secrets-series-rest")
        assertTrue("$rest", rest.getJSONArray("states").strings().none { it == "waiting" })
        assertEquals((1..7).map { "--series-$it" }, rest.getJSONArray("series").strings())
        state = secretsState()
        assertEquals("Allow for this task on this phone asks for no confirmation on the computer", asked, state.getInt("confirmed"))
        assertEquals(0, state.getJSONArray("cards").length())

        // Once this phone approves, its Bring of a bring that gives a kept key to its program asks for the screen lock, as
        // Only this time does, and the computer runs it on that signed Allow with no confirmation of its own.
        val remoteBefore = remote(state).size
        val keyed = home("secrets-bring-key")
        showDrawnCard(keyTitle)
        assertEquals("Each Allow here asks for your screen lock.", wordsOf("secret-bring-approval-note"))
        picture("secret-bring-key")
        press("card-action-${keyed.getString("go")}", "Bring into Secrets")
        answerScreenLock()
        cardGone(keyTitle, 30_000)
        // Revealing Bring can scroll the card's title off the screen too, so the title's absence can come before the
        // computer has run the bring; the bring's end on the computer is what its result is read from.
        home("secrets-bring-key-ended")
        val keyState = home("secrets-bring-state", method = "GET")
        assertEquals("$keyState", "kept", keyState.list("keys").last().getString("state"))
        assertEquals("The vault ran once, with the key", 1, keyState.getInt("vaultRuns"))
        assertTrue("$keyState", keyState.list("entries").any { it.optString("label") == "Vault login" })
        assertEquals("A frame the phone received held an invented value", 0, keyState.getInt("framesWithValue"))
        state = secretsState()
        val remote = remote(state)
        assertEquals("$state", remoteBefore + 1, remote.size)
        assertTrue("$remote", remote.all { it.getString("device") == enrolled })
        assertEquals("A Bring approved on this phone asks for no confirmation on the computer", asked, state.getInt("confirmed"))

        // A card that gives a kept secret to a connection carries one Allow, which asks for the screen lock once; the
        // computer starts the connection's program with the secret on that signed Allow (INF-17632).
        val give = home("secrets-give")
        val giveTitle = give.getString("title")
        showDrawnCard(giveTitle)
        assertFalse("A give is for every start, so it offers no Only this time", exists(By.res("approval-allow")))
        val allowGive = "card-action-${give.getString("pass")}"
        waitUntilEnabled(By.res(allowGive), "Allow")
        assertEquals("Allow", wordsOf(allowGive))
        picture("secrets-give-card")
        press(allowGive, "Allow")
        answerScreenLock()
        cardGone(giveTitle, 30_000)
        home("secrets-request-ended")
        val given = home("secrets-give-state", method = "GET")
        assertEquals("$given", "given", given.getString("state"))
        assertEquals("The program answers only with the key", "ok", given.getString("health"))
        state = secretsState()
        val giveEnd = ended(state, give.getString("request"))
        assertEquals("remote", giveEnd.getString("approval"))
        assertEquals(enrolled, giveEnd.getString("device"))
        assertEquals("A give allowed on this phone asks for no confirmation on the computer", asked, state.getInt("confirmed"))
    }

    /** A choice the card passes on to the computer, by its answer: its tag names the answer and the use it decides. */
    private fun passed(answer: String): BySelector = By.res(Pattern.compile("card-action-${Pattern.quote(answer)}:.+"))

    private fun press(tag: String, why: String = tag) = withLatest(why, find = { reveal(tag, why) }) { it.tapWhenStill() }

    private fun press(selector: BySelector, why: String) = withLatest(why, find = { reveal(selector, why) }) { it.tapWhenStill() }

    private fun wordsOf(tag: String, why: String = tag): String? = withLatest(why, find = { reveal(tag, why) }, use = ::textOf)

    private fun wordsOf(selector: BySelector, why: String): String? = withLatest(why, find = { reveal(selector, why) }, use = ::textOf)

    private fun secretsState(): JSONObject = home("secrets-state", method = "GET")

    private fun use(request: JSONObject, state: JSONObject = secretsState()): JSONObject? =
        state.list("uses").firstOrNull { it.optString("request") == request.getString("request") }

    private fun ended(state: JSONObject, request: String): JSONObject =
        state.list("history").firstOrNull { it.optString("request") == request } ?: run { fail("No end for $request in $state"); error("unreachable") }

    private fun remote(state: JSONObject): List<JSONObject> = state.list("history").filter { it.optString("approval") == "remote" }

    private fun sent(state: JSONObject): List<Boolean> = state.getJSONArray("sent").let { list -> (0 until list.length()).map { list.getBoolean(it) } }

    /** The words show twice: once as the line under the card and once as what the press said. */
    private fun sayingTwice(words: String) {
        eventually("The press never said \"$words\"") { CardNodes.read(instrumentation).count { it.text == words } >= 2 }
    }

    /** The name the phone gives the computer for itself, as its Settings show it. */
    private fun phoneName(): String =
        Settings.Global.getString(instrumentation.targetContext.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() }?.take(64)
            ?: Build.MODEL.take(64)

    /** Secrets approvals, this phone's own page under This phone (INF-14041), where Devices held them. */
    private fun openApprovals() {
        tap(By.res("settings-button"))
        showThisPhoneSide()
        settingsReveal(By.res("settings-approvals"), "Settings' Secrets approvals row").tapWhenStill()
    }

    private fun closeSettings() {
        repeat(3) {
            if (!exists(By.res("settings-sheet"))) return
            back()
            waitForGone(By.res("settings-back"), 2_000)
        }
        if (!waitForGone(By.res("settings-sheet"))) fail("Settings stayed open\n${dump()}")
    }
}
