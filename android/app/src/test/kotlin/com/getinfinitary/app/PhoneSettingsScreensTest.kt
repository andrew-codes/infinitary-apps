package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.getinfinitary.kit.ApprovalKey
import com.getinfinitary.kit.ApprovalKeys
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneAutomationPage
import com.getinfinitary.kit.PhoneDotTone
import com.getinfinitary.kit.PhoneIntelligencePage
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneKeptMacs
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneProjectsPage
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneRuleAction
import com.getinfinitary.kit.PhoneRunbooksPage
import com.getinfinitary.kit.PhoneSecrets
import com.getinfinitary.kit.PhoneSettings
import com.getinfinitary.kit.SettingsHome
import com.getinfinitary.kit.SecretsHome
import com.getinfinitary.kit.StandInComputer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneSettingsScreensTest : PhoneScreenFixture() {
    /** INF-14041: the list opens on its First mate side with the computer; This phone holds Appearance and About's version. */
    @Test fun settingsOffersTheComputerAppearanceAndVersion() {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-sheet").assertIsDisplayed()
        compose.onNodeWithTag("settings-computer").assertIsDisplayed()
        compose.onNodeWithTag("settings-appearance").assertDoesNotExist()
        picture("settings")
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-computer").assertDoesNotExist()
        picture("settings-this-phone")
        compose.onNodeWithTag("settings-about").performClick()
        compose.onNodeWithTag("settings-version").assertExists()
        compose.onNodeWithTag("settings-back").performClick()
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("phone-theme").assertExists()
        picture("settings-appearance")
    }

    /**
     * INF-15150: Back on a Settings page starts with an arrow pointing toward the side it goes back to, as the iPhone's
     * turned-over row chevron does: left in English, and in Arabic right.
     */
    private fun settingsBackPoints(way: Pointing, name: String) {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("settings-back").assertIsDisplayed()
        picture(name)
        assertEquals(way, compose.onNodeWithTag("back-chevron", useUnmergedTree = true).pointing())
    }

    @Test fun settingsBackPointsLeftInEnglish() = settingsBackPoints(Pointing.Left, "settings-back-english")
    @Test @Config(qualifiers = "+ar") fun settingsBackPointsRightInArabic() = settingsBackPoints(Pointing.Right, "settings-back-arabic")

    /**
     * docs/android.md, "Google in Settings" and "Updating the computer": Settings names the computer's Google sign-in
     * under Integrations, the computer's page shows the computer's own update, and the line under the message box says
     * what the update waits on, with Update later.
     */
    @Test fun settingsShowsTheComputersGoogleSignInAndItsUpdate() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`integrations`.raw to PhoneJson.parse(
                """{"integrations":[{"id":"int-google","kind":"google","account":"ada@example.com","health":"ok","client":{"kept":true,"withoutDrive":true}}],"addable":[]}""",
            ),
            // The computer's answer, as src/shared/homeUpdate.ts shapes it, while it saves work before the restart.
            PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(
                """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"saving","waitingFor":["Fix the footer"],"stops":{"tasks":["Fix the footer"],"jobs":0},"problem":null}""",
            ),
        ))
        inReach(computer, changes = listOf(PhoneContract.homeUpdate))
        until { computer.answer(); compose.onAllNodesWithTag("home-update-line").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("home-update-line").assertTextEquals("Saving work on Studio. Waiting for 1 running task to finish what it is running.")
        compose.onNodeWithTag("home-update-later").assertIsDisplayed()
        picture("home-update-line")

        compose.onNodeWithTag("settings-button").performClick()
        until { computer.answer(); compose.onAllNodesWithText("Google: ada@example.com").fetchSemanticsNodes().isNotEmpty() }
        picture("settings-integrations")
        compose.onNodeWithTag("settings-computer").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("home-update-status"))
        compose.onNodeWithTag("home-update-status").assertTextEquals("Saving work on Studio. Waiting for 1 running task to finish what it is running.")
        picture("settings-computer-update")
        compose.onNodeWithTag("settings-back").performClick()

        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-integrations"))
        compose.onNodeWithTag("settings-integrations").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("google-account").fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(hasText("ada@example.com", substring = true) and hasTestTag("google-account")).assertIsDisplayed()
        compose.onNodeWithTag("google-client-state").assertTextEquals("Drive, Docs and Sheets not added")
        picture("settings-google")
    }

    /**
     * INF-13058: Google Play's Privacy policy declaration asks for a link to the policy within the app, and the iPhone's
     * About ends with one (docs/ios.md, "Settings"). Android's About, on This phone's side (INF-14041), ends with Privacy
     * policy too, under the version; Tab reaches it from the keyboard (docs/keyboard.md, "A new feature") and Enter opens
     * the published policy in the phone's browser.
     */
    @Test fun settingsAboutEndsWithThePrivacyPolicy() {
        inReach(StandInComputer())
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-about").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("privacy-policy"))
        val link = compose.onNodeWithTag("privacy-policy").assertIsDisplayed().assertTextEquals("Privacy policy")
        assertTrue(
            "Privacy policy sits under the version",
            link.fetchSemanticsNode().boundsInRoot.top >= compose.onNodeWithTag("settings-version").fetchSemanticsNode().boundsInRoot.bottom,
        )
        picture("settings-privacy-policy")

        val window = org.robolectric.shadows.ShadowDialog.getLatestDialog().window!!.decorView
        fun focused() = link.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Focused) == true
        leaveTouchMode(window)
        repeat(20) { if (!focused()) press(window, android.view.KeyEvent.KEYCODE_TAB) }
        link.assertIsFocused()
        press(window, android.view.KeyEvent.KEYCODE_ENTER)
        val opened = org.robolectric.Shadows.shadowOf(context).nextStartedActivity
        assertEquals(android.content.Intent.ACTION_VIEW, opened?.action)
        // src/shared/sitePages.ts, PRIVACY_POLICY_PAGE.
        assertEquals("https://getinfinitary.com/privacy/", opened?.dataString)
    }

    /**
     * INF-14041: Secrets approvals sits on This phone's side while the computer offers them, and its page goes back to the
     * list once the computer stops offering them, as Integrations and the computer's own pages do, never left blank.
     * The home stand-in answers as SecretsSettings.approvals does (src/core/secrets/settings.ts).
     */
    @Test fun secretsApprovalsLeavesForTheListOnceTheComputerStopsOfferingThem() {
        var available = true
        val home = SecretsHome { channel, _ ->
            require(channel == PhoneRequest.`secretApprovals`) { "No answer for $channel" }
            PhoneJson.parse(
                if (available) """{"availability":"available","home":"c41a5779-70bc-400b-929d-19f4c4ed06ea","offered":false,"waiting":[]}"""
                else """{"availability":"locked","home":"c41a5779-70bc-400b-929d-19f4c4ed06ea","offered":false,"waiting":[]}""",
            )
        }
        // No key kept yet: the phone has not offered one, so nothing here makes or signs with a key.
        val keys = object : ApprovalKeys {
            override suspend fun load(): ApprovalKey? = null
            override suspend fun create(): ApprovalKey = error("The test offers no key")
            override suspend fun replace(damage: ApprovalKey.Damage): ApprovalKey = error("The test offers no key")
            override val confirmation: String get() = "your fingerprint, face or screen lock"
        }
        val secrets = PhoneSecrets(home, "Pixel", keys, scope)
        runBlocking { secrets.read() }
        inReach(StandInComputer(), secrets = secrets)
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-approvals").assertTextContains(PhoneMessages.`phoneSettingsStateOff`()).performClick()
        compose.onNodeWithTag("approval-switch").assertExists()
        available = false
        runBlocking { secrets.read() }
        until { compose.onAllNodesWithTag("settings-about").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("settings-approvals").assertDoesNotExist()
        compose.onNodeWithTag("approval-switch").assertDoesNotExist()
    }

    /** Settings, then its Appearance page. */
    private fun pictureSettings(look: String, dark: Boolean = false) {
        inReach(StandInComputer(), dark = dark, appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").assertIsDisplayed()
        picture("settings-$look")
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-about").assertIsDisplayed()
        picture("settings-this-phone-$look")
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("phone-theme").assertExists()
        picture("settings-appearance-$look")
    }

    /** A second computer kept beside the shown one, as a phone that joined two keeps them. */
    private val laptop = JoinedMac(listOf("10.0.0.4:47623"), "b".repeat(43), "phone-2", "Laptop")

    private fun keepTwo() = JoinedStore(context.noBackupFilesDir).write(PhoneKeptMacs(mac, listOf(laptop)))

    /** Your computer with two computers kept: the shown one with Leave, the other with its look under way, and Add another. */
    private fun pictureYourComputer(look: String, dark: Boolean = false) {
        keepTwo()
        inReach(StandInComputer(), dark = dark, appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").performClick()
        compose.onNodeWithTag("kept-computer").assertIsDisplayed()
        compose.onNodeWithTag("add-computer").assertIsDisplayed()
        picture("your-computer-$look")
    }

    @Test fun yourComputerLight() = pictureYourComputer("light")
    @Test @Config(qualifiers = "+night") fun yourComputerDark() = pictureYourComputer("dark", dark = true)
    @Test @Config(fontScale = 2.0f) fun yourComputerAtTwiceTheTextSize() = pictureYourComputer("text-200")

    /** Add another computer: the first screen's ways in under its own title, with Cancel and no sample. */
    private fun addAnother(name: String) {
        keepTwo()
        val home = PhoneHome(context, scope, "1.0.0")
        home.addAnother()
        compose.setContent { PhoneLook(dark = false) { JoinScreen(home) } }
        compose.onNodeWithTag("join-cancel").assertIsDisplayed()
        compose.onNodeWithTag("open-sample").assertDoesNotExist()
        picture(name)
    }

    @Test fun addAnotherComputer() = addAnother("add-another")
    @Test @Config(qualifiers = "+ar") fun addAnotherComputerInArabic() = addAnother("add-another-arabic")

    @Test @Config(qualifiers = "+night") fun settingsInDark() = pictureSettings("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun settingsInArabic() = pictureSettings("arabic")
    @Test @Config(fontScale = 2.0f) fun settingsAtTwiceTheTextSize() = pictureSettings("text-200")
    @Test @Config(qualifiers = WIDE) fun settingsOnAWideTablet() = pictureSettings("wide")

    /**
     * INF-13068: a Settings row's arrow points the way a line reads, as the iPhone's row chevron does: right in English,
     * and in Arabic left, toward the side the row opens. Each row's arrow is read from the pixels the sheet draws: the
     * computer's row, Your computer's rows, This phone's rows and Appearance's Language row.
     */
    private fun settingsArrowsPoint(way: Pointing, look: String) {
        keepTwo()
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        val seen = linkedMapOf<String, Pointing>()
        fun read(row: String) { seen[row] = compose.rowArrow(row).pointing() }
        compose.onNodeWithTag("settings-button").performClick()
        read("settings-computer")
        compose.onNodeWithTag("settings-computer").performClick()
        compose.onNodeWithTag("kept-computer").assertIsDisplayed()
        picture("your-computer-$look")
        read("kept-computer")
        read("add-computer")
        compose.onNodeWithTag("settings-back").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        for (row in listOf("settings-notifications", "settings-appearance", "settings-approvals", "settings-about")) {
            if (showing(row)) read(row)
        }
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-language"))
        read("settings-language")
        assertTrue("Settings shows Appearance and About on This phone: $seen", "settings-appearance" in seen && "settings-about" in seen)
        assertEquals(seen.mapValues { way }, seen)
    }

    @Test fun settingsArrowsPointRightInEnglish() = settingsArrowsPoint(Pointing.Right, "english")
    @Test @Config(qualifiers = "+ar") fun settingsArrowsPointLeftInArabic() = settingsArrowsPoint(Pointing.Left, "arabic")

    /** The words a page's script gives for the rows the pages test draws, in the language it speaks. */
    private class PageWords(val lead: String, val rule: String, val schedule: String, val next: String, val pause: String, val pauseAll: String)

    /**
     * INF-13068: the computer's Projects and Automation pages, which the computer's own script builds, end each project's
     * row and each automation's row in the same arrow, read here from pages in the shape the script answers.
     */
    private fun pageArrowsPoint(way: Pointing, look: String, words: PageWords) {
        fun project(id: String, name: String) = PhoneProjectsPage.Project(
            id = id, name = name, line = "", personal = false,
            delivery = PhoneProjectsPage.Delivery(title = "", description = "", value = "pr", choices = emptyList()),
            asks = PhoneProjectsPage.Asks(title = "", label = "", description = "", fixed = false, asksFirst = true),
            rigor = PhoneProjectsPage.Rigor(title = "", description = "", value = "standard", choices = emptyList()),
            notes = emptyList(),
        )
        val projects = PhoneProjectsPage(summary = "", projects = listOf(project("harbor", "Harbor Ledger"), project("tides", "Tide Tables")), foot = "")
        val automation = PhoneAutomationPage(
            summary = "", lead = words.lead, foot = "",
            rules = listOf(
                PhoneAutomationPage.Rule(
                    "morning", words.rule, PhoneDotTone.Ok, words.schedule, PhoneAutomationPage.Next(words.next, "9:00"),
                    PhoneRuleAction("pause", words.pause),
                ),
            ),
            pauseAll = PhoneAutomationPage.PauseAll(words.pauseAll, words.pauseAll, enabled = true),
        )
        // The pages only draw here: nothing is pressed, so the computer is never asked.
        val home = object : SettingsHome {
            override suspend fun ask(channel: PhoneRequest, args: List<JsonElement>): JsonElement = error("Nothing is asked")
            override val canChange = true
            override val name = mac.name
            override val previewsRule = false
        }
        val settings = PhoneSettings(home, script = null)
        compose.setContent {
            PhoneLook(dark = false) {
                Column(
                    Modifier.fillMaxSize().background(LocalPalette.current.panel).padding(PhoneTheme.space4),
                    verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
                ) {
                    ProjectsPage(projects) {}
                    AutomationPage(automation, settings, changes = true, open = {}, review = {})
                }
            }
        }
        picture("settings-page-rows-$look")
        val seen = listOf("project-harbor", "project-tides", "automation-rule-morning").associateWith { compose.rowArrow(it).pointing() }
        assertEquals(seen.mapValues { way }, seen)
    }

    /**
     * INF-16373's approved plan, from the captain's "can we create tabs to organize different machines here?":
     * Intelligence picks one computer at a time, the first mate's first, and a computer out of reach reads why to
     * TalkBack, as its tab does on the computer. Fixture: the page the phone check's computer answers, with a second
     * computer still connecting (tests/helpers/phoneSettings.ts), as the Settings script words it, two of its four
     * accounts kept.
     */
    @Test fun intelligencePicksOneComputerAtATime() = pickComputer("light")
    @Test @Config(qualifiers = "+night") fun intelligencePicksOneComputerAtATimeInDark() = pickComputer("dark", dark = true)

    private fun pickComputer(look: String, dark: Boolean = false) {
        val page = PhoneJson.format.decodeFromString(PhoneIntelligencePage.serializer(), TWO_COMPUTERS)
        compose.setContent {
            PhoneLook(dark = dark) {
                Column(Modifier.fillMaxSize().background(LocalPalette.current.panel).padding(PhoneTheme.space4)) { IntelligencePage(page) }
            }
        }
        picture("settings-intelligence-computers-home-$look")
        val other = compose.onNodeWithTag("intelligence-computers-dev_phone_builder", useUnmergedTree = false)
        assertEquals("Builder Mac: connecting", other.fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString())
        assertEquals(0, compose.onAllNodesWithTag("intelligence-group-dev_phone_builder").fetchSemanticsNodes().size)
        other.performClick()
        compose.onNodeWithTag("intelligence-group-dev_phone_builder").assertIsDisplayed()
        compose.onNodeWithTag("intelligence-away-dev_phone_builder").assertTextEquals("connecting")
        assertEquals(0, compose.onAllNodesWithTag("intelligence-account-acct_phone_personal").fetchSemanticsNodes().size)
        picture("settings-intelligence-computers-$look")
    }

    /**
     * INF-17153's approved plan, part "updates-and-withdrawals": the Runbooks page draws an added runbook with a newer
     * version and one stopped as harmful, and Remove asks the computer for nothing until its question is answered.
     * Fixture: the page as the Settings script words those two rows.
     */
    @Test fun addedRunbooksUpdateTurnBackOnAndRemove() = addedRunbooks("light")
    @Test @Config(qualifiers = "+night") fun addedRunbooksInDark() = addedRunbooks("dark", dark = true)

    private fun addedRunbooks(look: String, dark: Boolean = false) {
        val page = PhoneJson.format.decodeFromString(PhoneRunbooksPage.serializer(), ADDED_RUNBOOKS)
        val asked = mutableListOf<String>()
        val home = object : SettingsHome {
            override suspend fun ask(channel: PhoneRequest, args: List<JsonElement>): JsonElement {
                asked += "${channel.raw} $args"
                return PhoneJson.parse("[]")
            }
            override val canChange = true
            override val name = mac.name
            override val previewsRule = false
        }
        val settings = PhoneSettings(home, script = null)
        compose.setContent {
            PhoneLook(dark = dark) {
                Column(Modifier.fillMaxSize().background(LocalPalette.current.panel).padding(PhoneTheme.space4)) {
                    RunbooksPage(page, settings, changes = true)
                }
            }
        }
        compose.onNodeWithTag("runbook-update-standup-notes").assertIsDisplayed()
        compose.onNodeWithTag("runbook-turn-on-release-notes").assertIsDisplayed()
        picture("settings-runbooks-added-$look")
        compose.onNodeWithTag("runbook-remove-standup-notes").performClick()
        compose.onNodeWithTag("runbook-remove-keep").performClick()
        assertEquals(emptyList<String>(), asked)
        compose.onNodeWithTag("runbook-remove-standup-notes").performClick()
        compose.onNodeWithTag("runbook-remove-confirm").performClick()
        until { asked.isNotEmpty() }
        assertEquals("inf:settings:runbooks:remove [\"standup-notes\"]", asked.first())
    }

    @Test fun pageArrowsPointRightInEnglish() = pageArrowsPoint(
        Pointing.Right, "english",
        PageWords(
            PhoneMessages.`settingsAutomationDescription`(), "Morning sweep", "Every day at 9:00",
            PhoneMessages.`settingsAutomationNextRun`(), PhoneMessages.`settingsAutomationPause`(), PhoneMessages.`settingsAutomationPauseAll`(),
        ),
    )

    @Test @Config(qualifiers = "+ar") fun pageArrowsPointLeftInArabic() = pageArrowsPoint(
        Pointing.Left, "arabic",
        PageWords(
            PhoneMessages.`settingsAutomationDescription`(), "جولة الصباح", "كل يوم الساعة 9:00",
            PhoneMessages.`settingsAutomationNextRun`(), PhoneMessages.`settingsAutomationPause`(), PhoneMessages.`settingsAutomationPauseAll`(),
        ),
    )

    /**
     * INF-11905: Appearance's Language row names the language the app speaks in that language's own name, as the
     * iPhone's Language row does, beside its way to Android's language page.
     */
    private fun languageRowNames(name: String, look: String) {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-side-phone").performClick()
        compose.onNodeWithTag("settings-appearance").performClick()
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("settings-language"))
        picture("settings-language-$look")
        compose.onNodeWithTag("settings-language").assertTextContains(name)
        compose.onNodeWithTag("settings-language").assertTextContains(PhoneMessages.`phoneSettingsLanguageOpen`())
    }

    @Test fun languageRowInEnglish() = languageRowNames("English", "english")
    @Test @Config(qualifiers = "+ar") fun languageRowInArabic() = languageRowNames("العربية", "arabic")
    @Test @Config(qualifiers = "+ja") fun languageRowInJapanese() = languageRowNames("日本語", "japanese")

    /** A phone language the catalog lacks, such as Swahili, leaves the app speaking English, and the row says so. */
    @Test @Config(qualifiers = "+sw") fun languageRowForALanguageTheCatalogLacks() = languageRowNames("English", "swahili")
}

/** The Intelligence page the phone check's computer answers with a second computer still connecting, two accounts kept. */
private val TWO_COMPUTERS = """
{
  "summary": "4 accounts · 1 needs a sign-in",
  "asOf": "as of 16:52",
  "computers": "Computers",
  "groups": [
    {
      "id": "home",
      "label": "Test Mac mini",
      "marked": "Test Mac mini: 4 accounts · 1 needs a sign-in",
      "rows": [
        {
          "id": "acct_phone_personal", "provider": "Codex", "name": "Personal", "sub": "Plus · ada@example.com",
          "dot": "ok", "dotLabel": "ready", "marks": ["firstmate"],
          "meters": [
            {"id": "session", "label": "session", "text": "74%", "fill": 74, "bar": "accent", "figure": "fg-1", "clock": 33, "stale": false, "reset": "resets in 2h"},
            {"id": "weekly", "label": "weekly", "text": "62%", "fill": 62, "bar": "accent", "figure": "fg-1", "clock": 43, "stale": false, "reset": "resets in 3d"}
          ],
          "verdict": {"text": "on pace ✓", "tone": "ok"}
        },
        {
          "id": "acct_phone_work", "provider": "Codex", "name": "Work", "sub": "subscription",
          "dot": "danger", "dotLabel": "needs a sign-in", "marks": [], "meters": [],
          "state": {"text": "Sign in again to see your allowance.", "danger": true},
          "signIn": "Sign in on Test Mac mini."
        }
      ]
    },
    {
      "id": "dev_phone_builder",
      "label": "Builder Mac",
      "line": "Its own sign-ins. A task that runs on Builder Mac uses only these.",
      "note": "connecting",
      "empty": "No sign-ins yet.",
      "marked": "Builder Mac: connecting",
      "rows": []
    }
  ],
  "marks": [{"mark": "firstmate", "words": "Your first mate runs on this account"}],
  "foot": "Sign-ins stay on Test Mac mini. Add, pause or remove an account there."
}
"""

/** An added runbook with a newer version listed, and one stopped as harmful, as `runbooksPage` words them. */
private val ADDED_RUNBOOKS = """
{
  "summary": "1 on · 1 off",
  "lead": "Runbooks guide your first mate and crew.",
  "groups": [
    {
      "id": "yours",
      "label": "Yours",
      "books": [
        {
          "id": "standup-notes",
          "name": "Standup notes",
          "description": "Gathers what each task did yesterday into one morning note.",
          "enabled": true,
          "from": "By ana-r · https://github.com/ana-r/desk/standup-notes · version 1.0.0",
          "notes": ["Version 1.1.0 is in Community."],
          "presses": [
            {"kind": "update", "id": "standup-notes", "label": "Update", "refused": "Could not update it, and nothing changed."},
            {"kind": "remove", "id": "standup-notes", "label": "Remove", "ask": {"question": "Remove Standup notes? Its files and its panels' saved data go with it.", "confirm": "Remove", "keep": "Keep"}}
          ]
        },
        {
          "id": "release-notes",
          "name": "Release notes",
          "description": "Writes a release's notes from its merged changes.",
          "enabled": false,
          "error": "Stopped: it was withdrawn from Community as harmful. It does nothing until you turn it back on.",
          "from": "By sam-k · https://github.com/sam-k/books/release-notes · version 2.0.0",
          "presses": [
            {"kind": "turn-on", "id": "release-notes", "label": "Turn back on"},
            {"kind": "remove", "id": "release-notes", "label": "Remove", "ask": {"question": "Remove Release notes? Its files and its panels' saved data go with it.", "confirm": "Remove", "keep": "Keep"}}
          ]
        }
      ]
    }
  ],
  "foot": "Runbooks are kept on Test Mac mini."
}
"""
