package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onRoot
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What the iPhone shows outside its cards that Android lacked: the first-run greeting with its starters, the reply
 * notice, Settings' This phone, and the task record's plan, cards, activity and tool results, each as docs/ios.md
 * describes it, against a stand-in computer through the real session.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneHomeGapsScreensTest : PhoneScreenFixture() {
    private fun json(value: Any?) = StandInComputer.json(value)

    // docs/first-launch.md: a computer whose first mate has not had its first turn answers `inf:app:first-run` with the
    // stage greeting, which shows in place of the empty stage; a starter puts its words in the message box unsent.

    private val greeting get() = json(mapOf("gateOpen" to false, "greetingState" to "stage", "firstTurnAt" to null))
    private val noCards = JsonArray(emptyList())

    @Test fun anEmptyStageGreetsWithItsStartersAndAStarterDraftsTheMessage() {
        val computer = StandInComputer(mapOf(PhoneRequest.`firstRun`.raw to greeting))
        inReach(computer, cards = noCards)
        compose.waitForIdle()
        picture("home-greeting")
        compose.onNodeWithTag("stage-greeting-title").assertTextEquals(PhoneMessages.`welcomeGreetingTitle`())
        compose.onNodeWithTag("stage-greeting-sub").assertTextEquals(PhoneMessages.`welcomeGreetingSub`())
        compose.onNodeWithTag("stage-greeting-lead").assertTextEquals(PhoneMessages.`welcomeGreetingStartersLead`())
        for (id in listOf("build", "folder", "clone", "find", "firstmate")) compose.onNodeWithTag("stage-starter-$id").performScrollTo().assertIsDisplayed()

        compose.onNodeWithTag("stage-starter-folder").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("message-input").assertTextEquals(PhoneMessages.`welcomeStarterFolderWords`()).assertIsFocused()
        assertEquals("A starter sends nothing", 0, computer.invokes.count { it["channel"].text == PhoneRequest.`converse`.raw })
    }

    @Test fun aStarterGoesInFrontOfWordsAlreadyTyped() {
        inReach(StandInComputer(mapOf(PhoneRequest.`firstRun`.raw to greeting)), cards = noCards)
        compose.onNodeWithTag("message-input").performTextInput("a tide clock")
        compose.onNodeWithTag("stage-starter-build").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("message-input").assertTextEquals(PhoneMessages.`welcomeStarterBuildWords`() + " a tide clock")
    }

    @Test fun aComputerPastItsFirstTurnShowsTheCrewInstead() {
        val done = json(mapOf("gateOpen" to false, "greetingState" to "stage", "firstTurnAt" to 1_793_000_000_000L))
        inReach(StandInComputer(mapOf(PhoneRequest.`firstRun`.raw to done)), cards = noCards)
        compose.waitForIdle()
        compose.onAllNodesWithTag("stage-greeting").assertCountEquals(0)
    }

    // docs/ios.md, the notice: a card that waited on its author after the captain's answer comes back as a Reply notice,
    // on Home too, and leaves after five seconds; a new card's notice still shows only off Home.

    private fun replyComesBack(): StandInComputer {
        val home = StandInComputer.home.list
        val waiting = JsonArray(home.map { if (it["id"].text == "c-buoys") JsonObject(it.jsonObject + ("awaiting" to JsonPrimitive("answer"))) else it })
        val computer = StandInComputer()
        inReach(computer, cards = waiting)
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(home))
        return computer
    }

    @Test fun aReplyThatComesBackIsNamedOnHomeAndLeavesAfterFiveSeconds() {
        val computer = replyComesBack()
        until { computer.answer(); compose.onAllNodesWithTag("phone-notice").fetchSemanticsNodes().isNotEmpty() }
        picture("home-reply-notice")
        compose.onNodeWithTag("phone-notice").assertTextContains(PhoneMessages.`phoneNoticeReply`(), substring = true, ignoreCase = true)
            .assertTextContains("The buoy count is in", substring = true)
        compose.mainClock.advanceTimeBy(5_500)
        until { compose.onAllNodesWithTag("phone-notice").fetchSemanticsNodes().isEmpty() }
    }

    @Test fun aReplyNoticeOffHomeOpensItsCard() {
        val computer = replyComesBack()
        compose.onNodeWithTag("tab-tasks").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("phone-notice").fetchSemanticsNodes().isNotEmpty() }
        picture("tasks-reply-notice")
        compose.onNodeWithTag("phone-notice").assertTextContains(PhoneMessages.`phoneNoticeReply`(), substring = true, ignoreCase = true)
            .performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("phone-notice").assertDoesNotExist()
    }

    // docs/ios.md, the notice: on a wide window the pill sits at the top of the Home column beside the sidebar, as on the
    // iPad, not across the sidebar.
    @Test @Config(qualifiers = WIDE) fun aReplyOnAWideWindowIsNamedOverTheHomeColumn() {
        val computer = replyComesBack()
        until { computer.answer(); compose.onAllNodesWithTag("phone-notice").fetchSemanticsNodes().isNotEmpty() }
        picture("wide-reply-notice")
        val sidebar = compose.onNodeWithTag("phone-sidebar").getUnclippedBoundsInRoot()
        val pill = compose.onNodeWithTag("phone-notice").getUnclippedBoundsInRoot()
        val window = compose.onRoot().getUnclippedBoundsInRoot()
        val homeMiddle = (sidebar.right + window.right) / 2
        assertEquals("the pill is centered over the Home column", homeMiddle.value, ((pill.left + pill.right) / 2).value, 1f)
    }

    // docs/ios.md, Settings: the computer's page always says, under its computers, what this phone may do on the computer
    // and that the conversation stays there (INF-14041).

    @Test fun thisPhoneSaysWhatItMayDo() {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)))
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-sheet").assertIsDisplayed()
        compose.onNodeWithTag("settings-computer").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("this-phone-capability").performScrollTo()
        picture("settings-this-phone")
        compose.onNodeWithTag("this-phone-capability").assertTextEquals(PhoneMessages.`phoneSettingsCapabilityFull`(`computer` = mac.name))
        compose.onNodeWithText(PhoneMessages.`phoneSettingsConversationStays`(`computer` = mac.name)).assertIsDisplayed()
    }

    @Test fun aPhoneThatOnlyReadsSaysWhichSideToUpdate() {
        inReach(StandInComputer(), appearance = PhoneAppearance(PreferencesSaved(context)), access = "read")
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("this-phone-capability").performScrollTo()
        picture("settings-this-phone-reads")
        // The stand-in runs this phone's own contract version, so the phone is the side to update.
        compose.onNodeWithTag("this-phone-capability")
            .assertTextEquals(PhoneMessages.`phoneSettingsCapabilityRead`(`update` = PhoneMessages.`phoneSessionUpdatePhone`()))
    }

    // docs/ios.md, the record: the plan with its count, its earlier finished items behind Show earlier and the ages of
    // finished ones, a skipped item's word; Cards with each card's kind and where it stands; Activity's last eight with
    // Show earlier, a row's folded events and the task it came from; and a tool's result in the Crewmate tab.

    private val start = System.currentTimeMillis().toDouble()
    private fun ago(minutes: Int) = start - minutes * 60_000.0

    private val recorded by lazy {
        StandInComputer.recorded("PhoneTaskRecord.generated.json")["cases"].list.single { it["name"].text == "working with its cards and activity" }["row"]!!.jsonObject
    }

    private val task: JsonObject by lazy {
        JsonObject(recorded + json(mapOf(
            "updatedAt" to ago(1), "startedAt" to ago(110),
            "plan" to mapOf("at" to ago(5), "items" to listOf(
                mapOf("label" to "Read the harbour chart", "short" to "Chart", "state" to "done", "since" to ago(100)),
                mapOf("label" to "Order twelve lamps", "short" to "Order", "state" to "done", "since" to ago(90)),
                mapOf("label" to "Fit the north buoy", "short" to "North", "state" to "done", "since" to ago(70)),
                mapOf("label" to "Fit the east buoy", "short" to "East", "state" to "done", "since" to ago(55)),
                mapOf("label" to "Fit the west buoy", "short" to "West", "state" to "done", "since" to ago(40)),
                mapOf("label" to "Fit the south buoy", "short" to "South", "state" to "done", "since" to ago(25)),
                mapOf("label" to "Paint the posts", "short" to "Paint", "state" to "skipped"),
                mapOf("label" to "Test each lamp at dusk", "short" to "Test", "state" to "current"),
                mapOf("label" to "Log the work", "short" to "Log", "state" to "pending"),
                mapOf("label" to "Tell the harbour master", "short" to "Tell", "state" to "pending"),
            )),
            "cards" to listOf(
                mapOf("id" to "card-3001-c", "kind" to "decision", "title" to "Which lamp colour?", "state" to "open", "at" to ago(4)),
                mapOf("id" to "card-3001-b", "kind" to "note", "title" to "The lamps arrived", "state" to "open", "minimized" to true, "at" to ago(60)),
                mapOf("id" to "card-3001-a", "kind" to "decision", "title" to "Light them now?", "state" to "closed",
                    "ending" to "You chose Light them now", "at" to ago(95)),
            ),
            "activityLog" to (1..10).map { n ->
                when (n) {
                    1 -> mapOf("id" to n, "at" to ago(110), "kind" to "dispatched", "text" to "The crewmate started.")
                    9 -> mapOf("id" to n, "at" to ago(20), "kind" to "progress", "text" to "The south buoy's lamp is in.",
                        "folded" to listOf(mapOf("at" to ago(22), "kind" to "progress", "text" to "Fitted the south lamp")),
                        "actions" to listOf(mapOf("at" to ago(21), "text" to "Ran the lamp check")))
                    10 -> mapOf("id" to n, "at" to ago(3), "kind" to "linked", "text" to "Waits on the lamp order.",
                        "from" to mapOf("id" to "t-3000", "key" to "INF-3000"))
                    else -> mapOf("id" to n, "at" to ago(110 - n * 10), "kind" to "note", "text" to "Step $n went as planned.")
                }
            },
        )).jsonObject)
    }

    private val transcript get() = json(mapOf("taskId" to task["id"].text, "earlier" to 0, "revision" to "s1.jsonl:2|s0:0|r0|i0|open", "lines" to listOf(
        mapOf("id" to "said-1", "kind" to "said", "at" to ago(6), "text" to "Checking the lamps on each buoy."),
        mapOf("id" to "call-1", "kind" to "tool", "at" to ago(5), "name" to "Bash", "target" to "ls lamps/", "reading" to "Listed the lamps",
            "result" to mapOf("ref" to "s1.jsonl#r2", "preview" to "north.txt east.txt west.txt", "lines" to 4, "error" to false, "pictures" to emptyList<Any>())),
    )))

    private fun recordComputer(): StandInComputer {
        val board = JsonObject(StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list
            .single { it["name"].text == "one project" }["board"]!!.jsonObject + ("tasks" to JsonArray(listOf(task))))
        return StandInComputer(mapOf(
            PhoneRequest.`board`.raw to board,
            PhoneRequest.`detail`.raw to task,
            PhoneRequest.`crew`.raw to transcript,
            PhoneRequest.`result`.raw to json(mapOf("text" to "north.txt\neast.txt\nwest.txt\nsouth.txt", "cut" to 0)),
        ))
    }

    private fun openRecord(computer: StandInComputer) {
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("task-record-progress").fetchSemanticsNodes().isNotEmpty() }
    }

    private fun tab(computer: StandInComputer, id: String) {
        until { computer.answer(); compose.onAllNodesWithTag("record-tab-$id").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("record-tab-$id").performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test fun thePlanCountsItsItemsAndFoldsTheEarlierFinishedOnes() {
        openRecord(recordComputer())
        compose.onNodeWithTag("task-record-progress").performScrollTo()
        picture("task-record-progress")
        compose.onNodeWithTag("task-record-plan-count").assertTextEquals(PhoneMessages.`phoneRecordPlanCount`(`done` = "6", `total` = "9"))
        compose.onNodeWithText("Read the harbour chart").assertDoesNotExist()
        compose.onNodeWithText(PhoneMessages.`phoneRecordPlanSkipped`(), substring = true).assertExists()
        compose.onNodeWithTag("task-record-plan-earlier").assertTextEquals(PhoneMessages.`phoneRecordShowEarlier`(`count` = "5")).performClick()
        compose.onNodeWithText("Read the harbour chart").assertExists()
    }

    // INF-17522: in Arabic the record's counts and ages were in Latin digits whatever the region. They are in the digits
    // the phone's own region writes, as on the desktop: Egypt's Arabic ones and the Emirates' Latin ones.
    @Test @Config(qualifiers = "+ar-rEG") fun egyptsRecordCountsAndAgesAreInArabicDigits() =
        recordDigits("eg", plan = "٦ من ٩", earlier = "عرض الأقدم · ٥", age = "٢٥ د", cards = "٣", folded = "+٢")

    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesRecordCountsAndAgesAreInLatinDigits() =
        recordDigits("ae", plan = "6 من 9", earlier = "عرض الأقدم · 5", age = "25 د", cards = "3", folded = "+2")

    private fun recordDigits(look: String, plan: String, earlier: String, age: String, cards: String, folded: String) {
        val computer = recordComputer()
        openRecord(computer)
        compose.onNodeWithTag("task-record-progress").performScrollTo()
        picture("digits-record-$look")
        compose.onNodeWithTag("task-record-plan-count").assertTextEquals(plan)
        compose.onNodeWithTag("task-record-plan-earlier").assertTextEquals(earlier)
        compose.onNode(hasText(age) and hasAnyAncestor(hasTestTag("task-record-progress")), useUnmergedTree = true).assertExists()
        compose.onNode(hasText(cards) and hasAnyAncestor(hasTestTag("record-tab-cards")), useUnmergedTree = true).assertExists()
        tab(computer, "activity")
        picture("digits-activity-$look")
        compose.onNode(hasText(folded) and hasAnyAncestor(hasTestTag("record-activity-fold-9")), useUnmergedTree = true).assertExists()
    }

    @Test fun cardsSayTheirKindAndWhereTheyStand() {
        val computer = recordComputer()
        openRecord(computer)
        tab(computer, "cards")
        picture("task-record-cards")
        compose.onNodeWithTag("record-card-state-card-3001-c", useUnmergedTree = true).assertTextEquals(PhoneMessages.`phoneRecordCardOnStage`())
        compose.onNodeWithTag("record-card-state-card-3001-b", useUnmergedTree = true).assertTextEquals(PhoneMessages.`phoneRecordCardAside`())
        compose.onNodeWithTag("record-card-state-card-3001-a", useUnmergedTree = true).assertTextContains("You chose Light them now", substring = true)
        compose.onNodeWithTag("record-card-kind-card-3001-b", useUnmergedTree = true).assertTextEquals(PhoneMessages.`phoneRecordCardNote`())
        compose.onNodeWithTag("record-card-kind-card-3001-a", useUnmergedTree = true).assertTextEquals(PhoneMessages.`phoneRecordCardDecision`())
    }

    @Test fun activityShowsTheLastEightAndFoldsWhatHappenedUnderARow() {
        val computer = recordComputer()
        openRecord(computer)
        tab(computer, "activity")
        picture("task-record-activity")
        compose.onNodeWithText("The crewmate started.").assertDoesNotExist()
        compose.onNodeWithTag("record-activity-from-INF-3000").assertTextEquals(PhoneMessages.`phoneAskedFrom`(`key` = "INF-3000"))
        compose.onNodeWithText("Ran the lamp check").assertDoesNotExist()
        compose.onNodeWithText("+2").performClick()
        compose.onNodeWithText("Ran the lamp check").assertIsDisplayed()
        compose.onNodeWithText("Fitted the south lamp").assertIsDisplayed()
        compose.onNodeWithTag("record-activity-earlier").assertTextEquals(PhoneMessages.`phoneRecordShowEarlier`(`count` = "2")).performClick()
        compose.onNodeWithText("The crewmate started.").assertExists()
    }

    @Test fun aToolsResultOpensFromTheCrewmateTab() {
        val computer = recordComputer()
        openRecord(computer)
        tab(computer, "crewmate")
        until { computer.answer(); compose.onAllNodesWithTag("crew-line-tool").fetchSemanticsNodes().isNotEmpty() }
        picture("task-record-crew-result")
        val lines = PhoneMessages.`phoneRecordResultLines`(`count` = 4, `preview` = "north.txt east.txt west.txt")
        compose.onNodeWithTag("crew-result-s1.jsonl#r2").assertTextContains(lines).performClick()
        until { computer.answer(); compose.onAllNodesWithText("south.txt", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf(task["id"].text, "s1.jsonl#r2"),
            computer.invokes.last { it["channel"].text == PhoneRequest.`result`.raw }["args"].list.map { it.text })
        picture("task-record-crew-result-open")
    }

    // A result the computer could not read says why while open, and the next open asks again instead of keeping the error.
    @Test fun aToolsResultThatFailedToReadIsReadAgainOnTheNextOpen() {
        val computer = recordComputer()
        openRecord(computer)
        tab(computer, "crewmate")
        until { computer.answer(); compose.onAllNodesWithTag("crew-line-tool").fetchSemanticsNodes().isNotEmpty() }
        fun reads() = computer.invokes.filter { it["channel"].text == PhoneRequest.`result`.raw }
        val row = compose.onNodeWithTag("crew-result-s1.jsonl#r2")
        row.performClick()
        until { reads().size == 1 }
        computer.frame("t" to "result", "id" to reads()[0]["id"].whole, "ok" to false, "error" to "The session file is busy")
        until { compose.onAllNodesWithText("The session file is busy").fetchSemanticsNodes().isNotEmpty() }
        row.performClick()
        row.performClick()
        until { reads().size == 2 }
        computer.frame("t" to "result", "id" to reads()[1]["id"].whole, "ok" to true,
            "value" to mapOf("text" to "north.txt\neast.txt\nwest.txt\nsouth.txt", "cut" to 0))
        until { compose.onAllNodesWithText("south.txt", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("The session file is busy").assertDoesNotExist()
    }

    // AGENTS.md: every feature works from the keyboard. Tab reaches each new control and Enter presses it.

    private val window get() = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView

    private fun keyTo(tag: String) {
        val node = compose.onNodeWithTag(tag)
        fun focused() = node.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Focused) == true
        repeat(60) { if (!focused()) press(window, android.view.KeyEvent.KEYCODE_TAB) }
        node.assertIsFocused()
        press(window, android.view.KeyEvent.KEYCODE_ENTER)
    }

    @Test fun aStarterIsPressedFromTheKeyboard() {
        inReach(StandInComputer(mapOf(PhoneRequest.`firstRun`.raw to greeting)), cards = noCards)
        leaveTouchMode(window)
        keyTo("stage-starter-clone")
        compose.onNodeWithTag("message-input").assertTextEquals(PhoneMessages.`welcomeStarterCloneWords`()).assertIsFocused()
    }

    @Test fun theRecordOpensItsEarlierItemsFoldsAndResultsFromTheKeyboard() {
        val computer = recordComputer()
        openRecord(computer)
        leaveTouchMode(window)
        keyTo("task-record-plan-earlier")
        compose.onNodeWithText("Read the harbour chart").assertExists()

        tab(computer, "activity")
        keyTo("record-activity-fold-9")
        compose.onNodeWithText("Ran the lamp check").assertIsDisplayed()
        keyTo("record-activity-earlier")
        compose.onNodeWithText("The crewmate started.").assertExists()

        tab(computer, "crewmate")
        until { computer.answer(); compose.onAllNodesWithTag("crew-result-s1.jsonl#r2").fetchSemanticsNodes().isNotEmpty() }
        keyTo("crew-result-s1.jsonl#r2")
        until { computer.answer(); compose.onAllNodesWithText("south.txt", substring = true).fetchSemanticsNodes().isNotEmpty() }
    }
}
