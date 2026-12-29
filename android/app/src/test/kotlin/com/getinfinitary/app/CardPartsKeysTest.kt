package com.getinfinitary.app

import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.StandInComputer
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * docs/keyboard.md, every action works from the keyboard: the parts INF-10381's part 3 adds to a card - its risk dots, its
 * task key, the card its asked line names, its pager count and its back's settings - each take focus with Tab and act on
 * Enter, as a press does; and so does a review button's chevron.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xhdpi")
class CardPartsKeysTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView

    private val ofCard = hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}"))

    private fun shows(tag: String) = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun focused(matcher: SemanticsMatcher) =
        compose.onAllNodes(matcher).fetchSemanticsNodes().any { it.config.getOrNull(SemanticsProperties.Focused) == true }

    /** Tabs until the part takes focus, then presses Enter on it. */
    private fun enterOn(matcher: SemanticsMatcher) {
        repeat(80) { if (!focused(matcher)) press(window, KeyEvent.KEYCODE_TAB) }
        assertTrue("no Tab reached the part", focused(matcher))
        press(window, KeyEvent.KEYCODE_ENTER)
    }

    /** Focuses a part behind the reply field, which keeps Tab, and presses Enter on it, in whichever window draws it. */
    private fun enterOnFocused(matcher: SemanticsMatcher) {
        compose.onNode(matcher).requestFocus().assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
    }

    /** The merge card, whose asked line names the row's second card as the one the person answered. */
    private val cards: JsonElement = MergeCardFixture.cardsWith(
        MergeCardFixture.card + ("asked" to (MergeCardFixture.card["asked"] as Map<*, *>) + ("cardId" to MergeCardFixture.secondCardId)),
    )

    private fun reachMergeCard(): StandInComputer {
        val computer = MergeCardFixture.computer()
        inReach(computer, cards = cards)
        until { computer.answer(cards); shows("card-${MergeCardFixture.CARD_ID}") && shows("card-risk") && shows("card-task-key") }
        leaveTouchMode(window)
        return computer
    }

    @Test fun riskDotsOpenTheirSheetFromTheKeyboard() {
        reachMergeCard()
        enterOn(hasTestTag("card-risk") and ofCard)
        until { shows("risk-sheet") }
    }

    @Test fun theTaskKeyOpensItsRecordFromTheKeyboard() {
        val computer = reachMergeCard()
        enterOn(hasTestTag("card-task-key") and ofCard)
        until { computer.answer(cards); shows("task-record") }
    }

    @Test fun theAskedLineOpensTheCardItNamesFromTheKeyboard() {
        reachMergeCard()
        enterOn(hasTestTag("card-asked-label") and ofCard)
        until { wordsOf("card-pager-count") == "2 of 3" }
    }

    /**
     * The count sits after the card's reply field, which keeps Tab for itself as every multi-line field does, so the count
     * is focused here directly; Enter opens the menu, and Enter on a pick shows that card.
     */
    @Test fun thePagerCountListsTheCardsFromTheKeyboard() {
        reachMergeCard()
        enterOnFocused(hasTestTag("card-pager-count"))
        until { shows("card-pager-pick-${MergeCardFixture.secondCardId}") }
        enterOnFocused(hasTestTag("card-pager-pick-${MergeCardFixture.secondCardId}"))
        until { !shows("card-pager-pick-${MergeCardFixture.secondCardId}") && wordsOf("card-pager-count") == "2 of 3" }
    }

    /** The thread cue, like the pager count, sits after the reply field, and the back opens with focus in its reply. */
    @Test fun theSettingsUnderAReplyOpenFromTheKeyboard() {
        val computer = reachMergeCard()
        until { computer.answer(cards); compose.onAllNodes(hasTestTag("thread-cue") and ofCard).fetchSemanticsNodes().isNotEmpty() }
        enterOnFocused(hasTestTag("thread-cue") and ofCard)
        until { computer.answer(cards); shows("thread-settings") }
        enterOnFocused(hasTestTag("thread-settings-toggle"))
        until { shows("thread-settings-rows") }
    }

    /**
     * docs/keyboard.md: "On Android Tab goes from the button's words to its chevron, and Enter or Space opens the menu
     * there." The chevron is a touch half of its own, drawn over the pill.
     */
    @Test fun aReviewButtonsModelMenuOpensFromTheKeyboard() {
        val careful = mapOf("id" to "review-carefully", "label" to "Review carefully", "care" to "reviewed")
        val asking = MergeCardFixture.cardsWith(
            MergeCardFixture.card + ("actions" to listOf(careful) + MergeCardFixture.card["actions"] as List<*>),
        )
        val words = hasTestTag("card-action-review-carefully")
        val chevron = hasTestTag("review-model-review-carefully")
        val computer = MergeCardFixture.computer()
        inReach(computer, cards = asking, changes = listOf(PhoneContract.reviewModelMenu))
        until { computer.answer(asking); shows("review-model-review-carefully") }
        leaveTouchMode(window)
        repeat(80) { if (!focused(words)) press(window, KeyEvent.KEYCODE_TAB) }
        assertTrue("no Tab reached the button's words", focused(words))
        press(window, KeyEvent.KEYCODE_TAB)
        for (key in listOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_SPACE)) {
            assertTrue("the chevron is not the focused half", focused(chevron))
            press(window, key)
            until { shows("review-model-auto") }
            enterOnFocused(hasTestTag("review-model-auto"))
            until { !shows("review-model-auto") }
        }
    }

    private fun wordsOf(tag: String): String =
        compose.onAllNodes(hasTestTag(tag) or hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).fetchSemanticsNodes()
            .flatMap { node -> node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }.joinToString("\n")
}
