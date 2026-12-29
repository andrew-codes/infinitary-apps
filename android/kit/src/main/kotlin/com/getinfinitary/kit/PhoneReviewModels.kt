package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The model picked on a card's review button, Critique, Advise or Review carefully (docs/delivery-rigor.md, "Choosing the
 * model that reviews"): a named model with the level it was picked under, or a level alone, whose model the app chooses as
 * the review starts. A pick only sets what the press will use.
 */
data class PhoneReviewPick(
    /** The button the pick is for. */
    val actionId: String,
    /** The named model, by `provider/id`; null for a level's own pick. */
    val model: String? = null,
    val level: String? = null,
    /** The named model's name in Settings. */
    val name: String? = null,
) {
    /** What the press carries as its `reviewModel`. */
    val sent: JsonElement
        get() = if (model != null) PhoneJson.obj("model" to JsonPrimitive(model)) else PhoneJson.obj("level" to JsonPrimitive(level.orEmpty()))

    /** The pick as the card's draft keeps it (`storedReviewModelPickSchema`). */
    val stored: JsonElement
        get() = JsonObject(buildMap {
            put("actionId", JsonPrimitive(actionId))
            put("pick", sent)
            if (model != null) {
                name?.let { put("name", JsonPrimitive(it)) }
                level?.let { put("level", JsonPrimitive(it)) }
            }
        })

    /** The name the button shows of it. */
    val shown: String get() = if (model != null) name ?: model else PhoneReviewModels.levelWords(level.orEmpty()).orEmpty()

    /** The picked button's words, "Critique with GPT-6.2 Sol", as what stands before the name, the name and what follows. */
    fun words(button: String): Triple<String, String, String> {
        val mark = "\uFFFC"
        val whole = if (model == null) PhoneMessages.`cardReviewModelAt`(button, mark) else PhoneMessages.`cardReviewModelWith`(button, mark)
        return Triple(whole.substringBefore(mark), shown, whole.substringAfter(mark, ""))
    }

    companion object {
        /** A draft's kept pick; null for Auto. */
        fun read(stored: JsonElement?): PhoneReviewPick? {
            val actionId = stored["actionId"].text ?: return null
            stored["pick"]["model"].text?.let { return PhoneReviewPick(actionId, it, stored["level"].text, stored["name"].text) }
            return stored["pick"]["level"].text?.let { PhoneReviewPick(actionId, level = it) }
        }
    }
}

/**
 * A review button's model menu as every phone view reads it: which buttons have one, the pick a press carries, and the
 * menu's rows from what the computer listed (`inf:cards:review-models`), as the Mac's `ReviewModelSplit.tsx` builds them.
 */
object PhoneReviewModels {
    /** Critique, Advise and Review carefully (`hasModelMenu`, src/shared/reviewModels.ts). */
    fun offers(action: JsonElement): Boolean = PhoneCard.asksSecondRead(action) || action["care"].text == "reviewed"

    /** The pick a button shows and its press carries: the one kept for that button, on a computer that reads it. */
    fun pick(kept: JsonElement?, action: JsonElement, homeTakes: Boolean): PhoneReviewPick? {
        if (!homeTakes || !offers(action)) return null
        return PhoneReviewPick.read(kept)?.takeIf { it.actionId == action["id"].text }
    }

    /** A press's value with its pick. */
    fun carry(value: JsonElement, pick: PhoneReviewPick?): JsonElement =
        if (pick == null || value !is JsonObject) value else JsonObject(value + ("reviewModel" to pick.sent))

    /** A level's word; null for one this phone does not know. */
    internal fun levelWords(level: String): String? = when (level) {
        "premium" -> PhoneMessages.`uiSlotPremium`()
        "high" -> PhoneMessages.`uiSlotHigh`()
        "medium" -> PhoneMessages.`uiSlotMedium`()
        "low" -> PhoneMessages.`uiSlotLow`()
        else -> null
    }

