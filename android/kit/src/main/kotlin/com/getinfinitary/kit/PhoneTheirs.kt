package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/**
 * Someone else's pull request a card is about (INF-16705, docs/delivery-rigor.md "Someone else's pull request"), as the
 * computer stamps it on the card's `theirs`: the chip's words in the card's head and the rest words it reads aloud, as the
 * Mac's `ResponseCard` and the iPhone's `PhoneTheirs` draw them, and whether a press of Review carefully asks first because
 * the author's own Infinitary record already covers the version on offer.
 */
data class PhoneTheirs(val handle: String, val label: String, val rest: String, val careful: Boolean) {
    companion object {
        fun of(card: JsonElement?): PhoneTheirs? {
            val theirs = card["theirs"]
            val handle = theirs["handle"].text ?: return null
            val host = theirs["host"].text ?: return null
            val label = if (theirs["request"].text == "merge") PhoneMessages.`cardTheirMergeRequest`(handle)
                else PhoneMessages.`cardTheirPullRequest`(handle)
            return PhoneTheirs(handle, label, PhoneMessages.`cardTheirRest`(handle, host), theirs["careful"].flag)
        }

        /** The question a press of Review carefully shows first, or null when the press acts at once. */
        fun carefulQuestion(card: JsonElement?, action: JsonElement?): String? {
            if (action["care"].text != "reviewed") return null
            val theirs = of(card) ?: return null
            return if (theirs.careful) PhoneMessages.`cardCarefulConfirm`(theirs.handle) else null
        }
    }
}
