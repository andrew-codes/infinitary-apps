package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.util.Base64
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * What the home says to the phone that started a call, unnumbered and never kept (`inf:call:live`,
 * `src/shared/liveVoice.ts`).
 */
sealed interface PhoneCallLive {
    data object Connecting : PhoneCallLive
    data object Live : PhoneCallLive
    data class Ended(val reason: String?) : PhoneCallLive
    /** A piece of the first mate's speech: 24 kHz 16-bit mono, and the reply it belongs to (`call-turns`). */
    class Audio(val pcm: ByteArray, val reply: String? = null) : PhoneCallLive
    /** The captain talked over it: what is queued is dropped. */
    data object Cut : PhoneCallLive
    data class Heard(val text: String) : PhoneCallLive
    data class Said(val text: String) : PhoneCallLive
    /** One exchange of the call as it now stands, whole (`call-turns`). */
    data class Turn(val turn: PhoneCallTurn) : PhoneCallLive
    /** Requests the call started that have no result yet. */
    data class Working(val open: Int) : PhoneCallLive
    /** A move the voice made on the phone's cards, which the phone runs and answers (`call-voice-moves`). */
    data class Move(val move: PhoneVoiceMove) : PhoneCallLive
    /**
     * The button the voice got ready on a card, lit while it waits for the captain's yes; null puts the light out
     * (`call-voice-held-presses`).
     */
    data class Armed(val armed: PhoneCallArmed?) : PhoneCallLive

    companion object {
        /** The call it is about and what it says, or null for a shape this phone does not know. */
        fun read(payload: JsonElement?): Pair<String, PhoneCallLive>? {
            val id = payload["callId"].text ?: return null
            val live = when (payload["kind"].text) {
                "state" -> when (payload["state"].text) {
                    "connecting" -> Connecting
                    "live" -> Live
                    "ended" -> Ended(payload["ended"].text)
                    else -> null
                }
                "audio" -> payload["pcm"].text?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() }?.let { Audio(it, payload["reply"].text) }
                "turn" -> PhoneCallTurn.read(payload["turn"])?.let(::Turn)
                "cut" -> Cut
                "words" -> payload["text"].text?.let { text ->
                    when (payload["who"].text) {
                        "captain" -> Heard(text)
                        "first-mate" -> Said(text)
                        else -> null
                    }
                }
                "working" -> payload["open"].whole?.let(::Working)
                "move" -> payload["moveId"].text?.let { id ->
                    payload["move"].text?.let { Move(PhoneVoiceMove(id, it, payload["card"].text, payload["cardId"].text)) }
                }
                "armed" -> Armed(payload["cardId"].text?.let { card -> payload["actionId"].text?.let { PhoneCallArmed(card, it) } })
                else -> null
            }
            return live?.let { id to it }
        }
    }
}

/**
 * A move a call's voice made on the phone's cards (docs/live-voice.md, "From a phone"): one of the window's card commands
 * by its id, such as `cards.next`, and for `cards.go-to` the card the voice picked from the cards list, by its id
 * (`call-voice-card-ids`) and its exact title.
 */
data class PhoneVoiceMove(val id: String, val move: String, val card: String? = null, val cardId: String? = null)

/**
 * What the phone's run of a voice move came to: it ran, with the card in front once it had and, for a card it brought
 * back from being put aside, `aside`; or it moved nothing, with its English words for why.
 */
sealed interface PhoneVoiceMoved {
    data class Ran(val card: String?, val from: String? = null) : PhoneVoiceMoved
    data class Refused(val refusal: String) : PhoneVoiceMoved

    /** `inf:call:moved`'s shape (`callMovedSchema`, `src/shared/liveVoice.ts`). */
    val payload: JsonElement
        get() = when (this) {
            is Ran -> PhoneJson.obj(
                *listOfNotNull(
                    "ran" to JsonPrimitive(true),
                    "cardId" to (card?.let(::JsonPrimitive) ?: JsonNull),
                    from?.let { "from" to JsonPrimitive(it) },
                ).toTypedArray(),
            )
            is Refused -> PhoneJson.obj("ran" to JsonPrimitive(false), "refusal" to JsonPrimitive(refusal.take(300)))
        }
}

/** The button a call's voice got ready on a card, which waits for the captain's yes to its read-back. */
data class PhoneCallArmed(val card: String, val action: String)

