package com.getinfinitary.app.journeys

import android.os.Build
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inspector.WindowInspector
import androidx.javascriptengine.JavaScriptSandbox
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.app.SettingsScript
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.regex.Pattern

/**
 * The `settings-pages` part (scripts/android-test-plan.ts), what the iPhone's `testSettingsPages` checks: Settings shows
 * the computer's Projects, Intelligence, Runbooks, Usage and Automation in the computer's own words (docs/android.md,
 * "Settings pages in the computer's words"), with the changes the phone may make, and signing in, making, changing and
 * deleting stay on the computer. Community (docs/android/community.md) lists the runbooks and panels people share,
 * whose Add raises the computer's consent card here, and the project's own pages, which need no computer.
 *
 * Data: the test home starts on the Settings data (`tests/helpers/phoneSettings.ts`): four accounts, the allowance
 * readings of three, two projects, a few weeks of recorded usage and four automations, each written by the app's own
 * writers, and reads a public list of two runbooks, one of them added, and two panels from its own loopback address.
 * Completion: each page shows what the computer holds; each change made here is the computer's own afterwards
 * (`settings-state`); a new allowance reading reaches the open page, after the sandbox the script runs in has died; the
 * arrows, Tab and Enter reach and press every row; a phone that may only read, or that lost its computer, keeps the last
 * reading with its buttons off; and the script built the same page in the sandbox as in the web view, in the app's
 * language. Resources: this part's own emulator and test home; no account, sign-in or signing material.
 */
@RunWith(AndroidJUnit4::class)
class SettingsPagesJourney : TalkJourney() {
    // The app's own runner as the app left it: reading it sets nothing, so the language it speaks is the app's doing.
    private val script get() = requireNotNull(SettingsScript.running) { "The app made no Settings runner" }

    @After fun putTheTextSizeBack() {
        device.executeShellCommand("settings put system font_scale 1.0")
    }

    @Test fun showsTheComputersPages() {
        launchFresh()
        join()
        val start = home("settings-state", method = "GET")
        val rules = start.getJSONObject("rules")
        val morning = rules.getJSONObject("morning").getString("id")
        val weekly = rules.getJSONObject("weekly").getString("id")
        val draft = rules.getJSONObject("draft").getString("id")
        val once = rules.getJSONObject("once").getString("id")
        val books = start.getJSONObject("runbooks")
        val on = books.keys().asSequence().count { books.getBoolean(it) }

        // The list opens on its First mate side: the computer's row, then its five sections, each row saying its state
        // in the computer's words; Appearance waits on the This phone side (INF-14041).
        tap(By.res("settings-button"))
        val names = listOf("computer", "projects", "intelligence", "runbooks", "usage", "automation", "integrations", "community")
        val rows = names.map { By.res("settings-$it") }
        fact("The list shows the computer's sections in the computer's order") {
            for (row in rows) settingsReveal(row, "the $row row", 30_000)
            settingsToTop()
            // The list is longer than a small screen and moves as a lower row is shown, so each row is held against the
            // one over it in a single place of the list.
            for ((above, below) in rows.zipWithNext()) {
                val lower = settingsReveal(below, "$below").visibleBounds.top
                val upper = requireVisible(above, "$above, over $below").visibleBounds.top
                requireThat(upper < lower, "$below stands at $lower, over $above at $upper")
            }
            settingsToTop()
            requireThat(!exists(By.res("settings-appearance")), "Appearance shows on the First mate side")
        }
        rowSays("projects", "2 projects")
        rowSays("intelligence", "4 accounts · 1 needs a sign-in")
        rowSays("runbooks", "$on on · ${books.length() - on} off")
        rowSays("usage", "19.00M tokens · Last 30 days")
        rowSays("automation", "1 active · 1 paused")
        rowSays("community", "Runbooks and panels people share")
        settingsToTop()
        appearances("settings-pages", By.res("settings-computer"), "the Settings list")
        fact("The script ran in the sandbox where the system offers it, and in the web view otherwise") { engine() }

        intelligence()
        backToList()
        pressRow("automation")
        automation(morning, weekly, draft, once)
        backToList()
        pressRow("usage")
        usage()
        backToList()
        pressRow("projects")
        projects()
        backToList()
        pressRow("runbooks")
        runbooks()
        readOnly()
        away()
        backToList()
        textSize()
        arabic()
        community()
        requireEveryFact()
    }

    /**
     * The script's two ways give the same page: the page the shared runner last built is built again in a web view of its
     * own, from the same answers, and the two agree word for word. The runner's way follows what the system offers. A
     * process holds one sandbox at a time, so the journey reads only whether the system offers one: every system image the
     * check runs on that offers it runs a script past the transaction limit too. A page given up while its sandbox connects
     * leaves the next page in a sandbox.
     */
    private fun engine() {
        val context = instrumentation.targetContext
        val sandboxed = JavaScriptSandbox.isSupported()
        requireThat(script.way == if (sandboxed) "sandbox" else "web", "The pages were built in ${script.way}; the system offers the sandbox: $sandboxed")
        val (name, input) = requireNotNull(script.lastAsked) { "The runner built no page" }
        val shared = runBlocking { script.page(name, input) }
        val web = SettingsScript.webOnly(context)
        val other = runBlocking { web.page(name, input) }
        requireThat(web.way == "web", "The second runner built its page in ${web.way}")
        requireThat(shared == other, "The $name page differs between ${script.way} and the web view:\n$shared\n---\n$other")
        if (sandboxed) {
            // A page given up while its sandbox connects, as a closed page is: javascriptengine 1.1.1 keeps its own bound
            // flag set after a cancelled connect, which once left every later page in the web view.
            runBlocking {
                script.end()
                withTimeoutOrNull(1) { script.page(name, input) }
                script.page(name, input)
            }
            requireThat(script.way == "sandbox", "After a page was given up while its sandbox connected, the next was built in ${script.way}")
        }
    }

