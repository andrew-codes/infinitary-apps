package com.getinfinitary.app

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.inputmethod.InputMethodManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePanel
import com.getinfinitary.kit.PhonePanelCardEntry
import com.getinfinitary.kit.PhonePanelFailure
import com.getinfinitary.kit.PhonePanelFile
import com.getinfinitary.kit.PhonePanelFiles
import com.getinfinitary.kit.PhonePanelGate
import com.getinfinitary.kit.PhonePanelHandover
import com.getinfinitary.kit.PhonePanelHold
import com.getinfinitary.kit.PhonePanelLibrary
import com.getinfinitary.kit.PhonePanelPush
import com.getinfinitary.kit.PhonePanelRequest
import com.getinfinitary.kit.PhonePanelSaid
import com.getinfinitary.kit.PhonePanelStops
import com.getinfinitary.kit.PhonePanelSummary
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.kit.get
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayInputStream
import java.security.SecureRandom

/**
 * One of the captain's panels, drawn on the phone (docs/android.md, "Panels"), the iPhone's `PanelWebHost`. A System
 * WebView holds a trusted parent page (`PanelHost.generated.js`, built from ios/Infinitary/CardRuntime/panelHost.ts),
 * which frames the panel's own code in a sandboxed frame at its own host. Native code serves that frame only the panel's
 * own files and the library they were built for, each pinned in its import map, and passes the parent page's asks to the
 * computer only on the channels `PhonePanelGate` allows. The page reaches native code only through a web message listener
 * limited to the parent page's own origin and its main frame, never a JavaScript interface; neither realm reaches the
 * network or a file.
 *
 * Android serves the page's hosts at `https://<host>.appassets.androidplatform.net/` rather than the desktop's
 * `app-frame://<host>/`: a System WebView frame at a custom scheme runs no module script, since a module needs CORS,
 * which only http and https carry. The page is told the site (`site`) and maps the panel's own addresses there.
 */
