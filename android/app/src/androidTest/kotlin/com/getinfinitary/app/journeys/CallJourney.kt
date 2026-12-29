package com.getinfinitary.app.journeys

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import com.getinfinitary.app.PhoneCallPlayer
import com.getinfinitary.app.PhoneCallSound
import com.getinfinitary.app.phoneCallSound
import com.getinfinitary.kit.PhoneCallAudio
import com.getinfinitary.kit.PhoneCallOpening
import com.getinfinitary.kit.PhoneCallOutput
import com.getinfinitary.kit.PhoneCallPlayback
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneMessages
import org.json.JSONObject
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.PI
import kotlin.math.sin

/**
 * The `call` part (scripts/android-test-plan.ts), what the iPhone's `testCallTheFirstMate` checks: calls on the phone,
 * from the approved call plan, where the person's phone and tablet "start the same call with the home computer's first
 * mate, using the live voice model picked on the home computer", and it "should feel like a phone call with the first
 * mate", which knows "what card I'm looking at".
 *
 * Data: the test home with Grok Voice picked, whose voice is the stand-in for xAI's realtime address
 * (tests/helpers/phoneCall.ts), and two first mate cards. The captain's speech is a steady tone this journey hands the
 * app in place of its microphone, until the last call, which opens the emulator's own; what the voice says is fixed, so
 * this shows what the phone and its computer send and draw, never what a real voice says or how a room sounds.
 * Completion: Android's microphone question, refused and then allowed; the voice hears the tone, reads the card in
 * front and brings forward the card it picks; the words, the mute, the spoken message and each end show on the phone;
 * no call is left open at the voice; and Android's output has played by the time a call's sound counts as open.
 */
@RunWith(AndroidJUnit4::class)
class CallJourney : TalkJourney() {
    @After fun ownSoundAgain() { phoneCallSound = ::PhoneCallSound }

    @Test fun callsTheFirstMate() {
        phoneCallSound = { _, ask -> Tone(ask) }
        launchJoined()
        val other = home("call-card").getString("title")
        showCard(JOIN_CARD)

        // With no voice picked on the computer, the line says where to pick one, and the microphone is not asked for.
        home("call-voice-unpicked")
        appearances("call-start", START, "the Call button")
        tap(START)
        callProblem(PhoneMessages.`phoneCallNoModel`("Test Mac mini"))
        picture("call-no-voice")
        home("call-voice-picked")

        microphoneRefusedThenAllowed()
        callIsOn()
        requireAbsent(By.res("call-problem"), "Calling again takes the line away")
        requireAbsent(START, "One call at a time: the Call button is gone while one is on")
        callReads("The voice knows the card in front and hears the phone") { it.opened == 1 && cardInFront(JOIN_CARD) in it.instructions && it.loud > 0 }

        callTurnFills()
        callVoiceIsCut()

        // Another card in front is the one the voice knows now.
        showCard(other)
        callReads("The voice knows the card now in front") { cardInFront(other) in it.instructions && cardInFront(JOIN_CARD) !in it.instructions }

        voiceGoesTo(JOIN_CARD)
        voiceGoesTo(other)

        muteAndOpen()
        callElsewhere()

        callPresses(other)
        callAsksTwice()

        // End closes the phone's sound and the voice, and says nothing about it.
        tap(By.res("call-end"))
        callIsOver()
        requireAbsent(By.res("call-problem"), "Ending a call is no problem to report")
        callReads("The voice is closed") { it.closed == 1 }
        callIsRemembered()

        callEndsItself()
        callFromKeys()
        callFromAnEmptyHome()
        callThroughThePhonesOwnSound()
    }

