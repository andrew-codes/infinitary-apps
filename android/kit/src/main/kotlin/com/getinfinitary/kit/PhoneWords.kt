package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/**
 * A line the Mac saved as a fact (docs/i18n.md, "Saved facts"): a catalog message by name and what fills its blanks, so
 * the phone words it in its own language when it shows it. The Mac's `said.ts` owns the shape.
 */
data class PhoneSaid(val m: String, val a: Map<String, Fill>? = null) {
    /** A blank's fill: words shown as they are, a count, a time of day worded where it is shown, or another message. */
    sealed interface Fill {
        data class words(val words: String) : Fill
        data class count(val count: Double) : Fill
        data class time(val time: Double) : Fill
        data class part(val part: PhoneSaid) : Fill

        companion object {
            fun read(value: JsonElement): Fill {
                (value as? JsonPrimitive)?.let { primitive ->
                    if (primitive.isString) return words(primitive.content)
                    primitive.doubleOrNull?.let { return count(it) }
                }
                (value as? JsonObject)?.get("time")?.let { at ->
                    runCatching { PhoneFields.readDouble(at) }.getOrNull()?.let { return time(it) }
                }
                return part(PhoneSaid.read(value))
            }
        }
    }

    /**
     * The fact with each blank the Mac filled with itself named from the phone, as the Mac's `placesAs` names it on
     * another computer (src/shared/deviceNames.ts): this computer becomes the Mac's name, and here becomes on it.
     */
    fun placed(name: String): PhoneSaid {
        val given = a ?: return this
        val fills = given.toMutableMap()
        for ((blank, fill) in given) {
            val place = (fill as? Fill.part)?.part ?: continue
            if (place.m == PhoneContract.placeThis) fills[blank] = Fill.words(name)
            if (place.m == PhoneContract.placeHere) fills[blank] = Fill.part(PhoneSaid(PhoneContract.placeOn, mapOf("computer" to Fill.words(name))))
        }
        return if (fills == given) this else PhoneSaid(m, fills)
    }

    companion object {
        fun read(value: JsonElement): PhoneSaid {
            val fields = PhoneFields.of(value)
            return PhoneSaid(fields.string("m"), fields.mapOr("a", Fill::read))
        }
    }
}

/**
 * The catalog's words on Android (docs/android-build.md, "Words"): `PhoneMessages` names each message and its fills,
 * and the app's string resources word it in the app's language through `source`, which the app sets before it shows
 * anything. The kit itself never reads Android, so its tests run on any JVM.
 */
object PhoneWords {
    /** What words a message: the app's string resources, or a test's stand-in. */
    interface Source {
        /** Whether the app's language reads right to left. */
        val rightToLeft: Boolean get() = false

        /** One message in the app's language, its fills in the order `fills(name)` lists them; `count` picks a plural's form. */
        fun format(name: String, fills: List<Any>, count: Int?): String

        /** Items joined as one list, as the Mac's `formatList` joins them in the app's language; `or` joins choices. */
        fun list(items: List<String>, or: Boolean = false): String

        /** The language and region `format` words in now, so words kept for one are worked out again in another. */
        val language: String get() = ""
    }

    @Volatile
    var source: Source? = null

    private fun words(): Source = source ?: error("PhoneWords.source is set by the app before any words are read")

    fun format(name: String, fills: List<Any>, count: Int? = null): String =
        worded(name, fills.map { if (it is String) apart(it) else it }, count)

    /**
     * One message as the app's resources word it. An Arabic line whose own first letter is not Arabic, one that opens
     * with Infinitary's name or with words set apart, is led by a right-to-left mark (U+200F), so it keeps its
     * order in a text that takes its direction from its first letter.
     */
    private fun worded(name: String, fills: List<Any>, count: Int?): String {
        val line = words().format(name, fills, count)
        return if (words().rightToLeft && line.any { readsRightToLeft(it.code) == true } && readings(line).firstOrNull() != true) "\u200F$line" else line
    }

    /** Which way each letter outside anything set apart reads, true for right to left. */
    private fun readings(line: String): List<Boolean> {
        var depth = 0
        return line.codePoints().toArray().asList().mapNotNull { point ->
            when (point) {
                in 0x2066..0x2068 -> depth++
                0x2069 -> depth--
            }
            if (depth == 0) readsRightToLeft(point) else null
        }
    }

    /** Whether a letter reads right to left, or null for a character that is not a letter. */
    private fun readsRightToLeft(point: Int): Boolean? = when (Character.getDirectionality(point)) {
        Character.DIRECTIONALITY_RIGHT_TO_LEFT, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC -> true
        Character.DIRECTIONALITY_LEFT_TO_RIGHT -> false
        else -> null
    }

    fun list(items: List<String>, or: Boolean = false): String = words().list(items.map(::apart), or)

