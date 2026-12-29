package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import com.getinfinitary.app.PhoneApp
import com.getinfinitary.app.PhoneHome
import kotlinx.coroutines.MainScope
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-drafts` part (scripts/android-test-plan.ts), what the iPhone's `testCardDrafts` checks: INF-5445 piece 2,
 * the phone reads and writes the same card drafts as every other screen (docs/ios.md, "Unsent picks on the phone"), and
 * the captain: "make sure the words are not literally resending on every keystroke".
 *
 * Data: the home's `draft-card`, a decision with two required questions on the home's real core, whose
 * `draft-elsewhere` changes the card's draft as a window on a Mac would. Completion: a pick on the phone reaches the
 * computer's draft; words typed key by key reach it in at most two changes; a note queued on the phone reaches it;
 * another screen's pick shows in the body, its words in the card's field and its comment on the note, and all three show
 * again after the app starts again; a pick made out of reach reaches the draft once the computer is back; and the
 * captain's choice takes the draft away.
 */
@RunWith(AndroidJUnit4::class)
class CardsDraftsJourney : Journey() {
    @Test fun draftsGoWithTheCard() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("draft-card")
        val title = fixture.getString("title")
        val part = fixture.getString("part")
        requireVisible(By.res("card-title").text(title), "the draft card", REACH_MS)
        val facts = Facts(::dump)

        facts.check("Before a pick the card counts both questions to answer") { draftCount("2 to answer") }
        facts.check("A pick on the phone shows in the body and reaches the computer's draft") {
            press(TUESDAY)
            shownPicked(TUESDAY)
            waitForDraft(JSONObject().put("answers", JSONObject().put("day", JSONArray().put("tuesday"))))
        }
        facts.check("After a pick the card counts one question to answer") { draftCount("1 to answer") }

        // Words typed key by key go once the captain pauses, never one change a key: the shell's text input sends one
        // key event a character, as a keyboard does.
        facts.check("Words typed key by key reach the computer's draft in at most two changes") {
            val typed = "Book the launch for Tuesday"
            val before = home("draft-state", method = "GET").optJSONObject("draft")?.optInt("revision") ?: 0
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply") }
            tap(By.res("card-reply"))
            // Type once the keyboard is up, as a person does. The tap moves the window's focus from the card's page to
            // the field, so Android starts the field's input twice at once (CHECK_FOCUS, then Compose's restartInput),
            // and a keyboard still busy with the first start can hand an early key to the connection the second replaced,
            // which drops it: the field then read "ook the launch for Tuesday".
            assertTrue("No keyboard came for the card's field\n${dump()}", CardNodes.waitUntil(WAIT_MS) { CardNodes.keyboard(instrumentation) != null })
            device.executeShellCommand("input text ${typed.replace(" ", "%s")}")
            val typedIn = waitForDraft(JSONObject().put("words", typed))
            val changes = typedIn.getJSONArray("changes")
            val worded = (0 until changes.length()).map { changes.getJSONObject(it) }.filter { it.has("words") }
            val after = typedIn.getJSONObject("draft").getInt("revision")
            // Point at steps aside while the field holds the focus, which Back would leave there as it hides the keyboard,
            // so the keyboard-down button puts both away, as the iPhone's dismissKeyboardForProbe presses its own.
            tap(By.res("hide-keyboard"))
            assertTrue("The keyboard stayed up after its keyboard-down button\n${dump()}", CardNodes.waitUntil(WAIT_MS) { CardNodes.keyboard(instrumentation) == null })
            assertTrue("${typed.length} keys sent no change\n${dump()}", worded.isNotEmpty())
            assertTrue("${typed.length} keys sent ${worded.size} changes: $worded\n${dump()}", worded.size <= 2)
            assertEquals("Each change the phone sent moved the draft's revision once\n${dump()}", worded.size, after - before)
        }

        var note: JSONObject? = null
        facts.check("A note queued on the phone reaches the computer's draft") {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "point-at") }
            tap(By.res("point-at"))
            press(part)
            requireVisible(By.res("note-editor"), "Point at opens the note editor")
            tap(By.res("note-queue"))
            assertTrue("The note editor stays after Queue\n${dump()}", waitForGone(By.res("note-editor")))
            note = waitForDraft(JSONObject().put("notes", JSONArray().put(""))).getJSONObject("draft").getJSONArray("notes").getJSONObject(0)
        }

        val elsewhere = "Thursday suits the pilot better"
        val comment = "Ask the harbour office first"
        val launch = JSONObject().put("name", "boat").put("values", JSONArray().put("launch"))
            .put("labels", JSONArray().put(LAUNCH)).put("changed", true)
        val change = JSONObject().put("answers", JSONArray().put(launch)).put("words", elsewhere)
        note?.let { change.put("notes", JSONArray().put(it.put("comment", comment))) }
        home("draft-elsewhere", body = change.toString())
        facts.check("Another screen's pick shows in the body") { shownPicked(TUESDAY, LAUNCH) }
        facts.check("Another screen's pick counts both questions answered") { draftCount("2 of 2") }
        facts.check("Another screen's words show in the card's field") { replyReads(elsewhere, "The card's field never showed another screen's words") }
        facts.check("Another screen's comment shows on the note") {
            CardNodes.reveal(device) { textBounds(comment) }
            seeText(comment)
        }
        picture("card-drafts-from-elsewhere")

        facts.check("The app starts again on the draft card and reaches the computer") {
            startAgain()
            requireVisible(By.res("card-title").text(title), "the draft card after the app started again", REACH_MS)
            if (!waitForGone(By.res("reach-line"), OUT_OF_REACH_MS)) fail("The app never reached the computer again\n${dump()}")
        }
        facts.check("After the app starts again the picks show in the body") { shownPicked(TUESDAY, LAUNCH) }
        facts.check("After the app starts again the card counts both questions answered") { draftCount("2 of 2") }
        facts.check("After the app starts again the card's field keeps the words") { replyReads(elsewhere, "The card's field came back without its words") }
        facts.check("After the app starts again the note keeps its comment and counts as not sent") {
            CardNodes.reveal(device) { textBounds(comment) }
            seeText(comment)
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "queued-notes-count") }
            assertEquals("1 note not sent", requireVisible(By.res("queued-notes-count"), "the queued notes' count").text)
        }
        picture("card-drafts-after-restart")

        facts.check("A pick made out of reach reaches the computer's draft once it is back") {
            try {
                home("offline")
                requireVisible(By.textStartsWith("Out of reach"), "the phone out of reach once the test home went offline", OUT_OF_REACH_MS)
                press(THURSDAY)
                shownPicked(THURSDAY, LAUNCH)
                val away = home("draft-state", method = "GET").optJSONObject("draft")
                assertEquals("The computer heard a pick made out of its reach\n${dump()}", listOf("tuesday"), picks(away, "day"))
            } finally {
                home("online")
            }
            // The other screen's pick of the launch, which the phone never changed, still stands beside it.
            waitForDraft(JSONObject().put("answers", JSONObject().put("day", JSONArray().put("thursday")).put("boat", JSONArray().put("launch"))))
        }
        facts.check("A pick made out of reach counts both questions answered") { draftCount("2 of 2") }

        facts.check("The captain's choice takes the draft away") {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-action-book") }
            tap(By.res("card-action-book").enabled(true), timeout = OUT_OF_REACH_MS)
            assertTrue("The choice left the draft card up\n${dump()}", waitForGone(By.res("card-title").text(title)))
            waitForDraft(JSONObject().put("gone", true))
        }
        facts.requireAll()
    }

    /**
     * Starts the app again as a person's relaunch does, keeping the test alive: the instrumentation runs inside the app's
     * process, which it cannot end, so the process's own first step (`PhoneApp.onCreate`) builds a new `PhoneHome` and a
     * new activity opens on it. A card's draft lives only in the session that home holds, so whatever the card shows after
     * comes from the computer.
     */
    private fun startAgain() {
        device.pressHome()
        waitForStop()
        instrumentation.runOnMainSync {
            val app = instrumentation.targetContext.applicationContext as PhoneApp
            val fresh = PhoneHome(app, MainScope(), app.packageManager.getPackageInfo(app.packageName, 0).versionName)
            PhoneApp::class.java.getDeclaredField("home").apply { isAccessible = true }.set(app, fresh)
        }
        launch()
    }

    /** Each named choice, and no other, shows as picked in the body, read where the card shows it. */
    private fun shownPicked(vararg labels: String) {
        val radios = { CardNodes.read(instrumentation).filter { it.className == "RadioButton" } }
        var seen = emptyList<String>()
        val holds = {
            CardNodes.reveal(device) { radios().map { it.bounds }.reduceOrNull { all, one -> Rect(all).apply { union(one) } } }
            val shot = CardNodes.screen(instrumentation)
            seen = radios().filter { CardNodes.picked(it, shot) }.map { it.label }
            seen.sorted() == labels.sorted()
        }
        if (!CardNodes.waitUntil(WAIT_MS, holds)) fail("The body shows $seen picked, not ${labels.toList()}\n${dump()}")
    }

    /** Presses the body's words, a choice's label or a paragraph, once the card shows them. */
    private fun press(words: String) {
        val bounds = CardNodes.reveal(device) { textBounds(words) } ?: run { fail("The card never shows \"$words\"\n${tree()}"); error("unreachable") }
        device.tapWhenStill(bounds.centerX(), bounds.centerY())
    }

    private fun textBounds(words: String): Rect? =
        CardNodes.topmost(instrumentation).firstOrNull { it.label == words && !it.bounds.isEmpty }?.bounds

    /** The count beside the card's choices, as the iPhone's `card-answers` reads it, within the iPhone's 15 seconds. */
    private fun draftCount(words: String) {
        // The foot scrolls with the card on Android, and UiAutomator finds no Compose node scrolled out of view.
        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-answers") }
        // A Compose control keeps its words in a child node.
        val count = { device.findObject(By.res("card-answers"))?.let { node -> node.text?.takeIf { it.isNotEmpty() } ?: node.findObject(By.textStartsWith(""))?.text } }
        if (!CardNodes.waitUntil(15_000) { count()?.startsWith(words) == true })
            fail("The count never read $words: ${runCatching(count).getOrNull() ?: "missing"}\n${dump()}")
    }

    private fun replyReads(words: String, why: String) {
        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply") }
        val read = { device.findObject(By.res("card-reply"))?.text }
        if (!CardNodes.waitUntil(WAIT_MS) { read() == words }) fail("$why: ${runCatching(read).getOrNull() ?: "nothing"}\n${dump()}")
    }

    /**
     * Waits until the computer's draft of the card holds these values for each named question, these words and notes, or
     * is gone with `gone`; the home answers once its core's own events show it, with the draft and each change the phone
     * sent.
     */
    private fun waitForDraft(want: JSONObject): JSONObject =
        try { home("draft-wait", body = want.toString()) } catch (failure: AssertionError) { fail("${failure.message}\n${dump()}"); error("unreachable") }

    private fun picks(draft: JSONObject?, name: String): List<String>? {
        val answers = draft?.optJSONArray("answers") ?: return null
        val answer = (0 until answers.length()).map { answers.getJSONObject(it) }.firstOrNull { it.optString("name") == name } ?: return null
        val values = answer.optJSONArray("values") ?: return null
        return List(values.length()) { values.getString(it) }
    }

    private fun tree(): String = CardNodes.tree(instrumentation)

    private companion object {
        const val TUESDAY = "Tuesday"
        const val THURSDAY = "Thursday"
        const val LAUNCH = "The survey launch"
    }
}