    /**
     * INF-15922's approved plan, "one bubble and one line per exchange": the bubble opens with the spoken mark, fills as the
     * words are written out, keeps the words added after the first part and settles to the whole request, and its line says
     * Working and then the answer. The request and the answer are on the computer's record by then, and add no round.
     */
    private fun callTurnFills() {
        home("call-takes", body = "turn-1")
        requireVisible(By.res("spoken-mark").desc(PhoneMessages.`phoneCallSpoken`()), "the mark that the captain is heard")
        requireWords(YOU, "", "The bubble before a word is written")
        picture("call-turn-heard")
        writes("Show me the necks", "turn-1")
        requireWords(YOU, "Show me the necks", "The words as they arrive")
        writes("Show me the next.", "turn-1", settled = true)
        requireWords(YOU, "Show me the next.", "The words corrected in place")
        home("call-ask", body = "Show me the next.")
        requireWords(LINE, PhoneMessages.`phoneComposerWorking`(), "The line while the request waits")
        firstMateHolds()
        writes("important card", "turn-2", settled = true)
        requireWords(YOU, "Show me the next. important card", "The words added before the answer")
        picture("call-turn-added")
        home("call-finish", body = "Show me the next important card.")
        requireWords(YOU, "Show me the next important card.", "The whole request alone")
        home("call-answer")
        requireWords(LINE, "The next important card is in front of you.", "The answer on the same line", 45_000)
        requireWords(YOU, "Show me the next important card.", "The same bubble under the answer")
        picture("call-turn-answered")
    }

    /**
     * The same plan: while words arrive a line keeps its newest in sight, and the voice's words show as they are heard and
     * stop at the last one played when the captain cuts in.
     */
    private fun callVoiceIsCut() {
        val long = "And is there anything about the harbour, the release or the footer that I should look at before lunch today?"
        home("call-talk-over")
        writes(long, "turn-3")
        requireWords(YOU, long, "A sentence wider than its bubble")
        appearances("call-turn-arriving", By.res("call-row"), "the call's row")
        writes(long, "turn-3", settled = true)
        val reply = "All calm here. Three tasks are running, two are done since breakfast, and nothing waits on you but the release card."
        says(reply, seconds = 8)
        val line = { requireVisible(LINE, "the first mate's line").text.orEmpty() }
        requireSoon("The voice's words never showed") { line().startsWith("All calm here.") }
        home("call-talk-over")
        // The words stand still once the phone heard of the cut: two looks a second apart read the same.
        var before: String? = null
        val cut = CardNodes.observe(10_000, line, 1_000) { now -> (now == before).also { before = now } }
        requireThat(reply.startsWith(cut) && cut.length < reply.length, "The line stops where the captain cut in: $cut")
        appearances("call-live", By.res("call-row"), "the call's row")
    }

    /** The plan's rule 9: "the pressed button's row sits under the bubble that asked for it", in the one round a card up leaves. */
    private fun callPresses(card: String) {
        writes("Use it, please.", "turn-4", settled = true)
        requireWords(YOU, "Use it, please.", "The words that ask for the press")
        home("call-press", body = "ok")
        requireVisible(By.res("last-turn-press-card").hasDescendant(By.text(card)), "the pressed card's row", 20_000)
        requireWords(By.res("last-turn-press-you"), PhoneMessages.`shellConversationChose`("Use it"), "The pressed button")
        requireWords(YOU, "Use it, please.", "The bubble that asked for it")
        picture("call-turn-press")
    }

    /** Two requests said before the first was answered stand in one bubble, which becomes the recorded message as it is. */
    private fun callAsksTwice() {
        // Words said while the pressed turn is open join its bubble, and only the home knows when it closed.
        callReads("The pressed turn takes no more words") { !it.turnOpen }
        writes("Name it North Harbour", "turn-5", settled = true)
        home("call-ask", body = "Name it North Harbour")
        requireWords(LINE, PhoneMessages.`phoneComposerWorking`(), "The line while the first request waits")
        home("call-ask", body = "and tell the crew")
        requireWords(YOU, TWICE, "Both requests in one bubble")
        firstMateHolds()
        home("call-answer")
        requireWords(LINE, "It is North Harbour, and the crew knows.", "The one answer", 45_000)
        requireVisible(By.res("spoken-mark").desc(PhoneMessages.`phoneCallSpoken`()), "the mark that it was spoken")
        picture("call-spoken-message")
    }

    /** The plan's rule 8: after the call too, on the strip and in the Conversation, a turn's spoken messages are one bubble. */
    private fun callIsRemembered() {
        focusMessageBox()
        requireWords(YOU, TWICE, "The turn after its call")
        requireWords(LINE, "It is North Harbour, and the crew knows.", "Its answer after its call")
        tap(LINE)
        // A selector takes its words once, so each look needs its own.
        fun bubble(words: String) = By.res("conversation-you").text(words)
        requireVisible(bubble(TWICE), "the turn as one bubble in the Conversation", 20_000)
        picture("call-conversation")
        for (part in listOf("Name it North Harbour", "and tell the crew", "Show me the next.")) requireAbsent(bubble(part), "$part stands beside the one bubble of its turn")
        device.pressBack()
        requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation never closed")
    }

