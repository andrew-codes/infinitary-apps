package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * How the computer's own crew animation groups the crew (`crew-grouping`, docs/android.md, "Grouping the crew") for
 * [PhoneSession], which builds one and is its only caller. A phone that has not chosen its own starts from the first
 * grouping it hears, once (`PhoneCrewGrouping.seed`); this phone's choice is never sent to the computer. Used on the
 * session's one thread.
 */
internal class PhoneSessionCrewGrouping(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val read: suspend (String) -> JsonElement,
) {
    private val _grouping = MutableStateFlow<String?>(null)
    val grouping: StateFlow<String?> = _grouping.asStateFlow()
    private val _homeGroups = MutableStateFlow(false)
    val homeGroups: StateFlow<Boolean> = _homeGroups.asStateFlow()

    /** Whether the welcomed computer answers its grouping; one that does not leaves none heard. */
    fun welcomed(answers: Boolean) {
        _homeGroups.value = answers
        if (!answers) _grouping.value = null
    }

    /** Reads the grouping at each reach; a look push carries each later change. */
    fun reached() {
        if (!_homeGroups.value || sessionContact() != PhoneReach.InReach) return
        scope.launch {
            val value = runCatching { read(PhoneRequest.`crewGrouping`.raw) }.getOrNull() ?: return@launch
            if (_homeGroups.value) value["grouping"].text?.let { _grouping.value = it }
        }
    }

    /** A look push's grouping; a look that names none groups by computer. */
    fun heard(look: String?) {
        _grouping.value = look ?: "computer"
    }
}
