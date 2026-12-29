package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * A report of a model's words, for [PhoneSession], which builds one and is its only caller (docs/android.md, "Reporting a
 * model's words"). Used on the session's one thread.
 */
internal class PhoneSessionReports(
    private val isSample: Boolean,
    private val sessionContact: () -> PhoneReach,
    private val homeTakesReports: () -> Boolean,
    private val sessionAccess: () -> String,
    private val ask: suspend (PhoneRequest, List<JsonElement>) -> JsonElement,
) {
    private val contact: PhoneReach get() = sessionContact()
    private val access: String get() = sessionAccess()

    /**
     * Why a Report sheet's Send waits now, or null when it can go: the computer is out of reach, or takes no report or lets
     * this phone only read. The sample answers on the phone, so it waits on nothing.
     */
    val waits: PhoneOutputReport.Line?
        get() = when {
            isSample -> null
            contact != PhoneReach.InReach -> PhoneOutputReport.Line.OutOfReach
            !homeTakesReports() || access != "full" -> PhoneOutputReport.Line.Update
            else -> null
        }

    /**
     * What the computer would send of a report besides the reason and this phone's kind. The sample's comes from the
     * phone, since it has no model. A preview it cannot ask, or one that fails, is null, and the sheet names the model
     * as not known while Send still tries.
     */
    suspend fun preview(target: PhoneOutputReport.Target): PhoneOutputReport.Preview? {
        if (isSample) return PhoneOutputReport.Preview(target.writer, PhoneOutputReport.Model.Unknown, "yes")
        if (waits != null) return null
        return try {
            PhoneOutputReport.Preview.read(ask(PhoneRequest.`reportPreview`, listOf(target.json)))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Sends a report once, which the computer never queues: the line it says. The sample sends nothing. A refusal, or an
     * answer lost on the way, reads as failed, and the person may send it again.
     */
    suspend fun send(target: PhoneOutputReport.Target, reason: PhoneOutputReport.Reason, device: PhoneDiagnosticDevice): PhoneOutputReport.Line {
        if (isSample) return PhoneOutputReport.Line.Sample
        waits?.let { return it }
        val request = PhoneJson.obj("target" to target.json, "reason" to JsonPrimitive(reason.raw), "device" to JsonPrimitive(device.raw))
        return try {
            PhoneOutputReport.outcome(ask(PhoneRequest.`report`, listOf(request)))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            PhoneOutputReport.Line.Failed
        }
    }
}
