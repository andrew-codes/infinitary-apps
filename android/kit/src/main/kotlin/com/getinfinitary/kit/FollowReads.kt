package com.getinfinitary.kit

import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** Session-confined. Only the first pass of the readers already open at a welcome shares completed answers. */
internal class FollowReads(private val scope: CoroutineScope) {
    private class Round(val owner: FollowReads, var remaining: Int) : AbstractCoroutineContextElement(Key) {
        companion object Key : CoroutineContext.Key<Round>
        val answers = mutableMapOf<Pair<String, List<JsonElement>>, Deferred<Result<JsonElement>>>()
        fun finished() {
            if (--remaining == 0) {
                answers.values.forEach { it.cancel() }
                answers.clear()
            }
        }
    }

    private class Reader(val caller: CoroutineScope, val pollMs: Long?, val read: suspend () -> Unit) {
        var job: Job? = null
        fun start(round: Round? = null) {
            job?.cancel()
            job = caller.launch(start = CoroutineStart.UNDISPATCHED) {
                if (round == null) read() else try {
                    withContext(round) { read() }
                } finally { round.finished() }
                while (pollMs != null && isActive) {
                    delay(pollMs)
                    read()
                }
            }
        }
    }

    private var connected = false
    private val readers = mutableSetOf<Reader>()

    suspend fun follow(pollMs: Long?, read: suspend () -> Unit): Unit = coroutineScope {
        val reader = Reader(this, pollMs, read)
        readers += reader
        try {
            if (connected) reader.start()
            awaitCancellation()
        } finally {
            readers -= reader
            reader.job?.cancel()
        }
    }

    fun welcome() {
        connected = true
        val round = Round(this, readers.size)
        readers.toList().forEach { it.start(round) }
    }

    fun lost() {
        connected = false
        readers.toList().forEach { it.job?.cancel() }
    }

    suspend fun ask(channel: String, args: List<JsonElement>, send: suspend () -> JsonElement): JsonElement {
        val context = currentCoroutineContext()
        context.ensureActive()
        val round = context[Round]?.takeIf { it.owner === this && it.remaining > 0 } ?: return send()
        val answer = round.answers.getOrPut(channel to args) {
            scope.async(start = CoroutineStart.LAZY) { runCatching { send() } }
        }
        return answer.await().getOrThrow()
    }
}