/** The card a voice's Go to a card names, as the window finds it (`goToCard`, `src/renderer/src/call/voiceMove.ts`). */
object PhoneVoiceMoves {
    /**
     * The card with the move's id, or from a home that sends no id the card whose title is the move's title, whatever
     * its case; none when no card is either, so nothing moves.
     */
    fun goTo(move: PhoneVoiceMove, cards: List<Pair<String, String>>): String? {
        move.cardId?.let { id -> return cards.firstOrNull { it.first == id }?.first }
        val title = move.card?.let(::folded)?.takeIf { it.isNotEmpty() } ?: return null
        return cards.firstOrNull { folded(it.second) == title }?.first
    }

    private fun folded(text: String): String = text.trim().lowercase()
}

/**
 * Where the phone plays the first mate's voice on a call (`call-output`, `src/shared/liveVoice.ts`): its kind alone, never
 * a device's name, which the home keeps in the call-start trace.
 */
enum class PhoneCallOutput(val wire: String) {
    Loudspeaker("loudspeaker"), Earpiece("earpiece"), Wired("wired"), Bluetooth("bluetooth"), Other("other"),
}

/** The home's answer to a call's start. */
data class PhoneCallStarted(val started: Boolean, val callId: String? = null, val reason: String? = null)

/** What a call asks of the home. `PhoneSession` answers it over the paired connection. */
interface PhoneCallLink {
    /** `none`, `ready` or `unavailable`: the live voice model picked on the home. */
    suspend fun liveVoiceState(): String
    suspend fun startCall(card: String?): PhoneCallStarted
    /** Gives when the home heard the piece, in ms on the home's own clock (`call-speech-heard-at`); null from an older home. */
    suspend fun sendSpeech(callId: String, pcm: ByteArray): Double?
    suspend fun showOnCall(callId: String, card: String?)
    /** Where the phone plays the voice now (`inf:call:output`); a home without `call-output` is told nothing. */
    suspend fun tellOutput(callId: String, output: PhoneCallOutput)
    /** What the phone's run of the voice's move came to (`inf:call:moved`). */
    suspend fun answerMove(callId: String, moveId: String, moved: PhoneVoiceMoved)
    suspend fun endCall(callId: String)
}

/**
 * The phone's microphone and loudspeaker for one call. `start` opens both with the phone's own echo canceller, so the
 * first mate's voice is not heard as the captain's.
 */
interface PhoneCallAudio {
    /** Asks once for the microphone; false while the phone keeps it shut. */
    suspend fun allowed(): Boolean
    /**
     * Opens the sound and returns once the phone's output plays, so the call comes on only when its first reply can be
     * heard. `hear` gets 16 kHz mono samples in order on the session's thread as the microphone hears them, while the
     * sound opens too; `lost` runs when the phone takes the sound away, as a phone call does; `played` gets where the
     * voice plays once the sound opens and again on each change.
     */
    suspend fun start(hear: (FloatArray) -> Unit, lost: () -> Unit, played: (PhoneCallOutput) -> Unit)
    /** Plays a piece of speech; `reply` names the reply it belongs to, whose words follow its sound. */
    fun play(pcm: ByteArray, reply: String?)
    /** How much of `reply` the captain has heard; null before any of its sound came. */
    fun played(reply: String): PhoneCallPlayed?
    fun cut()
    /** Closes the sound, one that is still opening too: the microphone is off here and now, and that `start` fails. */
    fun stop()
    /** The first mate's speech is playing, its quiet moments included. */
    val speaking: Boolean
    /** How loud the first mate is now, 0 to 1. */
    val level: Double
}

/**
 * What of the microphone leaves the phone: pieces of the captain's speech while it is open, a second of silence after it
 * closes, then nothing. Nothing said while it is closed is in any piece. The same rule as the Mac's and the iPhone's.
 */
class PhoneSpeechGate {
    private var open = true
    /** How loud the captain is now; 0 while the microphone is closed. */
    var level = 0.0; private set
    private var held = FloatArray(0)
    private var tail = 0

    fun set(open: Boolean) {
        if (open == this.open) return
        this.open = open
        // Speech not sent yet when the captain mutes never leaves the phone.
        held = FloatArray(0); level = 0.0
        tail = if (open) 0 else TAIL_SAMPLES
    }

