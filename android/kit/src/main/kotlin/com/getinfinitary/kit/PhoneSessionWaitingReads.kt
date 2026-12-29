package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * The reads of [PhoneSession] that wait for the computer to be in reach, for the session, which builds one and is its only
 * caller. Used on the session's one thread.
 */
internal class PhoneSessionWaitingReads(
    private val sessionContact: () -> PhoneReach,
    /** How many times contact came In reach. */
    private val sessionReaches: () -> Int,
    private val sessionRemoved: () -> Boolean,
    private val invoke: suspend (String, List<JsonElement>) -> JsonElement,
) {
    private val contact: PhoneReach get() = sessionContact()
    private val reaches: Int get() = sessionReaches()
    private val removed: Boolean get() = sessionRemoved()

    private val reachWaiters = mutableListOf<CompletableDeferred<Unit>>()

    /**
     * A card's own file: a picture, a typeface, a proof log or a piece of a recording or sound clip. It waits for In reach
     * rather than failing for good, and one a reconnect fails is asked again on the next reach, as the iPhone's are
     * (INF-1059): Home draws a card from the first cards read while the other first reads are still out, and a reconnect
     * fails every read in flight. Only a removed phone or the caller's cancellation ends the wait.
     */
    suspend fun cardFile(channel: PhoneCardRequest, args: List<JsonElement>): JsonElement = read(channel.raw, args)

    /** A read that waits for In reach, and is asked again on the next reach when a reconnect fails it. */
    suspend fun read(channel: String, args: List<JsonElement>): JsonElement {
        var asked = -1
        while (true) {
            inReach(after = asked)
            asked = reaches
            try { return invoke(channel, args) } catch (_: PhoneError.Unavailable) {}
        }
    }

    /**
     * One picture the captain sent, by its record and number from 1 (`inf:pictures:sent`), waiting like a card's file:
     * a reconnect inside `PATIENCE_MS` fails the read while the words never leave In reach, so a row waiting on the words
     * would never read again. Null when the computer refused it or its answer cannot be read.
     */
    suspend fun sentPicture(sent: PhoneSentPictures, number: Int): PhoneSentPictureRead? = try {
        PhoneSentPictureRead.read(read(PhoneRequest.`sentPicture`.raw, listOf(sent.owner, JsonPrimitive(number))))
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        null
    }

    /** Returns once contact is In reach on a reach other than `after`. */
    private suspend fun inReach(after: Int) {
        while (contact != PhoneReach.InReach || reaches == after) {
            if (removed) throw PhoneError.Unavailable
            val gate = CompletableDeferred<Unit>()
            reachWaiters += gate
            try { gate.await() } finally { reachWaiters -= gate }
        }
    }

    /** Each waiting read looks again: the computer came in reach, or removed this phone. */
    fun wake() {
        val waiters = reachWaiters.toList()
        reachWaiters.clear()
        waiters.forEach { it.complete(Unit) }
    }
}
