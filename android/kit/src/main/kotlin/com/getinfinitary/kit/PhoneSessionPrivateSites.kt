package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * The captain's Private sites list (`inf:browser:private-sites`) for [PhoneSession], which builds one and is its only
 * caller: read at each reach and kept by its push, so a card's body and its thread open plain http to a name it covers
 * (`PhoneLinkedWords.opens`). Used on the session's one thread.
 */
internal class PhoneSessionPrivateSites(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val read: suspend (String) -> JsonElement,
) {
    private val _sites = MutableStateFlow<List<String>>(emptyList())
    /** Empty before it is heard and against a computer that does not answer it, so plain http opens only to loopback names. */
    val sites: StateFlow<List<String>> = _sites.asStateFlow()

    /** Whether this welcome's list was read; a replay brings its missed pushes, so only a reload reads it again. */
    private var sitesRead = false

    fun reloaded() {
        sitesRead = false
    }

    /** Reads the list once a reload reaches the computer; its push carries each later change. */
    fun reached() {
        if (sitesRead || sessionContact() != PhoneReach.InReach) return
        sitesRead = true
        scope.launch {
            // A computer that does not answer the read keeps no list, so a list heard from another computer goes.
            heard(runCatching { read(PhoneRequest.`privateSites`.raw) }.getOrNull())
        }
    }

    fun heard(value: JsonElement?) {
        _sites.value = value["sites"].list.mapNotNull { it.text }
    }
}