    private fun intelligence() {
        pressRow("intelligence")
        val summary = settingsReveal(By.res("intelligence-summary"), "Intelligence's summary")
        requireThat(summary.text == "4 accounts · 1 needs a sign-in", "Intelligence's summary reads \"${summary.text}\"")
        val accounts = listOf("personal", "work", "team", "metered").map { By.res("intelligence-account-acct_phone_$it") }
        fact("Intelligence lists the accounts in the computer's order") {
            // The sheet lists its parts in the order it draws them, but leaves out a part scrolled wholly out of sight,
            // so a small phone is read at the top and again with the last account in sight.
            val expected = listOf("personal", "work", "team", "metered").map { "intelligence-account-acct_phone_$it" }
            settingsToTop()
            val top = sheetParts().filter { it.startsWith("intelligence-account-") }
            settingsReveal(By.res(expected.last()), "the last account")
            val bottom = sheetParts().filter { it.startsWith("intelligence-account-") }
            for (order in listOf(top, bottom)) requireThat(order == expected.filter { it in order }, "The accounts stand in the order $order")
            requireThat((top + bottom).toSet() == expected.toSet(), "The page lists the accounts ${(top + bottom).distinct()}")
        }
        settingsToTop()
        fact("An account names its provider, its plan and its sign-in") {
            requireSoon("The personal account's words") { wordsIn(settingsReveal(accounts[0], "the personal account")).let { "Personal" in it && "Plus · ada@example.com" in it } }
        }
        fact("A meter names its window and how much is left") {
            requireThat(meter("session").startsWith("session, 74%"), "The session meter says \"${meter("session")}\"")
            requireThat(meter("weekly").startsWith("weekly, 62%"), "The weekly meter says \"${meter("weekly")}\"")
            // A stale reading keeps its last figure.
            requireThat(meter("credits").startsWith("credits, 57%"), "The credits meter says \"${meter("credits")}\"")
        }
        fact("The account's one verdict shows") { settingsReveal(By.res("intelligence-verdict-acct_phone_personal"), "the personal account's verdict") }
        fact("Signing in stays on the computer") {
            val signIn = settingsReveal(By.res("intelligence-sign-in-acct_phone_work"), "the work account's sign-in line")
            requireThat(signIn.text == "Sign in on Test Mac mini.", "The sign-in line reads \"${signIn.text}\"")
            requireThat(count(By.clazz("android.widget.Switch")) == 0, "Nothing on Intelligence changes an account")
            for (account in accounts) requireThat(settingsReveal(account, "$account").findObjects(By.clickable(true)).isEmpty(), "$account has something to press")
            requireWordsIn(By.res("intelligence-foot"), "Sign-ins stay on Test Mac mini.", whole = false)
        }
        // INF-10022: a pay-per-use account with no allowance reader says what it spent this month.
        fact("A pay-per-use account says what it spent this month") {
            requireWordsIn(By.res("intelligence-state-acct_phone_metered"), "About $0.0036 this month, estimated · 1 reply had no price", whole = false)
        }
        settingsToTop()
        appearances("settings-intelligence", By.res("intelligence-summary"), "Intelligence's summary")

        // The sandbox dies the way running out of memory ends it; the next reading, which Intelligence takes every ten
        // seconds, starts it again and still shows the computer's new allowance on the open page.
        val restarts = script.restarts
        val killed = script.way == "sandbox" && runBlocking { script.exhaustSandbox() }
        val later = home("settings-allowance").getInt("session")
        fact("A new allowance reading reaches the open page") {
            requireSoon("The session meter never said $later% left: \"${meter("session")}\"", 40_000) { meter("session").startsWith("session, $later%") }
        }
        if (killed) fact("The sandbox starts again after it dies") {
            requireThat(script.restarts > restarts, "The runner started no new sandbox: ${script.restarts} restarts")
            requireThat(script.way == "sandbox", "After its death the page was built in ${script.way}")
        }
        still("settings-intelligence-later")
        computers(accounts[0])
    }

    /**
     * INF-16373's approved plan, from the captain's "can we create tabs to organize different machines here?": with a
     * second computer that runs work, Intelligence picks one computer at a time, the first mate's first, and a computer
     * waiting for a sign-in or out of reach reads why to TalkBack, as its tab does on the computer.
     */
    private fun computers(first: BySelector) {
        settingsToTop()
        val group = By.res("intelligence-group-dev_phone_builder")
        fact("Intelligence opens on the first mate's computer and marks each computer that needs a look") {
            val home = settingsReveal(By.res("intelligence-computers-home"), "the first mate's computer's pick")
            val other = settingsReveal(By.res("intelligence-computers-dev_phone_builder"), "Builder Mac's pick")
            requireThat(home.visibleBounds.left < other.visibleBounds.left, "The first mate's computer comes first")
            requireThat(home.isChecked, "Intelligence opened on another computer")
            requireThat(home.spoken == "Test Mac mini: 4 accounts · 1 needs a sign-in", "The first mate's computer reads \"${home.spoken}\"")
            // Never reached since its computer started, Builder Mac reads connecting or out of reach.
            requireThat(other.spoken?.startsWith("Builder Mac: ") == true, "Builder Mac reads \"${other.spoken}\"")
            requireThat(!device.hasObject(group), "Another computer's accounts show before it is picked")
        }
        fact("Picking another computer shows its accounts alone") {
            device.findObject(By.res("intelligence-computers-dev_phone_builder")).tapWhenStill()
            settingsReveal(group, "Builder Mac's accounts")
            requireSoon("The first mate's computer's accounts still show") { !device.hasObject(first) }
            val away = settingsReveal(By.res("intelligence-away-dev_phone_builder"), "Builder Mac's away note").text
            val spoken = device.findObject(By.res("intelligence-computers-dev_phone_builder"))?.spoken
            requireThat(spoken == "Builder Mac: $away", "Builder Mac reads \"$spoken\" beside its note \"$away\"")
        }
        still("settings-intelligence-computers")
    }

