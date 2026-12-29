package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.UUID

/** One of the computer's cards, read whole; the fields Home reads are named here, the rest stays in `value`. */
class PhoneCard private constructor(val value: JsonObject, internal val worded: PhoneCardWorded = PhoneCardWorded()) {
    val id: String get() = value["id"].text!!

    /**
     * The welcome card the app wrote itself, and a card whose body carries the fact its title was saved from, read their
     * title in the app's language, as the Mac's `wordedTitle` and the iPhone's `PhoneCard.title`.
     */
    val title: String
        get() {
            val saved = value["title"].text!!
            return if (saved == PhoneContract.welcomeTitle && body.contains(PhoneContract.welcomeBodyMark)) {
                PhoneMessages.`welcomeTitle`()
            } else worded.text(saved, body)
        }

    /**
     * A button's label in the app's language when the body carries the fact it was saved from, as the Mac's
     * `wordedCardText` and the iPhone's `label(of:)`; null for a button that has none.
     */
    fun label(action: JsonElement): String? = if (action["confirmDiscard"].flag) PhoneMessages.`cardMergeDiscard`()
        else action["label"].text?.let { worded.text(it, body, action["labelSaid"]) }

    /**
     * A live note's one button, Done or Got it, in the app's language from the fact the computer sent beside its label, as
     * the Mac's `wordedNoteDone` and the iPhone's `noteDone`; the label as sent by a computer from before that fact. Null
     * on a card the computer gave no such button.
     */
    val noteDoneLabel: String?
        get() {
            val done = value["noteDone"]
            val label = done["label"].text ?: return null
            return worded.text(label, said = done["said"]["label"])
        }

    /**
     * The computer's line on a card its author or its task's close ended, in the app's language from the fact saved
     * beside it, as the Mac's `endedLineWords` and the iPhone's `endedLine`; the English as saved on a card ended before that fact.
     * Null on a card not ended.
     */
    val endedLine: String?
        get() {
            val ended = value["ended"]
            val line = ended["line"].text ?: return null
            return worded.text(line, said = ended["said"])
        }

    val author: String get() = value["author"].text!!
    val meta: String? get() = value["meta"].text
    val firstmateModelChip: String? get() {
        if (author != "firstmate") return null
        val model = value["model"].text ?: return null
        val level = value["modelEffort"].text?.let { PhoneTaskFacts.levelWords[it] } ?: return model
        return PhoneMessages.cardModelAndEffort(level = level, model = model)
    }
    /** INF-2714: the first mate's own answer, whose head says first mate and names no task, as the Mac's `firstmateOwnCard`. */
    val isFirstmateOwn: Boolean get() = author == "firstmate" && meta == "firstmate"
    val body: String get() = value["body"].text!!
    val taskId: String? get() = value["taskId"].text
    val reviewTaskId: String? get() = value["reviewTaskId"].text
    /** The task the card is about, as the iPhone's `PhoneCardTask.taskID`: its own, or the one a review finding is about. */
    val aboutTaskId: String? get() = if (isFirstmateOwn) null else taskId ?: reviewTaskId
    val awaiting: String? get() = value["awaiting"].text
    val sentBackAt: Double? get() = value["sentBackAt"].numeric
    /**
     * A plan card away for its critique, which its task names as `awayCardId`, or a Review finding card away for its
     * advice, which the task it asks about names even once its review closed: off the stack, yet the computer's bring
     * forward (`PhoneSession.bringForward`) puts it on the stack now. Only that card, as on the Mac: another card held for
     * its close-out stays held.
     */
    fun comesForward(board: PhoneBoard?): Boolean {
        if (taskId == null || isPast || !value["ended"].isNull) return false
        return board?.tasks?.any { it.awayCardId == id } == true
    }
    val offerId: String? get() = value["offerId"].text
    /**
     * The card's face, as the iPhone's `PhoneCard.faceID`: its offer, or its body when it has none, and the author's own
     * story the computer folds into someone else's merge card, which can join or change under the same offer. The fact
     * strip's own changes are not one.
     */
    val faceId: String get() = (offerId ?: body).let { offer -> value["theirs"]["story"].text?.let { "$offer:$it" } ?: offer }
    val lifecycleId: String? get() = value["lifecycleId"].text
    val currentUpdateId: String? get() = value["currentUpdateId"].text
    val currentUpdateSeen: Boolean get() = value["currentUpdateSeen"].flag
    val actions: List<JsonElement> get() = value["actions"].list
    val isPast: Boolean get() = !value["ending"].isNull

