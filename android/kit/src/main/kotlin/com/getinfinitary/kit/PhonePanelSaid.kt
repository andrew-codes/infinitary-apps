package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * What a panel's page last said it holds (`rail.summarize`), which its folded header shows: one [line] at most, which
 * takes the title's place, and up to four short [parts]. The parent page checked it against the computer's own rule
 * (src/shared/plugins/panelSummary.ts). The iPhone's `PhonePanelSummary` reads the same shape.
 */
data class PhonePanelSummary(val line: Line?, val parts: List<Part>) {
    data class Line(val words: String, val lead: String?, val tone: String?)

    /**
     * [text], or an age counted from [since], in milliseconds since 1970. One said [onRest] is never drawn, as on the
     * computer, where it shows once the pointer rests on the summary; TalkBack reads it.
     */
    data class Part(val text: String?, val since: Double?, val strong: Boolean = false, val onRest: Boolean = false) {
        fun text(now: Double): String = text ?: PhoneFormats.relativeAge(since ?: now, now)
    }

    val ages: Boolean get() = parts.any { it.since != null }

    /** Every part, those the header leaves out included. */
    fun spoken(now: Double): String =
        (listOfNotNull(line?.let { listOfNotNull(it.lead, it.words).joinToString(" ") }) + parts.map { it.text(now) }).joinToString(", ")

    companion object {
        private val yes = JsonPrimitive(true)

        /** Nothing for a page that said it holds nothing. */
        fun read(said: List<JsonElement>): PhonePanelSummary? {
            var line: Line? = null
            val parts = mutableListOf<Part>()
            for (part in said) {
                val words = part["line"].text
                val since = part["since"].numeric
                val text = part["text"].text
                when {
                    words != null -> line = Line(words, part["lead"].text, part["tone"].text)
                    since != null -> parts += Part(null, since)
                    text != null -> parts += Part(text, null, strong = part["strong"] == yes, onRest = part["onRest"] == yes)
                }
            }
            return if (line == null && parts.isEmpty()) null else PhonePanelSummary(line, parts)
        }
    }
}

/**
 * Where a folded header draws the short parts and which of them, by the computer's own rule (`wholePartsShown`,
 * src/renderer/src/plugins/SaidParts.tsx): whole parts only, in order. A phone's header is narrower than a rail, so when
 * not even the first part fits beside the title the parts take a line of their own under it. The iPhone's
 * `PhonePanelPartsFit` keeps the same rule.
 *
 * `widths` holds null for a part said on rest, which is never drawn; `dot` is the room between two drawn parts.
 */
class PhonePanelPartsFit(widths: List<Double?>, dot: Double, beside: Double, below: Double) {
    val below: Boolean = widths.firstNotNullOfOrNull { it }?.let { it > beside + SLACK } ?: false
    val shown: List<Boolean> = whole(widths, dot, if (this.below) below else beside)

    companion object {
        /** A subpixel of rounding is not a part that does not fit. */
        private const val SLACK = 0.5

        /** The first drawn part always shows, cut by the header when even a line of its own is too narrow for it. */
        private fun whole(widths: List<Double?>, dot: Double, room: Double): List<Boolean> {
            var used: Double? = null
            var full = false
            return widths.map { width ->
                val held = used
                if (width == null || full) return@map false
                val next = if (held == null) width else held + dot + width
                if (held != null && next > room + SLACK) { full = true; return@map false }
                used = next
                true
            }
        }
    }
}

/**
 * How long a folded header may show what its panel's page said (docs/ios.md, "Panels"). A page out of view hears the
 * computer in turns, and Android can end its process, so its words count only up to the last moment the phone knew the
 * page had everything the computer sent and had said what it makes of it. [LASTS_MS] after that moment they are not shown.
 * Times are milliseconds on [PhoneSession.awake]. The iPhone's `PhonePanelSaid` keeps the same rule.
 */
class PhonePanelSaid {
    var summary: PhonePanelSummary? = null
        private set
    /** The words are the computer's state no earlier than this. */
    private var asOf: Long? = null
    /** Counts the questions put to its pages. Never reset, so an ended page's late answer matches none. */
    private var marks = 0
    /** When the computer was last heard as the newest question was put; null once answered. */
    private var asked: Long? = null
    /** The page was handed something after the newest question. */
    private var handedSince = false
    /** The page has said what it makes of everything it was handed. */
    private var settled = false

    fun say(summary: PhonePanelSummary?) { this.summary = summary }

    /** Its page was handed updates or told to read again. */
    fun handed() { settled = false; handedSince = true }

    /**
     * Once its page was handed all it missed: holds the words current as of the computer's last word, or returns a
     * question for the page: say when what you were handed is drawn. Nothing while what the phone itself holds is not
     * [current], as while it catches up: the computer changed without the page knowing.
     */
    fun confirm(sight: PhonePanelStops.Sight, current: Boolean, heard: Long?): Int? {
        if (sight != PhonePanelStops.Sight.InView && sight != PhonePanelStops.Sight.Header) return null
        if (!current || heard == null) return null
        if (settled) { asOf = heard; return null }
        marks += 1
        asked = heard
        handedSince = false
        return marks
    }

    /** The page answered a question. */
    fun answered(mark: Int) {
        if (mark != marks) return
        asOf = asked ?: return
        asked = null
        settled = !handedSince
    }

    /** Its page ended or is made again. */
    fun clear() { summary = null; asOf = null; asked = null; settled = false }

    /** When the words stop showing unless confirmed again. */
    val until: Long? get() = if (summary == null) null else asOf?.plus(LASTS_MS)

    fun shown(now: Long): PhonePanelSummary? = summary.takeIf { until?.let { now < it } ?: false }

    companion object {
        /** Three turns ([PhonePanelHold.TURN_MS]), so one slow turn does not blink the words away: the iPhone's `lasts`. */
        const val LASTS_MS = 45_000L
    }
}