    private fun automation(morning: String, weekly: String, draft: String, once: String) {
        val pauseAll = By.res("automation-pause-all")
        settingsReveal(pauseAll, "Pause all", 20_000)
        settingsToTop()
        // Each row: its name, its schedule, then its next run under its term, or its state alone when it has none.
        val rows = mapOf(
            morning to listOf("Morning summary", "Every day at 8:00 AM", "Next run"),
            weekly to listOf("Check for outdated packages", "Mondays at 9:30 AM", "Paused"),
            draft to listOf("Friday wrap-up", "Fridays at 4:00 PM", "Draft"),
            once to listOf("Release notes reminder", "Once, ", "Done"),
        )
        for ((id, words) in rows) fact("The $id rule's row") {
            val row = By.res("automation-rule-$id")
            settingsReveal(row, "the $id rule")
            // A row read while a refresh redraws it lists only some of its lines; the next reading has them all.
            var said = ""
            val whole = soon { wordsIn(device.findObject(row)).also { said = it }.let { now -> words.all { it in now } } }
            requireThat(whole, "The $id rule's row reads \"$said\", not all of $words")
        }
        fact("Each rule offers what the computer offers") {
            settingsReveal(By.res("automation-pause-$morning"), "Pause on the morning rule")
            settingsReveal(By.res("automation-resume-$weekly"), "Resume on the weekly rule")
            settingsReveal(By.res("automation-review-$draft"), "Review on the draft")
            for (action in listOf("pause", "resume", "review")) requireThat(!exists(By.res("automation-$action-$once")), "A finished rule offers $action")
        }
        requireWordsIn(By.res("automation-foot"), "Test Mac mini", whole = false)
        settingsToTop()
        // A small phone shows Pause all only below the rules, so the page's top is known by its first rule.
        appearances("settings-automation", By.res("automation-rule-$morning"), "The morning rule")

        // Down rests on the first rule, Right on its Pause, and Enter presses it.
        fact("The arrows reach a rule's Pause and Enter presses it") {
            keyTo(By.res("automation-rule-$morning"), KeyEvent.KEYCODE_DPAD_DOWN)
            keyTo(By.res("automation-pause-$morning"), KeyEvent.KEYCODE_DPAD_RIGHT)
            key(KeyEvent.KEYCODE_ENTER)
            settingsReveal(By.res("automation-resume-$morning"), "Resume after Pause", 20_000)
            keeps("rules.morning.state", "paused")
        }

        pressWhenOn(By.res("automation-resume-$weekly"))
        settingsReveal(By.res("automation-pause-$weekly"), "Pause after Resume", 20_000)
        keeps("rules.weekly.state", "enabled")

        // Pause all asks first; nothing changes until the question's own Pause all.
        pressWhenOn(pauseAll)
        val confirm = requireVisible(By.res("automation-pause-all-confirm"), "Pause all's question")
        keeps("rules.weekly.state", "enabled")
        still("settings-pause-all")
        confirm.tapWhenStill()
        settingsReveal(By.res("automation-resume-$weekly"), "Resume after Pause all", 20_000)
        keeps("rules.weekly.state", "paused")
        keeps("rules.morning.state", "paused")

        pressWhenOn(By.res("automation-rule-$morning"))
        fact("A rule's page names it, its state, its facts and its prompt as the first mate gets it") {
            requireWordsIn(By.res("rule-state"), "Paused")
            requireWordsIn(By.res("phone-settings-page-name"), "Morning summary")
            settingsReveal(By.text("Website"), "the rule's project")
            val prompt = wordsIn(settingsReveal(By.res("rule-prompt"), "the rule's prompt", 20_000))
            requireThat("Summarize what changed in the project since yesterday. It is " in prompt && "{{" !in prompt, "The prompt reads \"$prompt\"")
            settingsReveal(By.res("rule-resume"), "the rule's Resume")
            settingsReveal(By.res("rule-history-empty"), "the rule's empty history", 20_000)
        }
        settingsToTop()
        appearances("settings-rule", By.res("rule-state"), "the rule's state")
        // Escape from a keyboard leaves the page, as Back does.
        settingsTakesKeys()
        key(KeyEvent.KEYCODE_ESCAPE)
        settingsReveal(pauseAll, "Automation after Escape")

        pressWhenOn(By.res("automation-rule-$once"))
        fact("A rule that ran shows each run, its prompt folded until asked for") {
            requireWordsIn(By.res("rule-state"), "Done")
            requireWordsIn(By.res("phone-settings-page-name"), "Release notes reminder")
            val prompt = wordsIn(settingsReveal(By.res("rule-prompt"), "the rule's prompt", 20_000))
            requireThat("Remind me to send the release notes. It is " in prompt && "{{" !in prompt, "The prompt reads \"$prompt\"")
            val sent = settingsReveal(By.res(Pattern.compile("rule-run-prompt-[0-9]+")), "a run's prompt", 20_000)
            val run = By.res(Pattern.compile("rule-run-[0-9]+"))
            requireThat("Remind me to send the release notes." !in wordsIn(device.findObject(run)), "The prompt stays folded until asked for")
            sent.tapWhenStill()
            requireSoon("The run's prompt never opened") { "Remind me to send the release notes. It is " in wordsIn(device.findObject(run)) }
        }
        still("settings-rule-ran")
        // The phone's Back leaves the page, as the page's own Back does.
        back()
        settingsReveal(pauseAll, "Automation after Back")

        // A draft turns on only from the computer's review: Tab rests on Back, then on Turn on, and Enter presses it.
        pressWhenOn(By.res("automation-review-$draft"))
        val turnOn = By.res("review-turn-on")
        settingsReveal(turnOn, "the review's Turn on")
        fact("The review names the draft, its next runs and Back") {
            requireWordsIn(By.res("phone-settings-page-name"), "Turn on this automation?")
            requireWordsIn(By.res("review-rule"), "Friday wrap-up")
            settingsReveal(By.text("Next runs"), "the review's Next runs", 20_000)
            settingsReveal(By.res("review-back"), "the review's Back")
        }
        requireSoon("Turn on never lit", 20_000) { control(settingsReveal(turnOn, "the review's Turn on")).isEnabled }
        keeps("rules.draft.state", "draft")
        still("settings-review")
        keyTo(turnOn, KeyEvent.KEYCODE_TAB)
        key(KeyEvent.KEYCODE_ENTER)
        settingsReveal(By.res("automation-pause-$draft"), "Pause on the draft once it is on", 20_000)
        keeps("rules.draft.state", "enabled")
        // Making, changing and deleting a rule stay on the computer.
        for (words in listOf("New automation", "Edit", "Delete")) requireThat(!exists(By.text(words)), "Automation offers $words")
    }