    /**
     * The ending as a past card's line words it, as the iPhone's `endingForWords`: the evidence actor "frame" names that
     * frame's author, never the captain, and the chosen button's label reads as the card's buttons do (`label`). The
     * ending in `value` stays as the computer sent it, the record of who chose.
     */
    val endingForWords: JsonElement?
        get() {
            val ending = value["ending"] as? JsonObject ?: return value["ending"]
            val words = ending.toMutableMap()
            if (ending["by"].text == "frame") words["by"] = JsonPrimitive(if (author == "crewmate") "crewmate" else "firstmate")
            ending["label"].text?.let { words["label"] = JsonPrimitive(worded.text(it, body, ending["labelSaid"])) }
            return JsonObject(words)
        }

    /** A past card's ending as its line reads, in words (`endingForWords`, then the contract's `PhonePastEnding`). */
    val endingWords: String?
        get() {
            val ending = endingForWords as? JsonObject ?: return null
            return PhonePastEnding.words(ending["how"].text, ending["by"].text, ending["label"].text, ending["actionId"].text)
        }

    /** Words the card where it is read, off the UI thread for a card the computer sent, so no page searches its body. */
    internal fun wordAhead() {
        title; noteDoneLabel; endedLine
        for (action in actions) label(action)
        if (isPast) endingForWords
    }

    val minimized: Boolean get() = value["minimized"].flag

    /**
     * A merge card whose Merge the computer holds behind its change, as the Mac's `mergeHeldOn` (src/shared/cards.ts) and
     * the iPhone's `mergeHeld`: it asks nothing until its crewmate shows the newer version, so its task never waits on the
     * captain for it.
     */
    val mergeHeld: Boolean get() = value["body"].text?.contains(PhoneContract.mergeHeldMark) == true

    /** The panel card this row entry stands for, or null for one of the computer's cards. */
    val panelEntryId: String? get() = if (value["panelCard"] is JsonObject) id else null

    /** A copy with one field the intent layer folded in, never one the computer sent. */
    fun with(key: String, field: JsonElement): PhoneCard =
        PhoneCard(JsonObject(value + (key to field)), if (key == "body") PhoneCardWorded() else worded)

    /**
     * The host's status line, which the body's page split off a merge card, as a card of its own that draws only it and
     * takes no answers: the iPhone's `factsStrip`.
     */
    fun factsStrip(facts: String): PhoneCard =
        with("body", JsonPrimitive(facts)).with("actions", JsonArray(emptyList())).with("changes", JsonNull)

    /** A copy without one field the intent layer folded away. */
    internal fun without(key: String): PhoneCard = PhoneCard(JsonObject(value - key), worded)

    /**
     * Whether the card's steps wait for a merge, as the Mac's `stepsWaitForMerge` and the iPhone read it: a merge button,
     * or the risk only a merge card carries, which it keeps once its buttons go (the app merging on its own, a past card).
     */
    val merges: Boolean
        get() = !value["risk"].isNull || actions.any { action ->
            val effect = action["effect"]
            val kind = effect["kind"].text
            kind == "merge" || kind == "request_merge" || (kind == "settle" && effect["mode"].text == "merge")
        }

    /**
     * The person's own steps the card draws beside its body, as the Mac's `afterMergeStrip` and the iPhone's
     * `captainSteps`: none on a card that merges nothing whose body the host drew them in, beside when each part of its
     * plan starts (the Mac's `planStepsInBody`). A card shown before the host drew them there keeps them.
     */
    fun captainSteps(merges: Boolean): List<JsonElement> {
        val steps = value["requiredActions"].list
        return if (steps.isNotEmpty() && !merges && PLAN_STEPS_IN_BODY.containsMatchIn(body)) emptyList() else steps
    }

    /** The steps the crew starts on its own once the card's change merges. */
    val afterMerge: List<JsonElement> get() = value["afterMerge"].list

    /** INF-1610: the message the card is about, which the Mac read from the saved message, never the body; INF-2326: or the click, automation or task it came from. */
    val asked: PhoneAsked?
        get() {
            val line = value["asked"]
            val at = line["at"].numeric ?: return null
            val text = line["text"].text ?: return null
            return PhoneAsked(
                at = at, text = text,
                kind = line["kind"].text?.let { kind -> PhoneAskedKind.entries.firstOrNull { it.name == kind } } ?: PhoneAskedKind.asked,
                choice = line["choice"].text, card = line["card"].text, cardId = line["cardId"].text, key = line["key"].text,
                through = line["through"].numeric?.toInt(),
            )
        }

