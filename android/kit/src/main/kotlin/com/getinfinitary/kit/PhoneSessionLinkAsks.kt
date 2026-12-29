package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * What the share sheet asks of the computer about a card's links, for [PhoneSession], which builds one and is its only
 * caller (docs/android.md, "Sharing a card as a link"). Used on the session's one thread.
 */
internal class PhoneSessionLinkAsks(private val ask: suspend (PhoneRequest, List<JsonElement>) -> JsonElement) {
    /** Whether the card's menu offers Share now; null when the computer did not answer. */
    suspend fun shareState(cardId: String): PhoneCardLinks.ShareState? = linkAsk { PhoneCardLinks.ShareState.read(ask(PhoneRequest.`cardLinkCard`, listOf(JsonPrimitive(cardId)))) }

    /** The finished page for `choices`, or the card's saved choices when null; `look` is the card stylesheet and language. */
    suspend fun preview(cardId: String, choices: PhoneCardLinks.Choices?, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Preview> =
        linkAnswer(PhoneRequest.`cardLinkPreview`, listOf(JsonPrimitive(cardId), choices?.json ?: JsonNull, look)) { PhoneCardLinks.Preview.read(it["preview"]) }

    /** What posts and chats would show for `choices`; null when the share service offers no preview. */
    suspend fun post(cardId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Post? =
        linkAsk { PhoneCardLinks.Post.read(ask(PhoneRequest.`cardLinkPost`, listOf(JsonPrimitive(cardId), choices.json, look))) }

    /** Turns Preview in posts and chats on or off for the next links; true once the computer kept it. */
    suspend fun switchPosts(on: Boolean): Boolean = linkAsk { ask(PhoneRequest.`cardLinkPostSwitch`, listOf(JsonPrimitive(on)))["ok"].flag } == true

    suspend fun create(cardId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Link> =
        linkAnswer(PhoneRequest.`cardLinkCreate`, listOf(JsonPrimitive(cardId), choices.json, look)) { PhoneCardLinks.Link.read(it["link"]) }

    suspend fun update(linkId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Link> =
        linkAnswer(PhoneRequest.`cardLinkUpdate`, listOf(JsonPrimitive(linkId), choices.json, look)) { PhoneCardLinks.Link.read(it["link"]) }

    suspend fun end(linkId: String): PhoneCardLinks.Answer<Unit> = linkAnswer(PhoneRequest.`cardLinkEnd`, listOf(JsonPrimitive(linkId))) { }

    suspend fun showDecision(linkId: String, on: Boolean): PhoneCardLinks.Answer<PhoneCardLinks.Link> =
        linkAnswer(PhoneRequest.`cardLinkDecision`, listOf(JsonPrimitive(linkId), JsonPrimitive(on))) { PhoneCardLinks.Link.read(it["link"]) }

    /** Every vote and note from the card's links; null when the computer did not answer. */
    suspend fun input(cardId: String): PhoneCardLinks.Input? = linkAsk { PhoneCardLinks.Input.read(ask(PhoneRequest.`cardLinkInput`, listOf(JsonPrimitive(cardId)))) }

    /** The author's Remove of a note and its replies: true once the share service deleted it. */
    suspend fun removeNote(cardId: String, noteId: String): Boolean =
        linkAsk { ask(PhoneRequest.`cardLinkRemove`, listOf(JsonPrimitive(cardId), JsonPrimitive(noteId)))["ok"].flag } == true

    private suspend fun <T> linkAsk(read: suspend () -> T?): T? = try { read() } catch (error: CancellationException) { throw error } catch (_: Exception) { null }

    /** A refused or lost ask reads as the computer's `unavailable`, which says to try again later. */
    private suspend fun <T> linkAnswer(channel: PhoneRequest, args: List<JsonElement>, take: (JsonElement?) -> T?): PhoneCardLinks.Answer<T> =
        linkAsk { PhoneCardLinks.answer(ask(channel, args), take) } ?: PhoneCardLinks.Answer.Refused("unavailable")
}
