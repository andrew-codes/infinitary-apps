package com.getinfinitary.app.journeys

import android.graphics.Point
import android.view.KeyEvent
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

/**
 * The `rest` part (scripts/android-test-plan.ts), what the iPhone's `testCharacterAndPastChoices` checks: the first mate
 * reads idle until a real held turn makes it work, which survives a relaunch, reads unknown on an older computer that
 * sends no new scene reads, and goes idle once the turn ends; the crew scene draws the fixture's crew, this computer's
 * and another's, as crewmates a person can press, pinch, browse by keyboard and open into the desktop's summary and the
 * task's record, grouped by project from the phone's Appearance; a saved sign-in's choice reaches the computer; a card's
 * changed field comes back after the card goes away, and a body that stops answering lets its choices use the last saved
 * answers; a note's Got it carries the field's words, and a message sent while a past card shows names that card; and a
 * photo the picker previews on a press-and-hold is still chosen with one more tap.
 *
 * Data: the disposable test home's held first mate turn, its scene of real task records with a paired absent computer,
 * its saved sign-in and saved-answer cards, its reference note and a library photo. Completion: the home's record holds
 * the choices, the note's words and the message naming the past card.
 */
@RunWith(AndroidJUnit4::class)
class CharacterAndPastChoicesJourney : TalkJourney() {
    private companion object {
        /** The past card's mark in its bar. */
        val PAST: BySelector = By.res("card-kind").text("Past")

        /** The name under the first mate's own ring. */
        val HOME_RING: BySelector = By.res("crew-computer-home")
    }

    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun characterAndPastChoices() {
        launchJoined()
        conversationCharacter()
        reviewedCardChoices()
        pastMessageContext()
        photoReadiness()
        requireEveryFact()
    }

    private fun dp(points: Int) = Math.round(points * instrumentation.targetContext.resources.displayMetrics.density)

    /** A real conversation, never focus, task traffic or a made-up listening state, drives the first mate's character. */
    private fun conversationCharacter() {
        val fixture = home("character-fixture")
        fact("The first mate reads idle before a message") { requireCharacter("idle") }
        type(By.res("message-input"), fixture.getString("text"))
        fact("Typing is not evidence of listening") { requireCharacter("idle") }
        requireSoon("Send never lit") { device.findObject(By.res("send-button"))?.isEnabled == true }
        tap(By.res("send-button"))
        fact("A real held turn shows the first mate working") { requireCharacter("working", 20_000) }
        picture("character-working")
        sceneContact()
        val finished = home("character-finished")
        requireThat(!finished.optBoolean("busy", true) && finished.optInt("held", -1) == 0, "The held turn never finished: $finished")
        fact("The finished turn returns the first mate to idle") { requireCharacter("idle", 20_000) }
        picture("character-finished")
        device.pressHome()
        waitForStop()
        home("scene-current-home")
        bringBack()
        reach(30_000)
        fact("Back on a current computer the first mate reads idle") { requireCharacter("idle", 20_000) }
    }

    /**
     * A turn already running survives a relaunch through the first snapshot; an older computer gets no new scene read and
     * the first mate reads unknown there until a real activity event.
     */
    private fun sceneContact() {
        relaunch()
        fact("After a relaunch the running turn still shows the first mate working") { requireCharacter("working", 20_000) }
        picture("native-scene-initial-busy")
        crewScene()
        device.pressHome()
        waitForStop()
        home("scene-older-home")
        bringBack()
        reach(30_000)
        fact("On an older computer the first mate reads Activity unknown") { requireCharacter("Activity unknown") }
        val legacy = home("scene-observations")
        fact("An older computer receives neither new scene read") { requireThat(legacy.optInt("reads", -1) == 0, "The phone sent ${legacy.opt("reads")} scene reads") }
        picture("native-scene-older-home-unknown")
    }