    /**
     * Words going inside a line of the app's own, set apart in their own direction (U+2068 to U+2069) in a right-to-left
     * language, as the iPhone's `String(format:)` sets every name it fills in: an English title keeps its full stop, and
     * an Arabic line that opens with a name still reads as Arabic. What opens with a digit and holds no letter is a
     * number, a time or a range, whose signs and order are the language's own.
     *
     * Words all in the app's own script stay bare. Marks would change nothing in their reading, and would nest their
     * numbers one level deeper, which Android before 16 can misorder on a wrapped line: `AndroidBidi.directions`
     * looks a later line's levels up from the paragraph's start.
     */
    fun apart(words: String): String = when {
        !words().rightToLeft || words.isEmpty() || (words[0].isDigit() && words.none(Char::isLetter)) -> words
        readings(words).let { it.isNotEmpty() && false !in it } -> words
        else -> "\u2068$words\u2069"
    }

    /**
     * Written words led by a key or a name, inside a line of the app's own: the words' own first letter gives the two
     * their direction, never the lead's, so a task's English title reads left to right with its key and an Arabic one
     * right to left. The line itself keeps the app's direction, since one that read left to right around the app's
     * Arabic would meet the fault `apart` names.
     */
    fun led(lead: String, words: String, between: String = " "): String = when {
        !words().rightToLeft -> "$lead$between$words"
        readings(words).firstOrNull() == true -> "${apart(lead)}$between$words"
        else -> "\u2066$lead$between$words\u2069"
    }

    /**
     * The parts of a row the app joins in one text from a name and its own words, such as a file's name and how much of
     * it arrived, as pieces that each keep a style of their own and joined are the row (the iPhone's `PhoneWords.row`).
     *
     * In a language read right to left, a row that holds any of its letters is led by a right-to-left mark and each part
     * is set apart, so a text that takes its direction from its first letter lays the parts in the language's order
     * and a Latin name keeps its own. A row all in Latin letters stays as it is, reading left to right as on the desktop.
     */
    fun row(parts: List<String>, between: String = " · "): List<String> {
        val turns = words().rightToLeft && parts.any { part -> part.any { readsRightToLeft(it.code) == true } }
        return parts.mapIndexed { at, part ->
            (if (at == 0) (if (turns) "\u200F" else "") else between) + (if (turns) apart(part) else part)
        }
    }

    /**
     * Words led by a capital, as a heading reads the Mac's lowercase name of a group: its first letter in upper case,
     * and unchanged in a script with no case.
     */
    fun sentence(words: String): String = words.replaceFirstChar { it.uppercase() }

    /** A message's fills, its count included, in the order its format numbers them: the Mac's `MESSAGE_FILLS`. */
    fun fills(name: String): List<String>? = table[name]?.first

    /** The fill whose count picks a plural message's form, or null for a message with one form. */
    fun count(name: String): String? = table[name]?.second

    private val table: Map<String, Pair<List<String>, String?>> by lazy {
        // By its whole name: the release build's R8 moves this class to another package and leaves the table where it
        // is, so a name relative to the class finds nothing there (#1955; `:kit:releaseBuildCheck`).
        val stream = PhoneWords::class.java.getResourceAsStream("/com/getinfinitary/kit/PhoneMessageFills.generated.tsv")
            ?: error("The kit carries PhoneMessageFills.generated.tsv")
        stream.bufferedReader().useLines { lines ->
            lines.associate { line ->
                val (name, fills, count) = line.split('\t')
                name to Pair(if (fills.isEmpty()) emptyList() else fills.split(','), count.ifEmpty { null })
            }
        }
    }

    /**
     * A saved fact in the app's language, as the Mac's `wordSaid` words it, or null when this catalog cannot word it - a
     * message it does not have, or a blank the fact never filled - so the caller shows the English saved beside it.
     */
    fun word(said: PhoneSaid): String? {
        // A note is the app's own wording, so it stays bare, as a part does below.
        if (said.m == PhoneContract.saidNoted) return numbered(said, 0)?.let { worded("feedNoted", listOf(it), null) }
        val blanks = fills(said.m) ?: return null
        val count = count(said.m)
        val filled = mutableListOf<Any>()
        var counted: Int? = null
        for (blank in blanks) {
            val fill = said.a?.get(blank) ?: return null
            if (blank == count) {
                val number = (fill as? PhoneSaid.Fill.count)?.count ?: return null
                if (number % 1.0 != 0.0) return null
                counted = number.toInt()
                filled += number.toInt()
                continue
            }
            filled += when (fill) {
                is PhoneSaid.Fill.words -> apart(fill.words)
                // A number in a blank that is not a count shows as the Mac's template writes it.
                is PhoneSaid.Fill.count -> if (fill.count % 1.0 == 0.0) fill.count.toLong().toString() else fill.count.toString()
                is PhoneSaid.Fill.time -> PhoneFormats.time(fill.time)
                // The app's own wording stays bare: a part such as "INF-12: " would otherwise take its colon with the key.
                is PhoneSaid.Fill.part -> when (fill.part.m) {
                    PhoneContract.saidList -> list(fill.part)
                    PhoneContract.saidTally -> tally(fill.part)
                    else -> word(fill.part)
                } ?: return null
            }
        }
        return worded(said.m, filled, counted)
    }

