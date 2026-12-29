package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import java.text.BreakIterator
import kotlin.math.max
import kotlin.math.min

/**
 * One exchange of a call as the first mate's computer holds it (docs/live-voice.md, "Turns"; `callTurnSchema`,
 * `src/shared/liveVoice.ts`), sent whole each time it changes, under one key for its whole life.
 */
data class PhoneCallTurn(
    val key: String,
    val words: List<Word> = emptyList(),
    val requests: List<Request> = emptyList(),
    /** The moves the voice pressed in it, by id. */
    val presses: List<String> = emptyList(),
    /** The computer hears the captain now. */
    val hearing: Boolean = false,
    val working: Boolean = false,
    val voice: Voice? = null,
    val answer: String? = null,
    /** It takes no more words; it still takes its answer. */
    val closed: Boolean = false,
) {
    /**
     * One run of the captain's words: `settled` once the provider will not change them, `sent` once a request or press
     * took them.
     */
    data class Word(val id: String, val text: String, val settled: Boolean, val sent: Boolean)
    /** `ask` is the message it opened, once one did; `open` while it has no answer. */
    data class Request(val id: String, val ask: String? = null, val text: String, val open: Boolean)
    /** The voice's words, under the reply its audio names. */
    data class Voice(val reply: String, val text: String, val ended: End? = null) {
        /** Played out, or cut where the captain talked over it. */
        enum class End(val raw: String) { Done("done"), Cut("cut") }
    }

    companion object {
        /** Null for a turn with no key, or one a newer computer words in a shape this phone does not know. */
        internal fun read(value: JsonElement?): PhoneCallTurn? {
            val key = value["key"].text ?: return null
            val voice = value["voice"]
            val reply = voice["reply"].text
            val text = voice["text"].text
            return PhoneCallTurn(
                key = key,
                words = value["words"].list.map { Word(it["id"].text ?: return null, it["text"].text ?: return null, it["settled"].flag, it["sent"].flag) },
                requests = value["requests"].list.map {
                    Request(it["id"].text ?: return null, it["ask"].text, it["text"].text ?: return null, it["open"].flag)
                },
                presses = value["presses"].list.mapNotNull { it["move"].text },
                hearing = value["hearing"].flag,
                working = value["working"].flag,
                voice = if (reply != null && text != null) Voice(reply, text, voice["ended"].text?.let { raw -> Voice.End.entries.firstOrNull { it.raw == raw } }) else null,
                answer = value["answer"].text,
                closed = value["closed"].text != null,
            )
        }
    }
}

/**
 * How much of one reply's sound the phone has played, in seconds, of what came so far; `cut` once the captain cut it, so
 * no more of it plays.
 */
data class PhoneCallPlayed(val seconds: Double, val queued: Double, val cut: Boolean = false) {
    /** More of it is still to be heard. */
    internal val playing: Boolean get() = !cut && seconds < queued
}

/**
 * The clock a call's voice plays by: each piece starts as the one before it ends. The app's sound reads it for the drawn
 * level and the words' pace; `now` is one clock that never goes back, in ms.
 */
class PhoneCallPlayback {
    private class Reply(val name: String) { val pieces = mutableListOf<Pair<Double, Double>>(); var cutAt: Double? = null }
    private var playedOutAt = 0.0
    private var replies = emptyList<Reply>()

    fun play(pcm: ByteArray, reply: String?, now: Long) {
        val seconds = seconds(pcm)
        val at = max(playedOutAt, now / 1000.0)
        playedOutAt = at + seconds
        if (reply == null || seconds <= 0) return
        val held = replies.firstOrNull { it.name == reply } ?: Reply(reply).also { replies = (replies + it).takeLast(PhoneContract.callTurnsKept) }
        held.pieces += at to seconds
    }

    fun cut(now: Long) {
        playedOutAt = 0.0
        for (reply in replies) if (reply.cutAt == null) reply.cutAt = now / 1000.0
    }

    fun clear() { playedOutAt = 0.0; replies = emptyList() }

    fun speaking(now: Long): Boolean = now / 1000.0 < playedOutAt

    /** How much of `reply` was heard by `now`; null before any of its sound came. */
    fun played(reply: String, now: Long): PhoneCallPlayed? {
        val held = replies.firstOrNull { it.name == reply } ?: return null
        val until = min(now / 1000.0, held.cutAt ?: Double.POSITIVE_INFINITY)
        return PhoneCallPlayed(held.pieces.sumOf { (at, seconds) -> min(seconds, max(0.0, until - at)) }, held.pieces.sumOf { it.second }, held.cutAt != null)
    }

