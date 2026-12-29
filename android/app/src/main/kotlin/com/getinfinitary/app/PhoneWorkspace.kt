package com.getinfinitary.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.ime
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.foundation.focusable
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.getinfinitary.kit.PhoneMessageHint
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSettingsPlace
import com.getinfinitary.kit.PhoneNotice
import com.getinfinitary.kit.PhoneOwnThemes
import com.getinfinitary.kit.PhoneChrome
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.getinfinitary.app.scene.CharacterReactions
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.app.scene.SceneRenderer
import com.getinfinitary.app.scene.SceneSurface
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/** How long a card the computer raised for this phone may take to arrive among its cards, in milliseconds. */
private const val RAISED_CARD_WAIT_MS = 10_000L

/**
 * The workspace's tabs, in the strip's order; Ctrl or Meta with 1 to 4 reaches each from a keyboard. Panels shows only
 * while the computer has panels to draw (`PanelsModel.available`).
 */
enum class PhoneTab(val tag: String, val key: Key) {
    Home("tab-home", Key.One), Tasks("tab-tasks", Key.Two), Activity("tab-activity", Key.Three), Panels("tab-panels", Key.Four);

    val title: String
        get() = when (this) {
            Home -> PhoneMessages.`phoneTabHome`()
            Tasks -> PhoneMessages.`phoneTabTasks`()
            Activity -> PhoneMessages.`phoneTabActivity`()
            Panels -> PhoneMessages.`phoneTabPanels`()
        }

    val icon: ImageVector
        get() = when (this) {
            Home -> PhoneIcons.home
            Tasks -> PhoneIcons.tasks
            Activity -> PhoneIcons.activity
            Panels -> PhoneIcons.panels
        }
}

/** The sheet over the workspace, one at a time. */
enum class PhoneSheet { None, Settings, Computer, Filter, Conversation }