    /** The piece this stretch of the microphone completes, if any. */
    fun hear(samples: FloatArray): ByteArray? {
        if (open) {
            level = loudness(samples)
            held += samples
        } else {
            if (tail <= 0) return null
            tail -= samples.size
            held += FloatArray(samples.size)
        }
        if (held.size < PIECE_SAMPLES) return null
        return pcm16(held).also { held = FloatArray(0) }
    }

    companion object {
        private const val PIECE_SAMPLES = PhoneContract.callAudioInRate / 10
        /**
         * The provider ends a turn when it hears the captain stop, so words said just before Mute would otherwise wait
         * unanswered until the microphone opens again.
         */
        private const val TAIL_SAMPLES = PhoneContract.callAudioInRate

        /** Samples from -1 to 1 as 16-bit little-endian PCM. */
        internal fun pcm16(samples: FloatArray): ByteArray {
            val bytes = ByteArray(samples.size * 2)
            samples.forEachIndexed { at, sample ->
                val value = (sample.coerceIn(-1f, 1f) * Short.MAX_VALUE).roundToInt()
                bytes[at * 2] = value.toByte(); bytes[at * 2 + 1] = (value shr 8).toByte()
            }
            return bytes
        }

        /** How loud one stretch of samples is, scaled into a lively 0 to 1 as the Mac's is. */
        fun loudness(samples: FloatArray): Double =
            if (samples.isEmpty()) 0.0 else min(1.0, sqrt(samples.sumOf { it.toDouble() * it } / samples.size) * 4)
    }
}

/**
 * The speech that left the phone and has no answer from the home yet. Past its limit new speech is dropped rather than
 * heard late (docs/live-voice/phone-speech.md).
 *
 * Answers from a home without `call-between-parts` come in order behind whatever it is sending. So while none comes, the
 * phone cannot tell a stalled upload from a long board that holds back only the answers, and speech keeps leaving for some
 * seconds more. An answer says when the home heard its piece. Speech heard late shows an upload slower than speech: more
 * of it would only be heard later still.
 */
internal class PhoneSpeechOnItsWay {
    private var unanswered = 0
    /** The pieces that may still leave past the two seconds. */
    private var more = PATIENCE
    /**
     * The least time a piece took to be heard. The phone's clock and the home's share only their pace, so a piece's time
     * means something only beside this one.
     */
    private var quickest = Double.POSITIVE_INFINITY

    /** Whether the next piece may leave; one that does is on its way. */
    fun leaves(): Boolean {
        if (unanswered >= PIECES) {
            if (more == 0) return false
            more -= 1
        }
        unanswered += 1
        return true
    }

    /**
     * The home answered a piece, or the piece failed. `took` is when the home heard it on the home's clock, less when it
     * left on the phone's, in ms; null from a home that does not say.
     */
    fun answered(took: Double? = null) {
        unanswered -= 1
        if (took != null) quickest = min(quickest, took)
        val heardOnTime = took != null && took - quickest < 1000
        when {
            // Well under the two seconds, or an upload just slower than speech would earn the six again at every answer.
            heardOnTime || unanswered < PIECES / 2 -> more = PATIENCE
            // As many more as left while no answer came, two seconds at most and never past the six: a stall that ends
            // catches up in them, and an upload that was only ever slow gets next to none.
            unanswered >= PIECES -> more = minOf(more, PIECES, PATIENCE - more)
        }
    }

    private companion object {
        /** Two seconds of speech. */
        const val PIECES = 20
        /** Six seconds more, while no answer comes. The longest wait traced on a real call took 3.2 s of them. */
        const val PATIENCE = 60
    }
}

/**
 * The phone's side of a call with the first mate (docs/live-voice.md, "From a phone"), the iPhone's `PhoneCall`: it
 * starts and ends the call, sends the microphone, plays the voice and names the card in front. The home holds the call
 * itself, with the live voice model picked there, so no sound goes anywhere but the home. Every call into it is on the
 * session's thread.
 */