    companion object {
        /** How long a piece of 24 kHz 16-bit speech lasts. */
        internal fun seconds(pcm: ByteArray): Double = (pcm.size / 2).toDouble() / PhoneContract.callAudioOutRate
    }
}

/**
 * A turn as the phone draws it: the computer's own, with what only this phone knows of it (`drawnTurnSchema`,
 * `src/shared/callShare.ts`).
 */
data class PhoneDrawnTurn(
    val turn: PhoneCallTurn,
    /**
     * When the newest act on the record was recorded as the turn opened, by the computer's clock; 0 with none. A record
     * after it stands below the turn.
     */
    val after: Double,
    /** By this phone's clock, in ms. */
    val openedAt: Double,
    /** The captain was heard in it, so its bubble stands before any word is written. */
    val heard: Boolean,
    /** The voice's words whose sound has played. */
    val said: String = "",
    /** Read from an older computer's words alone, one exchange until a recorded round takes its place. */
    val captions: Boolean = false,
) {
    val id: String get() = PhoneCallTurns.key(turn.key)
    /** The voice is saying its words now. */
    val speaking: Boolean get() = !captions && turn.voice != null && turn.voice.ended == null
}

/** A run of the captain's words in one ink; `dim` while they may change or no request took them. */
data class PhoneTurnPart(val text: String, val dim: Boolean)

data class PhoneTurnWords(val parts: List<PhoneTurnPart>, val arriving: Boolean) {
    val text: String get() = parts.joinToString("") { it.text }
}

/** The first mate's line in a turn, in the order the captain approved: its answer, work under way, the voice's own words. */
sealed interface PhoneTurnLine {
    data class Answer(val text: String) : PhoneTurnLine
    data object Working : PhoneTurnLine
    data class Said(val text: String, val arriving: Boolean) : PhoneTurnLine
}

/**
 * What each line of a call's turn shows, which of the voice's words were heard, and where a turn stands among the recorded
 * rounds, by the window's own rules (docs/live-voice/the-words.md; `src/renderer/src/call/callTurns.ts`). The computer owns
 * where a turn starts and ends and what it holds.
 */
object PhoneCallTurns {
    /** The key a turn's one round draws under for its whole life, recorded or not. */
    fun key(turn: String): String = "call:$turn"

    /**
     * The turns with `turn` as it now stands: its own place kept, or last when it is new. One that closed holding nothing,
     * a sound with no words, is let go: it draws no round and would take one of the few places kept.
     */
    internal fun taken(turns: List<PhoneDrawnTurn>, turn: PhoneCallTurn, recorded: Double, at: Double): List<PhoneDrawnTurn> {
        if (turn.closed && empty(turn)) return turns.filter { it.turn.key != turn.key }
        if (turns.none { it.turn.key == turn.key }) return (turns + PhoneDrawnTurn(turn, recorded, at, spoken(turn))).takeLast(PhoneContract.callTurnsKept)
        return turns.map { before ->
            if (before.turn.key != turn.key) before
            else before.copy(
                turn = turn,
                after = if (empty(before.turn)) recorded else before.after,
                heard = before.heard || spoken(turn),
                said = if (turn.voice?.reply == before.turn.voice?.reply) before.said else "",
            )
        }
    }

    private fun spoken(turn: PhoneCallTurn): Boolean = turn.hearing || turn.words.isNotEmpty()

    /** A word the provider wrote nothing for is no word; one it still writes may be. */
    private fun empty(turn: PhoneCallTurn): Boolean =
        turn.words.all { it.settled && it.text.isBlank() } && turn.requests.isEmpty() && turn.presses.isEmpty() && turn.voice == null

    /**
     * The turns with a new round recorded. A typed message closes one turn and opens the next in the same moment, and may
     * reach the phone after both: a turn that holds nothing yet stands below it.
     */
    internal fun afterRecord(turns: List<PhoneDrawnTurn>, recorded: Double): List<PhoneDrawnTurn> =
        turns.map { if (empty(it.turn)) it.copy(after = recorded) else it }

    /** The turns once their call is over: nothing more is heard, written or said in them. */
    internal fun ended(turns: List<PhoneDrawnTurn>): List<PhoneDrawnTurn> = turns.map { one ->
        one.copy(turn = one.turn.copy(
            words = one.turn.words.map { it.copy(settled = true) }, hearing = false, closed = true,
            voice = one.turn.voice?.let { it.copy(ended = if (one.said == it.text) PhoneCallTurn.Voice.End.Done else PhoneCallTurn.Voice.End.Cut) },
        ))
    }