    /**
     * Real task records and a paired, absent computer fill the scene; a person presses, pinches and browses it and opens
     * each crewmate's summary in the desktop's words and its record.
     */
    private fun crewScene() {
        val fixture = home("scene-fixture")
        requireVisible(By.res("crew-scene"), "the crew scene")
        val first = strings(fixture.getJSONArray("ordinary")).first()
        val remote = fixture.getString("remote")
        val summaries = fixture.getJSONObject("summaries")
        var pressable = false
        fact("The fixture's crew, this computer's and the other computer's, reach the scene as crewmates a person can press") {
            for (id in listOf(first, remote, fixture.getString("review"))) {
                openingView()
                panTo(By.res("crew-task-$id"), "the crewmate crew-task-$id")
                picture("native-scene-crewmate-$id")
            }
            pressable = true
        }
        runCatching { openingView() }
        fact("The scene opens with the first mate in its middle") {
            val scene = requireVisible(By.res("crew-scene"), "the crew scene").visibleBounds
            requireSoon("The first mate is not in the scene's middle") {
                val mate = device.findObject(By.res("phone-character")).visibleBounds
                abs(mate.centerX() - scene.centerX()) <= dp(1) && abs(mate.centerY() - scene.centerY()) <= dp(1)
            }
        }
        picture("native-scene-crew-home")
        fact("Pinching the scene shows more of it, and pinching out stops at the opening size") {
            val full = requireVisible(By.res("phone-character"), "the first mate in the scene").visibleBounds.width()
            requireVisible(By.res("crew-scene"), "the crew scene").pinchClose(0.5f)
            requireSoon("Pinching showed no more of the scene") { device.findObject(By.res("phone-character")).visibleBounds.width() < full - dp(10) }
            picture("native-scene-pinched")
            requireVisible(By.res("crew-scene"), "the crew scene").pinchOpen(1f)
            requireSoon("Pinching out did not stop at the opening size") { abs(device.findObject(By.res("phone-character")).visibleBounds.width() - full) <= 1 }
        }
        fact("While browsing, - shows more of the scene and + comes back to the opening size") {
            val full = mateWidth()
            browse()
            device.pressKeyCode(KeyEvent.KEYCODE_MINUS)
            requireSoon("Minus showed no more of the scene") { mateWidth() < full - 1 }
            device.pressKeyCode(KeyEvent.KEYCODE_PLUS)
            requireSoon("Plus did not come back to the opening size") { abs(mateWidth() - full) <= 1 }
            openingView()
        }
        fact("Ctrl+Shift+C browses the crew: Right pans, Left returns, Tab selects a crewmate and Space opens its summary") {
            browse()
            val x = requireVisible(By.res("phone-character"), "the first mate in the scene").visibleBounds.centerX()
            device.pressKeyCode(KeyEvent.KEYCODE_DPAD_RIGHT)
            requireSoon("Right did not pan the scene") { device.findObject(By.res("phone-character")).visibleBounds.centerX() < x - 1 }
            picture("native-scene-keyboard-pan")
            device.pressKeyCode(KeyEvent.KEYCODE_DPAD_LEFT)
            requireSoon("Left did not return to the same place") { abs(device.findObject(By.res("phone-character")).visibleBounds.centerX() - x) <= 1 }
            device.pressKeyCode(KeyEvent.KEYCODE_TAB)
            var chosen = ""
            requireSoon("Tab reached no crewmate") {
                chosen = device.findObjects(By.res(java.util.regex.Pattern.compile("crew-task-.*")))
                    .first { stateOf(it.resourceName)?.startsWith("Selected, ") == true }.contentDescription
                true
            }
            device.pressKeyCode(KeyEvent.KEYCODE_SPACE)
            requireVisible(By.res("crew-preview"), "the summary Space opens")
            requireWords(By.res("crew-summary-task"), titleIn(chosen), "The summary belongs to the crewmate Tab chose")
            requireVisible(By.text(chosen.substringBefore(", ")), "the chosen crewmate's key in its summary")
            picture("native-scene-keyboard-preview")
            back()
            requireThat(waitForGone(By.res("crew-preview")), "The summary stayed open")
        }
        val programTag = "crew-task-${fixture.getString("computer")}:${fixture.getString("program")}"
        val mark = By.res(programTag)
        cameraEdges(mark, By.res("crew-computer-${fixture.getString("computer")}"), fixture.getString("programWords"))
        if (pressable) {
            fact("A crewmate's summary says what the desktop's says") {
                tap(By.res("crew-task-$first"))
                crewSummary(summaries.getJSONObject(first), "native-scene-task-preview")
                closeSummary()
            }
            val checks = fixture.getString("checks")
            fact("The summary of a crewmate waiting on its checks says what the desktop's says, and its record adds the counts and the reasoning") {
                openSummary("crew-task-$checks")
                crewSummary(summaries.getJSONObject(checks), "native-scene-working-preview")
                recordDetails(summaries.getJSONObject(checks), "native-scene-working-record")
            }
            backToScene()
            val waiting = fixture.getString("waiting")
            fact("The summary of a crewmate waiting on the person says what the desktop's says") {
                openSummary("crew-task-$waiting")
                crewSummary(summaries.getJSONObject(waiting), "native-scene-waiting-preview")
                closeSummary()
            }
            backToScene()
            fact("The other computer's crewmate reads Activity unknown, and its summary opens the existing record") {
                val shown = panTo(By.res("crew-task-$remote"), "the other computer's crewmate")
                requireThat(stateOf("crew-task-$remote") == "Activity unknown", "The other computer's crewmate reads ${stateOf("crew-task-$remote")}")
                picture("native-scene-remote-formation")
                shown.tapWhenStill()
                crewSummary(summaries.getJSONObject(remote), "native-scene-remote-preview")
                tap(By.res("open-crew-task"))
                requireWords(By.res("task-record-title"), "Read the offshore chart", "The record Open task shows")
                picture("native-scene-existing-task-record")
                back()
                requireVisible(By.res("crew-scene"), "the scene after the record")
                picture("native-scene-after-record")
            }
            backToScene()
            fact("A tap after a drag opens the crewmate under the finger, not the one the drag started on") {
                tapAfterDrag("crew-task-$remote", "crew-task-${fixture.getString("remotePart")}")
            }
            backToScene()
            fact("A program's mark opens its counts in the desktop's words, and a running part's key shows that part and its record") {
                openingView()
                panTo(mark, "the program's mark")
                tapCorner(mark, "the program's mark")
                requireWords(By.res("crew-program-counts"), fixture.getString("programWords"), "The program's counts")
                crewSummary(summaries.getJSONObject(fixture.getString("program")), "native-scene-program-preview")
                val blocked = summaries.getJSONObject(fixture.getString("second"))
                reveal(By.text(blocked.getString("key")), "the blocked part's key in the program's summary", ::summaryScroller).tapWhenStill()
                crewSummary(blocked, "native-scene-blocked-preview")
                recordDetails(blocked, "native-scene-blocked-record")
            }
            backToScene()
        }
        home("scene-stage-finished")
        fact("Between its stages a program reads no running parts") {
            wholeScene()
            requireSoon("The program's mark reads ${stateOf(programTag)}") { stateOf(programTag) == "Program, 0 running parts" }
            picture("native-scene-between-program-stages")
        }
        crewGrouping()
        if (pressable) runCatching {
            openingView()
            panTo(By.res("crew-task-$remote"), "the other computer's crewmate before it departs")
        }
        home("scene-cleanup")
        if (pressable) fact("A departed task leaves the scene and its touch targets") {
            requireThat(waitForGone(By.res("crew-task-$remote")), "The other computer's departed crewmate stayed in the scene")
        }
        // The pan stays where the journey left it, so the steps after this read the first mate from the opening view.
        runCatching { openingView() }
    }