    data class Row(
        val id: String,
        val title: String,
        /** Whose model it is, or its tag, such as Planned this. */
        val side: String? = null,
        val tagged: Boolean = false,
        /** What Auto would pick, or why the row cannot be picked. */
        val detail: String? = null,
        val chosen: Boolean = false,
        val enabled: Boolean = true,
        /** What picking the row sets; null is Auto. */
        val pick: PhoneReviewPick? = null,
    ) {
        /** The lines under the title: a tagged model that cannot take the run says both, its tag first. */
        val under: List<String> get() = if (tagged) listOfNotNull(side, detail) else listOfNotNull(detail ?: side)
    }

    data class Level(
        /** The level's key, such as `high`. */
        val id: String,
        val title: String,
        /** The page's name, such as Hard models. */
        val heading: String,
        val chosen: Boolean,
        val auto: Row,
        val models: List<Row>,
    ) {
        /** The row chosen at this level, by its title. */
        val chosenTitle: String? get() = if (chosen) (models.firstOrNull { it.chosen } ?: auto).title else null
    }

    sealed interface Listing {
        data class Levels(val levels: List<Level>) : Listing
        /** No models can be listed, and why. */
        data class Unread(val why: String) : Listing
    }

    /** The menu's first row, which takes the button back to the app's own choice. */
    fun auto(pick: PhoneReviewPick?) =
        Row("auto", PhoneMessages.`recordModelMenuAuto`(), detail = PhoneMessages.`cardReviewModelAutoDetail`(), chosen = pick == null)

    fun listing(answer: JsonElement, actionId: String, pick: PhoneReviewPick?): Listing {
        if (!answer["ok"].flag) return Listing.Unread(
            if (answer["reason"].text == "no-routing") PhoneMessages.`cardReviewModelNoRouting`() else PhoneMessages.`cardReviewModelNoMenu`())
        return Listing.Levels(answer["levels"].list.mapNotNull { listed ->
            val id = listed["level"].text ?: return@mapNotNull null
            val title = levelWords(id) ?: return@mapNotNull null
            val here = pick?.level == id
            val own = listed["auto"]["name"].text
            val auto = Row(
                "auto:$id", PhoneMessages.`recordModelMenuAuto`(),
                detail = own?.let { if (listed["auto"]["direction"].flag) PhoneMessages.`cardReviewModelAutoDirection`(it) else PhoneMessages.`recordModelMenuAutoPick`(it) }
                    ?: PhoneMessages.`cardReviewModelNone`(),
                chosen = here && pick?.model == null, enabled = own != null, pick = PhoneReviewPick(actionId, level = id),
            )
            val models = listed["models"].list.mapNotNull models@{ model ->
                val key = model["key"].text ?: return@models null
                val name = model["name"].text ?: key
                val tag = tagWords(model["tag"].text)
                Row("model:$id:$key", name, side = tag ?: model["provider"].text, tagged = tag != null,
                    detail = missWords(model["miss"].text), chosen = here && pick?.model == key,
                    enabled = model["miss"].let { it == null || it is JsonNull }, pick = PhoneReviewPick(actionId, key, id, name))
            }
            Level(id, title, PhoneMessages.`recordModelMenuLevel`(title), here, auto, models)
        })
    }

    private fun tagWords(tag: String?): String? = when (tag) {
        "planned" -> PhoneMessages.`cardReviewModelPlanned`()
        "built" -> PhoneMessages.`cardReviewModelBuilt`()
        "reviewed" -> PhoneMessages.`cardReviewModelReviewed`()
        else -> null
    }

    /** Why a model cannot take the run (`SWITCH_MISS_MESSAGES`, src/shared/modelSwitch.ts). */
    private fun missWords(miss: String?): String? = when (miss) {
        "provider" -> PhoneMessages.`recordModelMenuMissProvider`()
        "unserved" -> PhoneMessages.`recordModelMenuMissUnserved`()
        "kept" -> PhoneMessages.`recordModelMenuMissKept`()
        "unplaced" -> PhoneMessages.`recordModelMenuMissUnplaced`()
        "spent" -> PhoneMessages.`recordModelMenuMissSpent`()
        "pictures" -> PhoneMessages.`recordModelMenuMissPictures`()
        "context" -> PhoneMessages.`recordModelMenuMissContext`()
        else -> null
    }
}