class PanelPage(
    panel: PhonePanel,
    card: PhonePanelCardEntry? = null,
    private val session: PhoneSession,
    private var collapsed: Boolean,
    private var focusedProjectId: String?,
    /** The scope the page's reads and asks run on: the panels model's, on the main thread. */
    private val scope: CoroutineScope,
    /** The file `files.show` reads and the system viewer shows: its read stops and its copy goes with this page. */
    val files: PhoneCardFileOpening,
    private val appFiles: suspend (String, String) -> PhonePanelFiles,
    private val library: suspend (String) -> PhonePanelLibrary,
) {
    /** The name of the computer the page runs on, which a file still on its way names. */
    val computer: String get() = session.mac.value.name

    sealed class Stand {
        data object Loading : Stand()
        data object Drawn : Stand()
        /** Its files could not be used: the sentence after "This panel could not be opened." */
        data class CouldNotOpen(val failure: String) : Stand()
        /** Its page stopped again in view, so the panel offers Retry (`PhonePanelStops`). */
        data object Unresponsive : Stand()
    }

    var stand by mutableStateOf<Stand>(Stand.Loading)
        private set
    /** The height its content asks for, in dp; a fill panel takes the column's room instead. */
    var contentHeight by mutableIntStateOf(48)
        private set
    /** What a panel whose own code decides whether it shows (`rail.show`) last said, or null before it said; it hides until it says it shows. */
    var said by mutableStateOf<Boolean?>(null)
        private set
    /** Counts the panel's pages, so the column makes a new view for a remounted one. */
    var generation by mutableIntStateOf(0)
        private set
    var panel by mutableStateOf(panel)
        private set
    /** Set when this page draws one of the panel's cards on Home. */
    var card by mutableStateOf(card)
        private set

    /** The page's card actions (`cards.emit`, `cards.close`, `cards.open`, `card.keep`), answered by the panels model. */
    var onCards: ((JsonElement) -> JsonElement)? = null
    /** The page's pointing at a task, a card, the message or Settings, answered with whether it happened. */
    var onPoint: ((JsonElement) -> Boolean)? = null

    private val mount = SecureRandom().let { random -> (0 until 16).map { "0123456789abcdef"[random.nextInt(16)] }.joinToString("") }
    private var view: WebView? = null
    private val main = Handler(Looper.getMainLooper())
    private var assets: Assets? = null
    private var loading: Job? = null
    private var input: JsonObject? = null
    private var dark = false
    private var colorTheme: JsonElement = JsonNull
    private var textScale = 1.0
    private var shown = false
    /** Whether the app is resumed, which the page itself never hears. */
    private var active = false
    /** The presses of its header buttons that ask the panel, counted per button. */
    private val asks = mutableMapOf<String, Int>()
    /** What a stop of its page comes to: drawn afresh now or once it shows, or Retry. */
    private val stops = PhonePanelStops()
    /** The pushes its page has not heard while nobody saw it. */
    private val hold = PhonePanelHold()
    // One call however many there are, so the page's reads run once for them all.
    private val handover = PhonePanelHandover(scope) { list -> if (stand == Stand.Drawn) call("window.phonePanel.pushes($list)") }
    /** What its page last said it holds, and whether that may still show. */
    private val words = PhonePanelSaid()
    /** What its folded header shows now: nothing once the words are too old to count as current. */
    var summary by mutableStateOf<PhonePanelSummary?>(null)
        private set
    private var summaryEnds: Job? = null
    /** Its page ended out of sight: the column keeps its room without a view, since a closed WebView may not stay in it. */
    var waiting by mutableStateOf(false)
        private set
    /** The granted settings its page was mounted with; a change of grant mounts it again. Null before its first load. */
    private var granted: List<String>? = null
    /** The captain's tap went to the computer as the panel's press, once a page; a send that failed lets the next tap send it. */
    private var pressSent = false

    /** The panel's one view for this generation: made the first time it is asked for, then the same view. */
    fun makeView(context: Context, dark: Boolean, colorTheme: JsonElement, textScale: Double): WebView {
        view?.let { updateTheme(dark, colorTheme); return it }
        this.dark = dark
        this.colorTheme = colorTheme
        this.textScale = textScale
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { "This System WebView cannot host a panel" }
        val served = Assets(context, mount)
        assets = served
        val web = PressWebView(context, ownLayer = true)
        // A panel the captain has pressed in before may start sound on its page with no tap, as the desktop hands such a
        // panel's frame the window's press (docs/live-prototype-security.md, "Sound"). The rule is set only as the view is
        // made, as on the iPhone, whose WebKit reads it only then: a press counts from the panel's next page on.
        web.settings.mediaPlaybackRequiresUserGesture = !panel.playsUntapped(card != null)
        web.onLift = ::tapped
        web.webViewClient = Client(served)
        offerFocus(web)
        WebViewCompat.addWebMessageListener(web, BRIDGE, setOf(ORIGIN)) { source, message, _, isMainFrame, reply ->
            // The sandboxed frame never reaches native code, even if a WebView gave it the listener.
            if (isMainFrame && source === view) receive(message, reply)
        }
        view = web
        stops.made()
        waiting = false
        load()
        return web
    }

    /** Reads the panel's files and its library, then loads the parent page, which mounts it once loaded. */
    private fun load() {
        loading?.cancel()
        stand = Stand.Loading
        val panel = panel
        val card = card
        val granted = panel.grantedChanges(session.panelChangesOn)
        this.granted = granted
        loading = scope.launch {
            try {
                val version = panel.frameVersion ?: throw PhonePanelFailure.NotServed
                val files = if (panel.isApp) appFiles(panel.id, version) else {
                    val answer = try {
                        session.panelAsk(PhonePanelRequest.`pluginsFiles`, listOf(PhoneJson.obj(
                            "source" to JsonPrimitive(panel.filesSource), "id" to JsonPrimitive(panel.id), "version" to JsonPrimitive(version),
                        )))
                    } catch (error: CancellationException) { throw error } catch (_: Exception) { throw PhonePanelFailure.Unreadable }
                    PhonePanelFiles.read(answer)
                }
                val library = library(files.builtFor)
                assets?.serve(library.files, files.files)
                val fields = mutableMapOf<String, JsonElement>(
                    "mount" to JsonPrimitive(mount),
                    "language" to JsonPrimitive(view?.context?.getString(R.string.catalog_language) ?: return@launch),
                    "site" to JsonPrimitive(SITE),
                    "panel" to PhoneJson.obj(
                        "id" to JsonPrimitive(panel.id), "source" to JsonPrimitive(panel.filesSource), "title" to JsonPrimitive(panel.shownTitle),
                        "size" to JsonPrimitive(panel.size), "reads" to JsonArray(panel.reads.map(::JsonPrimitive)),
                        "sql" to JsonArray(panel.sql.map(::JsonPrimitive)), "moves" to JsonPrimitive(panel.moves),
                        "server" to JsonPrimitive(panel.server != null), "decides" to JsonPrimitive(panel.ownPresence),
                        "settings" to JsonArray(granted.map(::JsonPrimitive)),
                    ),
                    "lib" to JsonObject(library.files.mapValues { JsonPrimitive(it.value.integrity) }),
                    "files" to JsonObject(files.files.mapValues { JsonPrimitive(it.value.integrity) }),
                    "cardViews" to JsonArray(panel.cardViews.map(::JsonPrimitive)),
                )
                // The WebView can keep a part of the panel as TalkBack first read it, still empty, and then miss what is
                // drawn in it, so the panel's accessibility tree is rebuilt as it fills
                // (docs/android/words-drawn-after-an-empty-read.md).
                fields["rebuildsAccessibility"] = JsonPrimitive(true)
                card?.let { fields["card"] = cardInput(it) }
                input = JsonObject(fields)
                view?.loadDataWithBaseURL("$ORIGIN/panel/", PAGE, "text/html", "utf-8", null)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                stand = Stand.CouldNotOpen((error as? PhonePanelFailure ?: PhonePanelFailure.Unreadable).sentence)
            }
        }
    }

    private fun cardInput(card: PhonePanelCardEntry) = PhoneJson.obj(
        "id" to JsonPrimitive(card.id), "view" to JsonPrimitive(card.view), "title" to JsonPrimitive(card.title),
        "height" to JsonPrimitive(card.height), "data" to card.data, "kept" to card.kept, "revision" to JsonPrimitive(card.revision),
    )

    /** The panel's own Try again after its page stopped: a fresh page, from the files read again. */
    fun retry() {
        stops.retry()
        remount()
    }

    private fun remount() {
        close()
        waiting = false
        generation += 1
    }

    private fun follow(next: PhonePanelStops.Next) {
        when (next) {
            PhonePanelStops.Next.Redraw -> remount()
            PhonePanelStops.Next.Wait -> { close(); waiting = true }
            PhonePanelStops.Next.OfferRetry -> stand = Stand.Unresponsive
        }
    }

    /** Where the panel stands to the person now: a page that ended out of sight draws afresh once it shows. */
    private fun look() {
        val sight = when {
            !active -> PhonePanelStops.Sight.Hidden
            card == null && panel.ownPresence && said != true -> PhonePanelStops.Sight.Deciding
            !shown -> PhonePanelStops.Sight.Hidden
            collapsed -> PhonePanelStops.Sight.Header
            else -> PhonePanelStops.Sight.InView
        }
        // Before any later push, so the page hears them in order.
        if (stops.see(sight)) remount() else { catchUp(); confirm() }
    }

    /** The panel changed on the computer (a new version, a stop): a new version draws from its own files. */
    fun update(next: PhonePanel) {
        val reload = next.frameVersion != panel.frameVersion ||
            (granted?.let { it != next.grantedChanges(session.panelChangesOn) } ?: false)
        panel = next
        if (reload) remount()
        look()
    }

    /** The computer's welcome gave or took away a panel's setting changes: a page whose grant that changes mounts again. */
    fun regrant() {
        val now = granted ?: return
        if (now != panel.grantedChanges(session.panelChangesOn)) remount()
    }

    fun close() {
        loading?.cancel(); loading = null
        assets?.cancel(); assets = null
        view?.let { web ->
            WebViewCompat.removeWebMessageListener(web, BRIDGE)
            web.stopLoading()
            web.destroy()
        }
        view = null
        // What a self-deciding panel said stays through a remount, as the desktop keeps it until the panel leaves.
        input = null
        stand = Stand.Loading
        hold.clear()
        handover.clear()
        words.clear(); showSummary()
    }

    /** The page and its file go: the panel left the column, or its card left Home. */
    fun release() {
        close()
        files.close()
    }

    fun updateTheme(dark: Boolean, colorTheme: JsonElement) {
        if (dark == this.dark && colorTheme == this.colorTheme) return
        this.dark = dark
        this.colorTheme = colorTheme
        if (stand != Stand.Drawn) return
        call("window.phonePanel?.theme(${PhoneJson.write(JsonPrimitive(if (dark) "dark" else "light"))}, ${PhoneJson.write(colorTheme)})")
    }

    /** The finger on the panel moved with the column's scroller: the page leaves that press alone. */
    fun pressMoved() {
        if (stand == Stand.Drawn) call("window.phonePanel?.pressMoved()")
    }

    /**
     * The captain tapped the panel's page: the panel's first tap goes to the computer, which keeps it as the panel's press
     * (`inf:plugins:pressed`) and serves it on the panel's entry, so its later pages are drawn with sound.
     */
    private fun tapped() {
        if (stand != Stand.Drawn || pressSent || !panel.sendsPress(card != null, session.keepsPanelPresses)) return
        pressSent = true
        val id = panel.id
        scope.launch {
            try { session.panelAsk(PhonePanelRequest.`pluginsPressed`, listOf(JsonPrimitive(id))) } catch (error: CancellationException) {
                pressSent = false
                throw error
            } catch (error: Exception) {
                pressSent = false
            }
        }
    }

    /** The device's font scale: a page not yet mounted takes it with its mount, and a shown one redraws at it in place. */
    fun updateTextScale(scale: Double) {
        if (scale == textScale) return
        textScale = scale
        call("window.phonePanel?.textScale(${PhoneJson.write(JsonPrimitive(scale))})")
    }

    /** Folded, or on a tab that is not showing: its page keeps running and is never stopped for missed pings. */
    fun setState(collapsed: Boolean, shown: Boolean, active: Boolean) {
        if (collapsed == this.collapsed && shown == this.shown && active == this.active) return
        this.collapsed = collapsed; this.shown = shown; this.active = active
        view?.let(::offerFocus)
        look()
        // Told on the app's return too: the page's answer says its render process is still running.
        tellState()
    }

    /** A header button that asks the panel was pressed: its page hears the press as one more on that button. */
    fun ask(button: String) {
        asks[button] = (asks[button] ?: 0) + 1
        tellState()
    }

    /** The card this page draws was put up again or kept its place: its page hears the new data, revision and place. */
    fun revise(next: PhonePanelCardEntry) {
        val now = card ?: return
        if (now == next) return
        card = next
        if (stand == Stand.Drawn) call("window.phonePanel.card(${PhoneJson.write(next.state)})")
    }

    fun setFocus(focus: String?) {
        if (focus == focusedProjectId) return
        focusedProjectId = focus
        tellState()
    }

    private fun tellState() {
        if (stand != Stand.Drawn) return
        val state = PhoneJson.obj(
            "collapsed" to JsonPrimitive(collapsed), "shown" to JsonPrimitive(shown),
            "asks" to JsonObject(asks.mapValues { JsonPrimitive(it.value) }),
            "focusedProjectId" to (focusedProjectId?.let(::JsonPrimitive) ?: JsonNull),
        )
        val told = view ?: return
        told.evaluateJavascript("window.phonePanel.state(${PhoneJson.write(state)});true") { answer ->
            if (answer == "true" && told === view) stops.answered()
        }
    }

    private val hearsNow: Boolean get() = PhonePanelHold.hears(stops.sight, said != null)

    /** One of the panels' turns ([PhonePanelHold.TURN_MS]): a page in view takes any reread that waited for reach. */
    fun take(turn: Int) {
        if (hearsNow || PhonePanelHold.handsOver(turn, keepsItselfOff = panel.ownPresence && said == false, stops.sight)) catchUp()
        confirm()
    }

    private val takesTurns: Boolean get() = card == null && PhonePanelHold.takesTurns(stops.sight, panel.actsOutOfSight)

    /** Hands the page what it missed. */
    private fun catchUp() {
        if (stand != Stand.Drawn) return
        when (val due = hold.take(hearsNow, takesTurns, inReach = session.inReach)) {
            PhonePanelHold.Due.Nothing -> Unit
            is PhonePanelHold.Due.Pushes -> { words.handed(); handover.pushes(due.list) }
            PhonePanelHold.Due.Reread -> { words.handed(); handover.then { call("window.phonePanel?.resync()") } }
        }
    }

    /** Holds what the page said as current, or asks it to say when all it was handed is drawn ([PhonePanelSaid]). */
    private fun confirm() {
        if (card != null || stand != Stand.Drawn) return
        words.confirm(stops.sight, session.readsCurrent, session.heardAwake)?.let { mark ->
            // Behind the pushes still being written, or the page would answer before it hears them.
            handover.then { call("window.phonePanel?.settle($mark)") }
        }
        showSummary()
    }

    private fun showSummary() {
        val now = session.awake()
        summary = words.shown(now)
        summaryEnds?.cancel()
        val until = words.until
        summaryEnds = if (summary == null || until == null) null else scope.launch { delay(until - now); showSummary() }
    }

    /**
     * The computer's pushes, one live or a replay's in order: the ones its panel hears reach the page now, or its hold
     * notes them.
     */
    fun hear(pushes: List<PhonePanelPush>) {
        if (stand != Stand.Drawn) return
        val own = pushes.filter(panel::hears)
        if (own.isEmpty()) return
        if (hearsNow) { words.handed(); handover.pushes(own) } else hold.miss(own, keep = takesTurns)
    }

    /** The phone reloaded what it held: every read the page made runs again, once it shows. */
    fun resync() {
        if (stand != Stand.Drawn) return
        hold.missReload()
        if (hearsNow) catchUp()
    }

    /**
     * What the phone holds became the computer's now again, as after it was out of reach: a folded header takes what its
     * page missed at once, since its words may have run out meanwhile.
     */
    fun current() {
        if (stops.sight != PhonePanelStops.Sight.Header) return
        catchUp(); confirm()
    }

    /**
     * A folded panel's view stays in the column out of view: it lets go of focus and the keyboard, and Tab passes it by.
     */
    private fun offerFocus(web: WebView) {
        if (collapsed && web.hasFocus()) {
            web.context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(web.windowToken, 0)
        }
        web.isFocusable = !collapsed
        web.isFocusableInTouchMode = !collapsed
    }

    private fun call(script: String) { view?.evaluateJavascript(script, null) }

    /** The parent page finished loading: it mounts the panel, and says whether the mount drew. */
    private fun mount() {
        val fields = input?.toMutableMap() ?: return
        fields["theme"] = JsonPrimitive(if (dark) "dark" else "light")
        fields["colorTheme"] = colorTheme
        fields["collapsed"] = JsonPrimitive(collapsed)
        fields["textScale"] = JsonPrimitive(textScale)
        fields["focusedProjectId"] = focusedProjectId?.let(::JsonPrimitive) ?: JsonNull
        // A promise's outcome comes back as a message: evaluateJavascript answers only the expression's own value.
        call(
            "window.phonePanel.mount(${PhoneJson.write(JsonObject(fields))}).then(" +
                "function(){window.webkit.messageHandlers.panelHost.postMessage({type:'mounted'})}," +
                "function(){window.webkit.messageHandlers.panelHost.postMessage({type:'mount-failed'})})",
        )
    }

    private fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val asked = runCatching { PhoneJson.parse(message.data ?: return) }.getOrNull() ?: return
        val id = asked["id"].numeric ?: return
        val payload = asked["message"]
        val web = view
        fun answer(value: JsonElement?, error: String? = null) {
            // A page closed or remounted meanwhile hears nothing.
            if (view !== web || web == null) return
            val fields = mutableMapOf<String, JsonElement>("id" to JsonPrimitive(id), "ok" to JsonPrimitive(error == null))
            if (error == null) fields["value"] = value ?: JsonPrimitive(true) else fields["error"] = JsonPrimitive(error)
            reply.postMessage(PhoneJson.write(JsonObject(fields)))
        }
        when (payload["type"].text) {
            "loaded" -> answer(null)
            "mounted" -> {
                stand = Stand.Drawn
                tellState()
                confirm()
                answer(null)
            }
            "mount-failed" -> { stand = Stand.CouldNotOpen(PhonePanelFailure.Unreadable.sentence); answer(null) }
            "hash" -> {
                val scripts = payload["scripts"].list.mapNotNull { it.text }
                if (scripts.sumOf { it.toByteArray(Charsets.UTF_8).size } > 262_144) return answer(null, PhoneMessages.`phonePanelWebTooLarge`())
                answer(JsonArray(scripts.map { JsonPrimitive(PhonePanelFile.pin(it.toByteArray(Charsets.UTF_8))) }))
            }
            "document" -> {
                val body = payload["body"].text
                val csp = payload["csp"].text
                if (body == null || csp == null || body.toByteArray(Charsets.UTF_8).size > 1_048_576) {
                    return answer(null, PhoneMessages.`phonePanelWebTooLarge`())
                }
                assets?.document = body.toByteArray(Charsets.UTF_8) to csp
                answer(null)
            }
            "height", "drawn" -> {
                contentHeight = (payload["height"].numeric ?: 1.0).coerceIn(1.0, 20_000.0).toInt()
                answer(null)
            }
            "shown" -> {
                val shows = payload["shown"] == JsonPrimitive(true)
                // A panel may say it again after each of its reads, which moves nothing and asks for no hand-over of its own.
                if (said != shows) { said = shows; look() }
                answer(null)
            }
            "summary" -> { words.say(PhonePanelSummary.read(payload["parts"].list)); showSummary(); answer(null) }
            "settled" -> { payload["mark"].numeric?.let { words.answered(it.toInt()); showSummary() }; answer(null) }
            // The page goes after its answer, never inside WebView's own call.
            "unresponsive" -> { answer(null); main.post { if (view === web) follow(stops.stopped()) } }
            "steady" -> { stops.steady(); answer(null) }
            "cards" -> {
                val cards = onCards ?: return answer(null, PhoneMessages.`phonePanelWebCannotDo`())
                try { answer(cards(payload ?: JsonNull)) } catch (error: PhoneError.Refused) { answer(null, error.reason) }
            }
            "point" -> answer(JsonPrimitive(onPoint?.invoke(payload ?: JsonNull) ?: false))
            "files" -> {
                // The page asks only after the captain's own tap; native code reads the file, so no byte reaches the page.
                val fileId = payload["id"].text
                if (payload["op"].text != "show" || fileId == null || panel.filesSource != "yours" || panel.server == null) {
                    return answer(JsonPrimitive(false))
                }
                val panelId = panel.id
                files.startKept(fileId, read = { offset ->
                    session.panelAsk(PhonePanelRequest.`pluginsKeptFile`, listOf(JsonPrimitive(panelId), JsonPrimitive(fileId), JsonPrimitive(offset)))
                }, answer = { answer(JsonPrimitive(it)) })
            }
            "ask" -> {
                val args = payload["args"].list
                val channel = PhonePanelGate.allows(payload["channel"].text, args, panel, granted ?: emptyList())
                    ?: return answer(null, PhoneMessages.`phonePanelWebCannotAsk`())
                scope.launch {
                    try { answer(session.panelAsk(channel, args)) } catch (error: CancellationException) { throw error } catch (error: Exception) {
                        answer(null, error.message ?: PhoneMessages.`phonePanelWebCannotDo`())
                    }
                }
            }
            else -> answer(null, PhoneMessages.`phonePanelWebCannotDo`())
        }
    }

    private inner class Client(private val served: Assets) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            // The trusted page itself reaches here as the data URL loadDataWithBaseURL makes of it.
            if (request.isForMainFrame && request.url.scheme == "data") return null
            if (request.method != "GET") return notFound()
            return served.load(request.url) ?: notFound()
        }

        // Only the parent page, loaded by native code, and in it the panel's own document, which a frame's src loads
        // without asking here. Every other navigation, a meta refresh included, is refused.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            request.isForMainFrame || request.url.toString() != "https://panel-$mount.$SITE/"

        override fun onPageFinished(view: WebView, url: String) {
            if (view === this@PanelPage.view) mount()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // Every WebView of the ended process is gone; `PhonePanelStops` says what this page does about it. It judges the
            // end here, as the app hears it: the page's last answer can still arrive before the posted turn, and the panel
            // would then take an end from while the app was away for one in view. Only the view's own leaving waits a turn.
            if (view === this@PanelPage.view) {
                val next = stops.ended()
                main.post { if (view === this@PanelPage.view) follow(next) }
            }
            return true
        }
    }

    /**
     * Serves one panel's page everything it loads, from memory: the bundled runtime and fonts, the library files and the
     * panel's own files, each checked against its pin before it arrived here, and the panel's document. Nothing else.
     * Requests arrive on WebView's own thread, so what is served is swapped whole.
     */
    private class Assets(private val context: Context, private val mount: String) {
        private val runtime = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context)).build()
        @Volatile private var library: Map<String, PhonePanelFile> = emptyMap()
        @Volatile private var files: Map<String, PhonePanelFile> = emptyMap()
        @Volatile var document: Pair<ByteArray, String>? = null

        fun serve(library: Map<String, PhonePanelFile>, files: Map<String, PhonePanelFile>) { this.library = library; this.files = files }
        fun cancel() { library = emptyMap(); files = emptyMap(); document = null }

        fun load(url: Uri): WebResourceResponse? {
            if (url.scheme != "https" || url.userInfo != null || url.port != -1 || url.query != null || url.fragment != null) return null
            val host = url.host ?: return null
            if (host == ORIGIN_HOST) {
                // The parent page's catalog file and runtime alone, from the app's own copy.
                return if (url.path == "/assets/cards/CardCatalog.generated.js" || url.path == "/assets/cards/PanelHost.generated.js") {
                    runtime.shouldInterceptRequest(url)
                } else null
            }
            val path = (url.path ?: "/").removePrefix("/")
            if (path.split('/').any { it == ".." || it == "." }) return null
            return when (host) {
                "fonts.$SITE" -> {
                    if (!FONT.matches(path)) return null
                    val bytes = runCatching { context.assets.open("cards/$path").use { it.readBytes() } }.getOrNull() ?: return null
                    respond(bytes, "font/woff2")
                }
                "lib.$SITE" -> library[path]?.let { respond(it.data, type(path)) }
                "panel-$mount.$SITE" -> {
                    if (path.isEmpty()) {
                        val (body, csp) = document ?: return null
                        respond(body, "text/html", "utf-8", mapOf("Content-Security-Policy" to csp))
                    } else files[path]?.let { respond(it.data, type(path)) }
                }
                else -> null
            }
        }

        private fun respond(bytes: ByteArray, type: String, encoding: String? = null, extra: Map<String, String> = emptyMap()): WebResourceResponse {
            // The frame is sandboxed, so its origin is opaque: its module loads cross origins and need CORS.
            val headers = mapOf("Access-Control-Allow-Origin" to "*", "X-Content-Type-Options" to "nosniff") + extra
            return WebResourceResponse(type, encoding, 200, "OK", headers, ByteArrayInputStream(bytes))
        }

        private fun type(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
            "mjs", "js" -> "text/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "woff2" -> "font/woff2"
            else -> "application/octet-stream"
        }
    }

    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        private const val ORIGIN_HOST = "appassets.androidplatform.net"
        /** The site every host of the page is served under: `https://<host>.<site>/`. */
        const val SITE = ORIGIN_HOST
        private const val BRIDGE = "panelHostAndroid"
        private val FONT = Regex("^[a-z0-9-]+\\.woff2$")

        /** Whether this phone's System WebView can carry the page's messages; one from before 2020 cannot. */
        val supported: Boolean get() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

        fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        /**
         * The trusted parent page: the catalog file and runtime the iPhone loads, with the bridge's shim before them. The runtime asks
         * `window.webkit.messageHandlers.panelHost` as on the iPhone, and the shim carries each ask to this host and back.
         * It frames only the panel's own host.
         */
        private val PAGE = """
            <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' $ORIGIN/assets/cards/CardCatalog.generated.js $ORIGIN/assets/cards/PanelHost.generated.js; style-src 'unsafe-inline'; frame-src https://*.$SITE; base-uri 'none'; form-action 'none'">
            <style>html,body{margin:0;padding:0;background:transparent;height:100%}</style>
            <script>(function(){var port=window.$BRIDGE;var asks=new Map();var next=0;
            port.onmessage=function(event){var answer=JSON.parse(event.data);var ask=asks.get(answer.id);if(!ask)return;asks.delete(answer.id);
            if(answer.ok)ask.resolve(answer.value);else ask.reject(new Error(answer.error));};
            window.webkit={messageHandlers:{panelHost:{postMessage:function(message){return new Promise(function(resolve,reject){
            var id=++next;asks.set(id,{resolve:resolve,reject:reject});port.postMessage(JSON.stringify({id:id,message:message}));});}}}};})();</script>
            <script src="$ORIGIN/assets/cards/CardCatalog.generated.js"></script>
            <script src="$ORIGIN/assets/cards/PanelHost.generated.js"></script></head><body></body></html>
        """.trimIndent()
    }
}
