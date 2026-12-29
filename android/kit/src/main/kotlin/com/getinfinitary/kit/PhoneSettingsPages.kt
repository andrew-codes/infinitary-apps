package com.getinfinitary.kit

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/*
 * The Settings pages as the computer's own Settings script answers them (docs/android.md, "Settings pages in the
 * computer's words"), the iPhone kit's `PhoneSettingsWords` shapes. The script (`SettingsWords.generated.js`) writes every
 * rule and sentence; these classes only carry what it answered to the screen. A member the script always writes is
 * required, so an answer missing one fails and the page keeps what it last drew.
 */

/** A status dot's tone, as the computer names it (the design skill's StatusDot); one this phone does not know reads idle. */
@Serializable(with = PhoneDotTone.Words::class)
enum class PhoneDotTone {
    Ok, Ring, Warn, Danger, Idle, Busy, Captain;

    internal object Words : KSerializer<PhoneDotTone> {
        override val descriptor = PrimitiveSerialDescriptor("PhoneDotTone", PrimitiveKind.STRING)
        override fun deserialize(decoder: Decoder): PhoneDotTone {
            val word = decoder.decodeString()
            return entries.firstOrNull { it.name.equals(word, ignoreCase = true) } ?: Idle
        }
        override fun serialize(encoder: Encoder, value: PhoneDotTone) = encoder.encodeString(value.name.lowercase())
    }
}

/** Settings → Intelligence: every account, grouped by the computer it is on. */
@Serializable
data class PhoneIntelligencePage(
    val summary: String,
    val asOf: String? = null,
    /** With more than one computer, the pick's name: the page shows one computer's group at a time. */
    val computers: String? = null,
    val groups: List<Group>,
    val marks: List<Mark>,
    val foot: String,
) {
    @Serializable
    data class Meter(
        val id: String,
        val label: String,
        /** "74%", or "–" for a window that was not read. */
        val text: String,
        /** The bar's fill, 0-100. */
        val fill: Double,
        /** The design tokens the bar and the number take their colors from. */
        val bar: String,
        val figure: String,
        /** Where the reset clock's marker sits, 0-100. */
        val clock: Double? = null,
        val stale: Boolean,
        val reset: String? = null,
    )

    @Serializable data class Verdict(val text: String, val tone: String)
    @Serializable data class StateLine(val text: String, val danger: Boolean)

    @Serializable
    data class Row(
        val id: String,
        val provider: String,
        val name: String,
        val sub: String,
        val dot: PhoneDotTone,
        val dotLabel: String,
        /** The marks beside its name, as the computer writes them. */
        val marks: List<String>,
        val meters: List<Meter>,
        val verdict: Verdict? = null,
        val state: StateLine? = null,
        /** Where to sign in, on a row that waits for one. */
        val signIn: String? = null,
        /** Its seat in its provider's one-at-a-time group, absent outside one. */
        val group: Seat? = null,
    )

    /**
     * An account's place on its provider's rail: first, middle or last; whether it is the one in use; the stop's name;
     * the group's caption on the first row; and whether the row reads "not active" and is dimmed.
     */
    @Serializable
    data class Seat(val place: String, val inUse: Boolean, val stop: String, val caption: String? = null, val dimmed: Boolean)

    @Serializable
    data class Group(
        val id: String,
        val label: String? = null,
        val line: String? = null,
        val note: String? = null,
        val empty: String? = null,
        /** While its computer's pick carries the warn mark: the pick's spoken name, its label and why. */
        val marked: String? = null,
        val rows: List<Row>,
    )

    @Serializable data class Mark(val mark: String, val words: String)
}

/** What a rule's one button does: pause or resume it, apply a project file's change, or open a draft's review. */
@Serializable
data class PhoneRuleAction(
    val id: String,
    val label: String,
    /** Apply's commit: the project file change the page showed, which the computer refuses once it moved. */
    val commit: String? = null,
)

/** Settings → Automation. */
@Serializable
data class PhoneAutomationPage(
    val summary: String,
    val lead: String,
    val unreadable: String? = null,
    val rules: List<Rule>,
    val empty: String? = null,
    val pauseAll: PauseAll,
    val foot: String,
) {
    @Serializable
    data class Rule(
        val id: String,
        val title: String,
        val tone: PhoneDotTone,
        /** The schedule in a few words. */
        val `when`: String,
        /** Its next run under its term, or its state alone when it has none. */
        val next: Next,
        val action: PhoneRuleAction? = null,
    )

    @Serializable data class Next(val term: String? = null, val value: String)
    @Serializable data class PauseAll(val label: String, val ask: String, val enabled: Boolean)
}

/** One line of a page's facts; `lines` holds a value that is a list, drawn one entry a line. */
@Serializable
data class PhoneFact(val term: String, val value: String, val lines: List<String>? = null, val prompt: Boolean? = null)

/** One automation's page. */
@Serializable
data class PhoneRulePage(
    val id: String,
    val title: String,
    val tone: PhoneDotTone,
    val state: String,
    val notes: List<String>,
    val facts: List<PhoneFact>,
    val action: PhoneRuleAction? = null,
    val review: Review? = null,
    val history: History,
    val foot: String,
) {
    @Serializable
    data class Review(
        val title: String,
        val facts: List<PhoneFact>,
        val turnOn: String,
        val back: String,
        val canTurnOn: Boolean,
        /** The save that turns the draft on, handed back to the computer as it came. */
        val save: JsonElement = JsonNull,
    )

    @Serializable
    data class Run(
        val id: Int,
        val tone: PhoneDotTone,
        val state: String,
        val line: String,
        val note: String? = null,
        val led: List<String>,
        val promptTitle: String,
        val prompt: String,
    )

    @Serializable
    data class History(
        val title: String,
        val empty: String,
        val ledTo: String,
        /** Whether the computer has answered this rule's runs: until then the page says nothing about them. */
        val read: Boolean,
        val runs: List<Run>,
    )
}