    /**
     * Pans the scene until `selector` shows, then brings it toward the middle. The emulator's 320 dp window shows only part
     * of the scene at its opening size, and a part off screen is in no accessibility tree, so it cannot be found by name.
     */
    private fun panTo(selector: BySelector, what: String): UiObject2 {
        // A find can answer from the accessibility cache with a part the last pan or zoom moved out of the stage; reading
        // it then finds it gone, so a stale answer counts as not found yet.
        fun found(timeout: Long) = device.wait(Until.findObject(selector), timeout)?.takeIf { runCatching { it.visibleBounds }.isSuccess }
        val scene = requireVisible(By.res("crew-scene"), "the crew scene").visibleBounds
        val step = scene.width() * 2 / 5
        var shown = found(2_000)
        for (dx in List(4) { -step } + List(8) { step }) {
            if (shown != null) break
            device.swipe(scene.centerX() - dx / 2, scene.centerY(), scene.centerX() + dx / 2, scene.centerY(), 40)
            shown = found(1_500)
        }
        requireThat(shown != null, "$what never came into view")
        val bounds = shown!!.visibleBounds
        val dx = scene.centerX() - bounds.centerX()
        if (abs(dx) > scene.width() / 4) {
            device.swipe(scene.centerX(), scene.centerY(), scene.centerX() + dx, scene.centerY(), 40)
            shown = found(2_000)
        }
        return shown ?: requireVisible(selector, what)
    }

    /** Finds the part again just before pressing it: a crewmate's square follows it as it orbits. */
    private fun clickFresh(selector: BySelector, what: String) {
        repeat(3) { attempt ->
            try { requireVisible(selector, what).tapWhenStill(); return } catch (stale: androidx.test.uiautomator.StaleObjectException) {
                android.util.Log.w("CharacterJourney", "stale $what on attempt $attempt")
            }
        }
        requireVisible(selector, what).tapWhenStill()
    }

    /** A crewmate's description is its key, then its title. */
    private fun titleIn(description: String) = description.substringAfter(", ")

    /** The first mate's square is as tall as it is wide, and a pinch can leave the stage's edge cutting one side of it. */
    private fun mateWidth() = device.findObject(By.res("phone-character")).visibleBounds.let { maxOf(it.width(), it.height()) }

    private fun browse() {
        pressCtrl(KeyEvent.KEYCODE_C, shift = true)
        requireSoon("The scene never read Browsing crew: ${stateOf("crew-scene")}") { stateOf("crew-scene") == "Browsing crew" }
    }

    /** Pinches the scene to its smallest size, where every group and crewmate fits the stage. */
    private fun wholeScene() = repeat(2) { requireVisible(By.res("crew-scene"), "the crew scene").pinchClose(0.75f) }

