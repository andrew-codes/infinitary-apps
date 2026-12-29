package com.getinfinitary.kit

import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/** How the phone stands with its computer, as the reach line says it. */
enum class PhoneReach { Reaching, InReach, Lost, CatchingUp, Removed }

/** A catch-up after the phone was in reach before: the missed pushes replayed, or everything read again. */
enum class PhoneCatchUp { Replay, Reload }

/**
 * The phone's connection to its computer, ported from the iPhone's `ReadOnlySession`: the hello and welcome, replay and
 * catch-up, frame parts, pings and the silence watch, dial rounds with backoff, the reach states, frames decoded off the
 * session's thread, and the ledger of changes shown at the tap.
 *
 * Every member is used on `scope`'s one thread (the main thread in the app), as the iPhone's session is main-actor bound.
 * `now` is a monotonic clock in milliseconds, the one the deadlines use; `wall` is the time of day the words show.
 */
class PhoneSession(
    mac: JoinedMac,
    private val dialer: PhoneDialer,
    private val scope: CoroutineScope,
    private val appVersion: String? = null,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
    private val wall: () -> Long = System::currentTimeMillis,
    private val random: () -> Double = { Random.nextDouble(1.0, 1.25) },
    private val decoding: CoroutineDispatcher = Dispatchers.Default,
    /** The made-up computer the first screen offers (`PhoneSampleHome`): its connection is answered on this phone. */
    private val sampleHome: PhoneSampleHome? = null,
    /** The phone's own Tailscale device, which a dial round tries after the direct addresses (`PhoneTailscaleRoutePolicy`). */
    private val tailscale: PhoneTailscaleRoute? = null,
    /** Milliseconds on a clock that counts on while the phone sleeps, as `now` does not: how old what a panel said is. */
    val awake: () -> Long = now,
) {
    /** Whether this is the sample rather than a joined computer. */
    val isSample: Boolean get() = sampleHome != null

    private val _mac = MutableStateFlow(mac)
    val mac: StateFlow<JoinedMac> = _mac.asStateFlow()
    /** Called whenever the saved computer changes: its name, addresses or home number. */
    var onMacChanged: ((JoinedMac) -> Unit)? = null
    /** Called once the computer removed this phone. */
    var onRemoved: (() -> Unit)? = null
    /** Called when the computer says its Secrets changed (`inf:secrets:changed`) and each time it comes back in reach. */
    var onSecretsChanged: (() -> Unit)? = null
    private val _homeLost = MutableStateFlow(false)
    /**
     * A whole round failed to reach the home, and it has not answered since. A reopen says it is reaching again without
     * the home answering, so what rests on the home being out of reach, Take over among it, stays until the home is in
     * reach again. A deliberate stop lost nothing, so it never sets this.
     */
    val homeLost: StateFlow<Boolean> = _homeLost.asStateFlow()

    private val _overTailscale = MutableStateFlow(false)
    /** Whether the connection in use goes through the phone's own Tailscale device, which the reach words name. */
    val overTailscale: StateFlow<Boolean> = _overTailscale.asStateFlow()
    private val _reachedAddress = MutableStateFlow<String?>(null)
    /**
     * The address the last connection in reach was dialed at, apart from the saved preference; none before the first. It
     * changes before contact says In reach, so no screen shows In reach beside the previous connection's address.
     */
    val reachedAddress: StateFlow<String?> = _reachedAddress.asStateFlow()
    private val _homeTakesTailscale = MutableStateFlow(false)
    /** Whether the computer takes the phone's Tailscale reading (`phone-tailscale`), as its last welcome said. */
    val homeTakesTailscale: StateFlow<Boolean> = _homeTakesTailscale.asStateFlow()

    private val _reach = MutableStateFlow(PhoneReach.Reaching)
    /** The words the reach line says; In reach stays until the computer was last heard `PATIENCE` ago. */
    val reach: StateFlow<PhoneReach> = _reach.asStateFlow()
    /** Where the connection is, which gates reads and changes; the weak-link tests read it beside the words. */
    internal var contact = PhoneReach.Lost
        private set
    private val _catchingUp = MutableStateFlow<PhoneCatchUp?>(null)
    val catchingUp: StateFlow<PhoneCatchUp?> = _catchingUp.asStateFlow()
    private val _heardAt = MutableStateFlow<Long?>(null)
    /** When the computer was last heard, by the time of day, for "since" on the out of reach line. */
    val heardAt: StateFlow<Long?> = _heardAt.asStateFlow()
    private val _access = MutableStateFlow("read")
    val access: StateFlow<String> = _access.asStateFlow()

    private val _cards = MutableStateFlow<List<PhoneCard>>(emptyList())
    /** The computer's cards with the person's pending changes folded over them. */
    val cards: StateFlow<List<PhoneCard>> = _cards.asStateFlow()
    private val _threads = MutableStateFlow<Map<String, JsonElement>>(emptyMap())
    val threads: StateFlow<Map<String, JsonElement>> = _threads.asStateFlow()
    private val _changeNotice = MutableStateFlow<PhoneChangeNotice?>(null)
    /** Why a change shown at the tap was taken back; the screen clears it once shown (`noticeShown`). */
    val changeNotice: StateFlow<PhoneChangeNotice?> = _changeNotice.asStateFlow()
    private val _firstmateBusy = MutableStateFlow(false)
    val firstmateBusy: StateFlow<Boolean> = _firstmateBusy.asStateFlow()
    private val _firstmateObserved = MutableStateFlow(false)
    /**
     * Whether this connection has heard the first mate's activity: the computer's busy read, a numbered
     * `firstmate_state` or a replay's busy. Until it has, the scene says Activity unknown rather than guess idle, as the
     * iPhone's `firstmateObserved` does; an older computer that sends neither keeps it unknown.
     */
    val firstmateObserved: StateFlow<Boolean> = _firstmateObserved.asStateFlow()
    private val _computers = MutableStateFlow<List<PhoneComputerPresence>>(emptyList())
    /** The joined home's computers and whether each is in reach, read where the home offers scene observations. */
    val computers: StateFlow<List<PhoneComputerPresence>> = _computers.asStateFlow()
    private val _sceneSignals = MutableSharedFlow<PhoneSceneSignal>(extraBufferCapacity = 64)
    /** Effects the crew scene plays, heard live while in reach; a replay while reconnecting sends none. */
    val sceneSignals: SharedFlow<PhoneSceneSignal> = _sceneSignals.asSharedFlow()
    private val _emotes = MutableSharedFlow<String>(extraBufferCapacity = 16)
    /** The emotes the computer's first mate plays (a `firstmate_emote`), heard live; a replay is not a reaction now. */
    val emotes: SharedFlow<String> = _emotes.asSharedFlow()
    /**
     * The board as Tasks, Activity and the focus read it, in the phone's words, decoded off the session's thread
     * (`PhoneFrame`), with each start, ending and stop the person made drawn on its row at the tap.
     */
    private val _taskBoard = MutableStateFlow<PhoneBoard?>(null)
    val taskBoard: StateFlow<PhoneBoard?> = _taskBoard.asStateFlow()
    private var syncedBoard: PhoneBoard? = null
    val asks = PhoneSessionAsks({ read -> follow(PhoneSessionAsks.POLL_MS, read) }, { read(PhoneRequest.`asks`.raw) }, { listOf(reaches, syncedBoard?.seq ?: -1) }, { _mac.value.name })
    private val _intents = MutableStateFlow<List<PhoneIntent>>(emptyList())
    /** The person's changes still waiting on the computer, which the task record draws over its own read. */
    val intents: StateFlow<List<PhoneIntent>> = _intents.asStateFlow()
    private val _feed = MutableStateFlow<JsonElement?>(null)
    val feed: StateFlow<JsonElement?> = _feed.asStateFlow()
    private val _lastTurn = MutableStateFlow<JsonElement?>(null)
    /** The computer's last turn, with each message this phone is taking back marked taken back at the tap. */
    val lastTurn: StateFlow<JsonElement?> = _lastTurn.asStateFlow()
    private var syncedTurn: JsonElement? = null
    private val _firstRun = MutableStateFlow<PhoneFirstRun?>(null)
    /** The computer's first-run state, which says whether Home's empty stage greets with its starters. */
    val firstRun: StateFlow<PhoneFirstRun?> = _firstRun.asStateFlow()
    private val _pastCards = MutableStateFlow<List<PhoneCard>>(emptyList())
    /** Closed cards the computer opened again, newest first, each as its last read gave it (the iPhone's `pastCards`). */
    val pastCards: StateFlow<List<PhoneCard>> = _pastCards.asStateFlow()
    private val attention = PhoneSessionAttention(
        scope,
        { contact },
        { canChange },
        { ledger.intents },
        { kind, channel, args -> change(kind, channel, args) },
        { syncedCards },
    )
    /**
     * The newest card that arrived while the app was open and is still unread, which the in-app notice names until the
     * card is shown on Home, the notice is opened or dismissed, or the connection stops (the iPhone's `notice`).
     */
    val notice: StateFlow<PhoneNotice?> = attention.notice
    /** How the call reaches the home, asking only what the home's welcome lists. */
    internal val callLink = PhoneSessionCallLink(::ask) { homeTakesCallOutput }
    /** The call with the first mate this phone holds, if any (docs/live-voice.md, "From a phone"). */
    val call = PhoneCall(scope, callLink, now)
    private val strip = PhoneSessionStrip(scope, { contact }, { generation }, { channel, args -> read(channel, args) },
        call::turned)
    init { call.recorded = { strip.recordedUntil } }
    private val grouping = PhoneSessionCrewGrouping(scope, { contact }) { read(it) }
    private val sites = PhoneSessionPrivateSites(scope, { contact }) { read(it) }
    /**
     * INF-6366, the iPhone's `stripRounds`: the newest recorded rounds the message area draws from, newest first, from the conversation's newest page
     * with each message's reply taken from the last turn (`PhoneConversation.strip`); the last turn's two messages alone
     * before the first read and while the computer cannot answer it.
     */
    val stripRounds: StateFlow<List<PhoneConversationRound>> = strip.stripRounds
    /** The iPhone's `conversationRevision`: moves only when the strip reads a newest page unlike the one it held, so an open Conversation reads again. */
    val conversationRevision: StateFlow<Int> = strip.conversationRevision
    private val _shownCard = MutableStateFlow<PhoneShown?>(null)
    /** A card another screen showed, which Home turns to; each show is its own value, so the same card shows again. */
    val shownCard: StateFlow<PhoneShown?> = _shownCard.asStateFlow()
    private var shows = 0L
    private var answeredShow = 0L
    private val _taps = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    /** The one soft tap, on the iPhone's moments: a footer choice or reply the computer accepted, and a return after the words said out of reach. */
    val taps: SharedFlow<Unit> = _taps.asSharedFlow()

    /** Each open card's unsent answers, words, notes and model pick, shared through a computer that keeps drafts. */
    val drafts = PhoneCardDrafts(
        send = { card, draft -> change(PhoneCardRequest.`draft`, listOf(JsonPrimitive(card), draft)) },
        canSend = { canChange },
        later = { action -> val job = scope.launch { delay(PhoneContract.draftQuietMs.toLong()); action() }; PhoneDraftTimer { job.cancel() } },
        scope = scope,
    )

    /** What the computer's welcome said it takes; each is a contract change name or folded into a major. */
    var homeReadsSkips = false; private set
    private val _homeTakesPushes = MutableStateFlow<Boolean?>(null)
    /**
     * Whether the computer takes this phone's card alert registration: its welcome lists `phone-push-fcm`. Null before
     * the first welcome; false names the computer for an update in Settings (docs/android.md, "Card alerts").
     */
    val homeTakesPushes: StateFlow<Boolean?> = _homeTakesPushes.asStateFlow()
    /** The computer's welcome lists `phone-push-withdraw`, so the registration says this phone takes withdrawals. */
    var homeTakesWithdrawals = false; private set
    /** Called each time the computer comes in reach, once its first reads answered. */
    var onReached: (() -> Unit)? = null
    var cardNotes = false; private set
    private var homeKeepsDrafts = false
    /** The computer stamps each push that changes Activity (`feed-push-stamp`), so its own rule decides when Activity reads again. */
    private var homeStampsFeed = false
    /** The computer's contract major is below this phone's, so a reads-only phone names the computer as the side to update. */
    private var olderComputer = false
    private var homeHearsShown = false
    private var homeLeavesClosed = false
    /** Tasks showed Done, a search or a tag on this connection, so every board read brings the closed rows too. */
    private var closedRowsWanted = false
    /** The computer hears a phone's plain words while it only reads (`messages-while-reading`, folded into major 16). */
    private var homeHearsWhileReading = false
    private var homeHoldsTranscripts = false
    private var sceneObservations = false
    /** How the computer's own crew animation groups the crew; null until heard (`PhoneSessionCrewGrouping`). */
    val crewGrouping: StateFlow<String?> get() = grouping.grouping
    /** The captain's Private sites list, which a card's body and its thread open plain http to (`PhoneSessionPrivateSites`). */
    val privateSites: StateFlow<List<String>> get() = sites.sites
    /** The computer answers its grouping, so the phone's Appearance offers its own choice. */
    val homeGroupsCrew: StateFlow<Boolean> get() = grouping.homeGroups
    /** The computer takes the scene's settled level: it lists the Android device kinds and the event's change. */
    private var homeTakesSceneLevel = false
    private val usageWaiting = PhoneDiagnosticsQueue()

    val inReach: Boolean get() = contact == PhoneReach.InReach
    val canChange: Boolean get() = contact == PhoneReach.InReach && _access.value == "full"
    /**
     * Whether what the session shows is the computer's now: in reach, every first read answered, and no catch-up being
     * read or held back. Check what's waiting writes the widget's record only from such facts (`PhoneShortcut`).
     */
    val readsCurrent: Boolean get() = contact == PhoneReach.InReach && caughtUp && _catchingUp.value == null && held == null
    /** Whether the revert icon and Edit may stand beside the newest message now. */
    val canTakeBack: Boolean get() = _homeTakesBack.value && canChange
    /** Reading only, the message box still sends words alone to a computer that hears them. */
    private val messagesWhileReading: Boolean get() = contact == PhoneReach.InReach && _access.value != "full" && homeHearsWhileReading
    private val _canMessage = MutableStateFlow(false)
    /** Whether the message box sends: everything while changes are on, plain words while the computer hears them reading only. */
    val canMessage: StateFlow<Boolean> = _canMessage.asStateFlow()

    private val _changesOff = MutableStateFlow<String?>(PhoneMessages.`phoneSessionOutOfReach`(`computer` = mac.name))
    /** `changeRefusal` as it changes, for screens that turn their controls off with it. */
    val changesOff: StateFlow<String?> = _changesOff.asStateFlow()
    private val _messageLine = MutableStateFlow<String?>(null)
    /** The line under the message box while reading only and the computer still hears this phone's words: that it does, naming the side to update. */
    val messageLine: StateFlow<String?> = _messageLine.asStateFlow()
    private val _homeTakesPictureSets = MutableStateFlow(false)
    /** The computer takes a message's pictures up to a whole set's size (`message-picture-sets`), not one each. */
    val homeTakesPictureSets: StateFlow<Boolean> = _homeTakesPictureSets.asStateFlow()
    private val _homeTakesBack = MutableStateFlow(false)
    /**
     * The computer takes back the person's newest message (`take-back-message`), so the strip offers the revert icon
     * and Edit while changes are on (docs/android.md, "The message box and the Conversation").
     */
    val homeTakesBack: StateFlow<Boolean> = _homeTakesBack.asStateFlow()
    private val _homeTakesReports = MutableStateFlow(false)
    /**
     * The computer takes a report of a model's words (`output-report`), so a Report sheet's Send can go there
     * (docs/android.md, "Reporting a model's words"). The Report control shows whatever it says, and the sheet says why
     * Send waits.
     */
    val homeTakesReports: StateFlow<Boolean> = _homeTakesReports.asStateFlow()
    private val _cardLinks = MutableStateFlow<PhoneCardLinks.View?>(null)
    /**
     * The computer's card links (`card-links`): null while it lists no such change or has not answered, so no card offers
     * its menu; read each time it is in reach and kept by its pushes (docs/android.md, "Sharing a card as a link").
     */
    val cardLinks: StateFlow<PhoneCardLinks.View?> = _cardLinks.asStateFlow()
    private val _cardLinkCounts = MutableStateFlow<Map<String, PhoneCardLinks.Counts>>(emptyMap())
    /** What came in from each shared card's links (`card-link-input`), by card id; a card in it was shared. */
    val cardLinkCounts: StateFlow<Map<String, PhoneCardLinks.Counts>> = _cardLinkCounts.asStateFlow()
    private var homeSharesCards = false
    private var homeCountsLinkInput = false
    private var homePreviewsLinks = false
    private val _homeOffersCalls = MutableStateFlow(false)
    private var homeSaysCalls = false
    /** The home keeps where a call's voice plays in its trace (`call-output`). */
    @Volatile private var homeTakesCallOutput = false
    /**
     * The first mate's computer runs a build that offers calls (docs/live-voice.md, "Where calls are offered"), so the
     * message box offers one while changes are on: asked each time it is in reach, of a computer whose welcome lists
     * `calls-offered`, and false until one says so.
     */
    val homeOffersCalls: StateFlow<Boolean> = _homeOffersCalls.asStateFlow()
    private val _homeTakesChoiceAttachments = MutableStateFlow(false)
    /**
     * The computer takes a card button's press carrying the field's photos and queued notes (`choice-attachments`); one
     * without it refuses such a press, so the buttons wait while either waits (`PhoneChoiceCarry`).
     */
    val homeTakesChoiceAttachments: StateFlow<Boolean> = _homeTakesChoiceAttachments.asStateFlow()
    private val _homeWorksOwnThemes = MutableStateFlow(false)
    /** The computer works out the person's own themes for the phone (`own-themes-worked`). */
    val homeWorksOwnThemes: StateFlow<Boolean> = _homeWorksOwnThemes.asStateFlow()
    private val _settingsRevision = MutableStateFlow(0)
    /** Bumps when the computer says something a Settings page shows changed (`SETTINGS_PUSHES`), so the open page reads again. */
    val settingsRevision: StateFlow<Int> = _settingsRevision.asStateFlow()
    /** The computer previews an automation's dates from its own next run when named beside its schedule (`automation-preview-rule`). */
    var homePreviewsRule = false; private set

    /**
     * Whether the computer reads the public list of shared runbooks and panels and adds from it (`community-lists`);
     * Community asks an older one for neither.
     */
    var homeSharesLists = false; private set

    /**
     * A sign-in page the computer would open for its view, heard live, and a sign-in there that stopped waiting, heard
     * live or replayed (docs/android.md, "Google in Settings").
     */
    var onSignInPage: ((PhoneSignInPage) -> Unit)? = null
    var onSignInEnded: ((String) -> Unit)? = null
    /** The computer takes a sign-in's return from this phone (`sign-in-return`), said in its welcome or folded into major 16. */
    var homeTakesSignInReturn = false; private set

    /**
     * A sign-in waits on the browser, which opens over the app and so sends it away: the connection stays while it
     * waits, so the browser's return reaches the computer, and the away wait starts once it ends (docs/android.md, "Google in Settings").
     */
    var holdsWhileAway = false
        set(value) {
            field = value
            if (!value && awayHeld) { awayHeld = false; away() }
        }
    private var awayHeld = false

    private val update = PhoneSessionHomeUpdate(scope, { contact }, { _access.value }, { _mac.value.name }, { ask(it) })
    /**
     * The computer answers its own update's requests (`home-update`), said in its welcome or implied by the major that
     * folded it in; `homeUpdate` is its last answer (docs/android.md, "Updating the computer").
     */
    val homeUpdates: Boolean get() = update.homeUpdates
    val homeUpdate: StateFlow<PhoneHomeUpdate?> = update.homeUpdate
    val homeUpdateChecks: Boolean get() = update.homeUpdateChecks
    val homeUpdateChecking: StateFlow<Boolean> = update.homeUpdateChecking
    val homeUpdateCheckFailed: StateFlow<Boolean> = update.homeUpdateCheckFailed
    /**
     * The connection ended just as the computer was about to restart for its update: the line says Restarting, never
     * Out of reach, and after `PhoneHomeUpdate.RESTART_PATIENCE_MS` says it has not come back. It never claims the update worked.
     */
    val homeRestarting: StateFlow<Boolean> = update.homeRestarting
    val homeNotBack: StateFlow<Boolean> = update.homeNotBack
    /** The line under the message box about the computer's update, naming it; null when there is nothing to say. */
    val homeUpdateLine: StateFlow<String?> = update.homeUpdateLine
    /**
     * The phone reads the update again every few seconds only while it moves on by itself, or while the versions
     * differ, when bringing the computer up to date is the way back to changes.
     */
    val homeUpdatePolls: StateFlow<Boolean> = update.homeUpdatePolls

    private fun refreshChangesOff() {
        _changesOff.value = changeRefusal
        _canMessage.value = canChange || messagesWhileReading
        _messageLine.value = if (!messagesWhileReading) null
            else if (olderComputer) PhoneMessages.`phoneSessionHearsComputer`(`computer` = _mac.value.name) else PhoneMessages.`phoneSessionHearsThisPhone`()
    }

    /** The words a refused change says: changes are off while the computer is out of reach or lets this phone only read. */
    val changeRefusal: String?
        get() = when {
            contact != PhoneReach.InReach -> PhoneMessages.`phoneSessionOutOfReach`(`computer` = _mac.value.name)
            _access.value != "full" -> if (olderComputer) PhoneMessages.`phoneSessionUpdateComputer`(`computer` = _mac.value.name) else PhoneMessages.`phoneSessionUpdatePhone`()
            else -> null
        }

    private val ledger = PhoneIntentLedger()

    /**
     * What each change cleared at the tap, by intent: a lost result keeps it until the snapshot after reconnecting
     * settles the change, which takes it back with its words only when it contradicts it (the iPhone's `restorers`).
     */
    private val restorers = mutableMapOf<Int, () -> Unit>()
    private val tapChanges = PhoneSessionTapChanges(
        ledger,
        restorers,
        wall,
        { welcomes },
        { _mac.value.name },
        { changeRefusal },
        { canTakeBack },
        ::refold,
        { channel, args -> invoke(channel, changes = true, args) },
        { _changeNotice.value = it },
        { _taps.tryEmit(Unit) },
        ::readTurn,
    )
    private var syncedCards: List<PhoneCard> = emptyList()
    private var syncedThreads: Map<String, JsonElement> = emptyMap()
    private var welcomes = 0
    private var welcomeSeq = 0
    private var epoch: String? = null
    private var sequence = 0
    private var nextId = 0
    private val pending = mutableMapOf<Int, String>()
    private val waitingSince = mutableMapOf<Int, Long>()
    private val order = ReadOrder()
    /** INF-14706: board deltas the board held could not take while a board read was out, folded onto its answer (`resyncBoard`). */
    private val boardDeltasWaiting = mutableListOf<PhoneBoardDelta>()
    private val ready = mutableSetOf<String>()
    private val owed = mutableSetOf<String>()
    private val calls = mutableMapOf<Int, Pair<Boolean, CancellableContinuation<JsonElement>>>()
    private var refused = 0
    private var removed = false
    private var generation = 0
    private var loop: Job? = null
    private var socket: PhoneSocket? = null
    private var serving: String? = null
    private var heard: Long? = null
    /** When the computer was last heard, on [awake]. */
    var heardAwake: Long? = null
        private set
    private var framed: Long? = null
    private var pongsHeard = 0
    private var reachTimer: Job? = null
    private var caughtUp = false
    private var missed = false
    private val followers = FollowReads(scope)

    /** A screen owns the lifetime; actual contact, not the patience-delayed wording, owns every restart. */
    suspend fun follow(pollMs: Long? = null, read: suspend () -> Unit) = followers.follow(pollMs, read)

    private var reaches = 0
    private val _reachCount = MutableStateFlow(0)

    /**
     * How many times contact came In reach, a redial the words never showed included: what the iPhone's rows key their
     * reads again on (`session.contact`), since the words stay In reach through a quick reconnect.
     */
    val reachCount: StateFlow<Int> = _reachCount.asStateFlow()
    private val panels = PhoneSessionPanels({ channel, args -> invoke(channel, changes = true, args) },
        { channel, args -> waitingReads.read(channel, args) })
    val servesPanels: StateFlow<Boolean> get() = panels.serves
    val servesAppPanels: Boolean get() = panels.servesAppPanels
    val panelCards: PhonePanelCards get() = panels.cards
    val panelChangesOn: Boolean get() = panels.changesOn
    val keepsPanelPresses: Boolean get() = panels.keepsPresses
    var onPanelGrant: (() -> Unit)? by panels::onGrant
    var onPanelPush: ((List<PhonePanelPush>) -> Unit)? by panels::onPush
    var onPanelResync: (() -> Unit)? by panels::onResync
    fun hearReads(push: (PhonePanelPush) -> Unit, resync: () -> Unit): Any = panels.hearReads(push, resync)
    fun stopHearingReads(handle: Any) = panels.stopHearingReads(handle)

    private var helloSent: Long? = null
    /** The current connection's catch-up showed (`settleCatchUp`): only then does the next round dial at once. */
    private var shownOnConnection = false
    private var held: HeldCatchUp? = null
    /** The pushes that wait while a card moves on Home's deck. */
    private val moving = PhonePushHold<PhoneFrame>()
    private var pause: CompletableDeferred<Unit>? = null
    private var woken = false
    private var checking: PhoneSocket? = null
    /** The kept connection that answered nothing after a reopen, the dial of its replacement, and that one once it opened. */
    private var doubted: PhoneSocket? = null
    private var replacing: Job? = null
    private var replacement: PhoneSessionDial.Dialed? = null
    /** The addresses found on this network, tried beside the saved ones with the same pin and never saved until reached. */
    private var discoveries = emptyList<String>()
    private var cutting: Cut? = null
    private var leave: CompletableDeferred<Unit>? = null
    private var leaveStarted: Long? = null
    private var awayEnd: Job? = null

    /** Why the last connection that opened ended, for the tests. */
    enum class Cut { Unanswered, Quiet, Failed }
    var lastCut: Cut? = null; private set

    private class HeldCatchUp(val cards: List<PhoneCard>, var boardSeq: Int) {
        var cardsChanged = false
        var busy: Boolean? = null
        var computers: List<PhoneComputerPresence>? = null
        /** Board deltas not yet applied: a run on one base folds with one sort (`PhoneBoard.applying(run)`). */
        val deltas = mutableListOf<PhoneBoardDelta>()
        /** The replay's panel pushes, which each page then hears in one call. */
        val panelPushes = mutableListOf<PhonePanelPush>()
    }

    private val reachReads: List<String>
        get() = listOf(PhoneContract.cards, PhoneContract.feed, PhoneRequest.`lastTurn`.raw, PhoneRequest.`firstRun`.raw) +
            if (sceneObservations) listOf(PhoneRequest.`conversationState`.raw, PhoneRequest.`computers`.raw) else emptyList()
    private val initialReads: List<String> get() = reachReads + PhoneRequest.`board`.raw

    /** Whether a greeting or a read is still out, which gives a quiet connection `ANSWER_WAIT_MS` rather than `PATIENCE_MS`. */
    internal val awaitsAnswer: Boolean get() = contact != PhoneReach.InReach || waitingSince.isNotEmpty()

    // MARK: the loop

    /** The app's reopen and a change of network start the loop or, while it runs, look again at once. */
    fun start() {
        awayEnd?.cancel(); awayEnd = null
        awayHeld = false
        if (removed) return
        if (loop != null) { lookAgain(); return }
        generation += 1
        val current = generation
        setContact(PhoneReach.Reaching)
        loop = scope.launch { run(current) }
    }

    /** The addresses computers announce on this network now, which the next dial round tries beside the saved ones. */
    fun found(addresses: List<String>) { discoveries = addresses.distinct().sorted() }

    /**
     * The app left the screen: the connection stays for `AWAY_KEEP_MS`, so a short trip away comes back in reach on it
     * with what changed meanwhile already read (the iPhone's background time, INF-1528), and then closes as `stop` does.
     * A `start` before then keeps it and checks that it still answers.
     */
    fun away() {
        if (holdsWhileAway) { awayHeld = true; return }
        if (awayEnd != null) return
        awayEnd = scope.launch {
            delay(AWAY_KEEP_MS)
            awayEnd = null
            stop()
        }
    }

    fun stop() {
        awayEnd?.cancel(); awayEnd = null
        awayHeld = false
        showHeld()
        generation += 1
        loop?.cancel(); loop = null
        endPause()
        endDoubt()
        replacement?.socket?.cancel(1001); replacement = null
        finishLeave(PhoneError.Unavailable)
        failCalls()
        attention.withdrawNotice()
        _access.value = "read"; _firstmateBusy.value = false; _firstmateObserved.value = false; refreshChangesOff()
        socket?.cancel(1001); socket = null; serving = null
        // A deliberate close has nothing to be patient about: a reopen reads Reaching until its dial is in reach.
        heard = null; heardAwake = null
        setContact(PhoneReach.Lost)
    }


    private fun alive(current: Int) = scope.isActive && !removed && current == generation

    private suspend fun run(current: Int) {
        var attempt = 0
        while (alive(current)) {
            failCalls()
            pending.clear(); waitingSince.clear(); order.clear(); ready.clear(); boardDeltasWaiting.clear()
            _catchingUp.value = null
            _access.value = "read"; _firstmateBusy.value = false; _firstmateObserved.value = false; refreshChangesOff()
            // Out of reach stays while later rounds try again on their own; a reopen says it is reaching.
            if (attempt == 0 || woken) setContact(PhoneReach.Reaching)
            woken = false
            // A replacement that opened while its doubted connection was cut is served without dialing again.
            val dialed = replacement.also { replacement = null } ?: dialing.dial(PhoneAddresses.preferred(_mac.value.addresses + discoveries), current)
            if (!alive(current)) { dialed?.socket?.cancel(); return }
            if (dialed != null) _overTailscale.value = dialed.overTailscale
            if (dialed != null && serve(dialed.address, dialed.socket, current)) {
                if (shownOnConnection || replacement != null || !alive(current)) { attempt = 0; continue }
                // In reach whose catch-up never showed, such as a board this phone refuses each time, waits longer
                // each round as a failed one does, so the refusal never redials at dial speed (#1955).
                setContact(PhoneReach.Reaching)
                attempt += 1
                waitBetweenRounds(wait(attempt, random()))
                continue
            }
            if (!alive(current)) return
            setContact(PhoneReach.Lost)
            _homeLost.value = true
            finishLeave(PhoneError.Unavailable)
            attempt += 1
            waitBetweenRounds(wait(attempt, random()))
        }
    }

    private val dialing = PhoneSessionDial(dialer, scope, sampleHome, tailscale, ::alive, ::recordDialFailure)

    private fun recordDialFailure(status: Int?): Boolean {
        if (status == 401) refused += 1 else if (status != null) refused = 0
        if (refused < 2) return false
        becomeRemoved()
        return true
    }

    private fun becomeRemoved() {
        removed = true; clearContent(); setContact(PhoneReach.Removed)
        finishLeave(null); onRemoved?.invoke()
    }

    private suspend fun waitBetweenRounds(waitMs: Long) {
        val gate = CompletableDeferred<Unit>()
        pause = gate
        val timer = scope.launch { delay(waitMs); endPause() }
        try { gate.await() } finally { timer.cancel() }
    }

    private fun endPause() {
        val gate = pause; pause = null
        gate?.complete(Unit)
    }

    /**
     * A reopen ends a wait between rounds now, and a kept connection must answer a ping sent after the reopen. One still
     * receiving is answering, however slowly, so the check goes on from what it last heard; a frame already on its way at
     * the reopen proves nothing about the path after it, so it only moves the window and never ends the check.
     */
    private fun lookAgain() {
        if (pause != null) { woken = true; setContact(PhoneReach.Reaching) }
        endPause()
        val socket = socket ?: return
        if (contact != PhoneReach.InReach || checking === socket || doubted != null) return
        checking = socket
        val asked = socket.pings
        scope.launch {
            // The socket pings on its own clock, so the window is its next ping's interval plus the reopen's answer.
            val window = PinnedTransport.PING_EVERY_MS + REOPEN_ANSWER_MS
            var since = now()
            while (true) {
                delay(since + window - now())
                if (this@PhoneSession.socket !== socket || checking !== socket) return@launch
                if (socket.pongs > asked) { checking = null; return@launch }
                val last = heard ?: since
                if (last > since) { since = last; continue }
                checking = null
                doubt(socket)
                return@launch
            }
        }
    }

    /**
     * Keeps a doubted connection while its replacement dials, and cuts it only once the replacement opened. Hearing the
     * kept connection first ends the doubt and the dial; a replacement that does not open leaves it to the silence watch.
     */
    private fun doubt(socket: PhoneSocket) {
        doubted = socket
        val current = generation
        replacing = scope.launch {
            val dialed = dialing.dial(PhoneAddresses.preferred(_mac.value.addresses + discoveries), current)
            if (!isActive || !alive(current) || doubted !== socket || this@PhoneSession.socket !== socket) {
                dialed?.socket?.cancel(1001)
                // Two refusals in a row as a phone it no longer lists end the kept connection too.
                if (removed) socket.cancel(1001)
                return@launch
            }
            replacing = null; doubted = null
            if (dialed == null) return@launch
            replacement = dialed
            cut(socket, Cut.Unanswered)
        }
    }

    private fun endDoubt() {
        doubted = null
        replacing?.cancel(); replacing = null
    }

    // MARK: one connection

    /** Greets the opened socket and reads it until it ends; true when the computer was in reach on it. */
    private suspend fun serve(address: String, socket: PhoneSocket, current: Int): Boolean {
        this.socket = socket; serving = address; cutting = null; pongsHeard = socket.pongs; shownOnConnection = false
        // A push still waiting as a closed connection was left was never counted as read, so this one's replay brings it.
        moving.drain()
        var reached = false
        val opened = now()
        val watchdog = scope.launch {
            while (isActive) {
                delay(1_000)
                if (this@PhoneSession.socket !== socket) return@launch
                if (socket.pongs != pongsHeard) { pongsHeard = socket.pongs; hear() }
                if (leaveStarted?.let { now() - it > LEAVE_WAIT_MS } == true) { cut(socket, Cut.Quiet); return@launch }
                val since = maxOf(opened, heard ?: opened)
                if (now() - since > if (awaitsAnswer) ANSWER_WAIT_MS else PATIENCE_MS) { cut(socket, Cut.Quiet); return@launch }
                // A computer that answers pings but not a read, while it sends nothing else, is stuck.
                val oldest = waitingSince.values.minOrNull()
                if (oldest != null && now() - oldest > ANSWER_WAIT_MS && now() - maxOf(opened, framed ?: opened) > ANSWER_WAIT_MS) {
                    cut(socket, Cut.Quiet); return@launch
                }
            }
        }
        val parts = PhoneParts()
        var welcomed = false
        try {
            helloSent = now()
            send(hello(), socket)
            while (true) {
                val text = socket.receive()
                if (current != generation) break
                // Each part of a long frame is the computer sending, heard as it arrives; a welcome is heard only once
                // it is this phone's home, so neither are its parts.
                val whole = parts.read(text)
                if (whole == null) {
                    if (welcomed) { hear(); framed = now() }
                    continue
                }
                val newest = moving.waiting.lastOrNull { it.frame["channel"].text == "inf:cards" }?.let { runCatching(it::cards).getOrNull() }
                val arrived = PhoneFrame.decode(whole, pending.toMap(), decoding, _mac.value.name, newest ?: syncedCards)
                if (current != generation) break
                val waited = moving.due
                val ready = moving.takes(arrived, holdKind(arrived), now())
                // Sent after its longest wait whether or not the card has come to rest by then.
                moving.due?.takeIf { it != waited }?.let { due -> scope.launch { delay(PhonePushHold.AT_MOST_MS); lookAtHeld(due) } }
                // A push that waits is still the computer talking.
                if (ready.isEmpty()) { hear(); framed = now() }
                for (frame in ready) {
                    receive(frame, socket, PhoneParts.isCall(whole))
                    if (frame.kind == "welcome") welcomed = true
                    if (current != generation || removed) break
                }
                if (current != generation || removed) break
                if (contact == PhoneReach.InReach) { refused = 0; reached = true }
            }
        } catch (error: Throwable) {
            if (error is CancellationException && current != generation) { socket.cancel(1001); throw error }
            if (current == generation) {
                lastCut = cutting ?: Cut.Failed; cutting = null
                if (socket.closeCode == 4401) becomeRemoved() else finishLeave(PhoneError.Unavailable)
            }
        } finally {
            watchdog.cancel()
        }
        if (current == generation) {
            // Taken as they stand; a read one of them asks for goes with the next connection (`owed`).
            try { for (frame in moving.drain()) receive(frame, socket, ofCall = false) } catch (_: Exception) {}
            showHeld()
        }
        owed += pending.values
        failCalls(); _firstmateBusy.value = false; _firstmateObserved.value = false
        socket.cancel(1001)
        if (current != generation) return reached
        if (doubted === socket) endDoubt()
        this.socket = null; serving = null; checking = null
        return reached
    }

    private fun hello(): JsonObject {
        val fields = mutableMapOf<String, JsonElement>(
            "t" to JsonPrimitive("hello"),
            "protocolVersion" to JsonPrimitive(PhoneContract.version),
            "as" to JsonPrimitive("view"),
            "viewFloor" to JsonPrimitive(PhoneContract.viewFloor),
            "system" to JsonPrimitive(PinnedTransport.SYSTEM),
            "spellings" to JsonArray(listOf(JsonPrimitive("inf"))),
            "changes" to JsonArray(PhoneHello.CHANGES.map(::JsonPrimitive)),
        )
        epoch?.let { fields["cursor"] = PhoneJson.obj("epoch" to JsonPrimitive(it), "seq" to JsonPrimitive(sequence)) }
        appVersion?.let { fields["appVersion"] = JsonPrimitive(it) }
        return JsonObject(fields)
    }

    private fun cut(socket: PhoneSocket, why: Cut) {
        if (this.socket !== socket) return
        // The first reason holds: cancelling fails every read still out, which is not why it was cut.
        if (cutting == null) cutting = why
        socket.cancel(1001)
    }

    /** Anything from the computer: a frame or a pong. */
    private fun hear() {
        heard = now(); heardAwake = awake(); _heardAt.value = wall()
        endDoubt()
        settleReach()
    }

    private fun setContact(value: PhoneReach) {
        val was = contact
        contact = value
        if (value != PhoneReach.InReach) followers.lost()
        if (value == PhoneReach.InReach || value == PhoneReach.Removed) _homeLost.value = false
        refreshChangesOff()
        settleReach()
        if (value != was) update.noteHomeContact(was)
        if (value == PhoneReach.InReach && was != value && homeSaysCalls) scope.launch {
            runCatching { _homeOffersCalls.value = ask(PhoneRequest.`callShown`)["shown"].flag }
                .onFailure { if (it is CancellationException) throw it }
        }
        if (value == PhoneReach.InReach && was != value && (homeSharesCards || homeCountsLinkInput)) scope.launch { readCardLinks() }
    }

    /** Reads the computer's own update; a computer that does not answer it leaves nothing to read. */
    suspend fun readHomeUpdate() = update.readHomeUpdate()

    /** Check for updates: the computer reads its release source now, as its own Check for updates does. */
    suspend fun checkHomeUpdate() = update.checkHomeUpdate()

    /** Update: the computer saves its crew's work and installs the offered version, as its own Version row does. */
    suspend fun installHomeUpdate() = update.installHomeUpdate()

    /** Update later: the computer keeps its version, as its own update notice's button does. */
    suspend fun laterHomeUpdate() = update.laterHomeUpdate()

    /** The words follow `contact`, except that In reach stays until the computer was last heard `PATIENCE_MS` ago. */
    private fun settleReach() {
        reachTimer?.cancel(); reachTimer = null
        val shown = _reach.value
        val lastHeard = heard
        if (shown == PhoneReach.InReach && contact != PhoneReach.InReach && contact != PhoneReach.Removed && lastHeard != null) {
            val due = lastHeard + PATIENCE_MS
            if (now() < due) {
                reachTimer = scope.launch { delay(due - now()); settleReach() }
                return
            }
        }
        // Once the words left In reach, a catch-up is named until what was missed is read; a redial they never showed stays In reach.
        val target = if (_catchingUp.value != null && shown != PhoneReach.InReach &&
            (contact == PhoneReach.InReach || contact == PhoneReach.Reaching)
        ) PhoneReach.CatchingUp else contact
        if (shown == target) return
        _reach.value = target
        // Only Out of reach said while the phone keeps trying makes the next In reach a return.
        if (target == PhoneReach.Lost && loop != null) missed = true
    }

    /** Home says a card started to move under a finger or came to rest: the pushes that change cards wait meanwhile. */
    fun cardsMove(on: Boolean) {
        if (on == moving.moving) return
        moving.moving = on
        if (!on) lookAtHeld(now())
    }

    /** Applying a frame never suspends, so no frame the reader takes meanwhile comes between two held ones. */
    private fun lookAtHeld(at: Long) {
        val socket = socket ?: return
        val ready = moving.letGo(at).ifEmpty { return }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try { for (frame in ready) receive(frame, socket, ofCall = false) } catch (_: Exception) { cut(socket, Cut.Failed) }
        }
    }

    private fun holdKind(frame: PhoneFrame): PhonePushHold.Kind = when (frame.kind) {
        "push" -> if (frame.frame["channel"].text in CARD_PUSHES) PhonePushHold.Kind.Cards else PhonePushHold.Kind.Push
        "result" -> when (frame.frame["id"].whole?.let(pending::get)) {
            PhoneContract.cards, PhoneRequest.`board`.raw -> PhonePushHold.Kind.WholeRead
            else -> PhonePushHold.Kind.Other
        }
        else -> PhonePushHold.Kind.Other
    }

    private suspend fun receive(decoded: PhoneFrame, socket: PhoneSocket, ofCall: Boolean) {
        val frame = decoded.frame
        val kind = decoded.kind ?: throw PhoneError.InvalidReply
        // A welcome is heard only once it is this phone's home: a home it refuses never keeps the words at In reach.
        if (kind != "welcome") { hear(); framed = now() }
        // A held catch-up covers only the run of replayed pushes; anything else shows it first, but a call's frame,
        // which may come in the middle of that run.
        if (kind != "push" && !ofCall) showHeld()
        when (kind) {
            "welcome" -> welcome(frame, socket)
            "push" -> push(decoded, socket)
            "result" -> result(decoded, socket)
            "live" -> when (frame["channel"].text) {
                PhoneContract.callLive -> PhoneCallLive.read(frame["payload"])?.let { (id, live) -> call.heard(id, live) }
                "inf:cards:draft" -> frame["payload"]?.let(PhoneCardDraft::read)?.let(drafts::heard)
                // The computers that keep a copy, and the routes, as the home now lists them.
                PhoneStandbyContract.routes -> PhoneTakeOver.routed(_mac.value, frame["payload"])?.let(::updateMac)
                // The home checks a move's addresses from this phone before the move (`home-move-reach-phone`).
                PhoneMoveReach.ASK_CHANNEL -> PhoneMoveReach.ask(frame["payload"], _mac.value.deviceId)?.let(moveReach::answerReach)
                // The first mate moved: keep where the new home answers, then end this connection so the next round dials there.
                PhoneHomeMove.MOVED_CHANNEL -> PhoneHomeMove.followed(_mac.value, frame["payload"])?.let { followed ->
                    updateMac(followed)
                    throw PhoneError.Unavailable
                }
            }
            "unpaired" -> {
                // The computer waits for the phone to close: a close that arrives while a read is being sent is lost.
                becomeRemoved()
                socket.cancel(1000)
            }
            // Later frame kinds do not widen what this phone sends.
            else -> {}
        }
    }

    private suspend fun welcome(frame: JsonObject, socket: PhoneSocket) {
        val epoch = frame["epoch"].text
        val seq = frame["seq"].whole
        val catchUp = frame["catchUp"].text
        if (epoch.isNullOrEmpty() || seq == null || seq < 0 || catchUp !in setOf("replay", "reload")) throw PhoneError.InvalidReply
        // A home a move left behind is never this phone's home again.
        val number = PhoneHomeMove.number(frame)
        if (!PhoneHomeMove.accepts(number, _mac.value.homeNumber)) throw PhoneError.WrongMac
        // A second first mate that says the same number after another takeover is refused too.
        if (PhoneTakeOver.secondHome(frame, _mac.value)) throw PhoneError.WrongMac
        hear(); framed = now()
        PhoneTakeOver.welcomed(_mac.value, frame)?.let(::updateMac)
        PhoneHomeMove.kept(_mac.value, number)?.let(::updateMac)
        if (catchUp == "reload") { sequence = seq; caughtUp = false; owed.clear(); attention.unprime(); sites.reloaded() }
        _access.value = if (frame["access"].text == "full") "full" else "read"
        this.epoch = epoch
        welcomeSeq = seq
        if (catchUp == "replay" && seq > sequence) held = HeldCatchUp(syncedCards, syncedBoard?.seq ?: -1)
        welcomes += 1
        refused = 0
        frame["name"].text?.takeIf { it.isNotEmpty() }?.let { if (it != _mac.value.name) updateMac(_mac.value.copy(name = it)) }
        frame["addresses"]?.list?.mapNotNull { it.text }?.let { alternatives ->
            // Metadata belongs to this pinned, authenticated socket, never to discovery; old fallbacks are kept.
            val refreshed = PhoneAddresses.preferred(alternatives + _mac.value.addresses).take(25)
            if (refreshed.isNotEmpty() && refreshed != _mac.value.addresses) updateMac(_mac.value.copy(addresses = refreshed))
        }
        // A home lists the names an older build may know in `changes` and every later one in `laterChanges`
        // (docs/contract.md, "Two lists of names"); a feature waiting for a name finds it in either.
        val changes = (frame["changes"].list + frame["laterChanges"].list).mapNotNull { it.text }.toSet()
        val major = frame["protocolVersion"].text?.substringBefore('.')?.toIntOrNull() ?: 0
        olderComputer = major in 1 until (PhoneContract.version.substringBefore('.').toIntOrNull() ?: 0)
        refreshChangesOff()
        val folded = major >= PhoneContract.foldedInto16Since
        sceneObservations = major >= PhoneContract.sceneObservationsSince || PhoneContract.sceneObservations in changes
        cardNotes = folded || PhoneContract.cardAnnotations in changes
        homeLeavesClosed = folded || PhoneContract.boardWithoutClosed in changes
        closedRowsWanted = false; asks.welcomed(changes)
        homeHearsWhileReading = folded || PhoneContract.messagesWhileReading in changes
        homeHoldsTranscripts = PhoneContract.crewmateTranscriptHeld in changes
        homeReadsSkips = PhoneContract.cardAnswerSkipped in changes
        homeKeepsDrafts = PhoneContract.cardDrafts in changes
        drafts.readsReviewModels(PhoneContract.reviewModelMenu in changes)
        homeStampsFeed = PhoneContract.feedPushStamp in changes
        homeHearsShown = PhoneContract.catchUpShown in changes
        homeTakesSceneLevel = PhoneContract.androidSystem in changes && PhoneContract.phoneSceneLevel in changes
        grouping.welcomed(PhoneContract.crewGrouping in changes)
        _homeTakesTailscale.value = PhoneContract.phoneTailscale in changes
        moveReach.homeKeepsGivenAddresses = PhoneContract.homeAddedAddresses in changes
        _homeTakesPictureSets.value = PhoneContract.pictureSets in changes
        _homeTakesBack.value = PhoneContract.takeBackMessage in changes
        _homeTakesReports.value = PhoneContract.outputReport in changes
        homeSharesCards = PhoneContract.cardLinks in changes && !isSample
        homeCountsLinkInput = PhoneContract.cardLinkInput in changes && !isSample
        homePreviewsLinks = PhoneContract.cardLinkPreviews in changes && !isSample
        if (!homeSharesCards) _cardLinks.value = null
        if (!homeCountsLinkInput) _cardLinkCounts.value = emptyMap()
        homeSaysCalls = PhoneContract.callsOffered in changes && !isSample
        homeTakesCallOutput = PhoneContract.callOutput in changes && !isSample
        if (!homeSaysCalls) _homeOffersCalls.value = false
        _homeTakesChoiceAttachments.value = PhoneContract.choiceAttachments in changes
        _homeWorksOwnThemes.value = PhoneContract.ownThemesWorked in changes
        homePreviewsRule = PhoneContract.automationPreviewRule in changes
        homeSharesLists = PhoneContract.communityLists in changes
        panels.welcomed(changes, folded, reload = catchUp == "reload", full = _access.value == "full")
        homeTakesSignInReturn = folded || PhoneGoogleWords.signInReturn in changes
        update.welcomed(frame["protocolVersion"].text, changes)
        _homeTakesPushes.value = PhoneContract.phonePushFcm in changes
        homeTakesWithdrawals = PhoneContract.phonePushWithdraw in changes
        setContact(PhoneReach.Reaching)
        // A replay brings every push the phone missed, so what it holds is current once the replay is read. Two kinds of
        // read go again, unawaited: the first mate's activity, which the phone dropped with the last connection and no
        // push says again unless it changed, and reads a cut left unanswered. A change whose result was lost still waits
        // on the full reads.
        val lost = ledger.intents.any { it.state is PhoneIntent.State.Unknown }
        val named = reaches > 0
        if (catchUp == "replay" && caughtUp && !lost) {
            _catchingUp.value = if (named && seq > sequence) PhoneCatchUp.Replay else null
            ready += initialReads
            markReady(PhoneContract.cards)
            val again = if (sceneObservations) owed + PhoneRequest.`conversationState`.raw else owed
            for (channel in again.sorted()) {
                if (this.socket !== socket) return
                refresh(channel, socket)
            }
            return
        }
        _catchingUp.value = if (named) PhoneCatchUp.Reload else null
        settleReach()
        for (channel in initialReads) {
            if (this.socket !== socket) return
            refresh(channel, socket)
        }
    }

    private suspend fun push(decoded: PhoneFrame, socket: PhoneSocket) {
        val frame = decoded.frame
        val seq = frame["seq"].whole
        if (epoch == null || seq == null) throw PhoneError.InvalidReply
        if (seq <= sequence) return
        if (seq != sequence + 1) { epoch = null; throw PhoneError.InvalidReply }
        sequence = seq
        val replayed = seq <= welcomeSeq
        if (!replayed) showHeld()
        val holding = held != null
        val channel = frame["channel"].text
        val payload = frame["payload"]
        try {
            when {
                channel == "inf:cards" && payload != null -> {
                    syncedCards = decoded.cards()
                    if (holding) { held?.cardsChanged = true; saw(PhoneSnapshot.Cards(syncedCards), show = false) }
                    else {
                        drafts.cards(syncedCards).also { if (it) readDrafts() }
                        attention.observeCards(syncedCards)
                        saw(PhoneSnapshot.Cards(syncedCards))
                        if (!replayed) supersede(PhoneContract.cards)
                    }
                }
                channel == "inf:tasks" && payload != null -> {
                    val board = decoded.board()
                    syncedBoard = board
                    // A whole board is newer than every delta before it.
                    boardDeltasWaiting.clear()
                    if (holding) { held?.deltas?.clear(); held?.boardSeq = board.seq }
                    saw(PhoneSnapshot.Board(board), show = !holding)
                    if (!replayed && !holding) supersede(PhoneRequest.`board`.raw)
                }
                // A delta folds onto the board held, as on the Mac; a full read is the contract's resync path for a delta
                // with no base to apply to.
                channel == "inf:tasks:delta" && payload != null -> {
                    val delta = decoded.delta()
                    val catchUp = held
                    if (catchUp != null) {
                        when {
                            // Older than the board held, as `applying` passes it over.
                            delta.seq <= catchUp.boardSeq -> {}
                            syncedBoard != null && delta.baseSeq == catchUp.boardSeq -> {
                                catchUp.deltas += delta; catchUp.boardSeq = delta.seq
                                // A change waiting on the computer sees every board, as it does one push at a time.
                                if (ledger.intents.isNotEmpty()) foldHeldBoard()
                            }
                            else -> { foldHeldBoard(); resyncBoard(delta, socket) }
                        }
                    } else {
                        val base = syncedBoard
                        val next = base?.applying(delta)
                        if (next == null) resyncBoard(delta, socket)
                        else if (next.seq != base.seq) {
                            syncedBoard = next; saw(PhoneSnapshot.Board(next))
                            if (!replayed) supersede(PhoneRequest.`board`.raw)
                        }
                    }
                }
                channel == "inf:cards:thread" && payload != null -> payload["cardId"].text?.let { id ->
                    syncedThreads = syncedThreads + (id to payload)
                    saw(PhoneSnapshot.Thread(id, payload), show = !holding)
                }
                channel == "inf:event" && payload != null -> event(payload, replayed, holding, socket, PhoneFeedStamp.changesFeed(frame, homeStampsFeed))
                // A page opens only as it is asked; an ending still ends the wait after a reconnect.
                channel == "inf:app:sign-in-page" && !replayed -> PhoneSignInPage.read(payload)?.let { onSignInPage?.invoke(it) }
                channel == "inf:app:sign-in-ended" -> payload["id"].text?.let { onSignInEnded?.invoke(it) }
                channel == "inf:save:unconfirmed" -> say(PhoneMessages.`recordNotOnDisk`())
                channel == "inf:secrets:changed" -> onSecretsChanged?.invoke()
                channel == "inf:card-links" && homeSharesCards -> PhoneCardLinks.View.read(payload)?.let { _cardLinks.value = it }
                channel == "inf:browser:private-sites" && payload != null -> sites.heard(payload)
                channel == "inf:card-link-input" && homeCountsLinkInput -> PhoneCardLinks.counts(payload)?.let { _cardLinkCounts.value = it }
                channel == "inf:computers:presence" && sceneObservations -> PhoneComputerPresence.list(payload)?.let { list ->
                    if (holding) held?.computers = list else _computers.value = list
                    if (!replayed && !holding) supersede(PhoneRequest.`computers`.raw)
                }
            }
            // A replay ends in reach, where the open page reads again anyway.
            if (!replayed && (channel in SETTINGS_PUSHES || (channel == "inf:event" && payload["type"].text in SETTINGS_EVENTS))) _settingsRevision.value += 1
            // The look, pushed whole whenever a screen changes it; a computer that lists the change always names its grouping's absence.
            if (grouping.homeGroups.value && channel == "inf:shell:preferences") (payload["appearance"] as? JsonObject)?.let { look ->
                grouping.heard(look["crewGrouping"].text)
            }
            panels.pushed(channel, payload, held?.panelPushes)
        } finally {
            if (seq >= welcomeSeq) { showHeld(); settleCatchUp() }
        }
    }

    private suspend fun event(event: JsonElement, replayed: Boolean, holding: Boolean, socket: PhoneSocket, feedChanged: Boolean) {
        val type = event["type"].text ?: return
        asks.heard(type)
        if (type == "firstmate_state") event["busy"].bool?.let { busy ->
            if (holding) held?.busy = busy else { _firstmateBusy.value = busy; _firstmateObserved.value = true }
            if (sceneObservations) supersede(PhoneRequest.`conversationState`.raw)
        }
        if (contact == PhoneReach.InReach && !replayed) {
            PhoneSceneSignal.read(event)?.let { _sceneSignals.tryEmit(it) }
            if (type == "firstmate_emote") event["emote"].text?.let { _emotes.tryEmit(it) }
        }
        if (type == "user_turn" || type == "firstmate_reply") refresh(PhoneRequest.`lastTurn`.raw, socket)
        if (type == "open_card_shown" && !replayed) event["cardId"].text?.let(::show)
        // A closed card is read first, so Home finds it among the past cards when the show reaches it; the read runs off
        // the frame loop, which must not wait on its own answer. Home still turns to it when the read fails, as on the iPhone.
        if (type == "past_card_shown" && !replayed) event["cardId"].text?.let { id ->
            scope.launch {
                try { readPast(id) } catch (error: CancellationException) { throw error } catch (_: Exception) {}
                show(id)
            }
        }
        // The computer owns Activity's wording and which events change it.
        if (feedChanged) refresh(PhoneContract.feed, socket)
    }

    private suspend fun result(decoded: PhoneFrame, socket: PhoneSocket) {
        val frame = decoded.frame
        val id = frame["id"].whole ?: throw PhoneError.InvalidReply
        calls.remove(id)?.let { (_, continuation) ->
            waitingSince.remove(id)
            val value = frame["value"]
            if (frame["ok"].flag && value != null) {
                // `save-unconfirmed`: the change is made, but the computer's disk did not confirm its save.
                if (frame["unconfirmed"].flag) say(PhoneMessages.`recordNotOnDisk`())
                continuation.resume(value)
            } else continuation.resumeWithException(PhoneError.Refused(
                frame["error"]["message"].text ?: frame["error"].text ?: PhoneMessages.`phoneSessionRequestRefused`(`computer` = _mac.value.name),
            ))
            return
        }
        val channel = pending.remove(id) ?: return
        waitingSince.remove(id)
        val value = frame["value"]
        if (!frame["ok"].flag || value == null) throw PhoneError.InvalidReply
        when (channel) {
            PhoneContract.cards -> {
                syncedCards = decoded.cards()
                if (drafts.cards(syncedCards)) readDrafts()
                attention.observeCards(syncedCards)
                saw(PhoneSnapshot.Cards(syncedCards))
            }
            PhoneContract.feed -> _feed.value = value
            PhoneRequest.`board`.raw -> {
                val answer = decoded.board()
                val waiting = boardDeltasWaiting.toList()
                boardDeltasWaiting.clear()
                // A gap the waiting deltas leave on the answer reads the board again.
                val folded = answer.applying(run = waiting)
                if (folded == null) order.gap(channel) else order.folded(channel)
                val board = folded ?: answer
                syncedBoard = board; saw(PhoneSnapshot.Board(board))
            }
            PhoneRequest.`conversationState`.raw -> value["busy"].bool?.let { _firstmateBusy.value = it; _firstmateObserved.value = true }
            PhoneRequest.`computers`.raw -> PhoneComputerPresence.list(value)?.let { _computers.value = it }
            PhoneRequest.`lastTurn`.raw -> { syncedTurn = value.takeUnless { it is JsonNull }; saw(PhoneSnapshot.Turn(syncedTurn)) }
            PhoneRequest.`firstRun`.raw -> _firstRun.value = PhoneFirstRun.read(value)
        }
        markReady(channel)
        if (order.finish(channel)) refresh(channel, socket)
    }

    private fun supersede(channel: String) {
        order.finish(channel)
        pending.entries.firstOrNull { it.value == channel }?.key?.let { pending.remove(it); waitingSince.remove(it) }
        markReady(channel)
    }

    private fun markReady(channel: String) {
        ready += channel; owed -= channel
        if (initialReads.all { it in ready }) caughtUp = true
        if (!reachReads.all { it in ready }) return
        val reached = contact != PhoneReach.InReach
        serving?.let { _reachedAddress.value = it }
        setContact(PhoneReach.InReach)
        if (missed) { missed = false; _taps.tryEmit(Unit) }
        if (reached) {
            reaches += 1
            _reachCount.value = reaches
            followers.welcome()
            onSecretsChanged?.invoke()
            waitingReads.wake()
            readDrafts()
            grouping.reached()
            sites.reached()
            handUsage()
            attention.sendOwedSightings()
            strip.reached()
            panels.reached()
            onReached?.invoke()
            moveReach.giveAddress()
            serving?.let { address ->
                val preferred = PhoneAddresses.preferred(_mac.value.addresses + address).take(25)
                if (preferred != _mac.value.addresses) updateMac(_mac.value.copy(addresses = preferred))
            }
        }
        settleCatchUp()
    }

    /** The catch-up ends once every first read has answered and the replay's last push is shown. */
    private fun settleCatchUp() {
        if (contact != PhoneReach.InReach || !caughtUp || sequence < welcomeSeq || held != null) return
        shownOnConnection = true
        tellShown()
        _catchingUp.value = null
        settleReach()
    }

    /** The computer's catch-up line hears how long this connection's catch-up took to show, by this phone's clock. */
    private fun tellShown() {
        val sent = helloSent ?: return
        val socket = socket ?: return
        helloSent = null
        if (!homeHearsShown) return
        runCatching { send(PhoneJson.obj("t" to JsonPrimitive("shown"), "ms" to JsonPrimitive(maxOf(0L, now() - sent))), socket) }
    }

    /** The screens change once, when the replay's pushes are read: what they showed stays until then. */
    private fun showHeld() {
        if (held == null) return
        foldHeldBoard()
        val catchUp = held ?: return
        held = null
        catchUp.busy?.let { _firstmateBusy.value = it; _firstmateObserved.value = true }
        catchUp.computers?.let { _computers.value = it }
        if (catchUp.cardsChanged) {
            if (drafts.cards(syncedCards)) readDrafts()
            attention.observeCards(syncedCards)
        }
        refold()
        strip.readStrip()
        if (catchUp.panelPushes.isNotEmpty()) onPanelPush?.invoke(catchUp.panelPushes.toList())
    }

    /** Applies the held board deltas with one sort. A change waiting on the computer has already seen each one. */
    private fun foldHeldBoard() {
        val catchUp = held ?: return
        if (catchUp.deltas.isEmpty()) return
        val run = catchUp.deltas.toList()
        catchUp.deltas.clear()
        val next = syncedBoard?.applying(run) ?: return
        syncedBoard = next
        saw(PhoneSnapshot.Board(next), show = false)
    }

    /**
     * A delta the board held cannot take resyncs from a full read. A read already out answers with the board as the
     * computer read it, which a push can reach the phone before, so the delta waits to fold onto that answer and only a
     * gap it leaves reads the board again: a second whole read doubled a large board's first read and, still out when the
     * phone went away, changed the board again after its catch-up showed (INF-14706).
     */
    private suspend fun resyncBoard(delta: PhoneBoardDelta, socket: PhoneSocket) {
        if (PhoneRequest.`board`.raw in pending.values) { boardDeltasWaiting += delta; return }
        refresh(PhoneRequest.`board`.raw, socket)
    }

    private suspend fun refresh(channel: String, socket: PhoneSocket) {
        if (channel in pending.values) { order.invalidate(channel); return }
        nextId += 1
        pending[nextId] = channel; waitingSince[nextId] = now()
        // The board leaves out its closed rows until Tasks shows Done, a search or a tag.
        val args = if (channel == PhoneRequest.`board`.raw && homeLeavesClosed && !closedRowsWanted) {
            JsonArray(listOf(PhoneJson.obj("closed" to JsonPrimitive(false))))
        } else JsonArray(emptyList())
        send(PhoneJson.obj("t" to JsonPrimitive("invoke"), "id" to JsonPrimitive(nextId), "channel" to JsonPrimitive(channel), "args" to args), socket)
    }

    private fun send(value: JsonObject, socket: PhoneSocket) = socket.send(PhoneJson.write(value))

    /**
     * Tasks shows Done, a search or a tag, or a key names a row the first read left out, so the closed rows are read
     * now, and every board read on this connection reads them too.
     */
    fun readClosedRows() {
        if (closedRowsWanted) return
        closedRowsWanted = true
        val socket = socket ?: return
        if (syncedBoard?.closedLeftOut == null || contact != PhoneReach.InReach) return
        scope.launch { runCatching { refresh(PhoneRequest.`board`.raw, socket) }.onFailure { if (it is CancellationException) throw it } }
    }

    private val moveReach = PhoneSessionMoveReach(
        scope, dialer, tailscale, now, { _mac.value }, { removed }, { serving }, { _access.value }, ::updateMac, ::start,
        { channel, args -> read(channel, args) }, { channel, args -> change(channel, args) },
    )

    /**
     * Reach it at another address, while the computer is out of reach: the typed address is dialed once, pinned to the
     * kept key, and only an address that answered with it is kept, first in the saved addresses; the phone then dials
     * again at once. The address joins the record as it is after the dial, and only while it still keeps the key the dial
     * was pinned to.
     */
    suspend fun reachAt(text: String): PhoneMoveReach.Outcome = moveReach.reachAt(text)

    private fun updateMac(next: JoinedMac) {
        _mac.value = next
        onMacChanged?.invoke(next)
    }

    // MARK: asks and changes

    /** A read of the computer's; no read is queued or retried, and one sent while out of reach fails at once. */
    suspend fun read(channel: String, args: List<JsonElement> = emptyList()): JsonElement = invoke(channel, changes = false, args)

    private val waitingReads = PhoneSessionWaitingReads({ contact }, { reaches }, { removed },
        { channel, args -> invoke(channel, changes = false, args) })

    /** A card's own file, which waits for In reach (`PhoneSessionWaitingReads.cardFile`). */
    suspend fun readCardFile(channel: PhoneCardRequest, args: List<JsonElement>): JsonElement = waitingReads.cardFile(channel, args)

    /** One picture the captain sent; null when it cannot be read (`PhoneSessionWaitingReads.sentPicture`). */
    suspend fun sentPicture(sent: PhoneSentPictures, number: Int): PhoneSentPictureRead? = waitingReads.sentPicture(sent, number)

    /** One of the asks a panel's page makes (`PhoneSessionPanels.ask`). */
    suspend fun panelAsk(channel: PhonePanelRequest, args: List<JsonElement>): JsonElement = panels.ask(channel, args)

    /**
     * A change the computer makes, which is never queued or retried. A lost reply is an unknown outcome
     * (`PhoneError.Unconfirmed`), never a failure the phone may send again.
     */
    suspend fun change(channel: PhoneCardRequest, args: List<JsonElement>): JsonElement = invoke(channel.raw, changes = true, args)

    suspend fun change(channel: PhoneRequest, args: List<JsonElement>): JsonElement = invoke(channel.raw, changes = true, args)

    /**
     * A read or change of the computer's by its contract name. `waits` false is for an answer that comes only once
     * something outside the computer happened, such as a sign-in's once the browser is back, so its wait never counts
     * toward the computer having stopped answering.
     */
    suspend fun ask(channel: PhoneRequest, args: List<JsonElement> = emptyList(), waits: Boolean = true): JsonElement =
        invoke(channel.raw, changes = channel.changes, args, waits)

    /**
     * A change shown at the tap: `kind` is drawn over the computer's snapshot at once and kept until the computer's own
     * snapshot holds it; a refusal takes it back and says why, and `restore` puts back what the tap cleared.
     * `taps` plays the soft tap once the computer accepted it, as the iPhone does for a footer choice or a reply.
     */
    suspend fun change(kind: PhoneIntent.Kind, channel: PhoneCardRequest, args: List<JsonElement>, restore: (() -> Unit)? = null, taps: Boolean = false): JsonElement =
        tapChanges.shown(kind, channel.raw, args, restore, taps)

    /** A message, a start, a stop or a steer shown at the tap, as a card's change is. */
    suspend fun change(kind: PhoneIntent.Kind, channel: PhoneRequest, args: List<JsonElement>, restore: (() -> Unit)? = null): JsonElement =
        tapChanges.shown(kind, channel.raw, args, restore, taps = false)

    /** Takes back the newest message (`PhoneSessionTapChanges.takeBack`). */
    suspend fun takeBack(ask: String) = tapChanges.takeBack(ask)

    private val reports = PhoneSessionReports(isSample, { contact }, { _homeTakesReports.value }, { _access.value },
        { channel, args -> ask(channel, args) })

    /** Why a Report sheet's Send waits now, or null when it can go (`PhoneSessionReports.waits`). */
    val reportWaits: PhoneOutputReport.Line? get() = reports.waits

    suspend fun reportPreview(target: PhoneOutputReport.Target): PhoneOutputReport.Preview? = reports.preview(target)

    suspend fun report(target: PhoneOutputReport.Target, reason: PhoneOutputReport.Reason, device: PhoneDiagnosticDevice): PhoneOutputReport.Line =
        reports.send(target, reason, device)

    /** Reads the card links and their counts again, as the computer comes back in reach; one it cannot answer keeps what it had. */
    private suspend fun readCardLinks() {
        if (homeSharesCards) runCatching { PhoneCardLinks.View.read(ask(PhoneRequest.`cardLinks`))?.let { _cardLinks.value = it } }
            .onFailure { if (it is CancellationException) throw it }
        if (homeCountsLinkInput) runCatching { PhoneCardLinks.counts(ask(PhoneRequest.`cardLinkCounts`))?.let { _cardLinkCounts.value = it } }
            .onFailure { if (it is CancellationException) throw it }
    }

    private val linkAsks = PhoneSessionLinkAsks { channel, args -> ask(channel, args) }

    /** The share sheet's asks of the computer (`PhoneSessionLinkAsks`). */
    suspend fun cardShareState(cardId: String): PhoneCardLinks.ShareState? = linkAsks.shareState(cardId)

    suspend fun sharePreview(cardId: String, choices: PhoneCardLinks.Choices?, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Preview> =
        linkAsks.preview(cardId, choices, look)

    /** What posts and chats would show for the link; null when the computer or the share service offers no preview. */
    suspend fun linkPost(cardId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Post? =
        if (homePreviewsLinks) linkAsks.post(cardId, choices, look) else null

    suspend fun switchLinkPosts(on: Boolean): Boolean = linkAsks.switchPosts(on)

    suspend fun createLink(cardId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Link> =
        linkAsks.create(cardId, choices, look)

    suspend fun updateLink(linkId: String, choices: PhoneCardLinks.Choices, look: JsonObject): PhoneCardLinks.Answer<PhoneCardLinks.Link> =
        linkAsks.update(linkId, choices, look)

    suspend fun endLink(linkId: String): PhoneCardLinks.Answer<Unit> = linkAsks.end(linkId)

    suspend fun showDecision(linkId: String, on: Boolean): PhoneCardLinks.Answer<PhoneCardLinks.Link> = linkAsks.showDecision(linkId, on)

    suspend fun cardLinkInput(cardId: String): PhoneCardLinks.Input? = linkAsks.input(cardId)

    suspend fun removeLinkNote(cardId: String, noteId: String): Boolean = linkAsks.removeNote(cardId, noteId)

    private fun readTurn() {
        val live = socket ?: return
        scope.launch { runCatching { refresh(PhoneRequest.`lastTurn`.raw, live) }.onFailure { if (it is CancellationException) throw it } }
    }

    /** A message that replaces the newest one (`PhoneSessionTapChanges.replace`). */
    suspend fun replace(ask: String, send: PhoneIntent.Kind, args: List<JsonElement>, restore: (() -> Unit)? = null): JsonElement =
        tapChanges.replace(ask, send, args, restore)

    /** Turns Home to a card, as a row of Tasks or a line of Activity asks. */
    fun show(card: String) {
        shows += 1
        _shownCard.value = PhoneShown(card, shows)
    }

    /** True the first time a window answers `ask`; no later window of this app turns to it again. */
    fun answerShow(ask: PhoneShown): Boolean = (ask.id > answeredShow).also { if (it) answeredShow = ask.id }

    /** Brings a card put aside back to Home, on the phone at once and on every computer once it accepts. */
    suspend fun bringBack(card: String) {
        change(PhoneIntent.Kind.BringBack(card), PhoneCardRequest.`minimize`, listOf(JsonPrimitive(card), JsonPrimitive(false)))
    }

    /**
     * Brings a card held off the stack forward (`PhoneCard.comesForward`): the computer puts it on the stack on every
     * screen and turns Home to it (`open_card_shown`), as a window's bring forward does.
     */
    suspend fun bringForward(card: String) {
        change(PhoneCardRequest.`show`, listOf(JsonPrimitive(card)))
    }

    /** Words the phone itself says in the change notice, such as an answer the card needs before its default choice. */
    fun say(words: String, place: String? = null) {
        _changeNotice.value = PhoneChangeNotice(words, place)
    }

    /**
     * Runs a screen's change on the session's own scope, so it outlives the card or screen that made it: a card that
     * leaves at the tap must still hear its refusal.
     */
    fun launch(block: suspend PhoneSession.() -> Unit): Job = scope.launch { block() }

    fun noticeShown(notice: PhoneChangeNotice) {
        if (_changeNotice.value?.id == notice.id) _changeNotice.value = null
    }

    /** The person opened or dismissed the new card's notice; a newer card's notice that replaced it stays. */
    fun dismissNotice(notice: PhoneNotice) = attention.dismissNotice(notice)

    /**
     * The person read this card's current update: its body drew while it was shown at rest. N new and the row's marks
     * skip it at once, before the home's own mark returns.
     */
    fun markSeen(card: PhoneCard) = attention.markSeen(card)

    /** Reads a closed card again, as `inf:cards:past` gives it, and keeps it first among the past cards; one gone reads nothing. */
    suspend fun readPast(id: String) {
        val value = read(PhoneCardRequest.`past`.raw, listOf(JsonPrimitive(id)))
        if (value is JsonNull) return
        val card = PhoneCard.read(value, _mac.value.name)
        _pastCards.value = listOf(card) + _pastCards.value.filter { it.id != id }
    }

    /**
     * Reads a card's thread; its pushes keep it current while the card is open. Each copy is the whole thread and an
     * answer can land after the push of a line written since, so one a push replaced while it was out is dropped: it
     * would take that line away.
     */
    suspend fun readThread(id: String) {
        val atAsk = syncedThreads[id]
        val value = read(PhoneCardRequest.`thread`.raw, listOf(JsonPrimitive(id)))
        if (syncedThreads[id] !== atAsk) return
        // A push of this thread that waits for a moving card is applied after this answer, so an answer newer than that push
        // would show and then go back; the push's own successor brings what is newer.
        if (moving.waiting.any { it.frame["channel"].text == "inf:cards:thread" && it.frame["payload"]["cardId"].text == id }) return
        syncedThreads = syncedThreads + (id to value)
        saw(PhoneSnapshot.Thread(id, value))
    }

    /** Hands the computer this phone's card alert registration, or null to stop; true when the computer kept it. */
    suspend fun handPush(registration: PhonePushRegistration?): Boolean {
        val answer = invoke(PhoneRequest.`devicesPush`.raw, changes = false, listOf(registration?.argument ?: JsonNull))
        return answer["kept"].flag
    }

    /** Leave: the computer forgets this phone, which waits for its answer while in reach. */
    suspend fun leave() {
        val socket = socket
        if (contact != PhoneReach.InReach || socket == null || leave != null) throw PhoneError.Unavailable
        val done = CompletableDeferred<Unit>()
        leave = done; leaveStarted = now()
        try {
            send(PhoneJson.obj("t" to JsonPrimitive("leave")), socket)
            done.await()
        } finally { leave = null; leaveStarted = null }
    }

    private fun finishLeave(error: Throwable?) {
        val done = leave ?: return
        if (error == null) done.complete(Unit) else done.completeExceptionally(error)
    }

    /**
     * Notes the level the crew scene settled at, `full`, `light` or `lean`, as one usage event from a phone of kind
     * `device`: it waits in memory until the computer is in reach, then is handed over once (docs/sharing.md).
     */
    fun noteSceneLevel(level: String, device: PhoneDiagnosticDevice) {
        val version = appVersion ?: return
        if (removed || version.isEmpty()) return
        usageWaiting.note(PhoneDiagnosticEvent.`sceneLevel`, device, level, wall())
        handUsage()
    }

    /**
     * Hands every waiting event to a computer in reach. One that does not take them, or that this phone may only read
     * from, is sent nothing and keeps nothing. A lost answer is never sent again.
     */
    private fun handUsage() {
        val version = appVersion ?: return
        if (contact != PhoneReach.InReach || socket == null) return
        if (!homeTakesSceneLevel || _access.value != "full") { usageWaiting.drop(); return }
        for (argument in usageWaiting.handOver(version)) {
            scope.launch { runCatching { invoke(PhoneDiagnosticEvent.request, changes = true, args = listOf(argument)) } }
        }
    }

    private suspend fun invoke(channel: String, changes: Boolean, args: List<JsonElement>, waits: Boolean = true): JsonElement {
        if (changes) return sendCall(channel, true, args, waits)
        return followers.ask(channel, args) { sendCall(channel, false, args, waits) }
    }

    private suspend fun sendCall(channel: String, changes: Boolean, args: List<JsonElement>, waits: Boolean): JsonElement {
        val socket = socket
        if (contact != PhoneReach.InReach || socket == null || removed) throw PhoneError.Unavailable
        if (changes && !(messagesWhileReading && plainWords(channel, args)) && !(homeUpdates && PhoneSessionHomeUpdate.homeUpdateAsk(channel, args))) {
            changeRefusal?.let { throw PhoneError.Refused(it) }
        }
        nextId += 1
        val id = nextId
        val text = PhoneJson.write(PhoneJson.obj("t" to JsonPrimitive("invoke"), "id" to JsonPrimitive(id), "channel" to JsonPrimitive(channel), "args" to JsonArray(args)))
        if (overLimit(text, minOf(PhoneContract.maxFrameBytes, PhoneSocket.MOST_BYTES))) throw PhoneError.Refused(PhoneMessages.`phoneComposerTooLong`())
        return suspendCancellableCoroutine { continuation ->
            calls[id] = changes to continuation
            if (waits) waitingSince[id] = now()
            // A cancelled read stops waiting at once and its late answer finds no call; a change keeps waiting, since
            // its outcome is the computer's to report.
            continuation.invokeOnCancellation { if (!changes) { calls.remove(id); waitingSince.remove(id) } }
            try { socket.send(text) } catch (_: Throwable) { failCall(id) }
        }
    }

    private fun failCall(id: Int) {
        val (changes, continuation) = calls.remove(id) ?: return
        waitingSince.remove(id)
        if (changes) {
            continuation.resumeWithException(PhoneError.Unconfirmed)
        } else continuation.resumeWithException(PhoneError.Unavailable)
    }

    /** The connection ended: no answer still owed arrives, and the computer ended the phone's call with it. */
    private fun failCalls() {
        // Cancel the read attempt before Unavailable can fail its parent and unregister the screen.
        followers.lost()
        call.dropped()
        calls.keys.toList().forEach(::failCall)
    }

    private fun clearContent() {
        waitingReads.wake()
        moving.drain()
        syncedCards = emptyList(); syncedThreads = emptyMap(); ledger.clear(); restorers.clear()
        syncedBoard = null; asks.clear()
        attention.clear()
        _cards.value = emptyList(); _threads.value = emptyMap(); _pastCards.value = emptyList(); _taskBoard.value = null; _computers.value = emptyList(); _intents.value = emptyList(); _feed.value = null; _lastTurn.value = null; syncedTurn = null; _firstRun.value = null
        strip.clear()
    }

    private fun readDrafts() {
        if (!homeKeepsDrafts || contact != PhoneReach.InReach) return
        scope.launch {
            val value = runCatching { read(PhoneCardRequest.`drafts`.raw) }.getOrNull() ?: return@launch
            if (homeKeepsDrafts) drafts.welcome(value.list.mapNotNull(PhoneCardDraft::read))
        }
    }

    /** A task's whole record, which also settles a start, finish or stop shown at the tap. */
    suspend fun readDetail(id: String): JsonElement =
        read(PhoneRequest.`detail`.raw, listOf(JsonPrimitive(id))).also { saw(PhoneSnapshot.Task(it)) }

    /**
     * The Crewmate tab's transcript, which also settles a steer shown at the tap; null when `holding`, the transcript
     * the record already draws, still stands. Only a computer that lists `crewmate-transcript-held` is told its
     * revision, since an older one refuses a second argument.
     */
    suspend fun readCrew(id: String, holding: PhoneCrew? = null): PhoneCrew? {
        val held = holding?.takeIf { it.taskId == id }
        val revision = held?.revision
        val args = if (revision != null && homeHoldsTranscripts) listOf(JsonPrimitive(id), JsonPrimitive(revision)) else listOf(JsonPrimitive(id))
        val value = read(PhoneRequest.`crew`.raw, args)
        val answer = try { PhoneCrewRead.read(value) } catch (_: Exception) { throw PhoneError.InvalidReply }
        val standing = answer.standing(held)
        // A tail that does not follow the lines held is read again whole.
        if (answer is PhoneCrewRead.tail && standing == null) return readCrew(id)
        standing?.let { saw(PhoneSnapshot.Crew(it)) }
        return if (answer is PhoneCrewRead.unchanged) null else standing
    }

    /** Settles the ledger against a snapshot the home sent, and says why each change it contradicts was taken back. */
    private fun saw(snapshot: PhoneSnapshot, show: Boolean = true) {
        val before = ledger.intents.map { it.id }
        val contradicted = ledger.saw(snapshot, welcomes)
        contradicted.forEach { restorers.remove(it.id)?.invoke() }
        val after = ledger.intents.mapTo(HashSet()) { it.id }
        before.filterNot(after::contains).forEach { restorers.remove(it) }
        _intents.value = ledger.intents
        contradicted.lastOrNull()?.let { _changeNotice.value = PhoneChangeNotice(PhoneError.Unconfirmed.message.orEmpty(), it.place) }
        if (!show) return
        refold()
        // A card's press, a line under a card or a message each change the rounds; cards and threads push for the first two.
        if (snapshot is PhoneSnapshot.Cards || snapshot is PhoneSnapshot.Thread || snapshot is PhoneSnapshot.Turn) strip.readStrip()
    }

    /**
     * The phone's project focus as the conversation's reads ask for it (docs/project-focus.md): null for All projects and
     * until the board is read. A focus that moves off the one the strip was read for reads the strip again, and so does
     * one that moves while a read is out: that read, for the focus left, will not show, and the page it would have
     * replaced may predate a change it was asked for.
     */
    fun focusConversation(project: String?) = strip.focusConversation(project)

    private fun refold() {
        _intents.value = ledger.intents
        // The last turn shows as soon as it is read, as it did before it held marks, catch-up or not.
        _lastTurn.value = PhoneIntentFold.lastTurn(syncedTurn, ledger.intents)
        // The strip reads the folded turn, so a message taken back shows struck there at the tap too.
        strip.folded(_lastTurn.value)
        if (held != null) return
        _cards.value = PhoneIntentFold.cards(syncedCards, ledger.intents, _cards.value)
        _threads.value = PhoneIntentFold.threads(syncedThreads, ledger.intents)
        _taskBoard.value = PhoneIntentFold.board(syncedBoard, ledger.intents)
    }


    companion object {
        private val CARD_PUSHES = setOf("inf:cards", "inf:cards:thread", "inf:card-links", "inf:card-link-input")

        /**
         * The sample: every read and change goes to a home on this phone, so the app's own views draw it, and nothing
         * dials a computer or uses this phone's key.
         */
        fun sample(scope: CoroutineScope, home: PhoneSampleHome = PhoneSampleHome()): PhoneSession =
            PhoneSession(home.mac, { throw PhoneError.Unavailable }, scope, sampleHome = home)

        /** Two missed heartbeats: In reach may stay this long on a quiet connection. */
        const val PATIENCE_MS = 20_000L
        /** How long the phone waits on an answer before the silence counts, while a greeting or read is out. */
        const val ANSWER_WAIT_MS = 40_000L
        const val REOPEN_ANSWER_MS = 5_000L
        /** The longest wait between failed rounds, so a computer that comes back is found within 15 seconds. */
        const val LONGEST_WAIT_MS = 14_000L
        /** The private network's lead over the other addresses, so it wins when both answer (RFC 8305's attempt delay). */
        const val PRIVATE_LEAD_MS = 250L
        const val DIAL_LIMIT_MS = 10_000L
        const val LEAVE_WAIT_MS = 15_000L
        /** How long a session the app left keeps its connection: about the background time iOS gives the iPhone app. */
        const val AWAY_KEEP_MS = 30_000L

        /** Plain words to the first mate, the one change a computer that hears them takes from a phone reading only. */
        internal fun plainWords(channel: String, args: List<JsonElement>): Boolean {
            if (channel != PhoneRequest.`converse`.raw || args.size != 1) return false
            val words = (args[0] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return false
            return words.isNotBlank()
        }

        /** 2, 4, 8 seconds and so on between failed rounds, each up to a quarter longer at random, never past `LONGEST_WAIT_MS`. */
        fun wait(attempt: Int, random: Double): Long {
            val doubling = 2.0.pow(min(maxOf(attempt, 1), 5))
            return (min(LONGEST_WAIT_MS / 1000.0, doubling * random) * 1000).toLong()
        }
    }
}

/** A card a screen or the computer showed; `id` tells two shows of the same card apart. */
data class PhoneShown(val card: String, val id: Long)
