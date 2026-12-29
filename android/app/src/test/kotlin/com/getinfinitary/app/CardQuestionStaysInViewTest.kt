package com.getinfinitary.app

import android.app.Application
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import androidx.webkit.WebMessageCompat
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.StandInComputer.Companion.json
import com.getinfinitary.kit.list
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadow.api.Shadow

/**
 * The question before Discard stays in view on a small phone as the card changes round it. The bugs, both met by
 * CardsSwipeJourney's Discard steps on the 320 by 640 dp emulator: a rewritten checks line took the line away until its
 * new page drew, so the shorter card fell back to its top; and a second card gave the row its pager, whose room came off
 * the card, so the question's buttons ended below the screen.
 *
 * Data: `MergeCardFixture`'s card, its status line in the words the computer writes, and the heights that emulator drew.
 * Words are measured as a phone draws them (`GraphicsMode`): Robolectric's own measure is so narrow that the pager always
 * fits beside the message box and never takes a row of its own.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(
    application = Application::class, sdk = [35], qualifiers = "w320dp-h640dp-mdpi", instrumentedPackages = ["androidx.webkit"],
    shadows = [StandInWebView::class, StandInMessages::class, StandInFeatures::class],
)
class CardQuestionStaysInViewTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView
    private var asked = 0

    private fun line(minutes: Int) = "<div data-inf-settle-facts>Passed in ${minutes}m · Merging closes this task</div>"

    private fun card(minutes: Int) = MergeCardFixture.card + mapOf(
        "body" to "<p>The chart marks the test buoy outside the channel.</p>${line(minutes)}",
        "requiredActions" to emptyList<Any>(), "afterMerge" to emptyList<Any>(), "attachment" to null,
        "actions" to listOf(
            mapOf("id" to "discard", "label" to "Discard", "danger" to true, "confirmDiscard" to true, "effect" to mapOf("kind" to "settle", "mode" to "discard")),
            mapOf("id" to "merge", "label" to "Merge", "default" to true, "effect" to mapOf("kind" to "merge", "after" to "close")),
        ),
    )

    private fun pages(view: View = window): List<CardBody> =
        if (view is CardBody) listOf(view) else (view as? ViewGroup)?.let { group -> (0 until group.childCount).flatMap { pages(group.getChildAt(it)) } } ?: emptyList()

    /** What the card's own page tells the app. */
    private fun CardBody.says(vararg message: Pair<String, Any?>) {
        val words = PhoneJson.write(json(mapOf("id" to ++asked, "message" to mapOf(*message))))
        compose.runOnUiThread {
            Shadow.extract<StandInWebView>(this).listener.onPostMessage(this, WebMessageCompat(words), Uri.parse("https://appassets.androidplatform.net"), true, NoReply)
        }
        compose.waitForIdle()
    }

    /** The one page that came since `before`. */
    private fun pageAfter(before: List<CardBody>): CardBody {
        until { pages().any { it !in before } }
        return pages().single { it !in before }
    }

    private fun showsTheCard(computer: StandInComputer): Pair<CardBody, CardBody> {
        inReach(computer, cards = json(listOf(card(minutes = 5))), decoding = Dispatchers.Main)
        val body = pageAfter(emptyList())
        body.says("type" to "mounted", "facts" to line(5))
        body.says("type" to "drawn", "height" to 68)
        val strip = pageAfter(listOf(body))
        strip.says("type" to "drawn", "height" to 79)
        return body to strip
    }

    /** Presses Discard, and answers with the question's Cancel, wholly in view. */
    private fun opensTheQuestion(): SemanticsNodeInteraction {
        compose.onNodeWithTag("card-action-discard").performScrollTo().performClick()
        compose.waitForIdle()
        return compose.onNodeWithTag("card-discard-cancel").also(::whollyInView)
    }

    /** Where the question's card shows its content; a card beside it has a scroller of its own. */
    private fun shownCard() = scroller().getUnclippedBoundsInRoot()

    private fun whollyInView(cancel: SemanticsNodeInteraction) {
        val button = cancel.getUnclippedBoundsInRoot()
        val card = shownCard()
        assertTrue("Cancel at $button is in view in the card at $card", button.top >= card.top && button.bottom <= card.bottom)
    }

    @Test fun theDiscardQuestionStaysInViewAsAnotherCardArrives() {
        val computer = StandInComputer()
        showsTheCard(computer)
        val cancel = opensTheQuestion()
        anotherCardArrives(computer)
        whollyInView(cancel)
    }

    /** The shown card's own scroller. */
    private fun scroller() = compose.onNode(hasTestTag("card-scroll") and hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}")))

    /** How far the shown card is scrolled down from its top, in pixels. */
    private fun scrolled() = scroller().fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    /** A second card, whose "1 new" takes the pager past the room beside the message box, so it gets a row of its own. */
    private fun anotherCardArrives(computer: StandInComputer) {
        val before = shownCard()
        val arrival = JsonObject(StandInComputer.home.list[1].jsonObject + mapOf("currentUpdateId" to JsonPrimitive("update-new"), "currentUpdateSeen" to JsonPrimitive(false)))
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to json(listOf(card(minutes = 5), arrival)))
        until { showing("card-pager-count") }
        compose.waitForIdle()
        val after = shownCard()
        assertTrue("The pager took its room from the card, $before then $after", after.bottom < before.bottom)
    }

    /**
     * The iPhone's rule, which Android keeps too: "a fold opened or a body still growing while the question waits must
     * not move what the captain reads" (PhoneCardFoot.swift, `showsWhole`).
     */
    @Test fun aTallerBodyUnderTheOpenQuestionLeavesTheCardWhereItIs() {
        val computer = StandInComputer()
        val (body, _) = showsTheCard(computer)
        val cancel = opensTheQuestion()
        val place = scrolled()
        val was = cancel.getUnclippedBoundsInRoot()

        body.says("type" to "drawn", "height" to 668)
        assertTrue("The taller body took Cancel down from $was", cancel.getUnclippedBoundsInRoot().top > was.top + 300.dp)
        assertEquals("The card's scroll as its body grew", place, scrolled(), 0f)

        // The question was let go, so the pager taking room does not fetch it either.
        anotherCardArrives(computer)
        assertEquals("The card's scroll as another card arrived", place, scrolled(), 0f)
    }

    @Test fun aQuestionScrolledAwayIsLeftAsAnotherCardArrives() {
        val computer = StandInComputer()
        val (body, _) = showsTheCard(computer)
        body.says("type" to "drawn", "height" to 668)
        opensTheQuestion()
        assertTrue("The question opened down the card", scrolled() > 200f)

        scroller().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -10_000f) }
        compose.waitForIdle()
        assertEquals("The person is back at the card's top", 0f, scrolled(), 0f)
        anotherCardArrives(computer)
        assertEquals("The card's scroll as another card arrived", 0f, scrolled(), 0f)
    }

    @Test fun theDiscardQuestionStaysPutAsTheChecksLineIsRewritten() {
        val computer = StandInComputer()
        val drawn = showsTheCard(computer)
        val cancel = opensTheQuestion()
        val place = cancel.getUnclippedBoundsInRoot()
        rewritesTheLine(computer, drawn, height = 79) { moment ->
            assertEquals("Cancel's place $moment", place, cancel.getUnclippedBoundsInRoot())
        }
    }

    /** The rewritten words can take one line more than the last, which is 24 dp here. */
    @Test fun theDiscardQuestionStaysInViewAsTheChecksLineGrowsTaller() {
        val computer = StandInComputer()
        val drawn = showsTheCard(computer)
        val cancel = opensTheQuestion()
        val content = cardEnd()
        rewritesTheLine(computer, drawn, height = 79 + 24)
        assertEquals("The card's content grew with its line", content + 24f, cardEnd(), 0f)
        whollyInView(cancel)
    }

    /** How far down the shown card scrolls, in pixels, which are dp here. */
    private fun cardEnd() = scroller().fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].maxValue()

    /** The computer rewrites the checks line alone, and the card's page draws the body and the new line again. */
    private fun rewritesTheLine(computer: StandInComputer, drawn: Pair<CardBody, CardBody>, height: Int, at: (String) -> Unit = {}) {
        val (body, strip) = drawn
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to json(listOf(card(minutes = 6))))
        val rewritten = pageAfter(listOf(body, strip))
        at("as the body is drawn again")
        rewritten.says("type" to "mounted", "facts" to line(6))
        val line = pageAfter(listOf(body, strip, rewritten))
        at("as the new line's page loads")
        rewritten.says("type" to "drawn", "height" to 68)
        line.says("type" to "drawn", "height" to height)
        at("once the new line drew")
    }
}