    /** The exchange an older computer's `words` pushes tell, drawn as the phone's captions always were: whole at once. */
    internal fun caption(before: PhoneDrawnTurn?, heard: String? = null, said: String = "", working: Boolean,
                         count: Int, recorded: Double, at: Double): PhoneDrawnTurn {
        val one = before.takeIf { heard == null } ?: PhoneDrawnTurn(
            PhoneCallTurn("words-$count", words = listOfNotNull(heard?.let { PhoneCallTurn.Word("piece-1", it, settled = true, sent = true) })),
            after = recorded, openedAt = at, heard = heard != null, captions = true,
        )
        val all = one.said + said
        return one.copy(
            turn = one.turn.copy(voice = all.takeIf { it.isNotEmpty() }?.let { PhoneCallTurn.Voice("words", it) }, working = working && all.isEmpty()),
            said = all,
        )
    }

    // The voice's words

    /** Scripts written without spaces, whose every character is about a syllable: Han, Hiragana, Katakana, Hangul, Thai. */
    private fun syllable(point: Int): Boolean = point >= 0x0E00 && when (Character.UnicodeScript.of(point)) {
        Character.UnicodeScript.HAN, Character.UnicodeScript.HIRAGANA, Character.UnicodeScript.KATAKANA,
        Character.UnicodeScript.HANGUL, Character.UnicodeScript.THAI -> true
        else -> false
    }
    /** A brisk voice, so words paced before all their sound came rarely run behind it. */
    private fun seconds(point: Int): Double = if (syllable(point)) 1.0 / 6 else 1.0 / 17

    /**
     * The voice's words whose sound has played: whole words, never fewer than `before`. A provider writes a reply out far
     * ahead of its sound and times no word, so each word stands where its letters fall along the reply: along the sound
     * that came, or, while more may come, along the time a brisk voice takes to say the words when that is longer.
     */
    fun heard(voice: PhoneCallTurn.Voice, played: PhoneCallPlayed?, before: String): String {
        val text = voice.text
        val done = voice.ended == PhoneCallTurn.Voice.End.Done
        if (played == null || played.queued <= 0) return if (done) text else before
        if (done && played.seconds >= played.queued) return text
        val spoken = text.codePoints().toArray().sumOf(::seconds)
        val whole = if (done) played.queued else max(played.queued, spoken)
        val reached = played.seconds / whole * spoken
        var at = 0
        var sum = 0.0
        while (at < text.length) {
            val point = text.codePointAt(at)
            sum += seconds(point)
            // A sum of many small parts lands a hair off the whole.
            if (sum > reached + 1e-6) break
            at += Character.charCount(point)
        }
        val ends = wordEnds(text).toMutableList()
        // The last word may still be part way written; a finished sentence is not.
        if (done || text.lastOrNull()?.let { it.isWhitespace() || punctuation(it) } == true) ends += text.length
        val shown = text.substring(0, ends.lastOrNull { it <= at } ?: 0)
        return if (shown.length < before.length && text.startsWith(before)) before else shown
    }

    private fun punctuation(letter: Char): Boolean = when (letter.category) {
        CharCategory.DASH_PUNCTUATION, CharCategory.START_PUNCTUATION, CharCategory.END_PUNCTUATION, CharCategory.CONNECTOR_PUNCTUATION,
        CharCategory.OTHER_PUNCTUATION, CharCategory.INITIAL_QUOTE_PUNCTUATION, CharCategory.FINAL_QUOTE_PUNCTUATION -> true
        else -> false
    }

    /**
     * Where a line of words may be cut (the iPhone's `WholeWords.ends`): before a space that ends a word, and between two
     * words of a script written without spaces, where one word starts as the last ends.
     */
    internal fun wordEnds(text: String): List<Int> {
        val ends = sortedSetOf<Int>()
        for (at in 1 until text.length) if (breaks(text[at]) && !text[at - 1].isWhitespace()) ends += at
        val words = BreakIterator.getWordInstance().apply { setText(text) }
        var last = -1
        var from = words.first()
        while (true) {
            val to = words.next().takeIf { it != BreakIterator.DONE } ?: break
            if (Character.isLetterOrDigit(text.codePointAt(from))) {
                if (last == from) ends += from
                last = to
            }
            from = to
        }
        return ends.toList()
    }

