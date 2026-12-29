package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * The changes [PhoneSession] shows at the tap, for the session, which builds one and is its only caller: each is drawn
 * through the session's ledger at once, and taken back if the computer refuses it. Used on the session's one thread.
 */
internal class PhoneSessionTapChanges(
    private val ledger: PhoneIntentLedger,
    /** What each change cleared at the tap, by intent. */
    private val restorers: MutableMap<Int, () -> Unit>,
    private val wall: () -> Long,
    private val sessionWelcomes: () -> Int,
    private val computerName: () -> String,
    private val sessionChangeRefusal: () -> String?,
    private val sessionCanTakeBack: () -> Boolean,
    private val refold: () -> Unit,
    private val invoke: suspend (String, List<JsonElement>) -> JsonElement,
    private val notify: (PhoneChangeNotice) -> Unit,
    private val tap: () -> Unit,
    private val readTurn: () -> Unit,
) {
    private val welcomes: Int get() = sessionWelcomes()
    private val changeRefusal: String? get() = sessionChangeRefusal()
    private val canTakeBack: Boolean get() = sessionCanTakeBack()

    suspend fun shown(kind: PhoneIntent.Kind, channel: String, args: List<JsonElement>, restore: (() -> Unit)?, taps: Boolean): JsonElement {
        val id = ledger.add(kind, wall())
        restore?.let { restorers[id] = it }
        refold()
        try {
            val value = accepted(invoke(channel, args))
            ledger.accept(id)
            restorers.remove(id)
            if (taps) tap()
            refold()
            return value
        } catch (error: Throwable) {
            when (error) {
                // A caller that stopped waiting never learns the outcome, which stays the computer's to report.
                is PhoneError.Unconfirmed, is kotlinx.coroutines.CancellationException -> ledger.lose(id, welcomes)
                else -> {
                    // Out of reach, the notice says what the message box's line says, that nothing goes later, as the
                    // iPhone's `settle` does: `Unavailable`'s own words are the join screen's, which ask to check the network.
                    val words = (if (error is PhoneError.Unavailable) changeRefusal else null)
                        ?: error.message ?: PhoneMessages.`phoneSessionRequestRefused`(`computer` = computerName())
                    // A sighting the computer did not take only leaves the card new, as on the iPhone; nobody asked for it.
                    ledger.drop(id)?.takeIf { it.kind !is PhoneIntent.Kind.Seen }
                        ?.let { notify(PhoneChangeNotice(words, it.place)) }
                    restorers.remove(id)?.invoke()
                }
            }
            refold()
            throw error
        }
    }

    /**
     * The answer to a change the computer took. A refusal can arrive inside an answer that does not throw, a card
     * choice's as `{ refusal }` and any other change's as `{ ok: false, text }`; this throws it with the computer's words.
     */
    private fun accepted(answer: JsonElement): JsonElement {
        answer["refusal"].text?.let { throw PhoneError.Refused(it) }
        if (answer["ok"].bool == false) PhoneAnswer.read(answer).accepted(computerName())
        return answer
    }

    /**
     * Takes back the newest message: the strip reads it Reverted at the tap, and settles on the last turn read again
     * once the computer accepts. A refusal takes the mark back with the phone's words for it, or the computer's.
     */
    suspend fun takeBack(ask: String) {
        if (!canTakeBack) return
        val id = ledger.add(PhoneIntent.Kind.TakeBack(ask), wall())
        refold()
        val refusal = try {
            val result = PhoneTakeBackResult.read(invoke(PhoneRequest.`takeBack`.raw, listOf(PhoneJson.obj("askId" to JsonPrimitive(ask)))))
            if (result.holds) null else PhoneMessages.`refuseNoMessageToRevert`()
        } catch (error: CancellationException) {
            ledger.lose(id, welcomes); refold(); throw error
        } catch (error: PhoneError.Unconfirmed) {
            // The outcome stays the computer's to report: the snapshot after reconnecting settles the mark.
            ledger.lose(id, welcomes); refold(); return
        } catch (error: Exception) {
            error.message ?: PhoneMessages.`phoneSessionRequestRefused`(`computer` = computerName())
        }
        if (refusal != null) {
            ledger.drop(id)?.let { notify(PhoneChangeNotice(refusal, it.place)) }
        } else {
            ledger.accept(id)
            // No push follows a take back, so the phone reads the last turn that holds the mark itself.
            readTurn()
        }
        refold()
    }

    /**
     * A message that replaces the newest one (`replaces` on `inf:converse`): the computer takes that one back as it keeps
     * this one, so the strip shows both at the tap, and a refusal takes both back.
     */
    suspend fun replace(ask: String, send: PhoneIntent.Kind, args: List<JsonElement>, restore: (() -> Unit)?): JsonElement {
        val mark = ledger.add(PhoneIntent.Kind.TakeBack(ask), wall())
        refold()
        try {
            val value = shown(send, PhoneRequest.`converse`.raw, args, restore, taps = false)
            ledger.accept(mark)
            refold()
            return value
        } catch (error: Throwable) {
            if (ledger.intent(mark)?.state == PhoneIntent.State.Sent) {
                if (error is PhoneError.Unconfirmed || error is CancellationException) ledger.lose(mark, welcomes) else ledger.drop(mark)
                refold()
            }
            throw error
        }
    }
}
