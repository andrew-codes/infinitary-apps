package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.PhoneCall
import com.getinfinitary.kit.PhoneCallAudio
import com.getinfinitary.kit.PhoneCallOutput
import com.getinfinitary.kit.PhoneCallPlayed
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneVoiceMoveRefusal
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The call as the approved plan draws it, "in the message box" with its Mute control (docs/live-voice.md, "From a
 * phone"), and its pictures. Whatever the theme, writing direction, text size or width, the person can always stop the
 * call and shut the microphone, so End and Mute are whole on the screen in the message box and on every other tab. The
 * home's side is a stand-in's fixed answers and the phone's sound is silent; `CallJourney` drives the real ones.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CallScreensTest : PhoneScreenFixture() {
    @After fun ownSoundAgain() { phoneCallSound = ::PhoneCallSound; Silence.heard = null }

    @Test fun call() = drawCall("light")
    @Test @Config(qualifiers = "+night") fun callInDark() = drawCall("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun callInArabic() = drawCall("arabic")
    @Test @Config(fontScale = 2.0f) fun callAtTwiceTheTextSize() = drawCall("text-200")
    @Test @Config(qualifiers = WIDE) fun callOnAWideTablet() = drawCall("wide", wide = true)

    @Test fun turns() = drawTurns("light")
    @Test @Config(qualifiers = "+night") fun turnsInDark() = drawTurns("dark", dark = true)
    @Test @Config(qualifiers = "+ar") fun turnsInArabic() = drawTurns("arabic", arabic = true)
    @Test @Config(fontScale = 2.0f) fun turnsAtTwiceTheTextSize() = drawTurns("text-200")
    @Test @Config(qualifiers = WIDE) fun turnsOnAWideTablet() = drawTurns("wide")

    /** The phones start "the same call with the home computer's first mate", so a computer that holds none offers none. */
    @Test fun aComputerFromBeforeCallsOffersNone() {
        val session = inReach(StandInComputer())
        assertTrue(session.canChange)
        compose.onNodeWithTag("call-start").assertDoesNotExist()
    }

    /** A call is a change to the computer, so a phone it only lets read offers none. */
    @Test fun aComputerThatOnlyLetsThePhoneReadOffersNoCall() {
        val computer = StandInComputer(OFFERS)
        val session = inReach(computer, changes = listOf(PhoneContract.callsOffered), access = "read")
        until { computer.answer(); session.homeOffersCalls.value }
        compose.onNodeWithTag("call-start").assertDoesNotExist()
    }

    /** The captain's "let's gate this to alpha builds for now": a computer on a stable release says no, and shows none. */
    @Test fun aComputerOnAStableReleaseOffersNoCall() {
        val computer = StandInComputer(mapOf(PhoneRequest.`callShown`.raw to StandInComputer.json(mapOf("shown" to false))))
        val session = inReach(computer, changes = listOf(PhoneContract.callsOffered))
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneRequest.`callShown`.raw } }
        computer.answer(); compose.waitForIdle()
        assertTrue(session.canChange)
        compose.onNodeWithTag("call-start").assertDoesNotExist()
    }

    /**
     * The voice's window moves run on the phone's own stack (docs/live-voice.md, "From a phone"): next shows the stack's
     * next card, Chart the northern entrance to The buoy count is in, and the phone answers with it in front; a turn to
     * the thread of a card with none is refused in the words the voice hears.
     */
    @Test fun runsTheVoicesMovesOnItsOwnStack() {
        val (computer, session) = liveCall()
        until { session.call.shown.value.stage == PhoneCall.Stage.Live && chartShows() }
        says(computer, "kind" to "move", "moveId" to "move-1", "move" to "cards.next")
        until { computer.answer(); moved(computer, "move-1") != null }
        assertEquals(mapOf("ran" to true, "cardId" to "c-buoys"), moved(computer, "move-1"))
        says(computer, "kind" to "move", "moveId" to "move-2", "move" to "cards.thread")
        until { computer.answer(); moved(computer, "move-2") != null }
        assertEquals(mapOf("ran" to false, "refusal" to PhoneVoiceMoveRefusal.noThread), moved(computer, "move-2"))
    }

    /** The button the voice got ready waits lit for the captain's yes, and goes out when the home puts it out. */
    @Test fun lightsTheButtonTheVoiceGotReady() {
        val (computer, session) = liveCall()
        until { session.call.shown.value.stage == PhoneCall.Stage.Live && chartShows() }
        says(computer, "kind" to "armed", "cardId" to "c-chart", "actionId" to "publish")
        until { computer.answer(); session.call.shown.value.armed != null }
        compose.onNodeWithTag("card-action-publish").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, PhoneMessages.`uiCallArmed`()))
        compose.onNodeWithTag("card-action-hold").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.StateDescription))
        whole("card-action-publish")
        picture("call-armed-light")
        says(computer, "kind" to "armed", "cardId" to null)
        until { computer.answer(); session.call.shown.value.armed == null }
        compose.onNodeWithTag("card-action-publish").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.StateDescription))
    }

    /**
     * INF-15922's approved plan, "one bubble and one line per exchange": the bubble opens with the spoken mark alone, fills
     * with words that keep their newest end in sight, holds the words added before the answer beside the request, and its
     * line is Working, then the answer; the voice's words stop where the captain cut in; and a card answered by voice stands
     * under the bubble that asked for it.
     */
    private fun drawTurns(look: String, dark: Boolean = false, arabic: Boolean = false) {
        val (computer, session) = liveCall(dark)
        val long = if (arabic) "وهل هناك أي شيء عن الميناء أو الإصدار أو التذييل يجب أن أنظر إليه قبل الغداء اليوم؟"
            else "And is there anything about the harbour, the release or the footer that I should look at before lunch today?"
        fun turn(vararg fields: Pair<String, Any?>) {
            val whole = mapOf("key" to "c.1", "words" to emptyList<Any>(), "requests" to emptyList<Any>(), "presses" to emptyList<Any>(),
                "hearing" to false, "working" to false) + fields
            fun drawn() = session.call.turns.value.map { it.turn }
            val before = drawn()
            says(computer, "kind" to "turn", "turn" to whole)
            // The session decodes off the main thread, which an idle screen does not wait for.
            until { computer.answer(); drawn() != before }
            // Past the cross-fade between a line's two ways to draw.
            compose.mainClock.advanceTimeBy(600)
            compose.waitForIdle()
        }
        fun word(id: String, text: String, settled: Boolean, sent: Boolean) = mapOf("id" to id, "text" to text, "settled" to settled, "sent" to sent)
        fun reads(tag: String, words: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).assertTextEquals(words)

        turn("hearing" to true)
        compose.onNodeWithTag("last-turn", useUnmergedTree = true).assert(hasAnyDescendant(hasTestTag("spoken-mark")))
        reads("last-turn-you", "")
        picture("call-turn-heard-$look")

        turn("hearing" to true, "words" to listOf(word("w1", long, settled = false, sent = false)))
        reads("last-turn-you", long)
        picture("call-turn-arriving-$look")

        val request = mapOf("id" to "r1", "ask" to "ask-1", "text" to "Show me the next.", "open" to true)
        turn("working" to true, "requests" to listOf(request), "words" to listOf(
            word("w1", "Show me the next.", settled = true, sent = true), word("w2", "important card", settled = true, sent = false),
        ))
        reads("last-turn-you", "Show me the next. important card")
        reads("last-turn-reply", PhoneMessages.`phoneComposerWorking`())
        picture("call-turn-added-$look")

        val whole = listOf(mapOf("id" to "r2", "ask" to "ask-2", "text" to long, "open" to false))
        turn("requests" to whole, "answer" to "The next important card is in front of you.", "closed" to "answered")
        reads("last-turn-you", long)
        reads("last-turn-reply", "The next important card is in front of you.")
        picture("call-turn-answered-$look")

        val reply = "All calm here. Three tasks are running, two are done since breakfast, and nothing waits on you."
        Silence.heard = PhoneCallPlayed(1.2, 6.0)
        turn("key" to "c.2", "words" to listOf(word("w3", "How are we?", settled = true, sent = false)),
            "voice" to mapOf("reply" to "v", "text" to reply, "ended" to "cut"))
        reads("last-turn-reply", "All calm here.")
        picture("call-turn-cut-$look")

        turn("key" to "c.3", "words" to listOf(word("w4", "Publish it, please.", settled = true, sent = true)),
            "presses" to listOf(mapOf("id" to "p1", "move" to "card.press")), "closed" to "answered")
        reads("last-turn-you", "Publish it, please.")
        assertEquals("One bubble for each exchange", listOf("call:c.1", "call:c.2", "call:c.3"), session.call.turns.value.map { it.id })
    }

    /** "A phone whose home sends no turn snapshots keeps today's captions" (INF-15922's plan, part call-turns-phones). */
    @Test fun anOlderComputersWordsShowUntilTheirRoundIsRecorded() {
        val (computer, session) = liveCall()
        says(computer, "kind" to "words", "who" to "captain", "text" to "Which card needs me first?")
        says(computer, "kind" to "words", "who" to "first-mate", "text" to "The harbour card does.")
        until { computer.answer(); session.call.turns.value.singleOrNull()?.said == "The harbour card does." }
        compose.onNodeWithTag("last-turn-you", useUnmergedTree = true).assertTextEquals("Which card needs me first?")
        compose.onNodeWithTag("last-turn-reply", useUnmergedTree = true).assertTextEquals("The harbour card does.")
        picture("call-older-home-light")
    }

    private fun liveCall(dark: Boolean = false): Pair<StandInComputer, PhoneSession> {
        phoneCallSound = { _, _ -> Silence }
        val computer = StandInComputer(OFFERS + mapOf(
            PhoneRequest.`liveVoice`.raw to StandInComputer.json(mapOf("state" to "ready")),
            PhoneRequest.`callStart`.raw to StandInComputer.json(mapOf("started" to true, "callId" to CALL)),
            PhoneRequest.`callMoved`.raw to StandInComputer.json(true),
        ))
        val session = inReach(computer, dark = dark, changes = listOf(PhoneContract.callsOffered, PhoneContract.callVoiceMoves, PhoneContract.callVoiceHeldPresses))
        until { computer.answer(); session.homeOffersCalls.value }
        compose.onNodeWithTag("call-start").performClick()
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneRequest.`callStart`.raw } }
        until {
            computer.answer()
            says(computer, "kind" to "state", "state" to "live")
            session.call.shown.value.stage == PhoneCall.Stage.Live
        }
        return computer to session
    }

    /** Home shows Chart the northern entrance, the stack's first card, whose Publish no other card has. */
    private fun chartShows() = compose.onAllNodesWithTag("card-action-publish").fetchSemanticsNodes().isNotEmpty()

    /** What the phone answered the home for a move, as plain values. */
    private fun moved(computer: StandInComputer, moveId: String): Map<String, Any?>? =
        computer.invokes.lastOrNull { it["channel"].text == PhoneRequest.`callMoved`.raw && it["args"].list[1].text == moveId }
            ?.let { invoke -> (invoke["args"].list[2] as JsonObject).mapValues { (_, value) -> (value as? JsonPrimitive)?.let { it.booleanOrNull ?: it.contentOrNull } } }

    private fun drawCall(look: String, dark: Boolean = false, wide: Boolean = false) {
        phoneCallSound = { _, _ -> Silence }
        val computer = StandInComputer(OFFERS + mapOf(
            PhoneRequest.`liveVoice`.raw to StandInComputer.json(mapOf("state" to "ready")),
            PhoneRequest.`callStart`.raw to StandInComputer.json(mapOf("started" to true, "callId" to CALL)),
        ))
        val session = inReach(computer, dark = dark, changes = listOf(PhoneContract.callsOffered))
        until { computer.answer(); session.homeOffersCalls.value }
        whole("call-start")
        picture("call-start-$look")

        compose.onNodeWithTag("call-start").performClick()
        until { computer.answer(); computer.invokes.any { it["channel"].text == PhoneRequest.`callStart`.raw } }
        until {
            computer.answer()
            says(computer, "kind" to "state", "state" to "live")
            session.call.shown.value.stage == PhoneCall.Stage.Live
        }
        says(computer, "kind" to "words", "who" to "captain", "text" to "Which card needs me first?")
        says(computer, "kind" to "words", "who" to "first-mate", "text" to "The harbour card does.")
        until { computer.answer(); session.call.turns.value.singleOrNull()?.said == "The harbour card does." }
        compose.onNodeWithTag("last-turn-reply", useUnmergedTree = true).assertTextEquals("The harbour card does.")
        whole("call-end"); whole("call-mute")
        picture("call-$look")

        compose.onNodeWithTag("call-mute").performClick()
        compose.onNodeWithTag("call-mute").assertIsOn()
        compose.onNodeWithTag("call-words", useUnmergedTree = true).assertTextEquals(PhoneMessages.`phoneCallMuted`())
        picture("call-muted-$look")

        if (!wide) {
            compose.onNodeWithTag("tab-tasks").performClick()
            compose.onNodeWithTag("call-chip").assertIsDisplayed()
            whole("call-end"); whole("call-mute")
            picture("call-elsewhere-$look")
            compose.onNodeWithTag("tab-home").performClick()
        }

        says(computer, "kind" to "state", "state" to "ended", "ended" to "provider-closed")
        until { computer.answer(); !session.call.on }
        compose.onNodeWithTag("call-problem").assertTextEquals(PhoneMessages.`phoneCallDropped`())
        whole("call-problem-action"); whole("call-problem-dismiss"); whole("call-start")
        picture("call-dropped-$look")

        // The captain's ask of the dropped call's line: "this banner should have a dismiss button, right?"
        val starts = { computer.invokes.count { it["channel"].text == PhoneRequest.`callStart`.raw } }
        val started = starts()
        compose.onNodeWithTag("call-problem-dismiss").performClick()
        computer.answer()
        compose.onNodeWithTag("call-problem").assertDoesNotExist()
        whole("call-start")
        assertEquals("Dismiss calls nobody", started, starts())
    }

    /** On the screen with no part of it cut off. */
    private fun whole(tag: String) {
        val node = compose.onNodeWithTag(tag).assertIsDisplayed().fetchSemanticsNode()
        val seen = node.boundsInRoot
        assertEquals("$tag is cut off at $seen", node.size.width to node.size.height, seen.width.toInt() to seen.height.toInt())
    }

    private fun says(computer: StandInComputer, vararg fields: Pair<String, Any?>) =
        computer.frame("t" to "live", "channel" to PhoneContract.callLive, "payload" to mapOf("callId" to CALL, *fields))

    private object Silence : PhoneCallAudio {
        override suspend fun allowed() = true
        override suspend fun start(hear: (FloatArray) -> Unit, lost: () -> Unit, played: (PhoneCallOutput) -> Unit) {}
        /** How much of every reply the captain has heard. */
        var heard: PhoneCallPlayed? = null
        override fun play(pcm: ByteArray, reply: String?) {}
        override fun played(reply: String) = heard
        override fun cut() {}
        override fun stop() {}
        override val speaking = false
        override val level = 0.0
    }

    internal companion object {
        const val CALL = "call-1"
        /** A computer on an alpha build, which offers calls. */
        val OFFERS = mapOf(PhoneRequest.`callShown`.raw to StandInComputer.json(mapOf("shown" to true)))
    }
}