/**
 * The joined computer's workspace, the iPhone's `PhoneWorkspace`: Home, Tasks and Activity under one floating top bar.
 * A compact window shows one tab at a time, picked in the bar's strip; a wide one (`PhoneLayout.wide`) keeps Tasks or
 * Activity in a sidebar beside Home. The reach line and the project's focus row sit under the bar on every tab, and the
 * change notice floats under it; on a compact window's Tasks and Activity a new card's notice floats at the top of the
 * list while no record is open there. A task's record opens over the list it was opened from, and back closes it first.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
fun PhoneWorkspace(
    home: PhoneHome,
    session: PhoneSession,
    appearance: PhoneAppearance?,
    scene: CrewSceneHost = LocalContext.current.let { context -> remember(session) { CrewSceneHost(context, session) } },
) {
    val palette = LocalPalette.current
    val drawn = LocalDrawn.current
    SideEffect { drawn("workspace") }
    val reach by session.reach.collectAsState()
    val overTailscale by session.overTailscale.collectAsState()
    val notice by session.changeNotice.collectAsState()
    val arrival by session.notice.collectAsState()
    val density = LocalDensity.current
    // The reach line's and the focus row's height under the bar, which the new card's notice sits below.
    var underBar by remember { mutableStateOf(0.dp) }
    val haze = remember { HazeState() }
    // The captain's full-screen cards: the bottom row and what reading steps aside (`HomeChrome`).
    val chrome = remember { HomeChrome() }
    // A card's sound clip pauses when the captain leaves the app, as on the iPhone; their next press plays it on.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { CardSound.pause() }
    val call by session.call.shown.collectAsState()
    val window = LocalActivity.current
    // Android keeps the microphone from an app out of sight, so a call ends as the captain leaves; a window made again
    // for a new appearance or language is no leaving.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (window?.isChangingConfigurations != true) session.call.left() }
    // Another computer's workspace takes this one's place while this computer's session lives on: no call stays behind unseen.
    DisposableEffect(session) { onDispose { if (window?.isChangingConfigurations != true) session.call.hangUp() } }
    val bodies = remember { mutableStateMapOf<String, Int>() }
    // Home's card bodies wait here while another tab shows, so each card comes back with what it drew, as on the iPhone.
    val keeper = remember(session) { CardBodyKeeper() }
    DisposableEffect(keeper) { onDispose { keeper.close() } }
    val typing = remember { CardTyping() }
    val fieldPhotos = remember(session) { CardFieldPhotos() }
    LaunchedEffect(session) { session.cards.collect { cards -> fieldPhotos.keepOnly(cards.filterNot { it.isPast }.mapTo(mutableSetOf()) { it.id }) } }
    val largest by produceState(PhoneGpu.PROMISED_TEXTURE) { value = withContext(Dispatchers.Default) { PhoneGpu.largestTexture } }
    DisposableEffect(scene) { onDispose { scene.release() } }
    val google = remember(session) { home.google(session) }
    var tab by rememberSaveable { mutableStateOf(PhoneTab.Home) }
    var rail by rememberSaveable { mutableStateOf(PhoneTab.Tasks) }
    var record by rememberSaveable { mutableStateOf<String?>(null) }
    // A record a crewmate's summary opened on a compact window's Home: it covers the window, as the iPhone's sheet over
    // the scene does, and closing it goes back to the scene. A wide window opens it in the sidebar instead.
    var sceneRecord by rememberSaveable { mutableStateOf<String?>(null) }
    // The task whose record is on screen, which a related key may have moved from `record`; null while no record shows.
    // Only a send and a call read it, outside composition, so a record opening or closing recomposes nothing here.
    var recordTask by remember { mutableStateOf<String?>(null) }
    var sheet by rememberSaveable { mutableStateOf(PhoneSheet.None) }
    // The Conversation's view and the card one of its tiles opened, kept while it is away so it comes back as it was left.
    val conversation = rememberSaveable(saver = ConversationKept.Saver) { ConversationKept() }
    // The computer's card in view on Home, null with none or a panel's own; a tile's card leaving it brings the
    // Conversation back.
    var homeCard by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    // The Settings page a panel's pointing opened Settings at.
    var settingsAt by remember { mutableStateOf<PhoneSettingsPlace?>(null) }
    // Whether the window is wide, as the layout below last measured it: on a compact phone a record stays set while
    // Home is shown, and Back or Escape there must not close a record nobody can see.
    var wideWindow by remember { mutableStateOf(false) }
    // Compose hands key events only to a focused node and its ancestors, and focuses nothing once the focused node
    // leaves: when the focused field leaves with its tab or record, or any focused control leaves, such as the Tasks
    // search's field on Close search or Escape, the workspace itself takes focus so its shortcuts keep working. An open
    // record takes focus itself, inside the workspace, so its own keys (Ctrl+C, Escape) and the workspace's both reach it.
    val keys = remember { FocusRequester() }
    var holdsFocus by remember { mutableStateOf(false) }
    // Ctrl+Shift+K's way down: the keyboard goes and the workspace takes the field's focus, so its keys keep working.
    val view = LocalView.current
    val softKeyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    fun keyboardDown() {
        softKeyboard?.hide()
        if (runCatching { keys.requestFocus() }.isFailure) focusManager.clearFocus()
    }
    // A phone left on the table during a call stays awake, as it does on a phone call with the loudspeaker on.
    DisposableEffect(call.on) { view.keepScreenOn = call.on; onDispose { view.keepScreenOn = false } }
    // Filter opened from the keys starts on its checked row, for the arrows to move from; opened by a tap it does not.
    var filterFromKeys by remember { mutableStateOf(false) }
    fun openFilter(fromKeys: Boolean) { filterFromKeys = fromKeys; sheet = PhoneSheet.Filter }
    val draft = rememberMessageDraft()
    // This device's own layout choices (docs/android.md, "Tablets and foldables").
    val foldPrefs = LocalFoldPrefs.current ?: remember { PhoneFoldPrefs(MemorySaved()) }
    val split by foldPrefs.split.collectAsState()
    val maximizedChoice by foldPrefs.maximized.collectAsState()
    val panelsChoice by foldPrefs.panels.collectAsState()
    // A stylus in use moves the message box to the top while Move the message box for a stylus is on (`PhoneStylus`).
    val stylus = remember(foldPrefs) { PhoneStylus(saw = foldPrefs::sawStylus) }
    val stylusChoice by foldPrefs.stylusTop.collectAsState()
    val windowFolds = LocalFolds.current
    // Whether a field in the panel holds the focus: Tasks' search, a record's steer box or a panel's page.
    var panelFocused by remember { mutableStateOf(false) }
    // The card the stage shows, which the message box names as its hint.
    var inView by remember { mutableStateOf<PhoneCard?>(null) }
    fun cardInFront() = PhoneMessageHint.fields(inView, recordTask)["visibleCardId"]
    LaunchedEffect(session) { snapshotFlow { cardInFront() }.collect { session.call.show(it) } }
    val dial = rememberPhoneCallDial(session, ::cardInFront)
    val offersCall = offersCall(session)
    val pagerKeys = remember { PagerKeys() }
    val swipe = appearance?.swipeToDecide?.collectAsState()?.value == true
    // A press of the find key asks the list to open its search and take focus, even when Tasks is already shown; the list
    // answers the ask once, so Tasks shown again later does not open a search closed since.
    var findAsked by remember { mutableStateOf(false) }
    // Tasks keeps its open groups, search, tag and place while a record or another tab takes its place, as the iPhone's
    // list does under its record: leaving the layout would otherwise drop what it remembers.
    val panes = rememberSaveableStateHolder()
    val focus = rememberProjectFocus(session)
    // The message area's rounds are read for the project focus, as the iPhone's `conversationFocus`: a computer that
    // keeps no board names no project to read for, so the read takes every project's rounds.
    val conversationFocus = focus.conversation
    LaunchedEffect(session, conversationFocus) { session.focusConversation(conversationFocus) }
    val mac by session.mac.collectAsState()
    val worksOwnThemes by session.homeWorksOwnThemes.collectAsState()
    // The person's own themes, worked out on the computer, are read each time it comes into reach, as the iPhone does.
    LaunchedEffect(session, worksOwnThemes, mac.pin) {
        session.follow {
            if (appearance == null || !worksOwnThemes) return@follow
            attempt { session.read(PhoneRequest.`ownThemes`.raw) }
                .onSuccess { appearance.heard(PhoneOwnThemes.answer(it), mac.pin) }
        }
    }
    // INF-14053: a phone that has not chosen its own crew grouping starts from the computer's, once.
    val heardGrouping by session.crewGrouping.collectAsState()
    LaunchedEffect(heardGrouping) { appearance?.heardCrewGrouping(heardGrouping) }
    val phoneGrouping = appearance?.crewGrouping?.collectAsState()?.value
    val context = LocalContext.current
    val panels = remember(session) { PanelsModel(session, context) }
    DisposableEffect(panels) { onDispose { panels.release() } }
    LifecycleResumeEffect(panels) {
        panels.active = true
        onPauseOrDispose { panels.active = false }
    }
    // The captain's glass answer: frost while the scene keeps Full or Light, the solid panel at Lean.
    val frosted = rememberFrost() && PhoneGpu.bodiesFit(bodies.values + panels.pageHeights.map { (it * density.density).toInt() }, largest) && scene.kept.value.frosts
    val servesPanels by session.servesPanels.collectAsState()
    LaunchedEffect(panels, servesPanels) { panels.run() }
    SideEffect { panels.focus = focus.focus }
    // The panels' own cards sit after the computer's cards; the project filter leaves them be, as the desktop's stack does.
    val stage by session.cards.collectPart(focus, panels) { cards -> focus.cards(onStage(cards)) + panels.stackCards }
    val stageIds = stage.map { it.id }
    SideEffect { keeper.onStage(stage) }
    val lastStage = remember(session) { arrayOf(stageIds) }
    LaunchedEffect(stageIds) {
        // The last-card fidget: a stage this phone's own presses emptied has the crew scene it uncovers fidget once.
        if (stageIds.isEmpty() && CharacterReactions.clearedByPress(lastStage[0])) CharacterReactions.fidgetOnNextSight()
        lastStage[0] = stageIds
    }
    LaunchedEffect(palette.background) {
        val color = palette.background
        scene.renderer.setBackground(SceneRenderer.SceneBackground(color.red.toDouble(), color.green.toDouble(), color.blue.toDouble()))
    }

    fun openTask(id: String) { record = id }
    // A card shown from a row or a line, or from the computer, is on Home: a compact window turns to it.
    val shownCard by session.shownCard.collectAsState()
    // A closed card the computer opened again stands alone on Home, read-only, until it is hidden, another card is shown or
    // the stage holds it again (the iPhone's `past`). The session reads it before it shows it. Each ask is answered once, and
    // the session, which outlives a closed window, remembers which: a window made again for a new appearance keeps its tab
    // and its past card, or keeps it hidden, and a window opened after the last one closed starts on the open cards.
    val pastCards by session.pastCards.collectAsState()
    var pastId by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(shownCard) {
        val ask = shownCard ?: return@LaunchedEffect
        if (!session.answerShow(ask)) return@LaunchedEffect
        tab = PhoneTab.Home
        sceneRecord = null
        pastId = ask.card.takeIf { id -> id !in stageIds && session.pastCards.value.any { it.id == id } }
    }
    LaunchedEffect(stageIds) { pastId?.let { if (it in stageIds) pastId = null } }
    val past = pastId?.let { id -> pastCards.firstOrNull { it.id == id } }
    val pastStage = remember(past) { past?.let(::listOf) }
    val homeStage = pastStage ?: stage
    // A call's voice runs its window moves on this window's stack (docs/live-voice.md, "From a phone").
    val voiceMover = remember(session) { PhoneVoiceMover(session, scope) }
    SideEffect {
        voiceMover.stage = homeStage
        voiceMover.front = { homeCard }
        voiceMover.pagerKeys = pagerKeys
        voiceMover.focus = focus
        voiceMover.maximized = maximizedChoice
        voiceMover.maximize = foldPrefs::maximize
        voiceMover.home = { sheet = PhoneSheet.None; sceneRecord = null; tab = PhoneTab.Home }
        voiceMover.openRecord = { id -> tab = PhoneTab.Tasks; rail = PhoneTab.Tasks; record = id; sceneRecord = null }
    }
    DisposableEffect(voiceMover) {
        val mover = voiceMover.run
        session.call.mover = mover
        onDispose { if (session.call.mover === mover) session.call.mover = null }
    }
    // A panel's pointing, from the captain's own tap in its page (docs/android.md, "Panels").
    panels.onDraft = { words ->
        draft.put(words)
        record = null
        sceneRecord = null
        tab = PhoneTab.Home
    }
    panels.onTask = { id -> tab = PhoneTab.Tasks; rail = PhoneTab.Tasks; record = id; sceneRecord = null }
    // A widget tap's place (`PhoneHome.open`): a working task's record in Tasks, Home ready to type, or Home.
    val opening by home.opening.collectAsState()
    LaunchedEffect(opening) {
        val asked = opening ?: return@LaunchedEffect
        home.took(asked)
        sceneRecord = null
        sheet = PhoneSheet.None
        when (val place = asked.place) {
            is PhoneHome.GlanceOpening.Place.Task -> { tab = PhoneTab.Tasks; rail = PhoneTab.Tasks; record = place.id }
            PhoneHome.GlanceOpening.Place.Message -> { record = null; tab = PhoneTab.Home; draft.focusAsked.value = true }
            PhoneHome.GlanceOpening.Place.Home -> { record = null; tab = PhoneTab.Home }
        }
    }
    // Android's Settings has the desktop's sections the iPhone's has (`PhoneSettingsPlace`); any other, a page whose row
    // is hidden, or one of the computer's own pages on the sample, which answers none, opens nothing. One of the
    // computer's pages opened before Settings read it waits for its answer.
    panels.onSettings = { section, item ->
        val place = PhoneSettingsPlace.of(section, item)
        val opens = when (place?.section) {
            null -> false
            PhoneSettingsPlace.Section.About, PhoneSettingsPlace.Section.Computer -> true
            PhoneSettingsPlace.Section.Appearance -> appearance != null
            PhoneSettingsPlace.Section.Integrations -> google?.state?.value?.read == true
            else -> !session.isSample
        }
        if (opens) { settingsAt = place; sheet = PhoneSheet.Settings }
        opens
    }
    // Until the panels are read, a window made again on Panels keeps its tab rather than closing it on an empty list.
    val panelsShown = panels.available || (!panels.settled && (tab == PhoneTab.Panels || rail == PhoneTab.Panels))
    val tabs = PhoneTab.entries.filter { it != PhoneTab.Panels || panelsShown }
    // A tab that loses its last panel gives way to Home, and a sidebar to Tasks.
    LaunchedEffect(panelsShown) {
        if (!panelsShown) {
            if (tab == PhoneTab.Panels) tab = PhoneTab.Home
            if (rail == PhoneTab.Panels) rail = PhoneTab.Tasks
        }
    }
    fun find() {
        record = null
        sceneRecord = null
        tab = PhoneTab.Tasks; rail = PhoneTab.Tasks
        findAsked = true
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.onPreviewKeyEvent { event ->
            // Back closes the record on top when the key is let go. The press is kept from the rest of Compose, which would
            // spend it on moving the focus out of the record. Where the window hands Back to the app's back handlers first
            // (Android 16 for this app), the record's own handler takes the release, which reaches here cancelled; closing
            // on the press would take that handler away first, and the release would go to the system, which sends the app
            // to the background.
            if (event.key == Key.Back) {
                val close: () -> Unit = when {
                    sceneRecord != null && !wideWindow && tab == PhoneTab.Home && sheet == PhoneSheet.None -> { { sceneRecord = null } }
                    record != null && (wideWindow || tab != PhoneTab.Home) && sheet == PhoneSheet.None -> { { record = null } }
                    else -> return@onPreviewKeyEvent false
                }
                if (event.type == KeyEventType.KeyUp && !event.nativeKeyEvent.isCanceled) close()
                return@onPreviewKeyEvent true
            }
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            val homeUp = (wideWindow || tab == PhoneTab.Home) && sheet == PhoneSheet.None
            when (PhoneKeyCommand.of(event)) {
                PhoneKeyCommand.Home, PhoneKeyCommand.Tasks, PhoneKeyCommand.Activity, PhoneKeyCommand.Panels -> {
                    val picked = tabs.firstOrNull { it.key == event.key } ?: return@onPreviewKeyEvent false
                    tab = picked
                    if (picked != PhoneTab.Home) rail = picked
                    record = null
                    sceneRecord = null
                    true
                }
                // Ctrl+Shift+C browses the crew while the stage shows it, as Shift-Command-C does on the iPhone.
                PhoneKeyCommand.BrowseCrew -> sceneRecord == null && scene.browse()
                PhoneKeyCommand.FindTask -> { find(); true }
                PhoneKeyCommand.FocusProject -> focus.offered.also { if (it) openFilter(fromKeys = true) }
                // Show all projects has no key on the Mac or the iPhone, where a menu lists it; Android has no menu bar,
                // so its shortcut list gives it the Focus chord with Alt, as the next new card's chord adds Alt to Next.
                PhoneKeyCommand.ShowAllProjects -> (focus.focus != null).also { if (it) focus.choose(null) }
                // Calls the first mate while the message box shows, and ends the call from anywhere, as ⌥⌘C does on the
                // desktop and the iPad.
                PhoneKeyCommand.Call -> event.nativeKeyEvent.repeatCount == 0 && when {
                    call.on -> { session.call.hangUp(); true }
                    homeUp && offersCall -> { dial(); true }
                    else -> false
                }
                PhoneKeyCommand.MuteCall -> (event.nativeKeyEvent.repeatCount == 0 && call.on).also { if (it) session.call.toggleMute() }
                // Ctrl+Shift+] and [ show the next and previous card on Home's stage, as the desktop's ⇧⌘] and ⇧⌘[ do; like
                // theirs, a held chord turns one card. A sheet keeps them from the stage behind it, as on the iPhone.
                PhoneKeyCommand.NextCard, PhoneKeyCommand.PreviousCard -> (sheet == PhoneSheet.None && pagerKeys.turn != null).also {
                    if (it && event.nativeKeyEvent.repeatCount == 0) pagerKeys.turn?.invoke(if (event.key == Key.RightBracket) 1 else -1)
                }
                PhoneKeyCommand.NextNewCard -> (sheet == PhoneSheet.None && pagerKeys.fresh != null).also {
                    if (it && event.nativeKeyEvent.repeatCount == 0) pagerKeys.fresh?.invoke()
                }
                // Ctrl+Shift+M presses the minus in view, as Shift-Command-M does on the iPhone: a record over a compact
                // window's Home or Tasks closes, then Home's shown card goes aside, then the card a panel shows.
                PhoneKeyCommand.PutAside -> event.nativeKeyEvent.repeatCount == 0 && sheet == PhoneSheet.None && when {
                    sceneRecord != null && !wideWindow && tab == PhoneTab.Home -> { sceneRecord = null; true }
                    record != null && !wideWindow && tab != PhoneTab.Home -> { record = null; true }
                    homeUp && CardAsideKeys.press() -> true
                    else -> panels.visible && CardAsideKeys.press(inPanel = true)
                }
                // Ctrl+Z takes back the choice Swipe to decide holds, as Command-Z does on the iPhone, while Home shows;
                // a text field holding the focus keeps it for its own undo.
                PhoneKeyCommand.Undo -> homeUp && !stylus.fieldFocused && pagerKeys.undo?.invoke() == true
                PhoneKeyCommand.Settings -> { sheet = PhoneSheet.Settings; true }
                PhoneKeyCommand.YourComputer -> { sheet = PhoneSheet.Computer; true }
                PhoneKeyCommand.NextQuestion, PhoneKeyCommand.PreviousQuestion -> homeUp && CardQuestionKeys.step(back = event.isShiftPressed)
                // Turns the shown card over to its thread or back, while Home shows with nothing over it.
                PhoneKeyCommand.TurnCard -> homeUp && CardTurnKeys.press()
                // Ctrl+[ goes back where Back would: from a record over Home or in the panel's place. A record holding the
                // focus answers it itself (`TaskRecord`), and Settings in its own sheet.
                PhoneKeyCommand.Back -> when {
                    sceneRecord != null && !wideWindow && tab == PhoneTab.Home && sheet == PhoneSheet.None -> { sceneRecord = null; true }
                    record != null && (wideWindow || tab != PhoneTab.Home) && sheet == PhoneSheet.None -> { record = null; true }
                    else -> false
                }
                // Ctrl+Shift+K puts the on-screen keyboard down and keeps the words, as Shift-Command-K does on the iPhone.
                PhoneKeyCommand.HideKeyboard -> WindowInsetsCompat.toWindowInsetsCompat(view.rootWindowInsets ?: return@onPreviewKeyEvent false)
                    .isVisible(WindowInsetsCompat.Type.ime()).also { if (it) keyboardDown() }
                else -> when {
                    // Escape closes what is on top: a record; a sheet closes itself. With nothing open it does nothing,
                    // so the app is never left by Escape.
                    event.key == Key.Escape && sceneRecord != null && !wideWindow && tab == PhoneTab.Home && sheet == PhoneSheet.None -> { sceneRecord = null; true }
                    event.key == Key.Escape && record != null && (wideWindow || tab != PhoneTab.Home) && sheet == PhoneSheet.None -> { record = null; true }
                    else -> false
                }
            }
        }.onFocusChanged { holdsFocus = it.hasFocus }.focusRequester(keys).focusable().watchesStylus(stylus),
    ) {
        // The window's room decides the layout, never the kind of device: one placement for every pose, so a turn or a fold
        // moves the card, the draft and the panel without making them again (`PhonePages`).
        val onItsSide = maxHeight < PhoneLayout.REGULAR_HEIGHT.dp
        val imeUp = WindowInsets.isImeVisible
        val ime = WindowInsets.ime
        // A window short of the regular height always lays out one column, so the strip's tab is the one shown there.
        val barAside = onItsSide && tab == PhoneTab.Home && imeUp
        val bars = WindowInsets.safeDrawing.exclude(WindowInsets.ime)
        val direction = LocalLayoutDirection.current
        val inset = { px: Int -> px / density.density }
        val contentLeft = inset(bars.getLeft(density, direction))
        val contentTop = inset(bars.getTop(density)) + (if (barAside) 0f else TOP_BAR.value) + underBar.value
        val contentWidth = maxWidth.value - contentLeft - inset(bars.getRight(density, direction))
        val contentHeight = maxHeight.value - contentTop - inset(bars.getBottom(density))
        val keyboard = inset((WindowInsets.ime.getBottom(density) - bars.getBottom(density)).coerceAtLeast(0))
        val room = PhonePages.Room(
            maxWidth.value, maxHeight.value, contentWidth, contentHeight,
            windowFolds.map { fold ->
                val box = fold.bounds
                PhoneFold(PageRect(box.left / density.density - contentLeft, box.top / density.density - contentTop, box.right / density.density - contentLeft, box.bottom / density.density - contentTop), fold.halfOpened)
            },
        ).let { if (direction == LayoutDirection.Rtl) it.mirrored() else it }
        val asked = PhonePages.Choices(
            split = split, panelsShown = panelsChoice, maximized = maximizedChoice, cardShown = homeStage.isNotEmpty(),
            typing = imeUp && !panelFocused, panelTyping = imeUp && panelFocused, stylusTop = stylus.top && stylusChoice,
        )
        val pages = PhonePages.pages(room, asked)
        val wide = PhonePages.sidebar(pages)
        val choices = asked.copy(recordShown = wide && record != null)
        val maximized = PhonePages.maximized(pages, choices)
        // Whether the panel is folded away in the pose under the keyboard's: typing never brings a folded panel back.
        val folded = PhonePages.panelsFolded(pages, room, choices.copy(typing = false, panelTyping = false))
            && pages !is PhonePages.Pages.PanelTyping
        val shown = if (wide) PhoneTab.Home else tab
        val onHome = shown == PhoneTab.Home
        // The captain's full-screen cards: one compact column showing a card on Home, upright or on its side, takes the
        // bottom row, and its reading steps the chrome aside. A wide window, the stylus's box at the top and a
        // maximized card keep their own layouts. Panels' own column steps the top bar aside as it is read.
        // As on the iPhone, only a compact width or a phone on its side takes it; an upright tablet keeps its layout.
        val compact = maxWidth < PhoneLayout.REGULAR_WIDTH.dp || onItsSide
        // The answer alone is read here: the pill's width changes as "N new" comes with a new card, and read in the
        // composition it laid all of Home out again for it (docs/android/ui-thread.md).
        val rowFits by remember(chrome, contentWidth, call.on) {
            derivedStateOf { chrome.pillWidth + PhoneTheme.space2.value + (if (call.on) CALL_BOX_LEAST else BOX_LEAST) <= contentWidth - 2 * PhoneTheme.space4.value }
        }
        val beside = onHome && !wide && compact && rowFits && pages is PhonePages.Pages.Column && homeStage.isNotEmpty() && !maximized
            && !PhonePages.composerOnTop(pages, room, choices)
        val assistive = rememberAssistiveOn()
        val keyboardMoving = imeUp || ime.getBottom(density) > 0
        SideEffect {
            chrome.beside = beside
            chrome.boxLeast = if (call.on) CALL_BOX_LEAST else BOX_LEAST
            chrome.keyboardUp = keyboardMoving
            chrome.panelsReadable = shown == PhoneTab.Panels && !wide && compact
            chrome.haze = haze
            chrome.frosted = frosted
            chrome.bottomSafe = inset(bars.getBottom(density))
        }
        LaunchedEffect(beside, shown, maxWidth, maxHeight) { chrome.showAll() }
        LaunchedEffect(imeUp) { if (imeUp) chrome.showAll() }
        // Focus in the message box shows the chrome with or without a software keyboard.
        LaunchedEffect(chrome.composerFocused) { if (chrome.composerFocused) chrome.showAll() }
        // A new card starts at its top, with the chrome shown.
        LaunchedEffect(inView?.id) { chrome.change { cardChanged() } }
        // A live call's row in the box and its chip under the bar say the call is on, so a call holds them (docs/live-voice.md).
        LaunchedEffect(call.on) {
            chrome.change { pin(PhoneChrome.Pin.Call, call.on) }
            chrome.panels { pin(PhoneChrome.Pin.Call, call.on) }
        }
        LaunchedEffect(assistive) {
            chrome.change { pin(PhoneChrome.Pin.Assistive, assistive) }
            chrome.panels { pin(PhoneChrome.Pin.Assistive, assistive) }
        }
        val outOfReach = reach != PhoneReach.InReach
        LaunchedEffect(outOfReach) {
            chrome.change { reach(lineShows = outOfReach) }
            chrome.panels { reach(lineShows = outOfReach) }
        }
        LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { chrome.showAll() }
        val barStepsAside = (onHome && chrome.barHidden) || (shown == PhoneTab.Panels && chrome.panelsBarHidden)
        val barGone by chromeAside(barStepsAside, "top-bar")
        val barMoves = chromeMoves()
        val barFolded = if (barMoves) barGone else if (barStepsAside) 1f else 0f
        SideEffect { chrome.readingBar(shown, barStepsAside, barFolded, TOP_BAR.value) }
        // One fraction for the row's room, the pill and the card's end zone, so they move as one.
        val rowAsideState = chromeAside(chrome.hidden && chrome.inRow, "home-row")
        SideEffect { chrome.rowAside = rowAsideState }
        val rowAside by rowAsideState
        LaunchedEffect(homeCard, onHome, conversation.opened) {
            if (conversation.homeShows(homeCard, onHome) && sheet == PhoneSheet.None) sheet = PhoneSheet.Conversation
        }
        // A phone on its side leaves Home about two lines above the keyboard, so while the keyboard is up there the bar,
        // and the reach line and the focus row under it, step aside for the field and come back as it closes (`barAside`).
        // The status bar steps aside with it, as an iPhone on its side shows none, which leaves a three-line reply room
        // above the keyboard; a swipe from the screen's edge shows it for a moment.
        val activity = LocalActivity.current
        DisposableEffect(barAside, activity) {
            val bars = activity?.window?.takeIf { barAside }?.let { WindowCompat.getInsetsController(it, it.decorView) }
            bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars?.hide(WindowInsetsCompat.Type.statusBars())
            onDispose {
                bars?.show(WindowInsetsCompat.Type.statusBars())
                bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
            }
        }
        SideEffect {
            wideWindow = wide
            panels.homeVisible = wide || shown == PhoneTab.Home
            panels.visible = if (wide) rail == PhoneTab.Panels && record == null && !folded && !maximized else shown == PhoneTab.Panels
        }
        val overScene = sceneRecord?.takeIf { !wide && shown == PhoneTab.Home }
        val recordShown = record != null && (wide || tab != PhoneTab.Home) || overScene != null
        // An empty stage on a shown Home draws the crew scene under the whole window, as on the iPhone; a card on stage,
        // or another tab on a compact window, takes its place. A wide window's sidebar keeps its own panel over it.
        val sceneShown = homeStage.isEmpty() && shown == PhoneTab.Home && overScene == null
        fun over(key: String, radius: androidx.compose.ui.unit.Dp) = if (sceneShown) OverScene(scene, key, radius) else null
        if (sceneShown) SceneSurface(scene.renderer, Modifier.fillMaxSize())
        else Box(Modifier.fillMaxSize().background(palette.background))
        PanelsOutOfSight(panels)
        LaunchedEffect(tab, record, recordShown) { if (!recordShown) runCatching { keys.requestFocus() } }
        LaunchedEffect(holdsFocus, recordShown) { if (!holdsFocus && !recordShown) runCatching { keys.requestFocus() } }
        // Open task in a crewmate's summary: the sidebar's record on a wide window, else the record over Home.
        // A card's task key opens its record where Home opens one from the scene; an asked line's card comes forward on Home.
        // A record in the panel's place restores a maximized card, so the record shows beside it.
        fun openFromScene(id: String) { if (wide) { rail = PhoneTab.Tasks; record = id; if (maximizedChoice) foldPrefs.maximize(false) } else sceneRecord = id }
        // The same object for as long as the workspace shows, since every card's page reads it.
        val openScene by rememberUpdatedState<(String) -> Unit> { id -> openFromScene(id) }
        val cardOpeners = remember(session, focus, draft) {
            CardOpeners(task = { id -> openScene(id) }, card = { id -> openCardOnHome(id, session, focus, scope) }, quote = draft::quote)
        }
        fun openConversation() { conversation.afresh(); sheet = PhoneSheet.Conversation }

        // On a wide window a record takes the whole sidebar's place, whichever list opened it.
        fun recordOver(which: PhoneTab) = record != null && (wide || which == PhoneTab.Tasks || which == PhoneTab.Activity)

        @Composable
        fun side(which: PhoneTab, modifier: Modifier) {
            val open = record?.takeIf { recordOver(which) }
            if (open != null) {
                RecordPane(session, open, focus, onClose = { record = null }, shows = { recordTask = it }, modifier)
            } else when (which) {
                PhoneTab.Tasks -> panes.SaveableStateProvider(PhoneTab.Tasks.name) {
                    TasksPane(session, focus, findAsked, { findAsked = false }, ::openTask, modifier)
                }
                PhoneTab.Activity -> ActivityPane(session, focus, frosted, ::openTask, modifier)
                PhoneTab.Panels -> PanelsColumn(panels, modifier, readingRoom = TOP_BAR * barFolded + if (barStepsAside) underBar else 0.dp)
                PhoneTab.Home -> {}
            }
        }

        // The keyboard is left to the pages, which place each part above it or under it.
        Column(Modifier.fillMaxSize().hazeSource(haze).windowInsetsPadding(WindowInsets.safeDrawing.exclude(WindowInsets.ime))) {
            // Reading steps the bar aside: its room folds as it slides up, or cuts at once where animations are off.
            Spacer(Modifier.height(if (barAside) 0.dp else TOP_BAR * (1f - barFolded)))
            val homeShown = wide || shown == PhoneTab.Home
            val cardTyping = imeUp && typing.card != null
            val homeWaits = pages is PhonePages.Pages.PanelTyping
            // The focused project's row and the sample's line belong to the bar and step aside with it.
            Column(Modifier.fillMaxWidth().stepAside(barAside || barStepsAside).onSizeChanged { underBar = with(density) { it.height.toDp() } }) {
                SideEffect { if (!barStepsAside) chrome.topLift = (TOP_BAR + underBar).value }
                // The call's own row is in the message box; wherever that is out of sight, the chip stands for it.
                if (call.on && (!homeShown || maximized || homeWaits || cardTyping)) {
                    PhoneCallChip(session.call, Modifier.align(Alignment.CenterHorizontally).padding(bottom = PhoneTheme.space2))
                }
                // The sample says so on the same line, with Leave the sample beside it.
                if (session.isSample) SampleLine(home::leaveSample) else ReachLine(session, reach) { sheet = PhoneSheet.Computer }
                FocusRow(session, focus) { openFilter(fromKeys = false) }
            }
            val panelShown = if (wide) !folded && !maximized else shown != PhoneTab.Home
            val sizeControl = if (wide && homeStage.isNotEmpty()) CardSizeControl(maximized) { foldPrefs.maximize(!maximized) } else null
            SideEffect { voiceMover.sizeOffered = sizeControl != null }
            CompositionLocalProvider(LocalStylus provides stylus, LocalCrewGrouping provides phoneGrouping, LocalHomeChrome provides chrome) {
            PhonePagesBox(room, choices, pages, keyboard, Modifier.weight(1f).fillMaxWidth(), stageOverRow = if (chrome.overRow) chrome.bottomSafe else null) {
                if (panelShown) {
                    DisposableEffect(Unit) { onDispose { panelFocused = false } }
                    Column(
                        Modifier.layoutId(PagePart.Panel).waits(pages is PhonePages.Pages.Typing).onFocusChanged { panelFocused = it.hasFocus }
                            .then(if (wide) Modifier.background(palette.panel).testTag("phone-sidebar") else Modifier),
                    ) {
                        if (wide && record == null) {
                            SingleChoiceSegmentedButtonRow(
                                Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2)
                                    .testTag("sidebar-picker"),
                            ) {
                                val picks = tabs.filter { it != PhoneTab.Home }
                                picks.forEachIndexed { index, choice ->
                                    SegmentedButton(
                                        selected = rail == choice, onClick = { rail = choice },
                                        shape = SegmentedButtonDefaults.itemShape(index, picks.size),
                                        colors = SegmentedButtonDefaults.colors(
                                            activeContainerColor = palette.accentDim, activeContentColor = palette.text,
                                            inactiveContainerColor = palette.panel, inactiveContentColor = palette.secondary,
                                            activeBorderColor = palette.line, inactiveBorderColor = palette.line,
                                        ),
                                        icon = {},
                                        modifier = Modifier.testTag("sidebar-${choice.tag}"),
                                    ) { Text(choice.title, style = PhoneFonts.subheadline) }
                                }
                            }
                        }
                        side(if (wide) rail else shown, Modifier.weight(1f).fillMaxWidth())
                    }
                    if (wide) Box(Modifier.layoutId(PagePart.Divider).background(palette.line))
                }
                val onTop = PhonePages.composerOnTop(pages, room, choices) && !maximized
                if (homeShown) CompositionLocalProvider(
                    LocalWorkspaceFocus provides keys,
                    LocalStylusRoom provides onTop,
                    LocalCardOpeners provides cardOpeners,
                    LocalCardSize provides sizeControl,
                    LocalCardRowWidth provides if (maximized) contentWidth.coerceAtLeast(0f).dp else LocalCardRowWidth.current,
                ) {
                    // With the pager in its row under the card, the stage sits above the message box so the pager keeps its whole
                    // 48dp touch area: Compose widens a shorter round's touch area up into the pager, and the node drawn on top
                    // keeps the overlap.
                    Box(Modifier.layoutId(PagePart.Stage).zIndex(1f).waits(homeWaits)) {
                        HomeStage(session, homeStage, bodies, scene, focus.focus, Modifier.fillMaxSize(), panels, pagerKeys, frosted, ::openFromScene, keeper, { pastId = null }, typing, fieldPhotos, pagerAside = cardTyping || (imeUp && onItsSide) || (beside && chrome.composerFocused), snug = imeUp && onItsSide,
                            greetingDraft = { words -> draft.put(words) }, swipe = swipe) { card ->
                            inView = card
                            homeCard = card?.takeIf { it.panelEntryId == null }?.id
                        }
                    }
                    if (!maximized) Box(
                        // Beside the pill the box stands over the stage, as the pill does, or the card's shadow would grey it. Faded
                        // out where animations are off, it keeps its place, so it goes under the card, which takes the taps there.
                        Modifier.layoutId(PagePart.Composer).zIndex(if (beside && (barMoves || !chrome.hidden)) 2f else 0f)
                            .waits(homeWaits).stepAside(cardTyping)
                            // The bottom row's height, which the card's end zone rides over, read while the row stands.
                            .onSizeChanged { if (!chrome.hidden && !chrome.composerFocused && it.height > 0) chrome.rowHeight = it.height / density.density }
                            .offset { IntOffset(0, if (chrome.inRow && barMoves) (rowAside * (1f - chrome.ride) * chrome.span.dp.toPx()).roundToInt() else 0) }
                            .graphicsLayer { alpha = if (chrome.inRow && !barMoves) 1f - rowAside * (1f - chrome.ride) else 1f },
                    ) {
                        MessageBox(session, draft, focus.focus, cardUp = homeStage.isNotEmpty(), { PhoneMessageHint.fields(inView, recordTask) }, haze, frosted, over("message-box", 24.dp), ::openConversation, pastCard = past?.id, onItsSide = onItsSide, short = imeUp && onItsSide, aside = cardTyping, onTop = onTop, call = dial,
                            beside = if (beside) chrome else null)
                    }
                }
            }
            }
        }

        // The top bar floats over the content, frosted where the phone keeps up; reading slides it up past the status
        // bar, or fades it where animations are off.
        if (!barAside && !(barStepsAside && barGone >= 1f)) Row(
            Modifier.graphicsLayer {
                if (barMoves) translationY = -barGone * (TOP_BAR.toPx() + bars.getTop(this)) else alpha = 1f - barGone
            }
                // Keyboard focus moving into the bar while it steps aside brings it back.
                .onFocusChanged { if (it.hasFocus) chrome.showAll() }
                .safeDrawingPadding().fillMaxWidth().height(TOP_BAR).padding(horizontal = PhoneTheme.space2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { sheet = PhoneSheet.Settings },
                modifier = Modifier.size(48.dp).floating(haze, CircleShape, palette, frosted, over("settings", 24.dp)).testTag("settings-button")
                    .semantics {
                        contentDescription = PhoneMessages.`phoneCommonSettings`()
                        // The button names the computer shown and its reach, as Settings' Your computer row does.
                        stateDescription = PhoneMessages.`phoneSettingsComputerSummary`(
                            `computer` = mac.name, `reach` = if (session.isSample) PhoneMessages.`phoneSampleReach`() else reachWords(reach, overTailscale),
                        )
                    },
            ) {
                Icon(PhoneIcons.settings, contentDescription = null, tint = palette.text, modifier = Modifier.size(20.dp))
            }
            // Fold panels or Show panels, beside Settings wherever a panel shares the window with a card.
            if (PhonePages.panelsButton(pages, choices)) {
                val words = if (folded) PhoneMessages.`shellCardShowPanels`() else PhoneMessages.`shellCardFoldPanels`()
                IconButton(
                    onClick = { foldPrefs.panels(shown = folded) },
                    modifier = Modifier.padding(start = PhoneTheme.space2).size(48.dp).floating(haze, CircleShape, palette, frosted, over("toggle-phone-panels", 24.dp))
                        .testTag("toggle-phone-panels").semantics { contentDescription = words },
                ) {
                    Icon(if (folded) PhoneIcons.panelOpen else PhoneIcons.panelClose, contentDescription = null, tint = palette.text, modifier = Modifier.size(20.dp))
                }
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                if (!wide) TabStrip(tabs, tab, haze, frosted, over("tabs", 24.dp)) { picked ->
                    tab = picked
                    if (picked != PhoneTab.Home) rail = picked
                    sceneRecord = null
                }
            }
            if (focus.offered) {
                IconButton(
                    onClick = { openFilter(fromKeys = false) },
                    modifier = Modifier.size(48.dp).floating(haze, CircleShape, palette, frosted, over("project-filter", 24.dp)).testTag("project-filter")
                        .semantics { contentDescription = PhoneMessages.`phoneFilterTitle`() },
                ) {
                    Icon(PhoneIcons.filter, contentDescription = null, tint = if (focus.focus == null) palette.text else palette.accent, modifier = Modifier.size(20.dp))
                }
            } else Spacer(Modifier.size(48.dp))
        }

        notice?.let { change ->
            LaunchedEffect(change.id) {
                delay(4_000)
                session.noticeShown(change)
            }
            Box(
                Modifier.safeDrawingPadding().padding(top = TOP_BAR + PhoneTheme.space2).align(Alignment.TopCenter)
                    .widthIn(max = 520.dp).padding(horizontal = PhoneTheme.space4)
                    .floating(haze, RoundedCornerShape(22.dp), palette, frosted, over("notice", 22.dp)).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3)
                    .testTag("change-notice"),
            ) {
                Text(change.words, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.text)
            }
        }
        // As on the iPhone, the change notice comes first, since it is about what the captain just did. Home counts a new
        // card beside its pager instead, so a new card's pill shows only over Tasks and Activity on a compact window, at
        // the top of the list under the reach line and the focus row, which it would otherwise cover. A record in the
        // list's place has its back chevron in that band, so that pill waits for the record to close, as the iPhone's
        // record sheet covers its pill, and stays until its card is read or swiped.
        // A reply's pill also shows on Home, unless the stage already shows its card, and on a wide window over the Home
        // column beside the sidebar, as on the iPad; it leaves on its own after five seconds unless TalkBack is reading.
        val newCard = arrival
        val context = LocalContext.current
        LaunchedEffect(newCard) {
            val reply = newCard?.takeIf { it.reply } ?: return@LaunchedEffect
            if (context.getSystemService(android.view.accessibility.AccessibilityManager::class.java)?.isTouchExplorationEnabled == true) return@LaunchedEffect
            delay(5_000)
            session.dismissNotice(reply)
        }
        val noticeHere = if (shown == PhoneTab.Home) newCard?.reply == true && homeCard != newCard.cardId else !recordOver(shown)
        if (notice == null && newCard != null && noticeHere) {
            NewCardNotice(
                newCard, haze, frosted,
                open = { focus.letThrough(newCard.cardId); session.show(newCard.cardId); session.dismissNotice(newCard) },
                dismiss = { session.dismissNotice(newCard) },
                modifier = Modifier.safeDrawingPadding().padding(top = TOP_BAR + underBar + PhoneTheme.space2, start = ((pages as? PhonePages.Pages.Beside)?.stage?.takeIf { !folded && !maximized } ?: 0f).dp)
                    .fillMaxWidth().wrapContentWidth(Alignment.CenterHorizontally),
            )
        }
        overScene?.let { id ->
            RecordPane(session, id, focus, onClose = { sceneRecord = null }, shows = { recordTask = it }, Modifier.fillMaxSize().background(palette.background).safeDrawingPadding())
        }
    }

    when (sheet) {
        PhoneSheet.None -> {}
        PhoneSheet.Settings -> SettingsSheet(
            home, session, appearance, google, frosted, opening = settingsAt,
            openCard = { id ->
                sheet = PhoneSheet.None
                settingsAt = null
                // The answer that names a card just raised can come before the card does.
                scope.launch {
                    withTimeoutOrNull(RAISED_CARD_WAIT_MS) { session.cards.first { cards -> cards.any { it.id == id } } }
                    openCardOnHome(id, session, focus, scope)
                }
            },
            onClose = { sheet = PhoneSheet.None; settingsAt = null },
        )
        PhoneSheet.Computer -> ComputerSheet(home, session, frosted, onClose = { sheet = PhoneSheet.None })
        PhoneSheet.Filter -> FilterSheet(session, focus, frosted, filterFromKeys, onClose = { sheet = PhoneSheet.None })
        PhoneSheet.Conversation -> ConversationSheet(
            session, focus, frosted, conversation,
            openCard = { id -> conversation.openOnHome(id, session, focus, scope) { sheet = PhoneSheet.None } },
            onClose = { sheet = PhoneSheet.None },
        )
    }
}

/**
 * The iPhone's notice pill: a card that arrived while Tasks or Activity is shown, or a reply back on any tab, named by
 * its title under its kind. A tap opens it on
 * Home, letting it through the project focus; a swipe up or to the side dismisses it.
 */
