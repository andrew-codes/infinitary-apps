package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonElement

/** The session's Your asks (docs/ios.md, "Your asks"): whether the computer has the read, its last answer, and when to read again. */
class PhoneSessionAsks internal constructor(
    private val following: suspend (suspend () -> Unit) -> Unit,
    private val read: suspend () -> JsonElement,
    /** Moves with each contact and each board. */
    private val place: () -> List<Int>,
    private val computer: () -> String,
) {
    private val _offered = MutableStateFlow(false)
    /** Whether the computer has the read, which gives the Tasks tab its switch. */
    val offered: StateFlow<Boolean> = _offered.asStateFlow()
    private val _answer = MutableStateFlow<PhoneTaskAsks?>(null)
    /** The last answer, kept while Your asks is away so it draws at once on return. */
    val answer: StateFlow<PhoneTaskAsks?> = _answer.asStateFlow()
    /** Moves when the computer says the answer changed with no board push saying so. */
    private var moved = 0

    internal fun welcomed(changes: Collection<String>) { _offered.value = PhoneContract.taskAsksRead in changes }

    internal fun heard(event: String?) { if (event == "task_asks") moved += 1 }

    internal fun clear() { _answer.value = null }

    /**
     * Reads the answer while its caller shows it: at each reach, then at most every two seconds while the board or the
     * computer's own word says it moved, which is as often as the computer builds a new answer.
     */
    suspend fun follow() {
        var answered: List<Int>? = null
        following {
            val current = place() + moved
            if (!_offered.value || current == answered) return@following
            val next = try {
                PhoneTaskAsks.read(read(), computer())
            } catch (error: CancellationException) { throw error } catch (_: Exception) { return@following }
            answered = current
            if (_answer.value?.seq != next.seq) _answer.value = next
        }
    }

    internal companion object { const val POLL_MS = 2_000L }
}