    /**
     * "A phone whose home sends no turn snapshots keeps today's captions": what was heard in the bubble, what is said on the
     * line, until the recorded round takes their place; words written after the request they became are not drawn again.
     */
    private fun callThroughAnOlderHome() {
        writes("Which card needs me first?", "turn-1", settled = true)
        requireWords(YOU, "Which card needs me first?", "The captain's words on the call")
        says("The harbour card does.")
        requireWords(LINE, "The harbour card does.", "The first mate's words on the call")
        picture("call-older-home")
        home("call-ask", body = "Name it North Harbour")
        // The recorded round took the caption's place, so beside a card it waits for the box's focus.
        focusMessageBox()
        requireWords(YOU, "Name it North Harbour", "The spoken request as the last turn", 30_000)
        // Words are late only while their request is unanswered; after its answer they are something new.
        firstMateHolds()
        writes("Name it North Harbour, please", "turn-2", settled = true)
        callState()
        requireWords(YOU, "Name it North Harbour", "The request once its words were written late")
        home("call-ask", body = "and tell the crew")
        home("call-answer")
        requireWords(LINE, "It is North Harbour, and the crew knows.", "The recorded answer", 45_000)
    }

    /** The provider writes out what the captain said in `item`; until it is `settled` the words may still change. */
    private fun writes(words: String, item: String, settled: Boolean = false) {
        home(if (settled) "call-heard" else "call-writes", body = JSONObject(mapOf("words" to words, "item" to item)).toString())
    }

    private fun says(words: String, seconds: Int? = null) {
        home("call-say", body = JSONObject(listOfNotNull("words" to words, seconds?.let { "seconds" to it }).toMap()).toString())
    }

    /** The first mate's turn holds the request, so what is said next reaches it before its answer. */
    private fun firstMateHolds() =
        requireSoon("The first mate never read the request", 45_000) { home("call-held", method = "GET").getInt("held") == 1 }

    /** Android's own question: refused, the line says where to allow it and nothing reaches the voice; then allowed. */
    private fun microphoneRefusedThenAllowed() {
        tap(By.res("call-problem-action"))
        answerMicrophone(DENY)
        callProblem(PhoneMessages.`phoneCallMicrophoneOff`())
        requireWords(By.res("call-problem-action"), PhoneMessages.`phoneCallOpenSettings`(), "The line's button")
        picture("call-no-microphone")
        requireThat(callState().opened == 0, "A phone that keeps its microphone shut opens no call")
        tap(START)
        answerMicrophone(ALLOW)
    }

    /** The question's window can show before touches reach it, and Android drops a tap sent then (`AlertJourney`). */
    private fun answerMicrophone(answer: String) {
        requireVisible(By.res(answer), "Android's microphone question")
        requireSoon("Android's microphone question never closed") {
            device.findObject(By.res(answer))?.tapWhenStill()
            waitForGone(By.res(answer), 2_000)
        }
    }

    /** The row in the message box counts the call's time, so the voice has answered and the sound is open. */
    private fun callIsOn() {
        requireVisible(By.res("call-time"), "the call's time", 20_000)
        requireVisible(By.res("call-row"), "the call's row")
    }

    private fun callIsOver() {
        requireThat(waitForGone(By.res("call-row")), "The call's row never left")
        requireVisible(START, "the Call button, back")
    }

    private fun callProblem(words: String) {
        requireWords(By.res("call-problem"), words, "The line under the message box", 35_000)
        // The line and the row change in one frame, but the accessibility tree hears of them one at a time.
        requireThat(waitForGone(By.res("call-row")), "A call is still on under \"$words\"")
    }

    /** Mute sends the voice no more speech until the microphone is opened again. */
    private fun muteAndOpen() {
        tap(MUTE)
        requireVisible(By.res("call-mute").checked(true), "Mute, read as on")
        requireWords(By.res("call-words"), PhoneMessages.`phoneCallMuted`(), "The muted call's row")
        picture("call-muted")
        // A second of silence follows the last speech, then nothing: two looks a second apart read the same count.
        var before = -1
        callReads("A muted phone stops sending") { now -> (now.pieces == before).also { before = now.pieces } }
        val muted = callState()
        tap(MUTE)
        callReads("The voice hears the phone again") { it.loud > muted.loud }
    }