    /** Presses near the corner of a 44 dp square, outside the circle drawn in it: the whole square answers. */
    private fun tapCorner(selector: BySelector, what: String, name: BySelector? = null) {
        val at = requireVisible(selector, what).visibleBounds
        // Accessibility cuts a square where a part drawn over it covers it, as its computer's name does at a pinched size.
        val cut = name != null && device.findObject(name)?.visibleBounds?.top == at.bottom
        requireThat(at.width() >= dp(44) - 1 && (cut || at.height() >= dp(44) - 1), "$what at $at answers less than 44 dp")
        device.tapWhenStill(at.left + at.width() / 10, at.top + at.height() / 10)
    }

    private fun openSummary(tag: String) {
        openingView()
        panTo(By.res(tag), "the crewmate $tag")
        clickFresh(By.res(tag), "the crewmate $tag")
    }

    private fun closeSummary() {
        back()
        requireThat(waitForGone(By.res("crew-preview")), "The summary stayed open")
    }

    /** Closes what a missed fact left open over the scene, so the next one starts from the scene itself. */
    private fun backToScene() {
        for (over in listOf("task-record", "crew-preview", "crew-computer-preview")) if (exists(By.res(over))) {
            back()
            waitForGone(By.res(over))
        }
    }

    private fun summaryScroller(): UiObject2? = device.findObject(By.res("crew-preview"))

    private fun recordScroller(): UiObject2? =
        device.findObject(By.res("task-record"))?.findObjects(By.clazz("android.widget.ScrollView"))?.maxByOrNull { it.visibleBounds.height() }

    /** The pinch's lower stop: the whole scene fits with nothing left to pan, squares keep 44 dp and names still answer. */
    private fun cameraEdges(mark: BySelector, name: BySelector, programWords: String) {
        runCatching { openingView() }
        val full = mateWidth()
        val card = By.res("crew-computer-preview")
        fact("Near its corner a program's mark answers at a pinched size too, and pinching opens no computer's card") {
            requireVisible(By.res("crew-scene"), "the crew scene").pinchClose(0.5f)
            requireSoon("Pinching showed no more of the scene") { mateWidth() < full - dp(10) }
            requireAbsent(card, "Pinching opened a computer's card")
            panTo(mark, "the program's mark at a pinched size")
            tapCorner(mark, "the program's mark at a pinched size", name)
            requireWords(By.res("crew-program-counts"), programWords, "The program's counts at a pinched size")
            picture("native-scene-zoomed-program-corner")
            closeSummary()
        }
        backToScene()
        fact("At its smallest size the whole scene fits: a swipe in any direction and a further pinch move nothing") {
            wholeScene()
            fun mate() = device.findObject(By.res("phone-character")).visibleBounds
            val fitted = mate()
            requireThat(fitted.width() in 1 until full - dp(10), "The pinched first mate is ${fitted.width()} wide, $full at the opening size")
            val scene = requireVisible(By.res("crew-scene"), "the crew scene").visibleBounds
            for ((way, dx, dy) in listOf(Triple("left", -1, 0), Triple("right", 1, 0), Triple("up", 0, -1), Triple("down", 0, 1))) {
                val x = scene.width() / 4 * dx
                val y = scene.height() / 4 * dy
                device.swipe(scene.centerX() - x, scene.centerY() - y, scene.centerX() + x, scene.centerY() + y, 40)
                CardNodes.awaitSettled()
                val now = mate()
                requireThat(abs(now.centerX() - fitted.centerX()) <= dp(1) && abs(now.centerY() - fitted.centerY()) <= dp(1), "A swipe $way moved the fitted scene from $fitted to $now")
            }
            requireVisible(By.res("crew-scene"), "the crew scene").pinchClose(0.5f)
            CardNodes.awaitSettled()
            requireThat(abs(mateWidth() - fitted.width()) <= dp(1), "A further pinch went from ${fitted.width()} to ${mateWidth()}")
            picture("native-scene-pinch-lower-stop")
        }
        backToScene()
        fact("After pinching, a press on this computer's name opens its card, and its close mark closes it") {
            val homeName = wordsIn(requireVisible(HOME_RING, "this computer's name in the whole scene"))
            requireAbsent(card, "A pinch or swipe opened a computer's card")
            tap(HOME_RING)
            requireVisible(card, "the computer's card")
            requireVisible(By.res("crew-computer-preview").hasDescendant(By.text(homeName)), "the computer's name on its card")
            picture("native-scene-computer-preview-after-pinch")
            tap(By.desc("Close computer preview"))
            requireThat(waitForGone(card), "The computer's card stayed")
        }
        backToScene()
        fact("Pinching out returns to the opening size") {
            requireVisible(By.res("crew-scene"), "the crew scene").pinchOpen(1f)
            requireSoon("The first mate is ${mateWidth()} wide, $full at the opening size") { abs(mateWidth() - full) <= 1 }
        }
        runCatching { openingView() }
    }