class PhoneCall internal constructor(
    private val scope: CoroutineScope,
    private val link: PhoneCallLink,
    /** A clock that never goes back, in ms. */
    private val now: () -> Long,
    /** The time of day, in ms. */
    private val clock: () -> Long = System::currentTimeMillis,
) {
    enum class Stage { Idle, Connecting, Live }
    /** Why a call is over without the captain ending it, or could not start, as the line under the message box says it. */
    enum class Problem { Dropped, NotStarted, Unavailable, NoModel, Busy, Microphone, Left }

    data class Shown(
        /** `Connecting` until the voice answers and the phone's output plays. */
        val stage: Stage = Stage.Idle,
        /** When the call came on, on the call's own clock: the timer counts from here. */
        val liveAt: Long? = null,
        val problem: Problem? = null,
        val muted: Boolean = false,
        val working: Boolean = false,
        /** The button the voice got ready and waits on the captain's yes for, lit on its card. */
        val armed: PhoneCallArmed? = null,
    ) {
        val on: Boolean get() = stage != Stage.Idle
    }

    private val _shown = MutableStateFlow(Shown())
    val shown: StateFlow<Shown> = _shown.asStateFlow()
    private val _turns = MutableStateFlow<List<PhoneDrawnTurn>>(emptyList())
    /**
     * The call's newest turns, oldest first, and a call's that just ended for a round's reading time
     * (docs/live-voice/the-words.md).
     */
    val turns: StateFlow<List<PhoneDrawnTurn>> = _turns.asStateFlow()
    private val _turnsLeaving = MutableStateFlow(false)
    /** The ended call's turns go: what no request took is on no record, so it dissolves. */
    val turnsLeaving: StateFlow<Boolean> = _turnsLeaving.asStateFlow()
    val on: Boolean get() = _shown.value.on
    /** How long the call has been on, in ms. */
    val lasted: Long get() = _shown.value.liveAt?.let { now() - it } ?: 0

    /** Read by the drawn level on each frame, never observed. */
    val captainLevel: Double get() = gate.level
    val mateLevel: Double get() = if (current?.sound == true) audio?.level ?: 0.0 else 0.0
    val speaking: Boolean get() = current?.sound == true && audio?.speaking == true

    /** The phone's sound, given by the app before a call starts. */
    var audio: PhoneCallAudio? = null

    /**
     * Runs a voice's move on the cards Home shows, as the captain's own controls would; given by Home while it is drawn.
     * Without it a move answers that no card is in front.
     */
    var mover: (suspend (PhoneVoiceMove) -> PhoneVoiceMoved)? = null

    /** The newest moment on the record as the phone knows it, by the home's clock; given by the session. */
    internal var recorded: () -> Double = { 0.0 }

    /** One press of Call, from its start to its end. An answer that comes after the hang-up finds it over and opens nothing. */
    private class Attempt(var card: String?) {
        var id: String? = null
        var over = false
        /** The phone's sound is open for it. */
        var sound = false
        /** Speech that came before the loudspeaker was open. */
        val early = mutableListOf<PhoneCallLive.Audio>()
        val onItsWay = PhoneSpeechOnItsWay()
        /** Where the voice played as the home was last told. */
        var output: PhoneCallOutput? = null
        /** The newest move's run: moves run one after another, in the order the voice made them. */
        var moving: Job? = null
        /** The home sends turns; one that sends none is read from its words alone. */
        var sendsTurns = false
        /**
         * On a home that sends no turns, whose words the recorded round last shown takes: a spoken one takes the words
         * heard late too, which the provider often writes after the request they became.
         */
        var roundTakes: Side? = null
        /** Exchanges read from words so far. */
        var exchanges = 0
        /** Follows the voice's sound with its words. */
        var pacing: Job? = null
    }
    private enum class Side { Captain, Mate }
    private var current: Attempt? = null
    /** The attempt whose start is out: what the home pushes before it answers is about this one. */
    private var opening: Attempt? = null
    /**
     * Ends once the newest start has its answer and the phone's sound has opened or closed for it. The home holds one
     * call at a time and the phone one microphone, so a call started right after a hang-up waits for both, and the first
     * call the home names after a start is that start's.
     */
    private var settled: Job? = null
    private var gate = PhoneSpeechGate()
    /** Lets an ended call's turns go once they were read. */
    private var leaving: Job? = null

    /** Calls the first mate on the card in front. It asks for the microphone only once the home can hold a call. */
    fun start(card: String?) {
        val audio = audio
        if (current != null || audio == null) return
        val call = Attempt(card)
        current = call
        gate = PhoneSpeechGate()
        dropTurns()
        _shown.value = Shown(Stage.Connecting)
        val before = settled
        settled = scope.launch {
            before?.join()
            open(call, audio)
            openSound(call, audio)
        }
    }

    private suspend fun open(call: Attempt, audio: PhoneCallAudio) {
        if (call.over) return
        when (answered { link.liveVoiceState() }) {
            "ready" -> {}
            "none" -> return finish(call, Problem.NoModel)
            "unavailable" -> return finish(call, Problem.Unavailable)
            else -> return finish(call, Problem.NotStarted)
        }
        if (call.over) return
        if (!audio.allowed()) return finish(call, Problem.Microphone)
        if (call.over) return
        opening = call
        val shown = call.card
        val answer = answered { link.startCall(shown) }
        if (opening === call) opening = null
        val id = answer?.takeIf { it.started }?.callId ?: return finish(call, refused(answer?.reason))
        if (call.over) {
            // Hung up before the home had named it.
            if (call.id == null) { call.id = id; end(id) }
            return
        }
        call.id = id
        if (call.card != shown) tellCard(call)
    }

    private suspend fun openSound(call: Attempt, audio: PhoneCallAudio) {
        if (call.over || call.id == null) return
        if (answered { audio.start({ hear(call, it) }, { lost(call) }, { played(call, it) }) } == null) {
            if (!call.over) endAndFinish(call, Problem.NotStarted)
            return
        }
        // The hang-up's stop may have come as the sound began to open or just after it had, so this start leaves nothing on.
        if (call.over) return audio.stop()
        call.sound = true
        call.early.forEach { audio.play(it.pcm, it.reply) }; call.early.clear()
        follow(call)
        show { copy(stage = Stage.Live, liveAt = now()) }
    }

    /** The answer, or null when the home or the phone gave none. */
    private suspend fun <T> answered(ask: suspend () -> T): T? =
        try { ask() } catch (error: CancellationException) { throw error } catch (_: Exception) { null }

    /** End: the microphone and the voice stop here and now, and the home closes the voice. */
    fun hangUp() { current?.let { endAndFinish(it, null) } }

    /** The app leaves the screen: the call ends with it, and the line says so when the captain is back. */
    fun left() { current?.let { endAndFinish(it, Problem.Left) } }

    /** The connection to the home ended, and the home ended the call with it. */
    internal fun dropped() { current?.let { finish(it, broken) } }

    /** What a call that broke off says: one that never came on could not start. */
    private val broken: Problem get() = if (_shown.value.stage == Stage.Live) Problem.Dropped else Problem.NotStarted

    /** Mute, or open the microphone again. It may be pressed while the call connects. */
    fun toggleMute() {
        if (!on) return
        show { copy(muted = !muted) }
        gate.set(!_shown.value.muted)
    }

    /** The card in front changed, or none is. */
    fun show(card: String?) {
        val call = current ?: return
        if (call.card == card) return
        call.card = card
        // While the start is out, its answer sends the card that changed meanwhile.
        if (opening !== call) tellCard(call)
    }

    /** The last turn moved. On a home that sends no turns, a message that opened a round takes the place of the words. */
    internal fun turned(before: PhoneLastTurn?, now: PhoneLastTurn?) {
        val call = current ?: return
        if (now == null) return
        if (call.sendsTurns) { _turns.value = PhoneCallTurns.afterRecord(_turns.value, recorded()); return }
        if (!PhoneConversation.opened(before, now)) return
        call.roundTakes = if (now.spoken == true) Side.Captain else Side.Mate
        _turns.value = emptyList()
    }

    private fun dropTurns() { leaving?.cancel(); leaving = null; _turns.value = emptyList(); _turnsLeaving.value = false }

    /** An ended call's turns settle where they stood for a round's reading time; a recorded one then stays as its round. */
    private fun keepTurns() {
        val kept = PhoneCallTurns.ended(_turns.value.filter { !it.captions })
        dropTurns()
        if (kept.isEmpty()) return
        _turns.value = kept
        leaving = scope.launch {
            delay(READING_MS)
            _turnsLeaving.value = true
            delay(DISSOLVE_MS)
            dropTurns()
        }
    }

    /** The words of a home that sends no turns, one exchange at a time. */
    private fun words(call: Attempt, heard: String? = null, said: String = "") {
        if (call.sendsTurns) return
        if (heard != null) { if (call.roundTakes == Side.Captain) return }
        else if (call.roundTakes != null) { call.roundTakes = Side.Mate; return }
        call.roundTakes = null
        if (heard != null || _turns.value.isEmpty()) call.exchanges += 1
        _turns.value = listOf(PhoneCallTurns.caption(_turns.value.lastOrNull(), heard, said, _shown.value.working, call.exchanges,
            recorded(), clock().toDouble()))
    }

    /** Brings the voice's words to where its sound is, and keeps following it until all of it was heard. */
    private fun follow(call: Attempt) {
        if (call.over) return
        val played = _turns.value.mapNotNull { it.turn.voice?.reply }.associateWith { played(call, it) }
        _turns.value = PhoneCallTurns.paced(_turns.value, played::get)
        if (!call.sound || played.values.none { it?.playing == true }) { call.pacing?.cancel(); call.pacing = null; return }
        if (call.pacing != null) return
        call.pacing = scope.launch { while (true) { delay(PACE_MS); follow(call) } }
    }

    /** Speech that waits for the loudspeaker was not heard yet. */
    private fun played(call: Attempt, reply: String): PhoneCallPlayed? {
        if (call.sound) return audio?.played(reply)
        val queued = call.early.filter { it.reply == reply }.sumOf { PhoneCallPlayback.seconds(it.pcm) }
        return if (queued > 0) PhoneCallPlayed(0.0, queued) else null
    }

    fun dismissProblem() { if (_shown.value.problem != null) show { copy(problem = null) } }

    internal fun heard(callId: String, live: PhoneCallLive) {
        opening?.takeIf { it.id == null }?.let { opening ->
            if (live != PhoneCallLive.Connecting) return
            opening.id = callId
            if (opening.over) end(callId)
            return
        }
        val call = current?.takeIf { it.id == callId } ?: return
        when (live) {
            PhoneCallLive.Connecting, PhoneCallLive.Live -> {}
            is PhoneCallLive.Ended -> finish(call, refused(live.reason).let { if (it == Problem.NotStarted) broken else it })
            is PhoneCallLive.Audio -> {
                if (call.sound) audio?.play(live.pcm, live.reply) else call.early += live
                follow(call)
            }
            PhoneCallLive.Cut -> {
                follow(call)
                call.early.clear()
                if (call.sound) audio?.cut()
            }
            is PhoneCallLive.Turn -> {
                _turns.value = PhoneCallTurns.taken(if (call.sendsTurns) _turns.value else emptyList(), live.turn, recorded(), clock().toDouble())
                call.sendsTurns = true
                follow(call)
            }
            is PhoneCallLive.Heard -> words(call, heard = live.text.trim())
            is PhoneCallLive.Said -> words(call, said = live.text)
            is PhoneCallLive.Working -> {
                show { copy(working = live.open > 0) }
                if (live.open == 0 && call.roundTakes == Side.Captain) call.roundTakes = Side.Mate
                if (!call.sendsTurns && _turns.value.isNotEmpty()) words(call)
            }
            is PhoneCallLive.Move -> run(live.move, call, callId)
            is PhoneCallLive.Armed -> show { copy(armed = live.armed) }
        }
    }

    /** Runs the voice's move after the one before it and answers what it came to, unless the call ended meanwhile. */
    private fun run(move: PhoneVoiceMove, call: Attempt, callId: String) {
        val before = call.moving
        call.moving = scope.launch {
            before?.join()
            if (call.over) return@launch
            val moved = mover?.let { answered { it(move) } } ?: PhoneVoiceMoved.Refused(PhoneVoiceMoveRefusal.noCard)
            if (call.over) return@launch
            answered { link.answerMove(callId, move.id, moved) }
        }
    }

    private fun hear(call: Attempt, samples: FloatArray) {
        val id = call.id
        if (call.over || !call.sound || id == null) return
        val piece = gate.hear(samples) ?: return
        if (!call.onItsWay.leaves()) return
        val left = now()
        scope.launch {
            val heard = answered { link.sendSpeech(id, piece) }
            call.onItsWay.answered(heard?.let { it - left })
        }
    }

    private fun lost(call: Attempt) { if (!call.over) endAndFinish(call, broken) }

    private fun played(call: Attempt, output: PhoneCallOutput) {
        val id = call.id
        if (call.over || id == null || call.output == output) return
        call.output = output
        scope.launch { answered { link.tellOutput(id, output) } }
    }

    private fun tellCard(call: Attempt) {
        val id = call.id ?: return
        val card = call.card
        scope.launch { answered { link.showOnCall(id, card) } }
    }

    private fun end(id: String) { scope.launch { answered { link.endCall(id) } } }

    private fun endAndFinish(call: Attempt, problem: Problem?) {
        if (call.over) return
        call.id?.let(::end)
        finish(call, problem)
    }

    /** Ends the call on this phone, whoever ended it. */
    private fun finish(call: Attempt, problem: Problem?) {
        if (call.over) return
        call.over = true; call.early.clear(); call.moving = null
        call.pacing?.cancel(); call.pacing = null
        call.sound = false; audio?.stop()
        current = null
        gate = PhoneSpeechGate()
        keepTurns()
        _shown.value = Shown(problem = problem)
    }

    private fun show(change: Shown.() -> Shown) { _shown.value = _shown.value.change() }

    companion object {
        /** How often the voice's words are read against its sound: a few times a word. */
        private const val PACE_MS = 80L
        /** The strip's reading time (`READING_MS`, src/renderer/src/app/lastTurnFade.ts), then its dissolve. */
        const val READING_MS = 15_000L
        const val DISSOLVE_MS = 700L

        /** How long a call has run, as its timer reads: 0:07, 12:40, 1:02:09. */
        fun length(ms: Long): String {
            val whole = maxOf(0, ms / 1000)
            fun two(part: Long) = part.toString().padStart(2, '0')
            val (hours, minutes, rest) = Triple(whole / 3600, whole / 60 % 60, whole % 60)
            return if (hours > 0) "$hours:${two(minutes)}:${two(rest)}" else "$minutes:${two(rest)}"
        }

        private fun refused(reason: String?): Problem? = when (reason) {
            "hung-up" -> null
            "no-model" -> Problem.NoModel
            "unavailable" -> Problem.Unavailable
            "busy" -> Problem.Busy
            else -> Problem.NotStarted
        }
    }
}