    /** Where the message box is out of sight, the chip carries the call. A wide window always shows Home's own row. */
    private fun callElsewhere() {
        if (isWide()) return
        tab("tasks")
        requireVisible(CHIP, "the call's chip on Tasks")
        for (part in listOf("call-time", "call-mute", "call-end")) requireVisible(By.res("call-chip").hasDescendant(By.res(part)), "$part in the chip")
        appearances("call-elsewhere", CHIP, "the call's chip")
        tab("home")
        requireThat(waitForGone(CHIP), "Home's own row stands for the call")
        requireVisible(By.res("call-row"), "the call's row, back on Home")
    }

    /**
     * Each end the captain did not ask for says so, and closes the voice: the voice's own, leaving the app, and a lost
     * connection.
     */
    private fun callEndsItself() {
        home("call-without-turns")
        tap(START)
        callIsOn()
        callThroughAnOlderHome()
        home("call-with-turns")
        home("call-hang-up")
        callProblem(PhoneMessages.`phoneCallDropped`())
        picture("call-dropped")

        tap(By.res("call-problem-action"))
        callIsOn()
        device.pressHome()
        waitForStop()
        callReads("Leaving the app closes the voice") { it.opened == 3 && it.closed == 3 }
        bringBack()
        reach()
        callProblem(PhoneMessages.`phoneCallLeft`())

        tap(By.res("call-problem-action"))
        callIsOn()
        home("offline")
        callProblem(PhoneMessages.`phoneCallDropped`())
        home("online")
        requireThat(waitForGone(By.res("reach-line"), OUT_OF_REACH_MS), "The app never came back in reach")
        callReads("A lost phone closes the voice") { it.opened == 4 && it.closed == 4 }
    }

    /** A keyboard's keys start, mute and end a call, from any tab while one is on. */
    private fun callFromKeys() {
        requireVisible(START, "the Call button, back in reach", 20_000)
        device.pressKeyCode(KeyEvent.KEYCODE_C, CTRL_ALT)
        callIsOn()
        if (!isWide()) tab("tasks")
        device.pressKeyCode(KeyEvent.KEYCODE_U, CTRL_ALT)
        requireVisible(By.res("call-mute").checked(true), "Mute from the keys, read as on")
        device.pressKeyCode(KeyEvent.KEYCODE_C, CTRL_ALT)
        requireThat(waitForGone(By.res("call-time")), "The keys never ended the call")
        if (!isWide()) tab("home")
        callIsOver()
        callReads("The voice is closed") { it.opened == 5 && it.closed == 5 }
    }

    /** With no card up the first mate is in sight, and listens for as long as the call is on, as on the desktop. */
    private fun callFromAnEmptyHome() {
        home("character-fixture")
        requireCharacter("idle", 20_000)
        tap(START)
        callIsOn()
        requireCharacter("listening", 20_000)
        writes("Never mind", "turn-1", settled = true)
        requireWords(YOU, "Never mind", "Small talk on the call")
        appearances("call-home", By.res("call-row"), "the call's row")
        tap(By.res("call-end"))
        callIsOver()
        // The plan's rules 8 and 10: words no request took are on no record, so they stay to be read and then go.
        requireWords(YOU, "Never mind", "Small talk once the call ended")
        requireThat(waitForGone(By.res("last-turn-you").text("Never mind"), 30_000), "Small talk never left")
        requireCharacter("idle", 20_000)
        callReads("The voice is closed") { it.opened == 6 && it.closed == 6 }
    }

    /** The app's own microphone and loudspeaker open and close on Android, and what the microphone hears is sent. */
    private fun callThroughThePhonesOwnSound() {
        phoneCallSound = ::PhoneCallSound
        val before = callState()
        tap(START)
        callIsOn()
        says("Aye.")
        requireWords(LINE, "Aye.", "The first mate's words on the call")
        callReads("The phone's own microphone is sent") { it.pieces >= before.pieces + 10 }
        tap(By.res("call-end"))
        callIsOver()
        callReads("The voice is closed") { it.opened == 7 && it.closed == 7 }
        theOutputHasPlayedOnceTheSoundCountsAsOpen()
    }

