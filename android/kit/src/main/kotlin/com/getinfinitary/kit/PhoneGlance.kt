package com.getinfinitary.kit

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * What the home screen widget draws (docs/android.md, "The home screen widget"; the iPhone's `PhoneGlance`): only what
 * Home already shows of the computer shown - the computer, when its facts were true, the two totals the project filter
 * gives for All projects, how many cards Home holds open, up to four of them, up to three tasks of crew working now, and
 * the app's colors in each base.
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class PhoneGlance(
    /** The record's shape; a reader skips a record of another shape and draws none. */
    @EncodeDefault val v: Int = VERSION,
    /** The computer the app shows, or null once the phone shows none, when the widget says to open Infinitary. */
    val computer: Computer?,
    /** When these facts were true, in milliseconds since 1970 by this phone's clock (a push's, by its computer's). */
    val at: Double,
    /** `PhoneProjectFocus.pills(board)`'s totals: every project on the computer shown. */
    val waiting: Int,
    val working: Int,
    /**
     * How many cards Home holds open, minimized ones left out: the widget's "+N more" counts from it, since a task can
     * wait with more than one card and the first mate's notes wait with no task.
     */
    val open: Int,
    /** The open stack's cards in Home's order, at most `CARD_LIMIT`. */
    val cards: List<Card>,
    /** Tasks of crew working now, the most recently written first, at most `TASK_LIMIT`. */
    val tasks: List<Task>,
    /** The app's colors in each base, so the widget wears the app's look; null draws the built-in one. */
    val colors: Colors? = null,
) {
    @Serializable
    data class Computer(val pin: String, val name: String)

    @Serializable
    data class Card(
        val id: String,
        val task: String? = null,
        /** The card's task key, such as WEB-212. */
        val key: String? = null,
        val title: String,
        val ask: Ask,
        /** The name of its task's project. */
        val project: String? = null,
    )

    /** What a card asks, which the widget words: a merge, a choice among its buttons, or only to be read. */
    @Serializable
    enum class Ask {
        @SerialName("merge") Merge,
        @SerialName("decision") Decision,
        @SerialName("note") Note,
    }

    @Serializable
    data class Task(val id: String, val key: String, val title: String)

    @Serializable
    data class Colors(val dark: Palette, val light: Palette)

    /** The handful of the app's colors the widget draws with, each `#rrggbbaa`. */
    @Serializable
    data class Palette(
        val background: String, val surface: String, val line: String, val text: String, val secondary: String,
        val muted: String, val accent: String, val hot: String, val wire: String, val wireDim: String,
    )

    /** Whose facts a slot holds: the app's own, or the computer's pushes, so neither overwrites the other's. */
    enum class Slot {
        /** Written only by the app, on each change of what Home shows while it shows a computer. */
        App,

        /**
         * Written only from the computer's pushes, each only for the computer the app slot names and with facts newer
         * than the slot holds of it (`PhoneGlanceSlots.keepPushed`); emptied when no computer shows.
         */
        Push,
    }

    /**
     * The facts a card push or withdrawal carries (`phonePushGlanceSchema`, docs/phone-push.md, "What the widget is
     * told"), read from the same board and cards the app reads, as they were when the push went.
     */
    data class Pushed(val at: Double, val waiting: Int, val working: Int, val open: Int, val cards: List<Card>, val tasks: List<Task>) {
        /** The push slot's record for the computer whose key opened the push. The theme stays the app's (`shown`). */
        fun record(computer: Computer): PhoneGlance = PhoneGlance.make(computer, at, waiting, working, open, cards, tasks, null)

        companion object {
            /** The push's `glance`, or null when it carries none or one this build cannot read. */
            fun read(value: kotlinx.serialization.json.JsonElement?): Pushed? {
                if (value == null || value.isNull) return null
                return runCatching {
                    val f = PhoneFields.of(value)
                    val cards = value["cards"].list.map { coding.decodeFromJsonElement(Card.serializer(), it) }
                    val tasks = value["tasks"].list.map { coding.decodeFromJsonElement(Task.serializer(), it) }
                    Pushed(f.double("at"), f.int("waiting"), f.int("working"), f.int("open"), cards, tasks)
                }.getOrNull()
            }
        }
    }

    companion object {
        const val VERSION = 1
        const val CARD_LIMIT = 4
        const val TASK_LIMIT = 3

        /** A record within the limits: the cards and tasks beyond them are left out. */
        fun make(computer: Computer?, at: Double, waiting: Int, working: Int, open: Int, cards: List<Card>, tasks: List<Task>, colors: Colors?) =
            PhoneGlance(VERSION, computer, at, waiting, working, open, cards.take(CARD_LIMIT), tasks.take(TASK_LIMIT), colors)

        /** A record for a phone that shows no computer: nothing waits, nothing works, nothing is named. */
        fun none(at: Double, colors: Colors?) = make(null, at, 0, 0, 0, emptyList(), emptyList(), colors)

        /**
         * The record for `computer` from its board and the cards its session holds. The counts are
         * `PhoneProjectFocus.pills(board)`'s totals, every project whatever the phone's project focus, so they match the
         * Filter's All projects. The cards are Home's open stack in its order - minimized ones and ones waiting on their
         * author's first close-out left out as Home leaves them out - and of those only the ones that still wait on the
         * captain: Home keeps an answered card, or one its author ended, until it is put aside, but it waits on nothing of
         * theirs. The working tasks are the ones the working total counts (`PhoneProjectFocus.light`), the most recently
         * written first, so an idle one and one resting at Working's end take no row.
         */
        fun of(computer: Computer, board: PhoneBoard, cards: List<PhoneCard>, at: Double, colors: Colors?): PhoneGlance {
            val pills = PhoneProjectFocus.pills(board)
            val tasks = board.tasks.associateBy { it.id }
            val projects = board.projects.associate { it.id to it.name }
            val waiting = cards.filter { (it.awaiting == null || it.sentBackAt != null) && !it.minimized && !it.isPast && it.value["ended"].isNull }
            val rows = waiting.take(CARD_LIMIT).map { card ->
                val task = card.taskId?.let(tasks::get)
                Card(card.id, card.taskId, task?.key, card.title, ask(card), task?.let { projects[it.projectId] })
            }
            // Tasks written at the same moment keep the board's order, so the widget's rows hold still between writes.
            val working = board.tasks.withIndex().filter { PhoneProjectFocus.light(it.value) == PhoneProjectFocus.Light.now }
                .sortedWith(compareByDescending<IndexedValue<PhoneTask>> { it.value.updatedAt ?: it.value.createdAt }.thenBy { it.index })
                .take(TASK_LIMIT).map { Task(it.value.id, it.value.key, it.value.title) }
            return make(computer, at, pills.waiting, pills.working, waiting.size, rows, working, colors)
        }

        /** What a card asks: a merge, a choice among its buttons, or nothing but to be read. */
        fun ask(card: PhoneCard): Ask = when {
            card.actions.any { it["effect"]["kind"].text == "merge" } -> Ask.Merge
            card.actions.isEmpty() -> Ask.Note
            else -> Ask.Decision
        }

        /**
         * What the widget draws from the two slots: the app's record names the computer shown, and a push record counts
         * only for that computer, and only when its facts are newer. With no app record nothing is drawn as known.
         */
        fun shown(app: PhoneGlance?, push: PhoneGlance?): PhoneGlance? {
            app ?: return null
            val pin = app.computer?.pin ?: return app
            if (push == null || push.computer?.pin != pin || push.at <= app.at) return app
            // The theme is the app's choice; a push never carries it.
            return push.copy(colors = app.colors)
        }

        private val coding = Json { ignoreUnknownKeys = true; explicitNulls = false }

        /** The record's bytes: JSON, read only when its version is this build's. */
        fun encode(glance: PhoneGlance): ByteArray = coding.encodeToString(serializer(), glance).encodeToByteArray()

        fun decode(bytes: ByteArray): PhoneGlance? =
            runCatching { coding.decodeFromString(serializer(), bytes.decodeToString()) }.getOrNull()?.takeIf { it.v == VERSION }
    }
}

/**
 * The rules over the record's two slots, written against any reads and writes so the app's sealed files and a test's
 * stand-ins keep them alike (the iPhone's `PhoneGlanceStore`).
 */
object PhoneGlanceSlots {
    /**
     * Keeps a push's facts in the push slot only when they name the computer the app slot names, since the widget follows
     * the computer the app shows, and are newer than the push slot holds of that computer, since FCM may deliver an older
     * message after a newer one; times are compared only within one computer's clock. True when it wrote. A slot that
     * cannot be read now is not written.
     */
    fun keepPushed(glance: PhoneGlance, shown: () -> PhoneGlance?, kept: () -> PhoneGlance?, save: (PhoneGlance) -> Unit): Boolean {
        val computer = glance.computer ?: return false
        if (shown()?.computer?.pin != computer.pin) return false
        val held = kept()
        if (held != null && held.computer?.pin == computer.pin && held.at >= glance.at) return false
        save(glance)
        return true
    }

    /**
     * No computer shows, as after leaving or forgetting one and at a launch with none kept: the push slot is emptied so no
     * title of a computer the phone let go of stays kept, then `none` is written as the app's record. A push slot that
     * cannot be emptied now is emptied at the next call; the app's write still throws.
     */
    fun showNone(none: PhoneGlance, saveApp: (PhoneGlance) -> Unit, forgetPushed: () -> Unit) {
        runCatching(forgetPushed)
        saveApp(none)
    }

    /**
     * A computer the app does not show was forgotten. While the app slot still names it, as when the phone switched to a
     * computer whose board is not read yet, no computer shows (`showNone`); otherwise the push slot is emptied when it
     * names that computer and kept when it names another.
     */
    fun forgot(pin: String, shown: () -> PhoneGlance?, kept: () -> PhoneGlance?, showNone: () -> Unit, forgetPushed: () -> Unit) {
        if (shown()?.computer?.pin == pin) return showNone()
        if (kept()?.computer?.pin == pin) forgetPushed()
    }
}

/** Where the widget's taps lead (the iPhone's `PhoneGlanceLink`). Each link carries ids only, never a title. */
sealed interface PhoneGlanceLink {
    /** A waiting card on the computer named, opened on Home as an alert's tap opens it. */
    data class Card(val id: String, val computer: String) : PhoneGlanceLink

    /** A working task's record in Tasks, on the computer named. */
    data class Task(val id: String, val computer: String) : PhoneGlanceLink

    /** Home, with the message box ready to type. */
    data object Message : PhoneGlanceLink

    /** Home. */
    data object Home : PhoneGlanceLink

    val url: String
        get() = when (this) {
            is Card -> "$PREFIX/card/${escaped(id)}?computer=${escaped(computer)}"
            is Task -> "$PREFIX/task/${escaped(id)}?computer=${escaped(computer)}"
            Message -> "$PREFIX/message"
            Home -> "$PREFIX/home"
        }

    companion object {
        // i18n-exempt: the link's scheme, host and paths, never shown
        private const val PREFIX = "infinitary://open"

        /** The link a URL names, or null for any other URL, such as a join link. */
        fun parse(text: String): PhoneGlanceLink? {
            val uri = runCatching { URI(text) }.getOrNull() ?: return null
            if (uri.scheme != "infinitary" || uri.rawAuthority != "open") return null
            val path = (uri.rawPath ?: "").split('/').filter { it.isNotEmpty() }
            val computer = (uri.rawQuery ?: "").split('&').firstNotNullOfOrNull { part ->
                part.split('=', limit = 2).takeIf { it.size == 2 && it[0] == "computer" }?.get(1)?.let(::unescaped)
            }
            return when {
                path.size == 2 && path[0] == "card" -> {
                    val id = unescaped(path[1])
                    if (id.isNullOrEmpty() || computer.isNullOrEmpty()) null else Card(id, computer)
                }
                path.size == 2 && path[0] == "task" -> {
                    val id = unescaped(path[1])
                    if (id.isNullOrEmpty() || computer.isNullOrEmpty()) null else Task(id, computer)
                }
                path == listOf("message") -> Message
                path == listOf("home") -> Home
                else -> null
            }
        }

        // URLEncoder writes a form's encoding, where a space is `+`; a path and this query take `%20`.
        private fun escaped(text: String) = URLEncoder.encode(text, Charsets.UTF_8.name()).replace("+", "%20")

        private fun unescaped(text: String): String? = runCatching { URLDecoder.decode(text.replace("+", "%2B"), Charsets.UTF_8.name()) }.getOrNull()
    }
}
