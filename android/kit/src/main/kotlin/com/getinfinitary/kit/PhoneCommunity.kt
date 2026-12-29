package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** What Community reads and adds through: the session, or a test's stand-in for it. */
interface CommunityHome {
    suspend fun ask(channel: PhoneRequest, args: List<JsonElement>, waits: Boolean): JsonElement
    /** Whether a change may go now: in reach, and the computer lets this phone change things. */
    val canChange: Boolean
    val name: String
    val reach: PhoneCommunity.Reach
}

val PhoneSession.communityHome: CommunityHome
    get() = object : CommunityHome {
        override suspend fun ask(channel: PhoneRequest, args: List<JsonElement>, waits: Boolean) =
            this@communityHome.ask(channel, args, waits)
        override val canChange get() = this@communityHome.canChange
        override val name get() = mac.value.name
        override val reach get() = when {
            isSample -> PhoneCommunity.Reach.Sample
            // A computer out of reach has not said whether it has a list.
            contact != PhoneReach.InReach -> PhoneCommunity.Reach.Away
            homeSharesLists -> PhoneCommunity.Reach.Ready
            else -> PhoneCommunity.Reach.Older
        }
    }

/**
 * Settings → Community on the phone, the iPhone kit's `PhoneCommunity` (docs/android/community.md): what people share,
 * read from the computer, and the project's own pages, which need no computer. The computer's own script answers the page
 * as it answers the others. Unlike them, this page builds out of reach and with no answer at all, so its links always
 * show, and it asks for the list only once it is opened, since the ask may reach the public list on GitHub. Every member
 * is used on one thread, as the session's are.
 */
class PhoneCommunity(
    private val home: CommunityHome,
    private val script: PhoneSettingsScript?,
    private val now: () -> Long = System::currentTimeMillis,
) {
    enum class Reach(val word: String) { Ready("ready"), Away("away"), Older("older"), Sample("sample") }

    private val _page = MutableStateFlow<PhoneCommunityPage?>(null)
    val page: StateFlow<PhoneCommunityPage?> = _page.asStateFlow()
    private val _adding = MutableStateFlow<Set<String>>(emptySet())
    /** The items whose Add waits for the computer's answer. */
    val adding: StateFlow<Set<String>> = _adding.asStateFlow()

    /** The words in the find field. */
    var words = ""; private set
    private var view: JsonElement = JsonNull
    private var starred = false
    private var asking = false
    private var failed = false
    private val shown = mutableMapOf<String, JsonElement>()
    private val refused = mutableMapOf<String, JsonElement>()
    /** The newest ask's and the newest build's numbers: only theirs is drawn, whatever order they finish in. */
    private var newest = 0
    private var built = 0

    val canAdd: Boolean get() = home.canChange && home.reach == Reach.Ready

    suspend fun build() {
        val script = script ?: return
        val mine = ++built
        val input = PhoneJson.obj(
            "view" to view, "reach" to JsonPrimitive(home.reach.word), "asking" to JsonPrimitive(asking), "failed" to JsonPrimitive(failed),
            "starred" to JsonPrimitive(starred), "words" to JsonPrimitive(words), "shown" to JsonObject(shown.toMap()),
            "refused" to JsonObject(refused.toMap()), "home" to JsonPrimitive(home.name), "now" to JsonPrimitive(now()),
        )
        val next = try {
            PhoneJson.format.decodeFromString(PhoneCommunityPage.serializer(), script.page("community", PhoneJson.write(input)))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            return
        }
        if (mine == built) _page.value = next
    }

    /** `fresh` asks the public list again rather than the copy the computer keeps. */
    suspend fun read(fresh: Boolean) {
        if (home.reach != Reach.Ready) { build(); return }
        val mine = ++newest
        asking = true
        try {
            coroutineScope {
                val star = async { runCatching { home.ask(PhoneRequest.`star`, emptyList(), true) }.getOrNull() }
                build()
                try {
                    val answer = home.ask(PhoneRequest.`listings`, listOf(JsonPrimitive(fresh)), true)
                    if (mine == newest) { view = answer; failed = false }
                } catch (_: PhoneError.Unavailable) {
                } catch (_: CancellationException) {
                    // A page this phone left ends here; an ask the connection dropped reads as out of reach.
                    currentCoroutineContext().ensureActive()
                } catch (_: Exception) {
                    if (mine == newest) failed = true
                }
                if (mine == newest) { asking = false; build() }
                // The star's line changes in place once it is known; the list never waits for it.
                val answer = star.await()
                if (answer != null && mine == newest) { starred = answer["starred"] == JsonPrimitive(true); build() }
            }
        } finally {
            if (mine == newest) asking = false
        }
    }

    suspend fun find(words: String) {
        if (words == this.words) return
        this.words = words
        build()
    }

    suspend fun showMore(section: PhoneCommunityPage.Section) {
        val more = section.more ?: return
        shown[section.id] = JsonPrimitive(more.shown)
        build()
    }

    /**
     * Asks the computer to put up the item's consent card, and answers with that card. Nothing is added here: the card's
     * own choice adds it.
     */
    suspend fun add(id: String): String? {
        if (!canAdd || id in _adding.value) return null
        _adding.update { it + id }
        try {
            refused.remove(id)
            var raised: String? = null
            try {
                // The computer fetches the item's files before it answers, which can outlast the wait that ends a connection.
                val answer = home.ask(PhoneRequest.`listingAdd`, listOf(JsonPrimitive(id)), false)
                when (answer["state"].text) {
                    "asking" -> raised = answer["cardId"].text
                    "refused" -> refused[id] = answer["why"] ?: JsonNull
                }
            } catch (_: PhoneError.Unavailable) {
            } catch (_: PhoneError.Unconfirmed) {
                // The connection went first: the card shows on Home if the computer raised it.
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                refused[id] = JsonPrimitive("unfetched")
            }
            if (raised == null) read(fresh = false)
            return raised
        } finally {
            _adding.update { it - id }
        }
    }
}