    /** The wait a call comes on after, over the app's own player: the call above shows only that one came on. */
    private fun theOutputHasPlayedOnceTheSoundCountsAsOpen() {
        val player = PhoneCallPlayer()
        try {
            player.track.play()
            PhoneCallOpening.awaitSound(player, over = { false }, now = SystemClock::elapsedRealtime, rest = Thread::sleep)
            val played = player.played()
            Log.i("CallJourney", "The sound counted as open once the output had played ${played ?: "an unknown number of"} frames")
            requireThat(played != null && played > 0, "The sound counted as open before Android's output had played: $played")
        } finally {
            player.track.release()
        }
    }

    private class CallState(val opened: Int, val closed: Int, val pieces: Int, val loud: Int, val instructions: String, val pressed: String, val turnOpen: Boolean) {
        override fun toString() = "opened $opened, closed $closed, pieces $pieces, loud $loud, turn open $turnOpen, pressed: $pressed, told:\n$instructions"
    }

    private fun callState(): CallState = home("call-state", method = "GET")
        .let { CallState(it.getInt("opened"), it.getInt("closed"), it.getInt("pieces"), it.getInt("loud"), it.getString("instructions"), it.getString("pressed"), it.getBoolean("turnOpen")) }

    /**
     * SCR-2865's approved plan, part voice-picks-card: the card the voice picks from the cards list comes to the front of
     * the phone with no touch, and the voice hears which card that is.
     */
    private fun voiceGoesTo(title: String) {
        home("call-go-to", body = title)
        cardTitle(title)
        callReads("The voice hears that $title came to the front") {
            "The card in front now: \"$title\"" in it.pressed && cardInFront(title) in it.instructions
        }
    }

    /** Reads the computer's side of the call once a second until it holds. */
    private fun callReads(what: String, holds: (CallState) -> Boolean) {
        val state = CardNodes.observe(20_000, ::callState, 1_000, holds)
        requireThat(holds(state), "$what: $state")
    }

    /** The captain's speech as one steady tone, and a loudspeaker that plays to nobody; the microphone's question is Android's own. */
    private class Tone(private val ask: suspend () -> Boolean) : PhoneCallAudio {
        private val main = Handler(Looper.getMainLooper())
        private val playback = PhoneCallPlayback()

        override suspend fun allowed() = ask()
        override suspend fun start(hear: (FloatArray) -> Unit, lost: () -> Unit, played: (PhoneCallOutput) -> Unit) {
            val rate = PhoneContract.callAudioInRate
            val piece = FloatArray(rate / 10) { (0.2 * sin(it * 2 * PI * 220 / rate)).toFloat() }
            main.post(object : Runnable {
                override fun run() { main.postDelayed(this, 100); hear(piece) }
            })
        }
        override fun play(pcm: ByteArray, reply: String?) = playback.play(pcm, reply, SystemClock.elapsedRealtime())
        override fun played(reply: String) = playback.played(reply, SystemClock.elapsedRealtime())
        override fun cut() = playback.cut(SystemClock.elapsedRealtime())
        override fun stop() { main.removeCallbacksAndMessages(null); playback.clear() }
        override val speaking get() = playback.speaking(SystemClock.elapsedRealtime())
        override val level get() = if (speaking) 0.5 else 0.0
    }

    private companion object {
        const val CTRL_ALT = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        const val ALLOW = "com.android.permissioncontroller:id/permission_allow_foreground_only_button"
        const val DENY = "com.android.permissioncontroller:id/permission_deny_button"
        /** The newest round's bubble words and its line. */
        val YOU: BySelector = By.res("last-turn-you")
        val LINE: BySelector = By.res("last-turn-reply")
        const val TWICE = "Name it North Harbour and tell the crew"
        val START: BySelector = By.res("call-start")
        val MUTE: BySelector = By.res("call-mute")
        val CHIP: BySelector = By.res("call-chip")
    }
}

/**
 * The card note's own title line (`cardNoteText` in `src/core/prompts/liveVoiceCall.ts`): the call also gets the cards
 * list, which names every open card, so a title alone in the instructions no longer says which card is in front.
 */
private fun cardInFront(title: String) = "Title: \"$title\""