    /** The answer a press sends with a card's button, as the iPhone's `submission`: which reading of the body it carries. */
    fun submission(reading: JsonElement? = null, fresh: Boolean = true): JsonObject {
        val fields = mutableMapOf<String, JsonElement>(
            "id" to JsonPrimitive(UUID.randomUUID().toString().uppercase()),
            "reading" to JsonPrimitive(if (reading == null) "none" else if (fresh) "fresh" else "fallback"),
        )
        for (key in listOf("offerId", "lifecycleId")) value[key]?.takeUnless { it is JsonNull }?.let { fields[key] = it }
        if (reading != null) {
            if (fresh) {
                for (key in listOf("questions", "questionsGap")) reading[key]?.takeUnless { it is JsonNull }?.let { fields[key] = it }
            } else fields["questionsGap"] = JsonPrimitive("no-fresh-reading")
        }
        return JsonObject(fields)
    }

    /**
     * Whether the default choice waits for answers: the body's reading counts a required question with no answer, as
     * the iPhone's `unanswered` and the Mac's footer read it. The runtime counts an optional question as answered, so
     * `answered` below `of` is a required one left open; before the body's first reading nothing waits.
     */
    fun waitsOnAnswers(reading: JsonElement?): Boolean {
        val of = reading["of"].numeric ?: return false
        return !isPast && (reading["answered"].numeric ?: 0.0) < of
    }

    /**
     * Whether the card's author is at work on it, as the iPhone's `working(firstmateBusy:taskActivity:)` reads it: the
     * first mate's own cards, and those it answers, while it is busy; a crewmate's while its task runs or starts.
     */
    fun working(firstmateBusy: Boolean, taskActivity: String?): Boolean {
        if (isPast) return false
        val firstmateAnswers = value["replies"] != JsonPrimitive(false) && value["answeredBy"].text == "firstmate"
        if (author == "firstmate" || firstmateAnswers) return firstmateBusy
        return taskActivity == "running" || taskActivity == "starting"
    }

    /**
     * INF-16612: the working row at the foot of a card its task's crewmate answers, while that crewmate's turn runs and
     * nobody has written under the card yet, so no latest line says it works, as the iPhone's
     * `workingBeforeThread(taskActivity:messages:)` and the Mac's `cardWorkingSign` read it. A first mate card shows none:
     * the message box's mark says the first mate works.
     */
    fun workingBeforeThread(taskActivity: String?, messages: Int): Boolean {
        if (isPast || messages != 0 || value["replies"] == JsonPrimitive(false) || taskId == null) return false
        if (author == "firstmate" || value["answeredBy"].text == "firstmate") return false
        val crewmateAnswers = author == "crewmate" || value["answeredBy"].text == "crewmate"
        return crewmateAnswers && working(firstmateBusy = false, taskActivity = taskActivity)
    }

    /** The task whose activity says whether its author works: none for the first mate's own card (INF-2714). */
    val workTaskId: String? get() = if (isFirstmateOwn) null else taskId ?: reviewTaskId

    /**
     * The lines the card's back shows, as the iPhone's `messages`: a past card's own, or else the computer's [thread]. A card
     * its author or its task's close ended carries the computer's app line among them by when it ended, so a line written after it,
     * naming the work a reply started, reads under it.
     */
    fun messages(thread: JsonElement?): List<JsonElement> {
        if (isPast) return value["messages"].list
        val lines = thread["messages"].list
        val ended = value["ended"]
        val line = endedLine ?: return lines
        val at = ended["at"].numeric ?: Double.POSITIVE_INFINITY
        val split = lines.indexOfFirst { (it["at"].numeric ?: 0.0) > at }.takeIf { it >= 0 } ?: lines.size
        val app = PhoneJson.obj("who" to JsonPrimitive("host"), "text" to JsonPrimitive(line), "at" to ended["at"])
        return lines.take(split) + app + lines.drop(split)
    }

    override fun equals(other: Any?): Boolean = this === other || (other is PhoneCard && other.value == value)
    override fun hashCode(): Int = value.hashCode()