@Composable
internal fun NewCardNotice(notice: PhoneNotice, haze: HazeState, frosted: Boolean, open: () -> Unit, dismiss: () -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val density = LocalDensity.current
    var drag by remember(notice) { mutableStateOf(Offset.Zero) }
    val shape = RoundedCornerShape(percent = 50)
    Row(
        modifier.widthIn(max = 520.dp).padding(horizontal = PhoneTheme.space4)
            // Pulled down it stays put, as on the iPhone: only up or aside moves it.
            .offset { IntOffset(drag.x.roundToInt(), min(0f, drag.y).roundToInt()) }
            .pointerInput(notice) {
                detectDragGestures(
                    onDragEnd = {
                        val away = with(density) { drag.y < -16.dp.toPx() || abs(drag.x) > 60.dp.toPx() }
                        if (away) dismiss() else drag = Offset.Zero
                    },
                    onDragCancel = { drag = Offset.Zero },
                ) { change, amount -> change.consume(); drag += amount }
            }
            .floating(haze, shape, palette, frosted)
            .clickable(role = Role.Button, onClick = open)
            .heightIn(min = 44.dp).padding(horizontal = PhoneTheme.space4)
            .testTag("phone-notice"),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text((if (notice.reply) PhoneMessages.`phoneNoticeReply`() else PhoneMessages.`phoneNoticeNewCard`()).uppercase(), style = PhoneFonts.micro, color = palette.accent, maxLines = 1, softWrap = false)
        Text(notice.title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * The bar's strip: Home, Tasks, Activity and Panels as Material 3's connected button group, each an icon with its name
 * read aloud, the lit one filled with the accent. The icons keep the bar's own size at every text size.
 *
 * Each tab is [TAB_WIDTH] wide where the bar has room and otherwise an equal share of what the side buttons leave: four
 * fixed-width tabs overflow a 320 dp phone's bar, where the last one was squeezed to half and lost its icon. The tabs
 * carry no side padding, since Material's 16 dp a side left a narrowed tab too little room to draw its icon.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
internal fun TabStrip(tabs: List<PhoneTab>, selected: PhoneTab, haze: HazeState, frosted: Boolean, over: OverScene?, pick: (PhoneTab) -> Unit) {
    val palette = LocalPalette.current
    BoxWithConstraints {
        val gap = ButtonGroupDefaults.ConnectedSpaceBetween
        val tabWidth = minOf(TAB_WIDTH, (maxWidth - TAB_STRIP_INSET * 2 - gap * (tabs.size - 1)) / tabs.size)
        Row(
            Modifier.floating(haze, RoundedCornerShape(24.dp), palette, frosted, over).padding(TAB_STRIP_INSET).testTag("phone-tabs")
                .semantics { contentDescription = PhoneMessages.`phoneWorkspaceTabs`() },
            horizontalArrangement = Arrangement.spacedBy(gap),
        ) {
            tabs.forEachIndexed { index, tab ->
                ToggleButton(
                    checked = selected == tab,
                    onCheckedChange = { pick(tab) },
                    shapes = when (index) {
                        0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                        tabs.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                        else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                    },
                    colors = ToggleButtonDefaults.colors(
                        containerColor = palette.raised.copy(alpha = 0f), contentColor = palette.secondary,
                        checkedContainerColor = palette.accent, checkedContentColor = palette.onAccent,
                    ),
                    contentPadding = PaddingValues(0.dp),
                    modifier = Modifier.width(tabWidth).height(40.dp).testTag(tab.tag).semantics { contentDescription = tab.title },
                ) {
                    Icon(tab.icon, contentDescription = null, modifier = Modifier.size(20.dp).testTag("${tab.tag}-icon"))
                }
            }
        }
    }
}

private val TAB_WIDTH = 56.dp
private val TAB_STRIP_INSET = 4.dp

/**
 * A task's record over the list it was opened from. Predictive back draws the record following the gesture and closes
 * it once the gesture commits; a cancelled gesture puts it back.
 */
@Composable
private fun RecordPane(session: PhoneSession, id: String, focus: ProjectFocus, onClose: () -> Unit, shows: (String?) -> Unit, modifier: Modifier) {
    var progress by remember { mutableFloatStateOf(0f) }
    PredictiveBackHandler { gestures ->
        try {
            gestures.collect { progress = it.progress }
            onClose()
        } catch (cancelled: CancellationException) {
            progress = 0f
            throw cancelled
        }
    }
    Box(
        modifier.graphicsLayer {
            val scale = 1f - 0.08f * progress
            scaleX = scale; scaleY = scale
            translationX = size.width * 0.1f * progress
            alpha = 1f - 0.3f * progress
        },
    ) {
        TaskRecord(session, id, focus, onClose, shows)
    }
}
