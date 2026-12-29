package com.getinfinitary.kit

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonElement

/**
 * The computer's panels and the card bodies that read live, for [PhoneSession], which builds one and is its only caller:
 * what each welcome grants them, the pushes they hear and the asks a panel's page makes. Used on the session's one thread.
 */
internal class PhoneSessionPanels(
    private val change: suspend (String, List<JsonElement>) -> JsonElement,
    /** A read that waits for In reach and asks again after a reconnect. */
    private val read: suspend (String, List<JsonElement>) -> JsonElement,
) {
    private val _serves = MutableStateFlow(false)

    /**
     * The computer serves its panels to a phone (`panels-on-the-phone`), said in its welcome or folded into major 16; an
     * older computer shows no panel here (docs/android.md, "Panels").
     */
    val serves: StateFlow<Boolean> = _serves.asStateFlow()

    /** The computer also serves the app's own panels it shows (`app-panels-on-the-phone`); an older one answers only the captain's. */
    var servesAppPanels = false
        private set

    /**
     * The panels' cards on Home, held on this phone only and never told to the computer. They live with the session, not
     * the window, so a window made again for a new appearance or a turn keeps them, as the iPhone's single window does.
     */
    val cards = PhonePanelCards()

    /**
     * A panel's page is handed its granted settings: the computer takes a panel's change from a view
     * (`panel-settings-from-a-view`) and its welcome gave this phone changes. Set at each welcome only, so a drop keeps the
     * grant, and a press meanwhile fails as any change does out of reach.
     */
    var changesOn = false
        private set

    /**
     * The computer keeps the captain's first tap in a panel's page (`panel-pressed-once`) and serves it on the panel's
     * entry, so a panel's page sends it (docs/live-prototype-security.md, "Sound"); an older computer keeps none.
     */
    var keepsPresses = false
        private set

    /** Hears [changesOn] change, so each panel's page is mounted again with its grant or without it. */
    var onGrant: (() -> Unit)? = null

    /**
     * The pushes a panel's page hears (`PhonePanelRequest.pushes`), in order: each live one alone, and a welcome's replayed
     * ones together once the replay is read.
     */
    var onPush: ((List<PhonePanelPush>) -> Unit)? = null

    /** A welcome reloaded what the phone held: every panel read runs again once the phone is back in reach. */
    var onResync: (() -> Unit)? = null

    /** The card bodies that read live ([hearReads]), each with the push and reload it hears. */
    private val readPages = mutableMapOf<Any, Pair<(PhonePanelPush) -> Unit, () -> Unit>>()

    /**
     * A card's body that reads live hears each push a panel's page hears, as it arrives, a replayed one included, and each
     * reload once the phone is back in reach, until [stopHearingReads] with the returned handle.
     */
    fun hearReads(push: (PhonePanelPush) -> Unit, resync: () -> Unit): Any = Any().also { readPages[it] = push to resync }

    fun stopHearingReads(handle: Any) { readPages.remove(handle) }

    /**
     * A welcome reloaded what the phone held, and the pages hear it once the phone is back in reach: a page's store
     * catch-up lists its slice over `inf:plugins:db`, which is sent once and refused until then.
     */
    private var resyncOnReach = false

    fun welcomed(changes: Set<String>, folded: Boolean, reload: Boolean, full: Boolean) {
        _serves.value = folded || PhonePanelRequest.change in changes
        servesAppPanels = _serves.value && PhonePanelRequest.appPanelsChange in changes
        val grants = _serves.value && PhonePanelRequest.settingsChange in changes && full
        if (grants != changesOn) { changesOn = grants; onGrant?.invoke() }
        keepsPresses = _serves.value && PhonePanelRequest.pressedChange in changes
        if (reload) resyncOnReach = true
    }

    /** One push of the computer's; `held` takes it while a replay is being read. */
    fun pushed(channel: String?, payload: JsonElement?, held: MutableList<PhonePanelPush>?) {
        if ((onPush != null || readPages.isNotEmpty()) && _serves.value && channel != null &&
            channel in PhonePanelRequest.pushes && payload != null
        ) {
            val push = PhonePanelPush(channel, payload)
            // Each panel's reads then run once for the whole replay rather than once a push.
            if (held != null) held += push else onPush?.invoke(listOf(push))
            if (channel in PhonePanelRequest.pagePushes) for ((page, _) in readPages.values.toList()) page(push)
        }
    }

    /** The computer came in reach, so a reload still owed reaches the pages. */
    fun reached() {
        if (!resyncOnReach) return
        resyncOnReach = false
        onResync?.invoke()
        for ((_, resync) in readPages.values.toList()) resync()
    }

    /**
     * One of the asks a panel's page makes, on a channel the generated list allows. A read waits for the computer to be in
     * reach and asks again after a reconnect, so a panel out of reach keeps what it last drew; a change is sent once and never repeated.
     */
    suspend fun ask(channel: PhonePanelRequest, args: List<JsonElement>): JsonElement {
        if (!_serves.value) throw PhoneError.Unavailable
        if (channel.changes) return change(channel.raw, args)
        return read(channel.raw, args)
    }
}