    private fun usage() {
        val total = By.res("usage-total")
        settingsReveal(total, "Usage's total")
        requireWordsIn(total, "19.00M", whole = false)
        fact("Usage names where the tokens went and the milestone") {
            requireWordsIn(By.res("usage-where-firstmate"), "First mate", whole = false)
            requireWordsIn(By.res("usage-milestone"), "8 tasks finished", whole = false)
            requireThat(count(By.clazz("android.widget.Switch")) == 0, "Usage only shows")
        }
        settingsToTop()
        appearances("settings-usage", total, "Usage's total")
        choose(By.res("usage-unit"), "Estimated $")
        requireWordsIn(total, "$29.54", whole = false)
        // The period is one stop: the right arrow moves it one along.
        fact("The arrows move the period") {
            requireThat(segment(By.res("usage-period"), "Last 30 days").chosen, "Last 30 days is the period")
            keyTo(By.res("usage-period"), KeyEvent.KEYCODE_TAB)
            key(KeyEvent.KEYCODE_DPAD_RIGHT)
            requireSoon("All recorded time never became the period", 20_000) { segment(By.res("usage-period"), "All recorded time").chosen }
            requireWordsIn(total, "$29.54", whole = false)
        }
    }

    private fun projects() {
        val website = By.res("project-phone-website")
        requireWordsIn(website, "Website", whole = false)
        requireWordsIn(By.res("project-phone-app"), "Field notes", whole = false)
        requireWordsIn(By.res("projects-foot"), "Test Mac mini", whole = false)
        appearances("settings-projects", website, "the Website project")
        pressWhenOn(website)
        val rigor = By.res("project-rigor")
        settingsReveal(rigor, "the project's rigor")
        requireThat(segment(rigor, "Default").chosen, "The project's rigor is Default")
        requireWordsIn(By.res("phone-settings-page-name"), "Website")
        settingsToTop()
        appearances("settings-project", By.res("phone-settings-page-name"), "the project's name")

        // Every project starts at Ask me for its decision cards (the approved plan for issue #287). The arrows rest on
        // Decision cards, where the right arrow chooses Recommend defaults, then on Rigor, where it chooses Careful.
        val cards = By.res("project-decision-cards")
        settingsReveal(cards, "the project's decision cards")
        requireThat(segment(cards, "Ask me").chosen, "Decision cards start at Ask me")
        settingsToTop()
        fact("The arrows choose a project's decision cards and rigor") {
            keyTo(cards, KeyEvent.KEYCODE_DPAD_DOWN)
            key(KeyEvent.KEYCODE_DPAD_RIGHT)
            requireSoon("Recommend defaults never became the choice", 20_000) { segment(cards, "Recommend defaults").chosen }
            keeps("projects.phone-website.decisionCards", "recommend")
            settingsReveal(rigor, "the project's rigor")
            requireSoon("Rigor never took input again", 20_000) { segment(rigor, "Careful").isEnabled }
            keyTo(rigor, KeyEvent.KEYCODE_DPAD_DOWN)
            key(KeyEvent.KEYCODE_DPAD_RIGHT)
            requireSoon("Careful never became the rigor", 20_000) { segment(rigor, "Careful").chosen }
            keeps("projects.phone-website.rigor", "reviewed")
        }

        // Every control of a project waits while one of its changes waits for the computer's answer, so each tap after a
        // change waits for its control to take input.
        val asks = By.res("project-asks")
        settingsReveal(asks, "Ask before merging")
        requireSoon("It asks before merging") { device.findObject(asks)?.isChecked == true }
        pressWhenOn(asks)
        requireSoon("Ask before merging never turned off", 20_000) { device.findObject(asks)?.isChecked == false }
        keeps("projects.phone-website.autonomy", "true")

        // Issue #1391's approved plan: one switch a project, and what on and off do behind its info mark.
        val notes = By.res("project-merge-notes")
        settingsReveal(notes, "the merge notes switch")
        requireSoon("Merge notes start on") { device.findObject(notes)?.isChecked == true }
        pressWhenOn(By.res("project-merge-notes-info"))
        requireWordsIn(By.res("project-merge-notes-info-words"), "Off, it leaves none", whole = false)
        appearances("settings-project-merge-notes", By.res("project-merge-notes-info-words"), "what the merge notes switch does")
        takesKeys("project-merge-notes-info-words")
        device.pressBack()
        requireThat(waitForGone(By.res("project-merge-notes-info-words")), "Back never closed what the merge notes switch does")
        pressWhenOn(notes)
        requireSoon("Merge notes never turned off", 20_000) { device.findObject(notes)?.isChecked == false }
        keeps("projects.phone-website.mergeNotes", "false")

        val local = By.res("project-delivery-local-only")
        pressWhenOn(local)
        requireSoon("Local only never became the place", 20_000) { device.findObject(local)?.chosen == true }
        keeps("projects.phone-website.delivery", "local-only")

        // A cost limit of its own starts at the app's amount; a typed one is kept as typed.
        choose(By.res("project-cost"), "Own amount")
        val amount = By.res("project-cost-field")
        settingsReveal(amount, "the amount field", 20_000)
        val save = By.res("project-cost-save")
        requireThat(!control(settingsReveal(save, "Save")).isEnabled, "Nothing to save until the amount changes")
        type(amount, "75")
        pressWhenOn(save)
        keeps("projects.phone-website.costLimit.usd", "75")
        requireSoon("Save never went off after the computer kept the amount", 20_000) { !control(settingsReveal(save, "Save")).isEnabled }
        requireThat(!exists(By.res("phone-settings-problem")), "A change did not go through")
        if (device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")) back()
        pressWhenOn(By.res("settings-back"))
        settingsReveal(website, "Projects after Back")
    }

    private fun runbooks() {
        val first = By.res("runbook-sequences")
        val second = By.res("runbook-delivery")
        requireThat(settingsReveal(second, "the delivery runbook").isChecked, "The delivery runbook is on")
        requireWordsIn(By.res("runbooks-foot"), "Test Mac mini", whole = false)
        settingsToTop()
        appearances("settings-runbooks", first, "the first runbook")
        pressWhenOn(second)
        requireSoon("The delivery runbook never turned off", 20_000) { device.findObject(second)?.isChecked == false }
        keeps("runbooks.delivery", "false")
        // Down rests on the first runbook, and Enter turns its switch, each time once its last change was answered.
        fact("The arrows reach a runbook and Enter turns it") {
            keyTo(first, KeyEvent.KEYCODE_DPAD_DOWN)
            key(KeyEvent.KEYCODE_ENTER)
            requireSoon("The first runbook never turned off", 20_000) { device.findObject(first)?.isChecked == false }
            keeps("runbooks.sequences", "false")
            waitUntilEnabled(first, "the first runbook's switch")
            key(KeyEvent.KEYCODE_ENTER)
            requireSoon("The first runbook never turned on", 20_000) { device.findObject(first)?.isChecked == true }
            keeps("runbooks.sequences", "true")
        }
        addedRunbook()
        projectRunbooks()
    }

    /**
     * INF-17153's approved plan, part "updates-and-withdrawals": a runbook added from Community names its author and
     * version and says a newer one is listed. Update puts the update's card up on the phone, Update it brings the new
     * version in, and Remove asks once before the computer removes it.
     */
    private fun addedRunbook() {
        val book = By.res("runbook-standup-notes")
        val remove = By.res("runbook-remove-standup-notes")
        settingsReveal(remove, "the added runbook's Remove")
        requireWordsIn(By.res("runbook-from-standup-notes"), "By ana-r", whole = false)
        requireWordsIn(By.res("runbook-from-standup-notes"), "version 1.0.0", whole = false)
        requireSoon("The added runbook's Update never showed", 20_000) { device.findObject(By.res("runbook-update-standup-notes")) != null }
        appearances("settings-runbooks-added", remove, "the added runbook's Remove")
        pressWhenOn(By.res("runbook-update-standup-notes"))
        requireVisible(By.text("Its card is waiting for your answer."), "the row saying its card waits", 20_000)
        backToList()
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Settings closes on the update's card")
        val card = "Update Standup notes?"
        val take = By.res("card-action-add")
        showCard(card)
        waitForShownBodyRevealed()
        picture("settings-runbook-update-card")
        keeps("runbookVersions.standup-notes", "1.0.0")
        reveal(take, "Update it")
        waitUntilEnabled(take, "Update it")
        reveal(take, "Update it").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(card), 20_000), "The answered card leaves the phone")
        keeps("runbookVersions.standup-notes", "1.1.0")