@Serializable data class PhoneChoice(val value: String, val label: String)

/** Settings → Usage. */
@Serializable
data class PhoneUsagePage(
    val summary: String,
    val periods: List<PhoneChoice>,
    val units: List<PhoneChoice>,
    val period: String,
    val unit: String,
    val label: String,
    val empty: Empty? = null,
    val readouts: List<Readout>,
    val daily: Daily,
    val models: Models,
    @SerialName("where") val places: Places,
    val milestone: Milestone,
    val foot: String,
) {
    @Serializable data class Empty(val title: String, val line: String)
    @Serializable data class Readout(val label: String, val value: String, val note: String)
    /** One day's bar: its share of the largest day, 0-1. */
    @Serializable data class Bar(val date: String, val share: Double, val value: String)
    @Serializable
    data class Daily(val title: String, val note: String, val first: String, val last: String, val peak: String, val bars: List<Bar>)
    @Serializable data class Model(val id: String, val name: String, val line: String, val value: String)
    @Serializable data class Models(val title: String, val rows: List<Model>)
    @Serializable data class Place(val id: String, val name: String, val value: String, val depth: Int)
    @Serializable data class Places(val title: String, val legend: String, val rows: List<Place>)
    @Serializable data class Milestone(val title: String, val note: String)
}

/** Settings → Projects. */
@Serializable
data class PhoneProjectsPage(
    val summary: String,
    val projects: List<Project>,
    val empty: String? = null,
    val foot: String,
) {
    @Serializable
    data class Delivery(val title: String, val description: String, val fixed: String? = null, val value: String, val choices: List<PhoneChoice>)
    @Serializable
    data class Asks(val title: String, val label: String, val description: String, val fixed: Boolean, val asksFirst: Boolean)
    @Serializable
    data class Rigor(val title: String, val description: String, val fixed: String? = null, val value: String, val choices: List<PhoneChoice>)
    /** Whether work that merges on its own leaves a note, and what on and off do behind the row's info mark; absent as [DecisionCards] is. */
    @Serializable
    data class MergeNotes(val title: String, val info: String, val on: Boolean)
    /** Who answers its crewmates' decision cards; absent for the personal workspace and from an older computer. */
    @Serializable
    data class DecisionCards(val title: String, val description: String, val consents: String, val value: String, val choices: List<PhoneChoice>)
    @Serializable
    data class Cost(
        val title: String,
        val description: String,
        val value: String,
        val choices: List<PhoneChoice>,
        /** The amount Own amount starts from or holds, in estimated dollars. */
        val usd: Double,
        val amountLabel: String,
        val save: String,
    )
    @Serializable data class Note(val text: String, val warn: Boolean)
    /** The project of several repositories a row is one of, named once above its rows. */
    @Serializable data class Group(val id: String, val name: String, val line: String)
    @Serializable
    data class Project(
        val id: String,
        val name: String,
        val group: Group? = null,
        val line: String,
        val path: String? = null,
        val personal: Boolean,
        val delivery: Delivery,
        val asks: Asks,
        val mergeNotes: MergeNotes? = null,
        val decisionCards: DecisionCards? = null,
        val rigor: Rigor,
        val cost: Cost? = null,
        val notes: List<Note>,
    )
}

/** Settings → Runbooks. */
@Serializable
data class PhoneRunbooksPage(
    val summary: String,
    val lead: String,
    val groups: List<Group>,
    val foot: String,
) {
    /**
     * `from` is where an added or a project's runbook comes from and `notes` what waits; `apply` belongs to a project's
     * runbook, and `presses` to an added one: its Update or Turn back on, and its Remove.
     */
    @Serializable data class Book(
        val id: String, val name: String, val description: String, val enabled: Boolean, val error: String? = null,
        val from: String? = null, val notes: List<String>? = null, val apply: Apply? = null,
        val presses: List<Press>? = null,
    )

    /**
     * A press on an added runbook's row, by its record's id; `ask` is the question that comes first, and `refused` what
     * an Update that changed nothing says.
     */
    @Serializable data class Press(
        val kind: String, val id: String, val label: String, val ask: Ask? = null, val refused: String? = null,
    )
    @Serializable data class Ask(val question: String, val confirm: String, val keep: String)
    @Serializable data class Apply(val commit: String, val label: String)
    @Serializable data class Group(val id: String, val label: String, val empty: String? = null, val books: List<Book>)
}

/** Settings → Community: one section per kind of shared item, each whole on its own, and the project's pages. */
@Serializable
data class PhoneCommunityPage(
    val summary: String,
    /** Absent on the sample and with a computer too old to answer. */
    val shared: Shared? = null,
    val notice: Notice? = null,
    val links: Links,
) {
    /** `by` is its author and version; `state` says why the row has no Add, and `error` why its last Add put no card up. */
    @Serializable data class Item(
        val id: String, val name: String, val by: String, val description: String,
        val state: String? = null, val add: Button? = null, val error: String? = null,
    )
    /** A button's word and the longer name TalkBack reads. */
    @Serializable data class Button(val label: String, val name: String)
    @Serializable data class More(val label: String, val shown: Int)
    @Serializable data class Section(val id: String, val label: String, val empty: String? = null, val items: List<Item>, val more: More? = null)
    @Serializable data class Shared(val find: String, val none: String? = null, val sections: List<Section>)
    @Serializable data class Notice(val text: String, val retry: String? = null)
    @Serializable data class Link(val id: String, val title: String, val line: String, val url: String, val name: String)
    @Serializable data class Links(val label: String, val open: String, val rows: List<Link>)
}