    /**
     * A list fill in the app's language, as the Mac's `saidList` shapes it and `formatList` words it: the listed messages
     * under "0", "1" and on, each with no blanks of its own, or null when any is not one this catalog words.
     */
    private fun list(part: PhoneSaid): String? {
        val given = part.a.orEmpty()
        val items = (0 until given.size).map { at ->
            val name = (given[at.toString()] as? PhoneSaid.Fill.words)?.words ?: return null
            word(PhoneSaid(name)) ?: return null
        }
        return if (items.isEmpty()) null else PhoneFormats.list(items)
    }

    /**
     * A tally fill in the app's language, as the Mac's `saidTally` shapes it and `wordSaid` words it: the tallied messages
     * under "0", "1" and on, each one's own fills under its number and a dot, joined by a middle dot, or null when the
     * tally is empty or any message is not one this catalog words.
     */
    private fun tally(part: PhoneSaid): String? {
        val given = part.a.orEmpty()
        val items = mutableListOf<String>()
        while (given[items.size.toString()] != null) items += numbered(part, items.size) ?: return null
        return if (items.isEmpty()) null else items.joinToString(" · ")
    }

    /**
     * The message a fact keeps under a number, its own fills under that number and a dot, in the app's language: a tally's
     * items, and the note a line opens with "Noted:" (the Mac's `saidNoted`), whose fills may be messages.
     */
    private fun numbered(said: PhoneSaid, at: Int): String? {
        val given = said.a.orEmpty()
        val name = (given[at.toString()] as? PhoneSaid.Fill.words)?.words ?: return null
        val lead = "$at."
        val own = given.filterKeys { it.startsWith(lead) }.mapKeys { it.key.removePrefix(lead) }
        return word(PhoneSaid(name, own.ifEmpty { null }))
    }

    /**
     * A card's saved title or button label in the app's language, when its body carried the fact it was saved from
     * (`cardWords`), as the Mac's `wordedCardText` words it; otherwise, or when the phone cannot word that fact, the words
     * as saved.
     */
    internal fun cardText(text: String, words: List<Pair<String, PhoneSaid>>): String =
        words.firstOrNull { it.first == text }?.let { word(it.second) } ?: text

    /** The saved words a card's body carries a fact for, each beside its fact; a search of the whole body. */
    internal fun cardWords(body: String): List<Pair<String, PhoneSaid>> {
        val mark = "${PhoneContract.cardWordsMark}=\""
        val start = body.indexOf(mark).takeIf { it >= 0 }?.plus(mark.length) ?: return emptyList()
        val end = body.indexOf('"', start).takeIf { it >= 0 } ?: return emptyList()
        val raw = body.substring(start, end)
            .replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
        return runCatching {
            (PhoneJson.parse(raw) as JsonArray).map { PhoneFields.readString(it["text"]!!) to PhoneSaid.read(it["said"]!!) }
        }.getOrDefault(emptyList())
    }

    /**
     * A saved line as the phone shows it (docs/i18n.md, "Saved facts"): its fact in the app's language, or the English
     * the Mac saved beside it when the phone cannot word the fact. A line in the Mac's own words (`here`) names that Mac
     * where it says this computer, as the Mac's own view of another computer does (src/main/view/namedHere.ts): a fact's
     * places are named first, and words that still say this computer keep their English with the Mac's name in it.
     */
    fun line(text: String, said: PhoneSaid?, here: Boolean, home: String?): String {
        if (!here || home == null) return said?.let(::word) ?: text
        val named = PhoneContract.hereWords.fold(text) { words, mark -> words.replace(mark, home) }
        if (said == null) return named
        val placed = said.placed(home)
        if (placed != said) return word(placed) ?: named
        return if (named == text) word(said) ?: text else named
    }

    /**
     * A saved line's words as a reader decodes them: `text`, worded from `said` and named by `saidHere` beside it. `home`
     * is the Mac's name, which the iPhone hands its decoder as `phoneHome`; a fact or mark of a shape this phone does not
     * know is passed over, as the iPhone's `try?` does.
     */
    internal fun line(fields: PhoneFields, home: String?, text: String = "text", said: String = "said", here: String = "saidHere"): String {
        val english = fields.string(text)
        val fact = runCatching { fields.objOr(said, PhoneSaid::read) }.getOrNull()
        val mine = runCatching { fields.boolOr(here) }.getOrNull() == true
        return line(english, fact, mine, home)
    }
}
