package com.getinfinitary.app

import android.app.ActivityManager
import android.app.Application
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSwipeDecideMotion
import com.getinfinitary.kit.PhoneSwipeToDecide
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import com.getinfinitary.kit.whole
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17652's approved plan, from the captain's "whenever i "swipe to decide", and when the decision is committed, it causes
 * a slight jitter ... or when something new arrives in the background": what the deck may draw and make from the first
 * touch until the next card is in place (docs/android/ui-thread.md). It counts, and never reads a clock. The cards are the
 * iPhone kit's own Home fixture, each with its own choices, so a choice names the card it was made on.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneSwipeDrawsTest : PhoneScreenFixture() {
    private val drawn = mutableListOf<String>()
    private val computer = StandInComputer()
    private val stack = mutableListOf<JsonElement>()
    private lateinit var session: PhoneSession
    private var made = 0
    private var seq = 0

    private fun card(): JsonObject {
        val n = ++made
        return JsonObject(StandInComputer.home.list.first().jsonObject + mapOf(
            "id" to JsonPrimitive("c-$n"), "title" to JsonPrimitive("Chart buoy $n"),
            "actions" to StandInComputer.json(listOf(
                mapOf("id" to "hold-$n", "label" to "Hold buoy $n", "declines" to true),
                mapOf("id" to "publish-$n", "label" to "Publish buoy $n", "default" to true),
            )),
            "lifecycleId" to JsonPrimitive("life-$n"), "offerId" to JsonPrimitive("offer-$n"), "currentUpdateId" to JsonPrimitive("update-$n"),
        ))
    }

    private fun joined(cards: Int) {
        // A phone with room for the next card's body: under 192 MB for an app, the deck keeps only the shown card's.
        shadowOf(context.getSystemService(ActivityManager::class.java)).setMemoryClass(256)
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(true, saved)
        repeat(cards) { stack += card() }
        session = inReach(computer, cards = JsonArray(stack.toList()), appearance = PhoneAppearance(saved), decoding = Dispatchers.Main, drawn = { drawn += it })
        compose.mainClock.autoAdvance = false
        rest()
    }

    /** Long enough for the deck to rest and prepare the page underneath, well inside the 4-second hold. */
    private fun rest() { frames(REST_FRAMES) { false } }

    /** The card on top: a screen reader never finds the one underneath, which only the unmerged tree still holds. */
    private val shown get() = stack.map { it["id"].text!! }.single { compose.onAllNodesWithTag("card-$it").fetchSemanticsNodes().isNotEmpty() }

    private fun push(cards: List<JsonElement>) =
        computer.frame("t" to "push", "seq" to ++seq, "channel" to "inf:cards", "payload" to JsonArray(cards))

    /** A drag past the decide line toward the main choice, `mid` while the finger still holds the card, then the lift. */
    private fun swipe(id: String, mid: () -> Unit = {}) {
        val card = compose.onNodeWithTag("card-$id")
        card.performTouchInput { down(center) }
        repeat(12) { card.performTouchInput { moveBy(Offset(60f, 0f)) }; frames(1) { false } }
        mid()
        card.performTouchInput { up() }
        frames(LANDING_FRAMES) { false }
    }

    /** Every choice sent, as the card it names and the choice. */
    private fun sent() = computer.invokes.filter { it["channel"].text == PhoneCardRequest.`act`.raw }.map { it["args"].list[0].text!! to it["args"].list[1].text!! }

    @Test fun aSwipeMakesOnePageAndOneBodyAndNoFingerStepDraws() {
        joined(cards = 5)
        assertEquals("the page underneath is ready at rest", setOf("page:c-1", "body:c-1", "page:c-2", "body:c-2"), drawn.filter { ':' in it }.toSet())
        drawn.clear()
        val card = compose.onNodeWithTag("card-c-1")
        card.performTouchInput { down(center) }
        // Past the decide line, so the words and what letting go does stay the same from here on.
        repeat(12) { card.performTouchInput { moveBy(Offset(60f, 0f)) }; frames(1) { false } }
        drawn.clear()
        repeat(10) { card.performTouchInput { moveBy(Offset(4f, 0f)) }; frames(1) { false } }
        assertEquals("a finger's step draws neither the deck nor a page", emptyList<String>(), drawn)
        card.performTouchInput { up() }
        frames(LANDING_FRAMES) { false }
        assertEquals("the landing makes no page and no body", emptyList<String>(), drawn.filter { ':' in it })
        compose.onNodeWithTag("card-c-2").assertIsDisplayed()
        rest()
        assertEquals("the next page is made once, at rest", listOf("page:c-3", "body:c-3"), drawn.filter { ':' in it })
    }

    /** The bug: the gesture kept the deck of the first touch on its card, so a later swipe threw away the page made since. */
    @Test fun aSwipeAfterATouchTakesTheCardsAsTheyAreNow() {
        joined(cards = 5)
        compose.onNodeWithTag("card-c-1").performTouchInput { down(center); up() }
        push(stack.filter { it["id"].text != "c-2" })
        rest()
        assertTrue("the page of the card now underneath is ready", listOf("page:c-3", "body:c-3").all { it in drawn })
        drawn.clear()
        swipe("c-1")
        assertEquals("neither the touch nor the landing makes a page", emptyList<String>(), drawn.filter { ':' in it })
        assertEquals("c-3", shown)
    }

    /** The bug: the deck had prepared the card after it by then, so the card on screen turned into an empty surface. */
    @Test fun undoAfterARestKeepsTheCardOnScreenDrawn() {
        joined(cards = 5)
        swipe("c-1")
        rest()
        assertTrue("the next page is ready", "page:c-3" in drawn)
        drawn.clear()
        compose.onNodeWithTag("swipe-undo").performClick()
        frames(LANDING_FRAMES) {
            compose.onNodeWithTag("card-c-2", useUnmergedTree = true).assertExists("the card on screen went as the held one flew back")
            false
        }
        assertEquals("c-1", shown)
        rest()
        assertEquals("only the card that came back is made", listOf("page:c-1", "body:c-1"), drawn.filter { ':' in it })
    }

    /** The bug: a step of preparing the next card ran after the press of Undo, and the card on screen went empty again. */
    @Test fun undoAsTheNextCardIsPreparedKeepsTheCardOnScreenDrawn() {
        joined(cards = 5)
        val landed = LANDING_FRAMES - PhoneSwipeDecideMotion.FLY_MS / FRAME_MS
        val settled = DECK_SETTLES_MS.toInt() / FRAME_MS - landed
        for (late in settled - 8..settled + 8) {
            swipe("c-1")
            frames(late) { false }
            compose.onNodeWithTag("swipe-undo").performClick()
            frames(LANDING_FRAMES) {
                compose.onNodeWithTag("card-c-2", useUnmergedTree = true).assertExists("Undo $late frames on: the card on screen went as the held one flew back")
                false
            }
            assertEquals("c-1", shown)
            rest()
        }
    }

    @Test fun aCardArrivingMidSwipeWaitsUntilTheNextCardIsInPlace() {
        joined(cards = 4)
        val arrival = card()
        swipe("c-1") {
            // Right after the swiped card, where the deck's next card would otherwise be read from.
            push(listOf(stack[0], arrival) + stack.drop(1))
            drawn.clear()
            frames(10) { false }
            assertFalse("no card change is applied mid-swipe", session.cards.value.any { it.id == "c-5" })
            assertEquals("nothing draws for it", emptyList<String>(), drawn)
        }
        compose.onNodeWithTag("card-c-2").assertIsDisplayed()
        rest()
        assertTrue("it shows once the deck rests", session.cards.value.any { it.id == "c-5" })
        frames(HOLD_FRAMES) { false }
        assertEquals(listOf("c-1" to "publish-1"), sent())
    }

    /** The swiped card closes elsewhere while a finger holds it past the wait: the finger's card goes and nothing is sent. */
    @Test fun aCardThatClosesUnderAFingerLeavesTheNextOneStill() {
        joined(cards = 3)
        val card = compose.onNodeWithTag("card-c-1")
        val rest = card.getBoundsInRoot().left
        card.performTouchInput { down(center) }
        repeat(12) { card.performTouchInput { moveBy(Offset(60f, 0f)) }; frames(1) { false } }
        push(stack.drop(1))
        assertTrue(frames(80) { session.cards.value.none { it.id == "c-1" } })
        // The bug: the next card took the closed one's place under the finger, flew off and jumped back.
        assertTrue(frames(5) { compose.onAllNodesWithTag("card-c-2").fetchSemanticsNodes().isNotEmpty() })
        repeat(LANDING_FRAMES) {
            assertEquals("the next card stands still", rest, compose.onNodeWithTag("card-c-2").getBoundsInRoot().left)
            frames(1) { false }
        }
        compose.onNodeWithTag("card-deck").performTouchInput { up() }
        rest()
        assertFalse(showing("swipe-bookmark"))
        assertFalse(showing("swipe-undo"))
        compose.onNodeWithTag("card-c-2").assertIsDisplayed()
        frames(HOLD_FRAMES) { false }
        assertEquals(emptyList<Pair<String, String>>(), sent())
        swipe("c-2")
        frames(HOLD_FRAMES) { false }
        assertEquals("the next card still takes a swipe", listOf("c-2" to "publish-2"), sent())
    }

    /**
     * The captain's "Short Undo with arrows: the card stays still". The bug: Undo with the choice's name was too wide to
     * share the bottom row, so the pager went under the card, which shrank as a choice landed and grew back as it was sent.
     */
    @Test fun theCardAndTheBottomRowKeepTheirPlaceWhileUndoShows() {
        joined(cards = 5)
        fun places() = listOf(compose.onNodeWithTag("card-$shown").getBoundsInRoot()) +
            listOf("card-pager-pill", "message-box").map { compose.onNodeWithTag(it, useUnmergedTree = true).getBoundsInRoot() }
        val before = places()
        swipe("c-1")
        assertEquals("c-2", shown)
        assertTrue(showing("swipe-undo"))
        assertEquals("while Undo shows", before, places())
        frames(HOLD_FRAMES) { false }
        assertFalse(showing("swipe-undo"))
        assertEquals("once the choice went", before, places())
    }

    private enum class Step { Swipe, SwipeAsACardArrives, Undo }

    /**
     * The plan's rule: a choice always goes to the card that was swiped. Every order of three of these steps, one right
     * after another: a swipe, a swipe as a card arrives, and Undo. What must be sent is worked out from which card showed
     * when the finger came down and which swipes Undo took back.
     */
    @Test fun aChoiceAlwaysGoesToTheCardThatWasSwiped() {
        joined(cards = 5)
        val orders = Step.entries.flatMap { a -> Step.entries.flatMap { b -> Step.entries.map { c -> listOf(a, b, c) } } }
        val chosen = mutableListOf<Pair<String, String>>()
        for (order in orders) {
            var held: Pair<String, String>? = null
            for (step in order) when (step) {
                Step.Undo -> if (held != null) {
                    compose.onNodeWithTag("swipe-undo").performClick()
                    frames(LANDING_FRAMES) { false }
                    assertEquals("$order: Undo brings its card back", held.first, shown)
                    held = null
                }
                else -> {
                    val on = shown
                    swipe(on) {
                        if (step == Step.SwipeAsACardArrives) {
                            val at = stack.indexOfFirst { it["id"].text == on }
                            stack.add(at + 1, card())
                            push(stack)
                        }
                    }
                    held?.let { chosen += it }
                    held = on to on.replace("c-", "publish-")
                }
            }
            frames(HOLD_FRAMES) { false }
            held?.let { chosen += it }
            assertEquals("$order", chosen, sent())
            // The computer closes what was chosen, and the deck is filled up again for the next order.
            for (act in computer.invokes.filter { it["channel"].text == PhoneCardRequest.`act`.raw }) computer.frame("t" to "result", "id" to act["id"].whole, "ok" to true, "value" to null)
            stack.removeAll { card -> chosen.any { it.first == card["id"].text } }
            while (stack.size < 5) stack += card()
            push(stack)
            assertTrue(frames(200) { session.cards.value.map { it.id } == stack.map { it["id"].text } })
            rest()
        }
    }

    private companion object {
        val LANDING_FRAMES = (PhoneSwipeDecideMotion.FLY_MS + 100) / FRAME_MS
        val REST_FRAMES = (DECK_SETTLES_MS.toInt() + 500) / FRAME_MS
        val HOLD_FRAMES = (PhoneSwipeDecideMotion.UNDO_HOLD_MS.toInt() + 300) / FRAME_MS
    }
}