    companion object {
        private val PLAN_STEPS_IN_BODY = Regex("""<section\b[^>]*\sdata-inf-plan-steps[\s=>]""")

        /**
         * A card as the computer sent it; refuses one missing the fields every card has. `home`, the name of the computer
         * that sent it, is named in a card that computer wrote itself (`named`).
         */
        fun read(value: JsonElement, home: String? = null): PhoneCard {
            val card = value as? JsonObject ?: throw PhoneError.InvalidReply
            if (card["id"].text == null || card["title"].text == null || card["author"].text == null ||
                card["body"].text == null || card["actions"] !is JsonArray
            ) throw PhoneError.InvalidReply
            return PhoneCard(if (home == null) card else named(card, home))
        }

        fun list(value: JsonElement, home: String? = null): List<PhoneCard> =
            (value as? JsonArray ?: throw PhoneError.InvalidReply).map { read(it, home) }

        private val HERE = Regex(PhoneContract.hereWords.joinToString("|") { Regex.escape(it) })

        /**
         * A card the computer wrote itself (`author` host) with each this computer in its title and body naming `home`,
         * as a window on another computer names it (src/main/view/namedHere.ts, `namedCard`), for a computer from before
         * it named itself on the phone: the body is markup, so the name goes in escaped, and the change bars' marks,
         * UTF-16 offsets into the body, move with the words before them. Any other card stays as sent.
         */
        internal fun named(card: JsonObject, home: String): JsonObject {
            if (card["author"].text != "host") return card
            val title = card["title"].text ?: return card
            val body = card["body"].text ?: return card
            val escaped = home.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")
            val moves = HERE.findAll(body).map { (it.range.last + 1) to (escaped.length - it.value.length) }.toList()
            val namedTitle = HERE.replace(title) { home }
            if (moves.isEmpty() && namedTitle == title) return card
            val fields = card.toMutableMap()
            fields["title"] = JsonPrimitive(namedTitle)
            fields["body"] = JsonPrimitive(HERE.replace(body) { escaped })
            val changes = card["changes"] as? JsonObject
            val marks = changes?.get("marks") as? JsonArray
            if (changes != null && marks != null) {
                fields["changes"] = JsonObject(changes + ("marks" to JsonArray(marks.map { mark ->
                    val offset = mark.numeric ?: return@map mark
                    JsonPrimitive(offset.toLong() + moves.filter { it.first <= offset }.sumOf { it.second })
                })))
            }
            return JsonObject(fields)
        }

        /**
         * A panel's card in Home's row (docs/android.md, "Panels"), held on this phone (`PhonePanelCards`), never one of the
         * computer's cards: it has no body, choices or thread of its own, and its panel's card view draws it.
         */
        fun panelCard(entry: PhonePanelCardEntry): PhoneCard = PhoneCard(PhoneJson.obj(
            "id" to JsonPrimitive(entry.entryId), "title" to JsonPrimitive(entry.title), "author" to JsonPrimitive("panel"),
            "body" to JsonPrimitive(""), "actions" to JsonArray(emptyList()),
            "panelCard" to PhoneJson.obj("panel" to JsonPrimitive(entry.panel), "id" to JsonPrimitive(entry.id), "revision" to JsonPrimitive(entry.revision)),
        ))

        /** A reply goes when its words fit and words wait, or a photo or note waits in the field to go with them. */
        fun canSendReply(text: String, carriesMore: Boolean = false): Boolean =
            text.length <= PhoneLimits.reply && (text.isNotBlank() || carriesMore)

        /**
         * A plan card's Critique (#426) or a Review finding card's Advise: its press starts a second read and sends the
         * card off the stage until that read is in, as the Mac does (`asksSecondRead`, src/shared/reviewAdvice.ts), so
         * it is never a throw's answer and Decide automatically never presses it.
         */
        fun asksSecondRead(action: JsonElement): Boolean = action["critique"].flag || action["advise"].flag
    }
}

/**
 * Where one of a card's parts that opens live, such as the architecture map, stands (`docs/ios.md`, "Cards", INF-3881):
 * its index among the body's parts and the part's own state, which its cover opens at and hands back to the card.
 */
data class PhoneCardPlace(val index: Int, val state: String) {
    val json: JsonObject get() = PhoneJson.obj("index" to JsonPrimitive(index), "state" to JsonPrimitive(state))

    companion object {
        /** The most a part's state may hold, in bytes of UTF-8, as the iPhone's host takes it. */
        const val STATE_BYTES = 4_096

        /** The place a body's `expand` names: a whole index from zero and a state of at most [STATE_BYTES]; null otherwise. */
        fun of(message: JsonElement?): PhoneCardPlace? {
            val index = message["index"].whole?.takeIf { it >= 0 } ?: return null
            val state = message["state"].text?.takeIf { it.toByteArray(Charsets.UTF_8).size <= STATE_BYTES } ?: return null
            return PhoneCardPlace(index, state)
        }
    }
}