    /** A space a line may break at: no-break spaces join their words. */
    private fun breaks(letter: Char): Boolean = letter.isWhitespace() && letter != '\u00A0' && letter != '\u2007' && letter != '\u202F'

    /** The turns with each voice line at the words its sound has reached. */
    internal fun paced(turns: List<PhoneDrawnTurn>, played: (String) -> PhoneCallPlayed?): List<PhoneDrawnTurn> = turns.map { one ->
        val voice = one.turn.voice
        if (one.captions || voice == null) one else one.copy(said = heard(voice, played(voice.reply), one.said))
    }

    // What the lines show

    /** The captain's words in a turn, and whether more of them are arriving. */
    fun words(turn: PhoneCallTurn): PhoneTurnWords {
        val parts = mutableListOf<PhoneTurnPart>()
        fun add(text: String, dim: Boolean) {
            var words = text.trim()
            if (words.isEmpty()) return
            // Runs the provider wrote as turns of their own, spaced where their script is.
            val last = parts.lastOrNull()
            if (last != null && !(syllable(last.text.codePointBefore(last.text.length)) && syllable(words.codePointAt(0)))) words = " $words"
            if (last?.dim == dim) parts[parts.lastIndex] = last.copy(text = last.text + words) else parts += PhoneTurnPart(words, dim)
        }
        val sent = turn.words.filter { it.sent && it.text.isNotBlank() }
        // A press takes words with no request of its own, so the words as heard are all that say them.
        val asked = turn.requests.isNotEmpty() && (turn.presses.isEmpty() || sent.isEmpty())
        if (asked) turn.requests.forEach { add(it.text, dim = false) } else sent.forEach { add(it.text, dim = !it.settled) }
        turn.words.forEach { if (!it.sent) add(it.text, dim = true) }
        // The provider may still write a turn's words after it closed.
        val arriving = (!turn.closed && parts.any { it.dim }) || turn.words.any { !it.settled && !(asked && it.sent) }
        return PhoneTurnWords(parts, arriving)
    }

    fun line(one: PhoneDrawnTurn): PhoneTurnLine? {
        val answer = one.turn.answer?.split(spaces)?.filter { it.isNotEmpty() }?.joinToString(" ").orEmpty()
        if (answer.isNotEmpty()) return PhoneTurnLine.Answer(answer)
        if (one.turn.working) return PhoneTurnLine.Working
        val voice = one.turn.voice ?: return null
        if (one.said.isBlank()) return null
        return PhoneTurnLine.Said(one.said.trim(), arriving = voice.ended == null || (voice.ended == PhoneCallTurn.Voice.End.Done && one.said != voice.text))
    }

    private val spaces = Regex("\\s+")

    /** Whether a turn holds anything to draw: a sound no words came of leaves no row behind. */
    private fun drawn(one: PhoneDrawnTurn): Boolean =
        one.turn.hearing || one.turn.requests.isNotEmpty() || words(one.turn).parts.isNotEmpty() || line(one) != null ||
            (one.heard && !one.turn.closed) || one.turn.words.any { !it.settled }

    // Among the recorded rounds

    /**
     * The recorded rounds, oldest first, with each turn as one round among them: a message that belongs to a turn is drawn
     * by the turn, by its own key or by the message one of the turn's requests opened. A live turn stands after every round
     * recorded before it opened.
     */
    internal fun placed(rounds: List<PhoneConversationRound>, live: List<PhoneDrawnTurn>): List<PhoneShownRound> {
        /** A round of its own, or the turn whose rounds `parts` holds. */
        val order = mutableListOf<Pair<String?, PhoneConversationRound?>>()
        val parts = mutableMapOf<String, MutableList<PhoneConversationRound>>()
        val byAsk = buildMap { for (one in live) for (request in one.turn.requests) request.ask?.let { put(it, one.turn.key) } }
        fun place(key: String) = parts.getOrPut(key) { order += key to null; mutableListOf() }
        val waiting = ArrayDeque(live)
        for (round in rounds) {
            recordedAt(round, live)?.let { at -> while (waiting.firstOrNull()?.let { it.after < at } == true) place(waiting.removeFirst().turn.key) }
            val own = if (round.kind == PhoneConversationRound.Kind.message) round.askId?.let(byAsk::get) ?: round.callTurn else null
            if (own != null) place(own) += round else order += null to round
        }
        waiting.forEach { place(it.turn.key) }
        return order.mapNotNull { (key, round) ->
            if (key == null) return@mapNotNull PhoneShownRound(round!!.id, isTurn = false, parts = listOf(round), live = null)
            val held = parts.getValue(key)
            val one = live.firstOrNull { it.turn.key == key }?.let { withoutTakenBack(it, held.filter { part -> part.takenBack }) }
            if (held.isEmpty() && (one == null || !drawn(one))) null else PhoneShownRound(key(key), isTurn = true, parts = held, live = one)
        }
    }

