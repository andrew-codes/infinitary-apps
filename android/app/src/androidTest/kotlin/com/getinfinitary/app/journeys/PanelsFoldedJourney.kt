package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `panels-folded` part (scripts/android-test-plan.ts), what the iPhone's `testFoldedPanels` checks (INF-19387), the
 * captain's "why custom panels on the phone don't render their text labels in the collapsed state? Build it for iPhone and
 * Android".
 *
 * Data: the test home's real core serves two stand-in panels of the captain's own (`panel-folded-seed`,
 * tests/fixtures/phone-panels): Survey decides for itself whether it shows and has a title-row button, and Runners does
 * nothing out of sight; each page reads its panel's store and gives its header short parts.
 * Completion: open, neither header has words; collapsed, each reads its own, whole and in order, and follows a write on the
 * computer without being opened; collapsed since before the app started, each still reads them, at twice the text size and
 * in Arabic too, with no words over the title, the buttons or the screen's edge; a line takes the title's place with its age
 * after it; out of reach the words leave, so an old state never passes as current, and in reach they return.
 */
@RunWith(AndroidJUnit4::class)
class PanelsFoldedJourney : TalkJourney() {
    @Test fun foldedPanels() {
        launchJoined()
        home("panel-folded-seed")
        openPanels()
        for ((panel, drawn) in listOf("phone-survey" to "The survey has 14 answers so far", "phone-runners" to "The machines answer")) {
            requireWordsOnPage(drawn, "$panel draws", 60_000)
            requireThat(!exists(words(panel)), "An open panel's header is its title alone")
        }
        picture("panels-folded-open")
        for (panel in listOf("phone-survey", "phone-runners")) tap(title(panel))
        reads("phone-survey", "2 to review, 14 answers, NPS 61")
        reads("phone-runners", "CPU 5/12, RAM 40/64, 3 queued, mini resting")
        requireThat(pageParts().none { it.words == "The machines answer" }, "Collapsed, the panel's body leaves the column")
        appearances("panels-folded-words", title("phone-survey"), "the survey's title")
        reads("phone-survey", "2 to review, 14 answers, NPS 61")
        keepsApart("as it is")

        // A collapsed panel's page is handed what it missed four times a minute.
        home("panel-folded-later")
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")

        // Collapsed before the app started, as on the captain's phone, and never opened since.
        try {
            device.executeShellCommand("settings put system font_scale 2.0")
            relaunchFolded()
            reads("phone-survey", "3 to review, 15 answers, NPS 58")
            reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")
            picture("panels-folded-large-text")
            keepsApart("at twice the text size")
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
        }
        speak("ar")
        openPanels()
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")
        picture("panels-folded-arabic")
        keepsApart("in Arabic")
        requireThat(place(words("phone-survey")).centerX() < place(title("phone-survey")).centerX(),
            "Right to left, the words stand to the left of the title")

        speak("")
        openPanels()
        home("panel-folded-ended")
        reads("phone-runners", "CI Every check passed on main, 7m")
        // Compose hangs the name of a row that merges its children on a child of its own, which TalkBack reads as the row's.
        requireThat(exists(title("phone-runners").hasChild(By.desc("RUNNERS"))), "The line's row is still named by its panel")
        picture("panels-folded-line")
        keepsApart("with a line")

        // The computer goes out of reach: 45 seconds after it was last heard, both headers are their titles alone.
        home("offline")
        for (panel in listOf("phone-survey", "phone-runners")) {
            requireThat(waitForGone(words(panel), 60_000), "Out of reach, $panel still says ${device.findObject(words(panel))?.contentDescription}")
        }
        picture("panels-folded-out-of-reach")
        home("panel-folded-later")
        home("online")
        reads("phone-survey", "3 to review, 15 answers, NPS 58")
        reads("phone-runners", "CPU 9/12, RAM 52/64, 4 queued, mini resting")

        // Opened again, a header gives its words back to the panel's body.
        tap(title("phone-survey"))
        requireWordsOnPage("The survey has 15 answers so far", "Opened again, the survey draws", 30_000)
        requireThat(waitForGone(words("phone-survey")), "An open panel's header is its title alone")
    }

    private fun title(panel: String): BySelector = By.res("panel-header-$panel")

    private fun words(panel: String): BySelector = By.res("panel-summary-$panel")

    private fun place(selector: BySelector): Rect = requireVisible(selector).visibleBounds

    private fun openPanels() {
        requireVisible(By.res(tabRes("panels")), "the Panels tab", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireVisible(title("phone-survey"), "the survey's title", 30_000)
        requireVisible(title("phone-runners"), "the runners' title", 30_000)
    }

    /** Opens the app afresh on Panels, both panels still collapsed. */
    private fun relaunchFolded() {
        relaunch()
        openPanels()
        for (panel in listOf("phone-survey", "phone-runners")) {
            requireSoon("$panel stays collapsed across a relaunch: ${stateOf("panel-header-$panel")}") { stateOf("panel-header-$panel") == "folded" }
        }
    }

    /** TalkBack reads every part, those the row has no room for included. */
    private fun reads(panel: String, said: String) {
        val shown = waitFor(By.res("panel-summary-$panel").desc(said), 40_000)
        requireThat(shown != null, "$panel never read \"$said\", it reads ${device.findObject(words(panel))?.contentDescription ?: "its title alone"}")
    }

    /** No header's words stand over its title or its buttons, over the other header or past the screen's edge. */
    private fun keepsApart(how: String) {
        val button = requireVisible(By.res("panel-button-phone-survey-answers"), "the survey's button, which stays while it is collapsed").visibleBounds
        val survey = place(title("phone-survey")) to place(words("phone-survey"))
        val runners = place(title("phone-runners")) to place(words("phone-runners"))
        val screen = Rect(0, 0, device.displayWidth, device.displayHeight)
        println("FOLDED PANELS $how: survey $survey button $button, runners $runners, screen $screen")
        for ((title, words) in listOf(survey, runners)) {
            requireThat(words.width() > 1, "The words are drawn $how")
            requireThat(!Rect.intersects(title, words), "The words stand over the title $how: $words on $title")
            requireThat(screen.contains(words), "The words run past the screen $how: $words in $screen")
        }
        requireThat(!Rect.intersects(survey.second, button), "The words stand over the button $how: ${survey.second} on $button")
        requireThat(maxOf(survey.first.bottom, survey.second.bottom) <= minOf(runners.first.top, runners.second.top) + 1, "The two headers stand apart $how")
    }
}
