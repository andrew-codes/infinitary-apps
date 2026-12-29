package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/**
 * One card's words in the phone's language, each worked out once (docs/android/ui-thread.md):
 * finding the facts they were saved from searches the card's whole body. Every copy of a card shares one, and so does the
 * same card in the next push (`PhoneFrame`). The body never changes under it, since a card with another body is another
 * value.
 */
internal class PhoneCardWorded {
    private data class Asked(val text: String, val said: JsonElement?, val inBody: Boolean)

    private var facts: List<Pair<String, PhoneSaid>>? = null
    /** The catalog and language `words` are in: another one words them again. */
    private var catalog: Pair<PhoneWords.Source?, String?>? = null
    private val words = HashMap<Asked, String>()

    /** How many times words were worked out rather than read back. */
    var worked = 0
        private set

    /**
     * `text` from the fact `said` sent beside it, or from the one the card's `body` carries for it, when one is given; as
     * saved when there is neither or the phone's catalog cannot word it. A card is read on a worker thread and drawn on the
     * UI thread, so both may ask at once.
     */
    @Synchronized
    fun text(text: String, body: String? = null, said: JsonElement? = null): String {
        val now = PhoneWords.source to PhoneWords.source?.language
        if (catalog != now) { catalog = now; words.clear() }
        return words.getOrPut(Asked(text, said, body != null)) {
            worked += 1
            val saved = if (body == null) text else PhoneWords.cardText(text, facts ?: PhoneWords.cardWords(body).also { facts = it })
            val fact = said?.takeUnless { it.isNull }?.let { runCatching { PhoneSaid.read(it) }.getOrNull() }
            fact?.let(PhoneWords::word) ?: saved
        }
    }
}