    /**
     * When a round was recorded; one the phone shows before its computer took it is newer than every turn, and one an older
     * computer gives no time stands above the words being said.
     */
    private fun recordedAt(round: PhoneConversationRound, live: List<PhoneDrawnTurn>): Double? = when {
        round.at > 0 -> round.at
        round.sentAt != null -> round.sentAt
        round.askId == null && live.none { it.captions } -> Double.POSITIVE_INFINITY
        else -> null
    }

    /**
     * A live turn without the requests the captain took back: what it still asks is all it says and waits for. One with
     * nothing else left stays as it is, and its recorded round says it was reverted.
     */
    private fun withoutTakenBack(one: PhoneDrawnTurn, back: List<PhoneConversationRound>): PhoneDrawnTurn {
        val kept = one.turn.requests.toMutableList()
        for (round in back) {
            val at = kept.indexOfLast { if (round.askId != null && it.ask != null) it.ask == round.askId else it.text.trim() == round.you.trim() }
            if (at >= 0) kept.removeAt(at)
        }
        if (kept.isEmpty() || kept.size == one.turn.requests.size) return one
        val working = kept.any { it.open }
        // With a request still open, the answer that came is the reverted one's.
        return one.copy(turn = one.turn.copy(requests = kept, working = working, answer = one.turn.answer.takeUnless { working }))
    }
}

/**
 * One round the strip above the message box or the Conversation draws: a round of the record, or a call's turn - its
 * recorded messages as one round, the live turn while the phone keeps it, or both - under one key.
 */
data class PhoneShownRound(
    val id: String,
    val isTurn: Boolean,
    /** The record's rounds, oldest first: one alone, or every message a turn sent. */
    val parts: List<PhoneConversationRound>,
    val live: PhoneDrawnTurn?,
    /** The card answer the voice gave in the turn, one row under its bubble. */
    val press: PhoneConversationRound? = null,
) {
    /** The turn's messages that speak for it: those not taken back, or the newest when every one was. */
    val standing: List<PhoneConversationRound> get() = parts.filter { !it.takenBack }.ifEmpty { parts.takeLast(1) }

    /**
     * What the round says as one: for a turn, every request's words and the newest answer. A message the captain took back
     * says nothing beside one that stands. Null for a turn no request of is on the record.
     */
    val round: PhoneConversationRound? get() {
        val newest = standing.lastOrNull()
        if (!isTurn || newest == null) return parts.lastOrNull()
        return newest.copy(you = standing.joinToString(" ") { it.you }, reply = standing.lastOrNull { it.reply != null }?.reply)
    }

    /** The captain's words of a live turn, in their inks; null where the record says them. */
    val words: PhoneTurnWords? get() = if (round?.takenBack == true) null else live?.let { PhoneCallTurns.words(it.turn) }

    /** When it stands in the day's order, in milliseconds; 0 where only the phone holds it. */
    val at: Double get() = parts.firstOrNull()?.at ?: live?.openedAt ?: 0.0
    val sentAsMessage: Boolean get() = isTurn || parts.lastOrNull()?.sentAsMessage == true
}

/**
 * What a screen reader has heard of each line of a call (docs/live-voice/the-words.md): a line is read out once, when it
 * settles, and one that grew says only what is new. Used on the main thread.
 */
class PhoneTurnReadOut {
    private val heard = LinkedHashMap<String, String>()

    /** The part of `text` that `line` has not read out yet, now read out; null when there is none. */
    fun unread(line: String, text: String): String? {
        val before = heard[line].orEmpty()
        if (text == before) return null
        heard.remove(line)
        heard[line] = text
        while (heard.size > KEPT) heard.remove(heard.keys.first())
        val new = if (before.isNotEmpty() && text.startsWith(before)) text.substring(before.length).trim() else text
        return new.ifEmpty { null }
    }

    private companion object {
        /** Enough for the turns the strip can still draw. */
        const val KEPT = 24
    }
}