/**
 * The phone's call over the paired connection. A start, a card and an end are changes; speech is too, but one piece the
 * home is slow to answer, or a voice slow to open, is never a home that stopped answering.
 */
internal class PhoneSessionCallLink(
    private val ask: suspend (PhoneRequest, List<JsonElement>, Boolean) -> JsonElement,
    /** The home's welcome lists `call-output`. */
    private val takesOutput: () -> Boolean,
) : PhoneCallLink {
    override suspend fun liveVoiceState(): String = ask(PhoneRequest.`liveVoice`, emptyList(), true)["state"].text ?: throw PhoneError.InvalidReply
    override suspend fun startCall(card: String?): PhoneCallStarted {
        val asked = if (card == null) PhoneJson.obj() else PhoneJson.obj("cardId" to JsonPrimitive(card))
        val answer = ask(PhoneRequest.`callStart`, listOf(asked), false)
        return PhoneCallStarted(answer["started"].flag, answer["callId"].text, answer["reason"].text)
    }
    override suspend fun sendSpeech(callId: String, pcm: ByteArray): Double? =
        ask(PhoneRequest.`callAudio`, listOf(JsonPrimitive(callId), JsonPrimitive(Base64.getEncoder().encodeToString(pcm))), false)["heardAt"].numeric
    override suspend fun showOnCall(callId: String, card: String?) {
        ask(PhoneRequest.`callCard`, listOf(JsonPrimitive(callId), card?.let(::JsonPrimitive) ?: JsonNull), true)
    }
    override suspend fun tellOutput(callId: String, output: PhoneCallOutput) {
        if (takesOutput()) ask(PhoneRequest.`callOutput`, listOf(JsonPrimitive(callId), JsonPrimitive(output.wire)), true)
    }
    override suspend fun answerMove(callId: String, moveId: String, moved: PhoneVoiceMoved) {
        ask(PhoneRequest.`callMoved`, listOf(JsonPrimitive(callId), JsonPrimitive(moveId), moved.payload), true)
    }
    override suspend fun endCall(callId: String) { ask(PhoneRequest.`callEnd`, listOf(JsonPrimitive(callId)), true) }
}