        tap(By.res("settings-button"))
        pressRow("runbooks")
        settingsReveal(remove, "the added runbook's Remove")
        requireWordsIn(By.res("runbook-from-standup-notes"), "version 1.1.0", whole = false)
        requireThat(waitForGone(By.res("runbook-update-standup-notes"), 10_000), "Update goes once the newest version is in")
        pressWhenOn(remove)
        requireVisible(By.res("runbook-remove-keep"), "the question's Keep", 20_000).tapWhenStill()
        keeps("runbooks.standup-notes", "true")
        pressWhenOn(remove)
        requireVisible(By.res("runbook-remove-confirm"), "the question's Remove", 20_000).tapWhenStill()
        requireSoon("The added runbook never left the page", 20_000) { device.findObject(book) == null }
        keeps("runbooks.standup-notes", null)
    }

    /**
     * INF-14675's approved plan, part 1, done-when 7: From your projects lists the runbooks the website's own files
     * bring, one only offered, off, and one whose change waits for Apply.
     */
    private fun projectRunbooks() {
        val release = "release@phone-website"
        val apply = By.res("runbook-apply-$release")
        requireThat(!settingsReveal(By.res("runbook-review@phone-website"), "the offered runbook").isChecked, "The offered runbook is off")
        requireThat(settingsReveal(By.res("runbook-$release"), "the added runbook").isChecked, "The added runbook is on")
        requireWordsIn(By.res("runbook-from-$release"), "From Website at", whole = false)
        appearances("settings-runbooks-projects", apply, "the waiting change")
        keeps("runbookChanges.release", "waiting")
        pressWhenOn(apply)
        requireSoon("The waiting change never applied", 20_000) { device.findObject(apply) == null }
        keeps("runbookChanges.release", "none")
        settingsToTop()
    }

    /**
     * INF-17153's approved plan, "Community on the phone apps": the rows people share with their search, a refused add's
     * reason, out of reach, and Add, which closes Settings on the computer's own consent card.
     */
    private fun community() {
        tap(By.res("settings-button"))
        pressRow("community")
        val recap = By.res("community-item-evening-recap")
        val clock = By.res("community-item-tokyo-clock")
        val addRecap = By.res("community-add-evening-recap")
        fact("A shared runbook names its author, its version and what it does, over the panels") {
            for (words in listOf("Evening recap", "by ana-r · v1.0.0", "Gathers what each task did today into one evening note.")) {
                requireWordsIn(recap, words, whole = false)
            }
            settingsToTop()
            val top = settingsReveal(recap, "the shared runbook").visibleBounds.top
            requireThat(top < settingsReveal(clock, "the shared panel").visibleBounds.top, "A panel stands over the runbooks")
        }
        settingsToTop()
        appearances("settings-community", recap, "the shared runbook")

        val field = By.res("community-find")
        fact("The search keeps the rows that hold every word, and says when none does") {
            type(field, "tokyo clock")
            requireSoon("The runbook still shows for another item's words") { !exists(recap) }
            settingsReveal(clock, "the panel the words name")
            type(field, "abacus")
            requireWordsIn(By.res("community-none"), "Nothing shared matches “abacus”.")
            still("settings-community-none")
            requireVisible(field, "the search").text = ""
            settingsReveal(recap, "the shared runbook once the search is empty")
        }
        keyboardDownIfUp()
        pressWhenOn(By.res("community-add-lost-clock"))
        fact("An add the computer refuses says why on its row, and no card goes up") {
            requireWordsIn(By.res("community-error-lost-clock"), "Its files could not be fetched. Try again later.")
            keeps("shared.asks", "0")
        }

        home("offline")
        fact("Out of reach the rows stay, nothing can be added, and the project's pages still open") {
            settingsReveal(addRecap, "Add on the runbook")
            requireSoon("Add stayed on out of reach", OUT_OF_REACH_MS + REACH_MS) { device.findObject(addRecap)?.let { !control(it).isEnabled } == true }
            requireWordsIn(By.res("community-notice"), "Test Mac mini is out of reach, so nothing can be added now.")
            for (link in listOf("github", "discord", "x")) {
                requireThat(control(settingsReveal(By.res("community-$link"), "$link's Open")).isEnabled, "$link waits for the computer")
            }
        }
        still("settings-community-away")
        backInReach { home("online") }

        settingsToTop()
        pressWhenOn(addRecap)
        val card = By.res("card-title").text("Add Evening recap?")
        requireVisible(card, "the runbook's consent card", REACH_MS)
        requireThat(waitForGone(By.res("settings-sheet")), "Settings stayed over the card")
        waitForShownBodyRevealed()
        still("settings-community-card")
        keeps("shared.asks", "1")
        keeps("shared.added.evening-recap", "false")
        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-action-add") }
        tap(By.res("card-action-add").enabled(true))
        requireThat(waitForGone(card, REACH_MS), "The consent card stayed after Add it")
        keeps("shared.added.evening-recap", "true")
    }

    /**
     * A computer that this phone may only read: the pages still show, and every switch and button is off. The test home
     * then takes the phone back as a computer of its own version.
     */
    private fun readOnly() {
        val first = By.res("runbook-sequences")
        home("read-only")
        fact("A phone that may only read shows the pages with their buttons off") {
            requireSoon("The runbook's switch stayed on for a phone that only reads", OUT_OF_REACH_MS + REACH_MS) {
                device.findObject(first)?.let { !it.isEnabled } == true
            }
            requireThat(device.findObject(first).isChecked, "The page keeps the computer's reading")
            // A switch that is off takes no press, so nothing is on its way once the press is drawn; PhoneSettingsTest
            // owns that no page sends a change from such a phone.
            pressWhenShown(first)
            CardNodes.awaitSettled()
            requireThat(device.findObject(first).isChecked, "The press turned a switch that is off")
            keeps("runbooks.sequences", "true")
        }
        still("settings-read-only")
        backToList()
        pressRow("automation")
        fact("A phone that may only read shows Automation with its buttons off") {
            settingsReveal(By.res("automation-pause-all"), "Pause all for a phone that only reads", 20_000)
            requireSoon("Pause all stayed on for a phone that only reads") { !control(device.findObject(By.res("automation-pause-all"))).isEnabled }
            settingsToTop()
            val actions = device.findObjects(By.res(RULE_ACTION))
            requireThat(actions.isNotEmpty(), "No rule shows its button")
            requireThat(actions.none { control(it).isEnabled }, "A rule's button stayed on for a phone that only reads")
        }
        backToList()
        pressRow("projects")
        pressWhenOn(By.res("project-phone-website"))
        fact("A phone that may only read shows a project with its choices off") {
            val rigor = settingsReveal(By.res("project-rigor"), "the project's rigor")
            requireThat(!segment(By.res("project-rigor"), "Careful").isEnabled, "Rigor's choices stayed on for a phone that only reads, in $rigor")
            requireThat(!control(settingsReveal(By.res("project-delivery-local-only"), "local merge")).isEnabled, "Where changes go stayed on")
            requireThat(!control(settingsReveal(By.res("project-asks"), "Ask before merging")).isEnabled, "Ask before merging stayed on")
        }
        backToList()
        pressRow("community")
        fact("A phone that may only read shows what people share with Add off") {
            val add = settingsReveal(By.res("community-add-evening-recap"), "Add for a phone that only reads", 20_000)
            requireThat(!control(add).isEnabled, "Add stayed on for a phone that only reads")
        }
        still("settings-community-read-only")
        backToList()
        pressRow("runbooks")
        home("offline")
        backInReach { home("online") }
        settingsReveal(first, "the first runbook")
        requireSoon("The runbook's switch never came back on once the phone could change things again", REACH_MS) {
            device.findObject(first)?.isEnabled == true
        }
    }

    /** Out of reach, the open page keeps its last reading and changes nothing until the computer comes back. */
    private fun away() {
        val first = By.res("runbook-sequences")
        home("offline")
        fact("Out of reach the page keeps its last reading, its switches off") {
            requireSoon("The runbook's switch stayed on out of reach", OUT_OF_REACH_MS + REACH_MS) { device.findObject(first)?.let { !it.isEnabled } == true }
            requireThat(device.findObject(first).isChecked, "The page keeps its last reading")
            requireWordsIn(By.res("runbooks-foot"), "Test Mac mini", whole = false)
        }
        still("settings-away")
        backInReach { home("online") }
        settingsReveal(first, "the first runbook")
        requireSoon("The runbook's switch never came back on once back in reach", REACH_MS) { device.findObject(first)?.isEnabled == true }
    }

    /**
     * Runs `restart` on the test home and waits until the phone has reached the home it starts, as TalkDraftsJourney's
     * switchHome does: a switch's check then waits on the page alone, never on the phone's redial.
     */
    private fun backInReach(restart: () -> Unit) {
        val before = readings().getInt("connections")
        restart()
        requireSoon("The phone never reached the test home again", OUT_OF_REACH_MS + REACH_MS) { readings().getInt("connections") > before }
    }

    /** At twice the text size every page still reads whole. */
    private fun textSize() {
        // The activity is made again for the new text size, so the pictures wait until the list is drawn at twice the size:
        // one taken sooner catches the old window fading out over the new.
        settingsToTop()
        val plain = settingsReveal(By.res("settings-computer"), "the computer's row at the plain text size").visibleBounds.height()
        device.executeShellCommand("settings put system font_scale 2.0")
        requireSoon("The text never grew to twice its size, in the one window left", 20_000) {
            settingsWindows() == 1 && device.findObject(By.res("settings-computer"))?.visibleBounds?.height()?.let { it > plain } == true
        }
        CardNodes.awaitSettled()
        settingsReveal(By.res("settings-intelligence"), "Intelligence's row at twice the text size", 20_000)
        settingsToTop()
        still("settings-pages-200")
        pressRow("intelligence")
        settingsReveal(By.res("intelligence-account-acct_phone_personal"), "the first account at twice the text size")
        still("settings-intelligence-200")
        backToList()
        pressRow("automation")
        settingsReveal(By.res("automation-pause-all"), "Pause all at twice the text size", 20_000)
        settingsToTop()
        still("settings-automation-200")
        backToList()
        otherPages("200", "at twice the text size")
        // The activity is made again for the new text size and restores the sheet as it saved it, so the next step's
        // Back waits until the list is drawn at the plain size.
        val large = settingsReveal(By.res("settings-computer"), "the computer's row at twice the text size").visibleBounds.height()
        device.executeShellCommand("settings put system font_scale 1.0")
        requireSoon("The text never came back to its plain size", 20_000) {
            device.findObject(By.res("settings-computer"))?.visibleBounds?.height()?.let { it < large } == true
        }
    }

    /** In Arabic the script words every page in Arabic, and the pages run right to left. */
    private fun arabic() {
        back()
        requireThat(waitForGone(By.res("settings-sheet")), "Settings never closed")
        speak("ar")
        tap(By.res("settings-button"))
        val row = By.res("settings-intelligence")
        settingsReveal(row, "Intelligence's row in Arabic", 30_000)
        fact("The script speaks the app's language") {
            requireThat(script.language == "ar", "The script speaks ${script.language}")
            requireSoon("Intelligence's row still reads English") { "accounts" !in wordsIn(device.findObject(row)) }
        }
        settingsToTop()
        still("settings-pages-ar")
        pressRow("intelligence")
        settingsReveal(By.res("intelligence-summary"), "Intelligence's summary in Arabic")
        still("settings-intelligence-ar")
        backToList()
        pressRow("automation")
        settingsReveal(By.res("automation-pause-all"), "Pause all in Arabic", 20_000)
        settingsToTop()
        still("settings-automation-ar")
        backToList()
        otherPages("ar", "in Arabic")
        back()
        speak("")
    }

    /** Usage, Projects, a project, Runbooks, a rule's page and Community, each pictured as `settings-<page>-<suffix>`. */
    private fun otherPages(suffix: String, how: String) {
        pressRow("usage")
        settingsReveal(By.res("usage-total"), "Usage's total $how", 20_000)
        settingsToTop()
        still("settings-usage-$suffix")
        // At twice the text size the period's words no longer fit side by side on a phone's sheet: its choices stack, left
        // and right still step them, and up leaves the set without changing it. The tablet's wider sheet keeps them in a row.
        if (suffix == "200" && argument("shape") == "compact") fact("Left and right step a stacked period, and up leaves it $how") {
            val period = By.res("usage-period")
            requireThat(segment(period, "Last 7 days").visibleBounds.top != segment(period, "All recorded time").visibleBounds.top,
                "The period's choices stay side by side $how")
            keyTo(period, KeyEvent.KEYCODE_TAB)
            key(KeyEvent.KEYCODE_DPAD_LEFT)
            requireSoon("Last 30 days never became the period", 20_000) { segment(period, "Last 30 days").chosen }
            key(KeyEvent.KEYCODE_DPAD_RIGHT)
            requireSoon("All recorded time never came back", 20_000) { segment(period, "All recorded time").chosen }
            key(KeyEvent.KEYCODE_DPAD_UP)
            requireSoon("Up stayed on the stacked period", 20_000) { device.findObject(period)?.isFocused == false }
            requireThat(segment(period, "All recorded time").chosen, "Up changed the stacked period")
        }
        backToList()
        pressRow("projects")
        settingsReveal(By.res("project-phone-website"), "the Website project $how", 20_000)
        settingsToTop()
        still("settings-projects-$suffix")
        pressWhenOn(By.res("project-phone-website"))
        settingsReveal(By.res("project-rigor"), "the project's rigor $how")
        settingsToTop()
        still("settings-project-$suffix")
        // Decision cards, rigor and the cost limit, the choices that stack at a large text size, sit below the first screen.
        settingsReveal(By.res("project-cost"), "the project's cost limit $how")
        settingsToBottom()
        still("settings-project-choices-$suffix")
        settingsToTop()
        backToList()
        pressRow("runbooks")
        settingsReveal(By.res("runbook-sequences"), "the first runbook $how", 20_000)
        settingsToTop()
        still("settings-runbooks-$suffix")
        backToList()
        pressRow("automation")
        pressWhenOn(By.res(Pattern.compile("automation-rule-.+")))
        settingsReveal(By.res("rule-state"), "a rule's state $how", 20_000)
        settingsToTop()
        still("settings-rule-$suffix")
        backToList()
        pressRow("community")
        settingsReveal(By.res("community-item-evening-recap"), "the shared runbook $how", 20_000)
        settingsToTop()
        still("settings-community-$suffix")
        backToList()
    }

    // ---- Helpers

    private fun meter(id: String): String =
        runCatching {
            // The meter's tag and its spoken words sit on two nodes of the same place, the words on the inner one.
            val meter = settingsReveal(By.res("intelligence-meter-$id"), "the $id meter")
            meter.contentDescription ?: meter.findObject(By.desc(Pattern.compile(".+")))?.contentDescription.orEmpty()
        }.getOrDefault("")

    private fun rowSays(name: String, words: String) = fact("The $name row says \"$words\"") {
        requireSoon("The $name row reads \"${wordsIn(device.findObject(By.res("settings-$name")))}\"", 20_000) {
            words in wordsIn(settingsReveal(By.res("settings-$name"), "the $name row"))
        }
    }

    private fun requireWordsIn(selector: BySelector, words: String, whole: Boolean = true) {
        requireSoon("$selector reads \"${runCatching { wordsIn(device.findObject(selector)) }.getOrDefault("")}\", not \"$words\"", 20_000) {
            val said = wordsIn(settingsReveal(selector, "$selector"))
            if (whole) said == words else words in said
        }
    }

    /** A choice of a segmented control by its words. */
    // Compose reports a selected radio button as checked, a selected tab as selected.
    private val UiObject2.chosen get() = isChecked || isSelected

    /**
     * What TalkBack says on focusing this choice: its own words, or those of the one part drawn inside it that holds
     * words. Compose publishes a clickable choice's description on a node of its own within the choice's touch area,
     * which holds no focus of its own, so TalkBack reads it with the choice.
     */
    private val UiObject2.spoken: String?
        get() = contentDescription ?: visibleBounds.let { area ->
            device.findObjects(By.desc(Pattern.compile(".+"))).filter { area.contains(it.visibleBounds) }
                .mapNotNull { it.contentDescription }.singleOrNull()
        }

    // A chosen segment reads as not clickable, so the segment is found by its own tag, never by walking up to a clickable node.
    private fun segment(control: BySelector, words: String): UiObject2 {
        val choices = requireVisible(By.copy(control).hasDescendant(By.text(words)), "$words in $control")
        return choices.findObject(By.res(Pattern.compile(Pattern.quote(choices.resourceName) + "-.+")).hasDescendant(By.text(words)))
            ?: throw AssertionError("$words in $control has no segment of its own\n${dump()}")
    }

    private fun choose(control: BySelector, words: String) {
        settingsReveal(control, "$control")
        requireSoon("$words in $control never took input", 20_000) { segment(control, words).isEnabled }
        segment(control, words).tapWhenStill()
        requireSoon("$words never became the choice in $control", 20_000) { segment(control, words).chosen }
    }

    private fun pressRow(name: String) {
        settingsToTop()
        pressWhenOn(By.res("settings-$name"))
        requireVisible(By.res("settings-back"), "the $name page", 20_000)
    }

    // The list has no Back, so pressing Back while one shows never goes past the list.
    private fun backToList() {
        settingsToTop()
        // Back to Settings is pressed through its node, never at its place on the screen: on a busy emulator the screen's
        // reading still held Back a second after a press had taken the sheet to the list, and a second tap there landed
        // on the list and closed the sheet. A node the list no longer holds takes no press, and a second press that does
        // land leaves the list where it is. The node is reached too when a focused field, such as a project's cost
        // amount, scrolls the page back down to itself after a scroll to the top.
        repeat(3) {
            val back = sheetPart("settings-back") ?: return@repeat
            back.tapWhenStill()
            waitForGone(By.res("settings-back"), 5_000)
        }
        settingsReveal(By.res("settings-computer"), "the Settings list")
    }

    private fun sheetPart(id: String): AccessibilityNodeInfo? =
        instrumentation.uiAutomation.windows.firstNotNullOfOrNull { partIn(it.root, id) }

    private fun partIn(node: AccessibilityNodeInfo?, id: String): AccessibilityNodeInfo? {
        node ?: return null
        if (node.viewIdResourceName == id) return node
        for (index in 0 until node.childCount) partIn(node.getChild(index), id)?.let { return it }
        return null
    }

    private fun settingsTakesKeys() = takesKeys("settings-sheet")

    /**
     * Waits until one window shows `id` and holds the keys. `night` returns once the activity made again is resumed,
     * but the sheet is a window of its own that takes the focus a moment later, and the leaving sheet's window can still
     * show the page beside it; a key sent before then is lost.
     */
    private fun takesKeys(id: String) {
        requireSoon("The window showing $id never held the keys alone", 20_000) {
            instrumentation.uiAutomation.windows.filter { partIn(it.root, id) != null }.singleOrNull()?.isFocused == true
        }
    }

    /** The ids of the open Settings page's parts, in the order the sheet lists them. */
    private fun sheetParts(): List<String> {
        val ids = mutableListOf<String>()
        fun walk(node: AccessibilityNodeInfo?) {
            node ?: return
            node.viewIdResourceName?.let(ids::add)
            for (index in 0 until node.childCount) walk(node.getChild(index))
        }
        walk(settingsSheet())
        return ids
    }

    /** Presses something once it shows and takes input. */
    private fun pressWhenOn(selector: BySelector) {
        settingsReveal(selector, "$selector", 20_000)
        requireSoon("$selector never took input", 20_000) { device.findObject(selector)?.let { control(it).isEnabled } == true }
        device.findObject(selector).tapWhenStill()
    }

    private fun pressWhenShown(selector: BySelector) {
        settingsReveal(selector, "$selector").tapWhenStill()
    }

    /** What the computer holds at a dotted path of `settings-state`, null for nothing there, read once the page showed the change. */
    private fun keeps(path: String, expected: String?) {
        var kept: String? = null
        val same = soon(20_000) {
            var value: Any? = home("settings-state", method = "GET")
            for (part in path.split(".")) value = (value as? JSONObject)?.opt(part)
            kept = when (value) {
                is Double -> if (value == Math.rint(value)) value.toLong().toString() else value.toString()
                else -> value?.toString()
            }
            kept == expected
        }
        requireThat(same, "The computer keeps $path = $kept, not $expected")
    }

    private fun key(code: Int) {
        device.pressKeyCode(code)
        CardNodes.awaitSettled()
    }

    /** Presses `code` until `selector` holds the keyboard's focus, as a person steps with the arrows or Tab. */
    private fun keyTo(selector: BySelector, code: Int) {
        val stops = mutableListOf<String>()
        repeat(MOST_KEYS) {
            if (runCatching { focusedIn(selector) }.getOrNull() == true) return
            stops += runCatching { focusedStop() }.getOrElse { "a stop redrawn as it was read" }
            key(code)
        }
        requireThat(focusedIn(selector), "${KeyEvent.keyCodeToString(code)} never reached $selector, only ${stops.distinct()}")
    }

    private fun focusedStop(): String = device.findObject(By.focused(true))?.let { stop ->
        "${stop.resourceName ?: stop.contentDescription ?: stop.findObject(By.desc(Pattern.compile(".+")))?.contentDescription ?: stop.className} at ${stop.visibleBounds.toShortString()}"
    } ?: "nothing focused"

    // A switch's row is tagged around the switch, which is the part that takes the focus.
    // Compose need not send a scroll event when instrumentation is the only accessibility listener, so a stop that a key
    // scrolled into view can be missing from the cached nodes.
    private fun focusedIn(selector: BySelector): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) instrumentation.uiAutomation.clearCache()
        return device.findObject(selector)?.let { it.isFocused || it.findObject(By.focused(true)) != null } == true
    }

    // A page's nodes are found once it is laid out, which on an emulator drawing in software can be a frame or more
    // before the screen shows it: a picture taken then caught the page it left. Each picture waits until every window
    // of the app has handed the display a frame drawn after this point.
    private fun still(name: String) {
        val committed = CountDownLatch(1)
        instrumentation.runOnMainSync {
            val windows = WindowInspector.getGlobalWindowViews()
            val left = AtomicInteger(windows.size)
            for (window in windows) {
                window.viewTreeObserver.registerFrameCommitCallback { if (left.decrementAndGet() == 0) committed.countDown() }
                window.invalidate()
            }
        }
        requireThat(committed.await(WAIT_MS, TimeUnit.MILLISECONDS), "The app never drew a frame for $name")
        picture(name)
    }

    private companion object {
        /** A rule row's own button (`automation-<action>-<rule>`), never Pause all. */
        val RULE_ACTION: Pattern = Pattern.compile("automation-(pause|resume|review|apply)-(?!all\\b).+")
        const val MOST_KEYS = 30
    }
}