    /** The other computer is out of reach, so its crew hold still: a drag rests on one of them, and a tap goes to the other. */
    private fun tapAfterDrag(held: String, tapped: String) {
        openingView()
        val from = panTo(By.res(held), "the crewmate the drag starts on").visibleBounds
        val scene = requireVisible(By.res("crew-scene"), "the crew scene").visibleBounds
        val start = Point(from.centerX(), from.centerY())
        val end = Point(start.x + dp(60) * (if (start.x > scene.centerX()) -1 else 1), start.y)
        // A step is 5 ms, so the finger rests half a second where it lands, drags, then rests before it lifts.
        device.swipe(arrayOf(start, start, end, end), 100)
        requireAbsent(By.res("crew-preview"), "The drag opened a summary")
        val title = titleIn(requireVisible(By.res(tapped), "the other crewmate after the drag").contentDescription)
        clickFresh(By.res(tapped), "the other crewmate after the drag")
        requireWords(By.res("crew-summary-task"), title, "A tap after a drag opens the crewmate under the finger")
        picture("native-scene-tap-after-drag")
        closeSummary()
    }

    /** Back to the scene's opening view: browsing's 0 returns to the opening size with the first mate in the middle. */
    private fun openingView() {
        browse()
        device.pressKeyCode(KeyEvent.KEYCODE_0)
        device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE)
        requireSoon("Escape did not stop browsing") { stateOf("crew-scene") == "Not browsing" }
    }

    /** The open summary says what the desktop's summary says for the same task, the fixture's `summaries`. */
    private fun crewSummary(want: JSONObject, name: String) {
        requireVisible(By.res("crew-preview"), "$name: the summary")
        requireWords(By.res("crew-summary-task"), want.getString("task"), "$name: the summary's task")
        if (!want.isNull("now")) requireWords(By.res("crew-summary-now"), want.getString("now"), "$name: Now")
        for (field in listOf("status", "project", "plan", "model", "change", "review", "priority")) {
            val words = if (want.isNull(field)) "" else want.optString(field)
            if (words.isNotEmpty()) requireWords(By.res("crew-summary-$field"), words, "$name: $field as the desktop says it")
            else requireAbsent(By.res("crew-summary-$field"), "$name: the desktop shows no $field")
        }
        for (field in listOf("reasoning", "reason")) requireAbsent(By.res("crew-summary-$field"), "$name: the summary shows no $field")
        if (!want.isNull("checks")) {
            val shown = wordsIn(requireVisible(By.res("crew-summary-checks"), "$name: the checks"))
            requireThat(shown.startsWith(want.getString("checks")), "$name: checks read $shown, the desktop reads ${want.getString("checks")}")
        } else requireAbsent(By.res("crew-summary-checks"), "$name: the desktop shows no checks")
        for (key in strings(want.getJSONArray("blocked"))) {
            requireVisible(By.res("crew-summary-blocked").hasDescendant(By.text(key)), "$name: Blocked by names $key")
        }
        val blocked = wordsIn(device.findObject(By.res("crew-summary-blocked")))
        requireThat("recorded" !in blocked, "$name: Blocked by names keys only, and reads $blocked")
        picture(name)
    }

    /**
     * Open task shows what the summary leaves out, in the desktop's words for the same task (its `record` and `blocked`):
     * the check counts, the reasoning level, the priority mark and each task it waits on. The record then closes.
     */
    private fun recordDetails(want: JSONObject, name: String) {
        val record = want.getJSONObject("record")
        reveal(By.res("open-crew-task"), "$name: Open task", ::summaryScroller).tapWhenStill()
        requireWords(By.res("task-record-title"), want.getString("task"), "$name: the record Open task shows")
        if (!want.isNull("priority")) {
            val mark = requireVisible(By.res(java.util.regex.Pattern.compile("task-priority-.*")), "$name: the record's priority mark")
            requireThat(mark.contentDescription == want.getString("priority"), "$name: the priority mark reads ${mark.contentDescription}")
        }
        for (key in strings(want.getJSONArray("blocked"))) {
            reveal(By.res("task-record-waits-on"), "$name: what the record waits on", ::recordScroller)
            requireVisible(By.res("task-record-key-$key").hasAncestor(By.res("task-record-waits-on")), "$name: Waits on lists $key")
        }
        for (field in listOf("reasoning", "checks")) {
            val shown = By.res("task-record-$field")
            if (record.isNull(field)) {
                requireAbsent(shown, "$name: the desktop's record shows no $field")
                continue
            }
            val words = wordsIn(reveal(shown, "$name: the record's $field", ::recordScroller))
            requireThat(record.getString(field) in words, "$name: the record's $field reads $words, the desktop reads ${record.getString(field)}")
        }
        picture(name)
        back()
        requireThat(waitForGone(By.res("task-record-title")), "$name: the record stayed open")
    }

    /**
     * INF-6955's plan, made per device by INF-14053's: the phone's own Appearance picks Group crew animation, kept on this
     * phone and never sent to the computer (the captain's "make this setting per-device, so different devices can render
     * different grouping"). By project, the scene names each project's group as the computer's does. No grouping is
     * their "everything grouped under the default first mate cluster", where the paired, absent computer's crewmate
     * stays in that computer's group (their answer A on INF-14053). Back at By computer the computer's own ring returns.
     */
    private fun crewGrouping() {
        val start = home("scene-grouping", method = "GET")
        requireThat(start.optString("grouping") == "computer", "The computer's own choice is By computer: $start")
        val projects = start.getJSONObject("projects")
        val awayGroup = By.res("crew-computer-${start.getString("away")}")
        val groups = listOf("harbour-charts", "offshore-survey").associateWith { By.res("crew-computer-project:${projects.getString(it)}") }
        val harbour = groups.getValue("harbour-charts")
        val offshore = groups.getValue("offshore-survey")
        var homeName = ""
        fact("Grouped by computer, the first mate's ring carries this computer's name") {
            wholeScene()
            homeName = wordsIn(requireVisible(HOME_RING, "the first mate's ring's name"))
        }
        pressGrouping("project", "native-scene-appearance", "native-scene-grouping-switch-on", before = "computer")
        fact("The phone's Appearance groups the scene by project, each group named as the computer's is") {
            for ((project, group) in groups) {
                openingView()
                panTo(group, "the group named for $project")
                requireWords(group, project, "The group named for $project")
                picture("native-scene-group-$project")
            }
        }
        fact("With two projects' crew and none in focus, the first mate's ring has no name to press") {
            wholeScene()
            requireVisible(harbour, "harbour-charts' group")
            requireVisible(offshore, "offshore-survey's group")
            requireAbsent(HOME_RING, "The first mate's ring is named with two projects' crew and no focus")
            picture("native-scene-grouped-two-projects")
        }
        fact("The project in focus sits with the first mate and names the ring, and the other keeps its group") {
            tap(By.res("project-filter"))
            val offshoreRow = By.res("filter-${projects.getString("offshore-survey")}")
            sheetRow(offshoreRow, "offshore-survey in Filter").tapWhenStill()
            requireThat(waitForGone(By.res("filter-sheet")), "The Filter stayed open")
            requireVisible(By.res("focus-row"), "the project in focus")
            wholeScene()
            requireWords(HOME_RING, "offshore-survey", "The first mate's ring with offshore-survey in focus", 20_000)
            requireAbsent(offshore, "The project in focus still keeps a group of its own")
            requireVisible(harbour, "harbour-charts' own group")
            picture("native-scene-grouped-focused")
        }
        if (exists(By.res("filter-sheet"))) back()
        if (exists(By.res("focus-clear"))) tap(By.res("focus-clear"))
        fact("At All projects the two projects' crew keep their own groups again") {
            requireThat(waitForGone(By.res("focus-row")), "The project in focus stayed")
            wholeScene()
            requireVisible(offshore, "offshore-survey's group", 20_000)
            requireVisible(harbour, "harbour-charts' group")
            requireThat(waitForGone(HOME_RING), "The first mate's ring kept the cleared project's name")
        }
        home("scene-one-project")
        fact("The only project with crew sits with the first mate and names the ring") {
            requireThat(waitForGone(offshore, 20_000), "offshore-survey's group stayed without crew")
            wholeScene()
            requireWords(HOME_RING, "harbour-charts", "The first mate's ring with one project's crew", 20_000)
            requireAbsent(harbour, "The only project with crew keeps a group of its own")
            picture("native-scene-grouped-one-project")
        }
        pressGrouping("none", after = "native-scene-grouping-none")
        fact("Not grouped, every crewmate in reach sits on the first mate's unnamed ring, and the absent computer's keep its group") {
            wholeScene()
            requireThat(waitForGone(HOME_RING), "The first mate's ring kept a name with no grouping")
            requireAbsent(harbour, "harbour-charts kept a group with no grouping")
            requireVisible(awayGroup, "the absent computer's own group", 20_000)
            picture("native-scene-not-grouped")
        }
        relaunch()
        pressGrouping("computer", before = "none")
        fact("Back at By computer, the ring takes this computer's name back") {
            wholeScene()
            requireWords(HOME_RING, homeName, "The first mate's ring grouped by computer again", 20_000)
        }
        runCatching { openingView() }
    }

    /**
     * Picks `want` in the phone's Group crew animation, after checking the pick shown is `before` (a relaunch keeps it),
     * and checks the computer's own choice stays By computer.
     */
    private fun pressGrouping(want: String, page: String? = null, after: String? = null, before: String? = null) {
        tap(By.res("settings-button"))
        showThisPhoneSide()
        tapSettingsRow("settings-appearance")
        requireVisible(By.res("phone-theme"), "the Appearance page")
        page?.let(::picture)
        before?.let { was ->
            fact("The phone's own choice reads $was") {
                requireThat(picked(requireVisible(By.res("phone-crew-grouping-$was"), "the $was pill")), "The $was pill is not the one picked")
            }
        }
        tap(By.res("phone-crew-grouping-$want"))
        fact("The phone picks $want and the computer's own choice stays By computer") {
            requireSoon("The $want pill is not picked") { device.findObject(By.res("phone-crew-grouping-$want"))?.let(::picked) == true }
            val computer = home("scene-grouping", method = "GET").optString("grouping")
            requireThat(computer == "computer", "The phone's pick reached the computer, which groups by $computer")
        }
        after?.let(::picture)
        back(); back()
        if (exists(By.res("settings-sheet"))) back()
        if (exists(By.res("settings-sheet"))) back()
    }

    /** Compose reports a picked pill, whose role is a radio button, as checked rather than selected. */
    private fun picked(pill: UiObject2): Boolean = pill.isChecked || pill.isSelected

    /** A saved sign-in's choice reaches the computer; a body that stops answering submits its last saved answers, saying so. */
    private fun reviewedCardChoices() {
        val fixture = home("review-cards")
        val saved = fixture.getString("saved")
        val fallback = fixture.getString("fallback")
        showCard(saved)
        waitUntilEnabled(By.res("card-action-saved"), "Use my saved sign-in")
        picture("saved-sign-in-choice")
        reveal(By.res("card-action-saved"), "Use my saved sign-in").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(saved)), "The saved sign-in's card stayed")
        val accepted = home("card-state", method = "GET")
        requireThat(accepted.optJSONObject("saved")?.optJSONObject("ending")?.optString("actionId") == "saved", "The computer did not hear the saved sign-in's choice: ${accepted.opt("saved")}")
        showCard(fallback)
        waitUntilEnabled(By.res("card-action-keep"), "Keep this note")
        requireWordsOnPage("Keep the evening tide", "the card's own button", 20_000)
        tapWords("Keep the evening tide")
        requireWordsOnPage("Evening tide saved", "the page's answer to its button", 20_000)
        home("show-saved-past")
        var away = false
        fact("The saved sign-in's card opens again as a past card") {
            requireVisible(PAST, "the past card's mark")
            tap(By.res("card-aside"))
            away = true
        }
        // With no past card to stand in front of it, a relaunch takes the card's page away and back as a person can.
        if (!away) relaunch()
        showCard(fallback)
        fact("The card's changed field comes back with its page") {
            requireSoon("The harbour note did not come back as Evening tide", 20_000) { allWords().any { it.first == "Evening tide" } }
        }
        waitUntilEnabled(By.res("card-action-keep"), "Keep this note")
        requireWordsOnPage("Stop the chart", "the card's button that stops its page", 20_000)
        tapWords("Stop the chart")
        fact("A body that stops answering offers Retry and says its choices use the last saved answers") {
            requireVisible(By.res("retry-card"), "Retry", 20_000)
            requireVisible(By.text("Choices use the last saved answers. Retry to read the card again."), "the saved-answers line")
        }
        picture("saved-answer-recovery")
        reveal(By.res("card-action-keep"), "Keep this note").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(fallback)), "The stopped card stayed after its choice")
        val result = home("card-state", method = "GET")
        val answers = result.optJSONObject("fallback")?.optJSONArray("answers")
        fact("The choice carries the last saved answer") {
            requireThat(answers != null && answers.length() > 0 && strings(answers.getJSONObject(0).getJSONArray("values")) == listOf("Evening tide"), "The choice carried $answers")
        }
        val action = objects(result.getJSONArray("calls")).lastOrNull { it.optString("channel") == "inf:cards:act" }
        requireThat(action != null, "No choice reached the computer: ${result.opt("calls")}")
        val submission = action!!.getJSONArray("args").optJSONObject(4)
        fact("The choice says it read the last saved answers, with no fresh reading") {
            requireThat(submission?.optString("reading") == "fallback", "The choice's reading was ${submission?.opt("reading")}")
            requireThat(submission?.optString("questionsGap") == "no-fresh-reading", "The choice's gap was ${submission?.opt("questionsGap")}")
        }
        home("show-fallback-past")
        fact("The stopped card opens again as a past card") {
            requireVisible(PAST, "the past card's mark")
            picture("saved-answer-choice")
            tap(By.res("card-aside"))
        }
    }

    /** Taps words drawn in the card's page, which the WebView publishes as a node of their own. */
    private fun tapWords(words: String) {
        reveal(By.text(words), "\"$words\" in the card's page").tapWhenStill()
    }

    /** A note's Got it carries the field's words; a message sent while a past card shows names that card and no other. */
    private fun pastMessageContext() {
        val fixture = home("context-fixture")
        showCard(fixture.getString("title"))
        requireWordsOnPage("Read this chart with the next message.", "the note's body", 20_000)
        val words = fixture.getString("noteWords")
        reveal(By.res("card-reply"), "the note's reply")
        type(By.res("card-reply"), words)
        val keyboard = { instrumentation.uiAutomation.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } }
        tap(By.res("card-reply"))
        requireSoon("The keyboard never rose for the note's reply", condition = keyboard)
        fact("While the reply types, a tap on Got it only puts the keyboard down") {
            val gotIt = requireVisible(By.res("note-done"), "the note's Got it above the keyboard")
            picture("reply-typing-choice-quiet")
            gotIt.tapWhenStill()
            requireSoon("The keyboard stayed after the tap") { !keyboard() }
            picture("reply-typing-ended")
            requireThat(!device.wait(Until.gone(By.res("note-done")), 2_000), "A tap while the reply typed read the note")
            requireWords(By.res("card-reply"), words, "The reply after the tap")
        }
        if (keyboard()) back()
        reveal(By.res("note-done"), "the note's Got it").tapWhenStill()
        val read = home("context-read")
        fact("Got it carries the field's words to the note's author") {
            requireThat(read.optJSONArray("captainLines")?.let(::strings) == listOf(words), "The note's author read ${read.opt("captainLines")}")
        }
        home("show-context-past")
        fact("The read note opens again as a past card") { requireVisible(PAST, "the past card's mark") }
        sendMessage(fixture.getString("text"))
        val sent = home("context-sent")
        val payload = writes(sent).lastOrNull()?.optJSONArray("args")?.optJSONObject(0)
        requireThat(payload != null, "No message reached the computer: ${sent.opt("writes")}")
        fact("The message names the past card it was sent beside") {
            requireThat(payload!!.optString("pastCardId") == fixture.getString("id"), "It named the past card ${payload.opt("pastCardId")}")
        }
        fact("The message names no current card and no task") {
            requireThat(!payload!!.has("visibleCardId") || payload.isNull("visibleCardId"), "It named the card ${payload.opt("visibleCardId")}")
            requireThat(!payload.has("taskId") || payload.isNull("taskId"), "It named the task ${payload.opt("taskId")}")
        }
        picture("message-about-past-card")
        if (exists(PAST)) tap(By.res("card-aside"))
        requireSoon("The past note stayed after Hide") { !exists(PAST) }
        showCard(sent.getString("title"))
        fact("The answering card names the model that wrote it") {
            reveal(By.res("card-model"), "the card's writer")
            requireWords(By.res("card-model"), sent.getString("writer"), "The card's writer")
            appearances("firstmate-card-writer", By.res("card-model"), "The card's writer")
        }
    }

    /**
     * A press-and-hold on a photo, which the system picker reads as a preview, chooses nothing; once the preview closes,
     * one more tap chooses the photo and the message box shows it.
     */
    private fun photoReadiness() {
        tab("home")
        putPhotoInLibrary()
        val before = count(By.res("photo-chip"))
        // Beside a card the box at rest draws no Photos button; focus draws it.
        focusMessageBox()
        tap(By.res("photos-button"))
        requireVisible(PICKED_PHOTO, "a photo in the system's Photo Picker", 20_000).holdWhenStill()
        fact("A press-and-hold on a photo previews it and chooses nothing") {
            requireThat(!soon(3_000) { count(By.res("photo-chip")) > before }, "A press-and-hold chose the photo")
            requireAbsent(By.res("photos-button"), "The picker closed on a press-and-hold")
            picture("photo-picker-preview")
        }
        // The preview draws the photo across the screen over the picker's grid, and its own Add or Done leaves without a
        // pick; Back returns to the grid, where a tile is drawn well under half the screen's width.
        fun previewing() = device.findObjects(PICKED_PHOTO).any { it.visibleBounds.width() > device.displayWidth / 2 }
        if (previewing()) device.pressBack()
        requireSoon("The photo's preview never closed") { !previewing() && exists(PICKED_PHOTO) }
        device.findObject(PICKED_PHOTO).tapWhenStill()
        waitFor(PICKER_ADD, 5_000)?.tapWhenStill()
        fact("After the preview one more tap chooses the photo") {
            requireSoon("The photo's chip never showed", 30_000) { count(By.res("photo-chip")) > before }
        }
    }
}
