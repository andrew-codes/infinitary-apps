package com.getinfinitary.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenu
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneLimits
import java.lang.ref.Reference
import android.net.Uri
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.graphics.RectF
import android.os.Build
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.zIndex
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardDraw
import com.getinfinitary.kit.PhoneCardDeparture
import com.getinfinitary.kit.PhoneCardDrafts
import com.getinfinitary.kit.PhoneCardFile
import com.getinfinitary.kit.PhoneCardPlace
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneCatchUp
import com.getinfinitary.kit.PhoneChoiceCarry
import com.getinfinitary.kit.PhoneIntent
import com.getinfinitary.kit.PhoneIntentLedger
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneNewWalk
import com.getinfinitary.kit.PhonePictureBudget
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneReviewModels
import com.getinfinitary.kit.PhoneSecretAsk
import com.getinfinitary.kit.PhoneSecretBring
import com.getinfinitary.kit.PhoneSecrets
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSwipeCardState
import com.getinfinitary.kit.PhoneSwipeCardVersion
import com.getinfinitary.kit.PhoneSwipeOutcome
import com.getinfinitary.kit.PhoneShown
import com.getinfinitary.kit.PhoneTheirs
import com.getinfinitary.kit.PhoneTyping
import com.getinfinitary.kit.secretsHome
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import com.getinfinitary.app.scene.CharacterReactions
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.app.scene.CrewStage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.concurrent.atomic.AtomicReference

/** The shown page alone publishes readiness: neighbouring bodies can finish drawing before it. */
internal fun Modifier.cardDrawn(ready: Boolean): Modifier = if (ready) testTag("frame-drawn") else this

/** A card's own surface: the page's, and the edge the deck draws until the page underneath is built. */
@Composable
internal fun Modifier.cardSurface(snug: Boolean, shape: Shape = RoundedCornerShape(PhoneTheme.cardRadius)): Modifier {
    val palette = LocalPalette.current
    val shadow = PhoneTheme.cardShadows(LocalDark.current).firstOrNull()
    return padding(vertical = if (snug) 0.dp else PhoneTheme.space2)
        .shadow(shadow?.blur?.div(2) ?: 8.dp, shape, ambientColor = shadow?.color ?: palette.background, spotColor = shadow?.color ?: palette.background)
        .clip(shape).background(palette.raised).border(1.dp, palette.line, shape)
}

/** Home once a computer is joined: the workspace, in the plain look the screen tests draw. */
@Composable
fun HomeScreen(home: PhoneHome, session: PhoneSession) = PhoneWorkspace(home, session, appearance = null)

/**
 * Home's stage: the row of cards the stage's rule keeps, or the crew when it keeps none. `bodies` holds each kept body's height in pixels, which the
 * workspace reads to keep the frost only while every one fits the GPU's largest texture (`PhoneGpu`). `pagerKeys` is how
 * the workspace's Ctrl+Shift+] and Ctrl+Shift+[ reach the row, and `keeper` holds the row's bodies while another tab
 * shows. `inView` hears the card the row shows, and null while no row shows, for the message box to name.
 * `fieldPhotos` holds the photos waiting in each card's field, which the workspace keeps while another tab shows.
 */
@Composable
fun HomeStage(
    session: PhoneSession, stage: List<PhoneCard>, bodies: MutableMap<String, Int>, scene: CrewSceneHost, focus: String?, modifier: Modifier,
    panels: PanelsModel? = null, pagerKeys: PagerKeys? = null, frosted: Boolean = false, openTask: (String) -> Unit = {},
    keeper: CardBodyKeeper? = null, onHidePast: () -> Unit,
    /** Which card's field holds the focus, written by the shown card's page. */
    typing: CardTyping? = null,
    fieldPhotos: CardFieldPhotos = remember { CardFieldPhotos() },
    /** The pager steps aside, as while the keyboard is up for a card's field or on a phone on its side. */
    pagerAside: Boolean = false,
    /**
     * The shown card drops the 8 dp above and under it, as on a phone on its side with the keyboard up, where the strip
     * above the keyboard holds no more than a three-line reply.
     */
    snug: Boolean = false,
    /** Puts a greeting starter's words in the message box; without it the empty stage never greets. */
    greetingDraft: ((String) -> Unit)? = null,
    /** Swipe to decide is on: the cards show as a deck ([CardDeck]) instead of a row. */
    swipe: Boolean = false,
    inView: (PhoneCard?) -> Unit = {},
) {
    val view = LocalView.current
    LaunchedEffect(session) {
        session.taps.collect {
            view.performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY)
        }
    }
    // An empty stage is the crew's: the scene draws under the whole window and this frame lines it up (`CrewStage`).
    val firstRun by session.firstRun.collectAsState()
    val turned by session.lastTurn.collectPart { it != null }
    // The iPhone's `showsStageGreeting`: once setup is done and before the first mate's first turn.
    val greets = greetingDraft != null && firstRun?.showsStageGreeting == true && !turned
    if (stage.isEmpty() && greets) StageGreeting(session, scene, focus, modifier.fillMaxWidth(), frosted, openTask, greetingDraft!!)
    else if (stage.isEmpty()) CrewStage(session, scene, focus, modifier.fillMaxWidth(), frosted, openTask)
    else if (swipe) CardDeck(session, stage, bodies, fieldPhotos, modifier, panels, pagerKeys, keeper, typing, pagerAside, snug, inView, onHidePast, scene)
    else CardRow(session, stage, bodies, fieldPhotos, modifier, panels, pagerKeys, keeper, typing, pagerAside, snug, inView, onHidePast)
}

/** The stage's rule: cards awaiting their author leave it unless sent back, and cards put aside wait on their task's row. */
fun onStage(cards: List<PhoneCard>): List<PhoneCard> =
    cards.filter { (it.awaiting == null || it.sentBackAt != null) && !it.minimized && !it.isPast }

internal val TOP_BAR = 56.dp

/** Frosted surfaces need Android 12 and window blur on; Battery Saver and the developer option turn it off. */
@Composable
internal fun rememberFrost(): Boolean {
    val context = LocalContext.current
    if (Build.VERSION.SDK_INT < 31) return false
    val windows = context.getSystemService(WindowManager::class.java)
    var on by remember { mutableStateOf(windows.isCrossWindowBlurEnabled) }
    DisposableEffect(windows) {
        val listener = java.util.function.Consumer<Boolean> { on = it }
        windows.addCrossWindowBlurEnabledListener(context.mainExecutor, listener)
        onDispose { windows.removeCrossWindowBlurEnabledListener(listener) }
    }
    return on
}

/**
 * The line under the bar: nothing in reach, the catching-up words while what was missed is read, Reaching while the phone
 * reaches, and Out of reach with its dot and since time. A press while out of reach opens Your computer.
 */
@Composable
internal fun ReachLine(session: PhoneSession, reach: PhoneReach, onPress: () -> Unit) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val catchingUp by session.catchingUp.collectAsState()
    val heardAt by session.heardAt.collectAsState()
    val computer = session.mac.collectAsState().value.name
    val words = when (reach) {
        PhoneReach.InReach, PhoneReach.Removed -> return
        PhoneReach.CatchingUp ->
            if (catchingUp == PhoneCatchUp.Reload) PhoneMessages.`phoneReachReadingAgain`() else PhoneMessages.`phoneReachCatchingUp`()
        PhoneReach.Reaching -> PhoneMessages.`phoneReachReaching`(`computer` = computer)
        PhoneReach.Lost -> heardAt?.let {
            PhoneMessages.`phoneReachLineSince`(`reach` = PhoneMessages.`phoneReachOutOfReach`(), `time` = since(context, it))
        } ?: PhoneMessages.`phoneReachOutOfReach`()
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 32.dp).clickable(enabled = reach == PhoneReach.Lost, onClick = onPress)
            .padding(horizontal = PhoneTheme.space4).testTag("reach-line"),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(7.dp).background(if (reach == PhoneReach.Lost) palette.warning else palette.idle, CircleShape))
        Spacer(Modifier.size(PhoneTheme.space2))
        Text(words, style = PhoneFonts.micro, color = palette.secondary)
    }
}

/**
 * The sample says so on the line under the bar, on every tab, with Leave the sample beside it, so leaving is one press;
 * on a narrow window the button goes under the words.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SampleLine(onLeave: () -> Unit) {
    val palette = LocalPalette.current
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4).testTag("sample-line"),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.Center,
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Text(PhoneMessages.`phoneSampleBand`(), style = PhoneFonts.micro, color = palette.secondary, textAlign = TextAlign.Center)
        Text(
            PhoneMessages.`phoneSampleLeave`(), style = PhoneFonts.micro, color = palette.accent,
            modifier = Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius))
                .clickable(role = Role.Button, onClick = onLeave).padding(horizontal = PhoneTheme.space2, vertical = PhoneTheme.space3)
                .wrapContentHeight(Alignment.CenterVertically).testTag("leave-sample"),
        )
    }
}

/** The last-heard time, with its day when that was not today. */
internal fun since(context: Context, at: Long): String {
    val time = DateFormat.getTimeFormat(context).format(java.util.Date(at))
    return if (DateUtils.isToday(at)) time else DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH) + " " + time
}

/**
 * The way the workspace's pager chords reach Home's card row, as the iPhone's `PhonePagerKeys` anchor does: the row sets
 * `turn` while it is on screen and clears it as it leaves, so a chord finds nothing to turn while no row shows.
 */
class PagerKeys {
    /** Turns the row one card, 1 forward or -1 back. */
    var turn: ((Int) -> Unit)? = null
    /** Swipe to decide's Ctrl+Z: takes back the choice the deck holds, false with none held. */
    var undo: (() -> Boolean)? = null
    /** Shows the next new card, as the row's New does; nothing while none is new. */
    var fresh: (() -> Unit)? = null
}

/**
 * Home's row of cards: one card shown, the previous and next cards' edges at its sides, and a pager under it, which steps
 * aside while `pagerAside` holds. A card keeps its body only while it is the one shown or, where the phone's memory class
 * allows, one of its neighbours; the pager composes the neighbours whose edges show either way, so the cap is held here,
 * not by the pager.
 */
@Composable
private fun CardRow(
    session: PhoneSession, stage: List<PhoneCard>, bodies: MutableMap<String, Int>, fieldPhotos: CardFieldPhotos, modifier: Modifier, panels: PanelsModel?, pagerKeys: PagerKeys?, keeper: CardBodyKeeper?,
    typing: CardTyping?, pagerAside: Boolean, snug: Boolean, inView: (PhoneCard?) -> Unit, onHidePast: () -> Unit,
) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val shown by session.shownCard.collectAsState()
    val neighbours = remember {
        // A phone with less memory for the app keeps only the card shown; one with more keeps its neighbours drawn too.
        if (context.getSystemService(ActivityManager::class.java).memoryClass >= 192) 1 else 0
    }
    val pager = rememberPagerState { stage.size }
    PhoneMotion.Scroll(pager)
    val scope = rememberCoroutineScope()
    // The chevrons and the pager chords go round past either end, as the desktop's card arrows do (docs/keyboard.md).
    fun turn(by: Int) {
        val count = pager.pageCount
        if (count > 1) scope.launch { pager.animateScrollToPage((pager.currentPage + by + count) % count) }
    }
    DisposableEffect(pagerKeys) {
        val mine: (Int) -> Unit = { by -> turn(by) }
        pagerKeys?.turn = mine
        // A row composed in the window's other layout may have set its own turn before this one leaves.
        onDispose { if (pagerKeys != null && pagerKeys.turn === mine) pagerKeys.turn = null }
    }
    TurnToShown(pager, stage.map { it.id }, shown, keys = stage.map(::pageKey))
    // A past card stands alone in the row; once it is hidden the row turns back to the card it covered.
    val alone = stage.singleOrNull()?.isPast == true
    val rowCards by rememberUpdatedState(stage)
    val covered = remember { arrayOf<String?>(null) }
    LaunchedEffect(alone) {
        if (alone) return@LaunchedEffect
        rowCards.indexOfFirst { it.id == covered[0] }.takeIf { it >= 0 }?.let { pager.scrollToPage(it) }
        // The card is read with the page, so a card that slides into the page a departed one held is the one covered. Read
        // after the row has become the past card alone, the page names the past card, which covers nothing.
        snapshotFlow { rowCards.getOrNull(pager.currentPage) }.collect { card -> card?.takeIf { !it.isPast }?.let { covered[0] = it.id } }
    }
    // Only the shown panel card runs a page; one paged away from is born again from its kept place when it shows again.
    LaunchedEffect(pager.currentPage, stage) { panels?.shownCard = stage.getOrNull(pager.currentPage)?.panelEntryId }
    // "N new" (`PhoneNewWalk`): a card is new until its sighting goes, or, for a panel's card, until it first shows.
    var walk by remember { mutableStateOf(PhoneNewWalk()) }
    val isNew: (PhoneCard) -> Boolean = { card -> card.panelEntryId?.let { panels?.isNew(it) == true } ?: !card.currentUpdateSeen }
    // The card that comes up when the shown one leaves the row, by the Mac's rule (`PhoneCardDeparture`). It is read in the
    // composition that first lacks the shown card, against the row the last one kept, and the pager takes it at its next
    // measure, so the card that slid into the shown one's place never draws in front, nor counts as read.
    val ids = stage.map { it.id }
    val before = remember { RowBefore() }
    var departing = false
    // A past card standing alone leaves for the card it covered, in this same scroll, so the rule cannot pass it over.
    before.shown?.takeIf { it !in ids }?.let { left ->
        val up = covered[0]?.takeIf { before.alone && it in ids }
            ?: PhoneCardDeparture.comesUp(left, before.ids, ids) { id -> stage.firstOrNull { it.id == id }?.let(isNew) == true }
        val index = up?.let(ids::indexOf) ?: -1
        if (index >= 0 && index != pager.currentPage) { pager.requestScrollToPage(index); departing = true }
    }
    // The card shown is the one on the page the pager last measured as its current page, found by its key. The pager moves
    // its current page to its card's new place only at its next measure, so the composition that first has a changed row
    // reads the old place, where another card or none now stands; had it recorded that, a row replaced before the next
    // composition would lose the card shown, and its first new card would not come up. A departure's own turn names the
    // card coming up, which the pager has not measured yet.
    SideEffect {
        val measured = pager.layoutInfo.visiblePagesInfo.firstOrNull { it.index == pager.currentPage }?.key
        val held = stage.firstOrNull { !departing && pageKey(it) == measured }
        before.ids = ids; before.shown = (held ?: stage.getOrNull(pager.currentPage))?.id; before.alone = alone
    }
    val current = stage.getOrNull(pager.currentPage)
    fun showNew() {
        val press = walk.press(stage, current, isNew) ?: return
        walk = press.walk
        val index = stage.indexOfFirst { it.id == press.card.id }
        if (index >= 0) scope.launch { pager.animateScrollToPage(index) }
    }
    // A lambda, never `::showNew`: handed to `rememberUpdatedState`, that reference stayed the one the row's first
    // composition made, so while the row stayed up through a change of its cards, the keys walked the cards it first drew.
    val pressNew: () -> Unit = { showNew() }
    // Ctrl+Alt+Shift+] shows the next new card, as the row's New does and as ⌥⇧⌘] does on the desktop.
    val freshPress by rememberUpdatedState(pressNew)
    DisposableEffect(pagerKeys) {
        val mine: () -> Unit = { freshPress() }
        pagerKeys?.fresh = mine
        onDispose { if (pagerKeys != null && pagerKeys.fresh === mine) pagerKeys.fresh = null }
    }
    DisposableEffect(current) {
        inView(current)
        onDispose { inView(null) }
    }
    // The row keeps the bodies around the page it is on and around the card shown, which a row back from another tab
    // turns to from its first page; every other parked body closes.
    val shownIndex = stage.indexOfFirst { it.id == shown?.card }
    SideEffect {
        val kept = stage.indices.filter { abs(it - pager.currentPage) <= neighbours || (shownIndex >= 0 && abs(it - shownIndex) <= neighbours) }
        keeper?.keep(only = kept.map { stage[it].id }.toSet())
    }
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        HorizontalPager(
            state = pager,
            key = { pageKey(stage[it]) },
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
            pageSpacing = 8.dp,
            beyondViewportPageCount = neighbours,
            flingBehavior = PagerDefaults.flingBehavior(pager),
            modifier = Modifier.weight(1f).widthIn(max = LocalCardRowWidth.current).testTag("card-row"),
        ) { index ->
            val card = stage[index]
            key(card.id) {
                // A panel's card is drawn by its panel's card view, and only while it is the card shown.
                if (card.panelEntryId != null && panels != null) PanelCardPage(panels, card.id, shown = pager.currentPage == index)
                else CardPage(
                    session, card, shown = pager.currentPage == index, keepsBody = abs(pager.currentPage - index) <= neighbours, bodies, keeper, fieldPhotos, typing, snug,
                    atRest = !departing && pager.settledPage == index && !pager.isScrollInProgress, onRead = { walk = walk.reading(card) }, onHidePast = onHidePast,
                )
            }
        }
        // "N new" sits beside the chevrons, outside their centred group, so they never move under a finger as it comes and goes.
        PagerPlace(stage.size > 1 && !pagerAside, PhoneMessages.`phoneCardsPagerPosition`(`position` = PhoneCardLinks.number(pager.currentPage + 1), `total` = PhoneCardLinks.number(stage.size)), undoInPill = false, pager = {
            Row(Modifier.fillMaxHeight().testTag("card-pager"), verticalAlignment = Alignment.CenterVertically) {
                PagerArrow(PhoneIcons.chevronLeft, PhoneNewWalk.newBefore(stage, current, isNew), "card-new-dot-previous") { turn(-1) }
                // The count opens a menu of the cards' titles, as the iPhone's does; a pick shows that card.
                var pagerMenu by remember { mutableStateOf(false) }
                Box {
                    Text(
                        PhoneMessages.`phoneCardsPagerPosition`(`position` = PhoneCardLinks.number(pager.currentPage + 1), `total` = PhoneCardLinks.number(stage.size)),
                        style = PhoneFonts.mono, color = palette.secondary,
                        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { pagerMenu = true }
                            .wrapContentHeight().padding(horizontal = PhoneTheme.space2).testTag("card-pager-count"),
                    )
                    DropdownMenu(pagerMenu, onDismissRequest = { pagerMenu = false }, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
                        stage.forEachIndexed { index, card ->
                            DropdownMenuItem(
                                text = { Text(card.title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                onClick = { pagerMenu = false; scope.launch { pager.animateScrollToPage(index) } },
                                modifier = Modifier.testTag("card-pager-pick-${card.id}"),
                            )
                        }
                    }
                }
                PagerArrow(PhoneIcons.chevronRight, PhoneNewWalk.newAfter(stage, current, isNew), "card-new-dot-next") { turn(1) }
            }
        }) {
            if (walk.unshown(stage, current, isNew).isNotEmpty()) NewCards(walk.fresh(stage, current, isNew).size, pressNew)
        }
    }
}

/**
 * The key Home's pager keeps a card's page under, and with it the page's saved state, the card's place and its body's last
 * height among it (`KeepCardPlace`), for as long as Home lives. A card that comes back to the stack under its id is a new
 * opening with a new lifecycle (docs/card-evidence.md), so keying by the opening too opens it at its top, as the iPhone
 * draws it anew, while a revision in place and a turn of the phone keep its place.
 */
private fun pageKey(card: PhoneCard): Any = "${card.id} ${card.lifecycleId.orEmpty()}"

/**
 * Turns Home's row to the card another screen or an alert's tap showed (`PhoneSession.shownCard`), once that card is on
 * the row: a card brought back at the tap joins the row a moment after it is shown, so its arrival turns the row too.
 * `row` holds the row's card ids in order, and `keys` the pager's key for each, in the same order.
 */
@Composable
internal fun TurnToShown(pager: PagerState, row: List<String>, shown: PhoneShown?, keys: List<Any> = row) {
    val ids by rememberUpdatedState(row)
    val pageKeys by rememberUpdatedState(keys)
    val onRow = shown != null && shown.card in row
    LaunchedEffect(shown, onRow) {
        val card = shown?.takeIf { onRow }?.card ?: return@LaunchedEffect
        val index = pager.measured({ ids }, { pageKeys }).indexOf(card)
        if (index < 0) return@LaunchedEffect
        // Another scroll of the row cancels this animation, even before its first frame, as can happen while the window
        // comes back for an alert's tap; the row still ends on the card asked for. The effect's own cancellation rethrows.
        try { pager.animateScrollToPage(index) } catch (interrupted: CancellationException) { ensureActive() }
        val now = pager.measured({ ids }, { pageKeys }).indexOf(card)
        if (now >= 0 && pager.currentPage != now) pager.scrollToPage(now)
    }
}

/**
 * The row once the pages in view stand where the row puts them. Cards that come with the ask, as the cards that came
 * while the app was away do with an alert's tap, move the cards' places, and the pager moves its current page to its
 * card's new place, by its key, only at its next measure, which can come after the turn starts while the window comes
 * back. A turn begun before then starts from the old place and stops at once when that is the asked card's new place,
 * leaving the row on the card it showed.
 */
private suspend fun PagerState.measured(row: () -> List<String>, keys: () -> List<Any>): List<String> = snapshotFlow {
    val pages = layoutInfo.visiblePagesInfo
    val pageKeys = keys()
    row().takeIf { pages.any { it.index == currentPage } && pages.all { it.key == pageKeys.getOrNull(it.index) } }
}.filterNotNull().first()

/** The row and its shown card as the last composition of Home's row left them, which no composition reads as state. */
private class RowBefore {
    var ids: List<String> = emptyList()
    var shown: String? = null
    var alone = false
}

/**
 * A pager arrow, carrying the new-card dot at its glyph's top end while a new card lies its way, as the iPhone's chevrons
 * and the desktop's arrows do (INF-4541). The dot stands on the drawn arrow, not the corner of its 48 dp touch area, where
 * it would stand alone on the pill's rim; 2 dp out from the glyph box's corner it clears the arrow's tip, as on the iPhone.
 */
@Composable
internal fun PagerArrow(icon: ImageVector, newThatWay: Boolean, dotTag: String, onClick: () -> Unit) {
    val palette = LocalPalette.current
    IconButton(onClick = onClick) {
        Box {
            Icon(icon, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
            if (newThatWay) Box(Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp).size(6.dp).background(palette.accent, CircleShape).testTag(dotTag))
        }
    }
}

/**
 * "N new" beside the pager: the count of new cards besides the shown one, in the stack's badge look, as a press that shows
 * the next one (`PhoneNewWalk`). Its words are read whole, so a screen reader says the count rather than spelling it.
 */
@Composable
internal fun NewCards(count: Int, onPress: () -> Unit) {
    val palette = LocalPalette.current
    val words = PhoneMessages.`uiCardStackNew`(`count` = count)
    Box(
        Modifier.testTag("card-new").heightIn(min = 48.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius))
            .clickable(role = Role.Button, onClick = onPress)
            // A pressable node with a description and children of its own hands the description to a stand-in child,
            // away from its tag. Clearing the label's own words keeps the tag, the press and the words on one node,
            // which a test finds and a screen reader reads once. It sits inside the press, which it would clear.
            .clearAndSetSemantics { contentDescription = words }
            // The pill's own 4 dp follow, so the badge ends 14 dp inside it, as far as it stands from its top and foot.
            .padding(start = PhoneTheme.space2, end = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            words.uppercase(), style = PhoneFonts.micro, fontWeight = FontWeight.Medium, color = palette.accent, maxLines = 1, softWrap = false,
            modifier = Modifier.background(palette.accentDim, RoundedCornerShape(6.dp)).padding(horizontal = PhoneTheme.space2, vertical = 3.dp),
        )
    }
}

/**
 * One card: the Mac's raised surface with its bar, then its title, its body in a sandboxed WebView, its thread's latest
 * line, the reply row and its choices; the latest line turns it over to its thread on the back ([CardBack]). A choice, a
 * reply and putting the card aside show at the tap; a refusal takes them back with the computer's words.
 *
 * While its reply or a text box in its body holds the keyboard, the shown card tells `typing`, and its scroller brings
 * the box into the room it shows with 16 dp under it (`PhoneTyping`), following the box as it grows and the room as the
 * keyboard and the parts stepping aside move it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardPage(
    session: PhoneSession, card: PhoneCard, shown: Boolean, keepsBody: Boolean, bodies: MutableMap<String, Int>, keeper: CardBodyKeeper?, fieldPhotos: CardFieldPhotos, typing: CardTyping?, snug: Boolean,
    atRest: Boolean = shown, onRead: () -> Unit = {}, onHidePast: () -> Unit,
    /** Swipe to decide's deck, which the shown card tells how it stands and hands the press a throw holds. */
    deck: CardDeckBridge? = null,
) {
    val palette = LocalPalette.current
    val dark = LocalDark.current
    val drawn = LocalDrawn.current
    SideEffect { drawn(card.id) }
    CountsMaking("page:${card.id}")
    if (keepsBody) CountsMaking("body:${card.id}")
    val colorTheme = LocalColorTheme.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val drafts: PhoneCardDrafts = session.drafts
    // Each record a page reads holds every card's, so a page collects only its own part of it.
    val reply by drafts.words.collectPart(card.id) { it[card.id].orEmpty() }
    val queuedNotes by drafts.notes.collectPart(card.id) { it[card.id].orEmpty() }
    val reviewModel by drafts.reviewModels.collectPart(card.id) { it[card.id] }
    val takesReviewModels by drafts.takesReviewModels.collectAsState()
    val takesAttachments by session.homeTakesChoiceAttachments.collectAsState()
    val sets by session.homeTakesPictureSets.collectAsState()
    val thread by session.threads.collectPart(card.id) { it[card.id] }
    var height by remember { mutableIntStateOf(0) }
    // The body's height as it last drew, kept with the page: a page made again holds the body's place at that height until
    // its body draws, so the card is as tall as it was when its place comes back (`KeepCardPlace`).
    var keptHeight by rememberSaveable { mutableIntStateOf(0) }
    var reading by remember { mutableStateOf<JsonElement?>(null) }
    var busy by remember { mutableStateOf(false) }
    // A picture, diagram, recording or proof log the body asked to open.
    var presentation by remember { mutableStateOf<JsonElement?>(null) }
    // A part of the body, such as the map, opened live in its cover where it stood; the body it hands its place back to.
    var expansion by rememberSaveable(stateSaver = CardPlaceSaver) { mutableStateOf<PhoneCardPlace?>(null) }
    val drawnBody = remember { AtomicReference<CardBody?>() }
    // A card shared as a link draws what came in from it beside its options; its input is read again as its count changes.
    val linkRevision by session.cardLinkCounts.collectPart(card.id) { it[card.id]?.revision }
    var linkInput by remember(card.id) { mutableStateOf<JsonElement?>(null) }
    LaunchedEffect(card.id, linkRevision) { if (linkRevision != null) session.cardLinkInput(card.id)?.let { linkInput = it.value } }
    val privateSites by session.privateSites.collectAsState()
    val density = LocalDensity.current.density
    // INF-3296's phone piece: Point at, Annotate and the note editor, with the notes the card's draft queues for the reply.
    val notes = remember(card.id) { CardNotes(card.id, drafts) { drawnBody.get() } }
    val fieldInView = remember { BringIntoViewRequester() }
    var bodyWidth by remember { mutableStateOf(0f) }
    // The body and the frost must grow together: no frame may put an oversized body under the frost.
    val bodyDrawn: (Int) -> Unit = { bodies[card.id] = (it * density).toInt(); height = it; keptHeight = it }
    // The version whose body stopped answering while shown, as the iPhone keeps a body by its offer: the card shows that it
    // stopped, with Retry, until Retry or a new version of the card, and its choices send the last saved answers until then.
    var retries by remember { mutableIntStateOf(0) }
    val version = listOf(card.offerId ?: card.body, card.isPast, retries)
    var stoppedVersion by remember { mutableStateOf<List<Any?>?>(null) }
    val stopped = stoppedVersion == version
    // A revision keeps the card's id, and the body is built with the card it mounts and the offer its own choices
    // send. The computer gives a card a new offer whenever anything it shows changes, so a new offer, lifecycle,
    // ending or marks build the body again; the drafts' fill carries the answers already given across.
    val bodyKey = listOf(card.id, card.offerId, card.lifecycleId, card.body, card.actions, card.isPast, card.value["changes"], dark, colorTheme, WebRenderer.generation, linkRevision != null)
    // A replacement starts waiting in the same composition, before the old view's release, even at a kept height.
    var drewBody by remember(bodyKey, retries, keepsBody) { mutableStateOf(false) }
    val factsPlace = remember { CardFactsPlace() }
    val facts = remember(bodyKey, retries) { CardFactsSlot(factsPlace) }
    val draw = PhoneCardDraw.of(CardBody.supported, drewBody, stopped)
    // The choices row keeps the press it was given while its own inputs stay the same, and a stop changes none of them, so a
    // press reads whether the body stopped now; otherwise it sends a stopped card's saved answers as a fresh reading.
    val drawNow by rememberUpdatedState(draw)
    val drawsBody = keepsBody && CardBody.supported && !stopped
    // Whether the page still keeps its body as the body is let go: a page that leaves with Home parks it, one that stops
    // keeping it closes it, a body that stopped answering included.
    val keeps by rememberUpdatedState(drawsBody)
    DisposableEffect(card.id, drawsBody) {
        if (drawsBody) bodies[card.id] = (height * density).toInt() else bodies.remove(card.id)
        onDispose { bodies.remove(card.id) }
    }
    val bodyRead: (JsonElement) -> Unit = { reading = it }
    val inputMode = LocalInputModeManager.current
    val scroll = rememberScrollState()
    val scrollMeasuresAgain = remember { MeasuresAgain() }
    PhoneMotion.Scroll(scroll)
    val callArmed by session.call.shown.collectPart { it.armed }
    val voiceScroll = rememberCoroutineScope()
    // A call's voice scrolls the shown card most of a screen, as the Mac's scroll keys do (docs/live-voice.md, "From a phone").
    CardScrollKeys.Register(shown) { way ->
        val to = (scroll.value + way * scroll.viewportSize * 0.8f).toInt().coerceIn(0, scroll.maxValue)
        (to != scroll.value).also { if (it) voiceScroll.launch { scroll.animateScrollTo(to) } }
    }
    // Where the body starts in the scroller's content, in pixels, as last placed.
    val bodyTop = remember { floatArrayOf(0f) }
    // Where the body's place, the body or what holds its place, starts and ends in the scroller's content, in pixels.
    var bodySpan by remember { mutableStateOf(0 to 0) }
    val placesBody = Modifier.onPlaced {
        val top = it.positionInParent().y
        bodyTop[0] = top
        bodySpan = top.toInt() to top.toInt() + it.size.height
    }
    // A place in the body, in its dp from the body's top: the question a step went to or a note revealed from the thread,
    // brought to the middle of the scroller's room, or to its top when taller than the room, as the iPhone's
    // `CardBodyView.reveal` and its note reveal do.
    val showInBody: (Double, Double) -> Unit = remember(scroll) {
        { top, tall ->
            val room = scroll.viewportSize
            if (room > 0) {
                val box = bodyTop[0] + top * density
                val height = tall * density
                val move = if (height <= room) box + height / 2 - (scroll.value + room / 2.0) else box - scroll.value
                val target = (scroll.value + move).toInt().coerceIn(0, scroll.maxValue)
                if (target != scroll.value) scope.launch { scroll.animateScrollTo(target) }
            }
        }
    }
    // The body is built once for its offer, so its presses read whether the card is at the front now.
    val front by rememberUpdatedState(shown)
    val opens: (JsonElement) -> Unit = { if (front) presentation = it }
    val expands: (PhoneCardPlace) -> Unit = { if (front) expansion = it }
    val refusal by session.changesOff.collectAsState()
    // What waits in the card's field besides its words: photos from the library and the notes queued on its body. A
    // press can run a `choose` kept from an earlier composition, since a skipped `CardChoices` keeps its old callback,
    // so a press calls `fieldNow` and `replyNow` to read the field and its words when pressed, never values captured when
    // it was drawn. They read the drafts themselves: the states collected from them catch up only after the press that
    // changed them, such as a note's Ctrl+Return, which queues the note and sends it in one press.
    fun fieldNow(): CardHeld = if (card.isPast) CardHeld.empty else CardHeld(fieldPhotos[card.id], drafts.notes.value[card.id].orEmpty())
    fun replyNow(): String = drafts.words.value[card.id].orEmpty()
    // The iPhone's carry: whatever button is pressed takes them, or, on a computer without `choice-attachments`, every
    // button waits for them to go as a reply first. A past card's field holds neither.
    fun carryOf(field: CardHeld): PhoneChoiceCarry =
        if (card.isPast) PhoneChoiceCarry.None else PhoneChoiceCarry.reading(field.photos.size, field.notes.size, takesAttachments)
    val field = if (card.isPast) CardHeld.empty else CardHeld(fieldPhotos[card.id], queuedNotes)
    val photos = field.photos
    val carry = carryOf(field)
    var addingPhotos by remember(card.id) { mutableStateOf(false) }
    var photoProblem by remember(card.id) { mutableStateOf<String?>(null) }
    /** Reads photos into the card's field, weighed by its budget; a pasted picture's `grant` is held until its read ends. */
    fun addFieldPhotos(picked: List<Uri>, failed: String, grant: Any? = null) {
        scope.launch {
            addingPhotos = true
            try {
                photoProblem = addPickedPhotos(context.contentResolver, picked, { fieldPhotos[card.id] }, { fieldPhotos.add(card.id, it) }, sets, failed)
            } finally {
                addingPhotos = false
                Reference.reachabilityFence(grant)
            }
        }
    }
    val picker = rememberLauncherForActivityResult(
        // The picker takes no fewer than two; one more than the room left is weighed and refused like any other.
        PhonePictureBudget.selectionLimit(photos.map { it.data.size }, sets)
            ?.let { ActivityResultContracts.PickMultipleVisualMedia(maxOf(2, it)) } ?: ActivityResultContracts.PickMultipleVisualMedia(),
    ) { picked ->
        if (picked.isNotEmpty()) addFieldPhotos(picked, PhoneMessages.`phoneComposerPhotoFailed`())
    }
    // The iPhone's Take photo: its failure words are the camera's own, as the iPhone's are.
    val takePhoto = rememberTakePhoto(refused = { photoProblem = PhoneMessages.`phoneCardsCameraNotAllowed`() }) { taken ->
        addingPhotos = true
        try {
            photoProblem = addPickedPhotos(context.contentResolver, listOf(taken), { fieldPhotos[card.id] }, { fieldPhotos.add(card.id, it) },
                sets, PhoneMessages.`phoneCardsPhotoNotAdded`())
        } finally { addingPhotos = false }
    }
    // Infinitary's own Secrets cards: a use this phone may allow, an ask's masked fields and a bring's tick rows.
    val secrets = LocalSecrets.current
    secrets?.approvals?.collectAsState()?.value
    secrets?.key?.collectAsState()?.value
    val computer = session.mac.collectAsState().value.name
    val ask = remember(card) { if (card.isPast) null else PhoneSecretAsk.of(card) }
    val bring = remember(card) { if (card.isPast) null else PhoneSecretBring.of(card) }
    var secretValues by remember(card.id) { mutableStateOf(emptyMap<String, String>()) }
    // The rows ticked now, kept with the pass they were ticked for: a card raised again carries new passes, so it
    // starts from its own offer.
    var bringTicked by remember(card.id) { mutableStateOf<Pair<String, Set<String>>?>(null) }
    val ticks = bring?.let { b -> bringTicked?.takeIf { it.first == b.pass }?.second ?: b.ticked }.orEmpty()
    var problem by remember(card.id) { mutableStateOf<String?>(null) }
    // INF-1919, the card's two sides: its face, and its thread on the back, which the face's latest line turns to.
    var turned by rememberSaveable { mutableStateOf(false) }
    // How many lines the back had shown, so the face counts the others' lines since; and the face's offer as it turned.
    var readCount by rememberSaveable { mutableStateOf<Int?>(null) }
    var faceOffer by rememberSaveable { mutableStateOf<String?>(null) }
    val messages = card.messages(thread)
    // A live ask to keep a secret has a back from the start: its face holds no plain field beside the masked ones, so its
    // reply is typed on the back, which Chat turns to.
    val hasBack = messages.isNotEmpty() || ask != null
    val showsBack = turned && hasBack
    // A step from the back turns the card to its face, where the question is, as the iPhone's `stepQuestion` does.
    fun stepQuestion(step: Int, unpicked: Boolean, keyboard: Boolean) {
        if (draw != PhoneCardDraw.Drawn) return
        if (showsBack) turned = false
        drawnBody.get()?.question(step, unpicked, keyboard)
    }
    // The shown card takes Ctrl+J and Ctrl+Shift+J while its body has a question to step to and its face shows, as ⌘J on
    // the iPhone.
    if (shown && !showsBack && draw == PhoneCardDraw.Drawn && CardAnswers.counts(card, reading) && CardAnswers.steps(reading) > 0) {
        DisposableEffect(card.id) {
            val owner = Any()
            CardQuestionKeys.hold(owner) { stepQuestion(it, unpicked = false, keyboard = true) }
            onDispose { CardQuestionKeys.release(owner) }
        }
    }
    val offer = card.offerId ?: card.body
    val unread = readCount?.takeIf { !showsBack }?.let { read -> messages.drop(read).count { it["who"].text != "captain" } } ?: 0
    // INF-2565, the captain: "at most we should show an indicator near the "< card" button to show there's an update".
    val updated = showsBack && faceOffer != null && faceOffer != offer
    // A reply that lands while the face shows lights the latest line and never turns the card.
    val threadRead = card.isPast || thread != null
    LaunchedEffect(threadRead) { if (threadRead && readCount == null) readCount = messages.size }
    LaunchedEffect(messages.size) { if (showsBack) readCount = messages.size }
    LaunchedEffect(showsBack) { if (showsBack) { readCount = messages.size; faceOffer = offer } }
    val activity by session.taskBoard.collectPart(card.workTaskId) { board -> card.workTaskId?.let { id -> board?.tasks?.firstOrNull { it.id == id }?.activity } }
    val working by session.firstmateBusy.collectPart(card, activity) { busy -> card.working(busy, activity) }
    val workingBefore = card.workingBeforeThread(activity, messages.size)
    val openers = LocalCardOpeners.current
    val focusManager = LocalFocusManager.current
    // Each side's reply field, and the side whose field takes the caret once it is drawn (true for the back).
    val faceReply = remember { FocusRequester() }
    val backReply = remember { FocusRequester() }
    val focused = remember { CardSidesFocus() }
    var focusTo by remember(card.id) { mutableStateOf<Boolean?>(null) }

    /**
     * Turns the card to its [back] or its face, as the iPhone's `turnOver`: a caret in the field of the side turning away
     * goes on to the other side's field, and so does a keyboard's focus anywhere on that side, which would otherwise go with
     * the side. A touch elsewhere leaves the keyboard down. An ask's face has no plain field, so its keyboard goes down.
     */
    fun turnOver(back: Boolean) {
        if (back == showsBack) return
        val from = if (back) focused.face else focused.back
        val carries = from.field || (from.any && inputMode.inputMode == InputMode.Keyboard)
        if (carries && !back && ask != null) { focusTo = null; focusManager.clearFocus() } else if (carries) focusTo = back
        turned = back
    }
    CardTurnKeys.Register(shown && hasBack) { turnOver(!showsBack) }
    // A sent note's press on the back shows its part in the body, so the card turns to its face first, as the iPhone's
    // `revealNote` does.
    val revealNote: suspend (JsonElement) -> CardBody.NoteReveal = { note -> turnOver(false); notes.reveal(note) }

    val keyboardUp = WindowInsets.isImeVisible
    val configuration = LocalConfiguration.current
    val onItsSide = configuration.screenHeightDp < PhoneLayout.REGULAR_HEIGHT && configuration.screenWidthDp > configuration.screenHeightDp
    var replyFocused by remember { mutableStateOf(false) }
    var backReplyFocused by remember { mutableStateOf(false) }
    // The text box in the body that holds the page's focus, in the body's own dp from its top left, while the body holds
    // the window's focus.
    var bodyBox by remember { mutableStateOf<RectF?>(null) }
    val bodyFocused: (RectF?) -> Unit = { bodyBox = it }
    // INF-3746: the note editor's comment counts too, so the pager and the message box step aside for it, and so does the
    // back's reply, as the iPhone's reply on either side does (INF-3468).
    val typingHere = shown && (replyFocused || backReplyFocused || bodyBox != null || (notes.pick != null && notes.typing))
    if (typing != null) DisposableEffect(typingHere) {
        if (typingHere) typing.card = card.id
        onDispose { if (typing.card == card.id) typing.card = null }
    }
    val typingNow by rememberUpdatedState(typingHere || keyboardUp)
    KeepCardPlace(scroll, typingHere, holdsKeyboard = typingHere && keyboardUp) { bodySpan }
    KeepsReplyKeyboard(shown, { replyFocused }, keyboardUp, faceReply)
    val softKeyboard = LocalSoftwareKeyboardController.current
    // The card's content as its scroller lays it out, which the reply's and the body's places are read against.
    val content = remember { arrayOfNulls<LayoutCoordinates>(1) }
    var replyAt by remember { mutableStateOf<Rect?>(null) }
    var bodyAt by remember { mutableFloatStateOf(0f) }
    // The note editor, and its comment with Cancel and Queue, as the content lays them out.
    var noteAt by remember { mutableStateOf<Rect?>(null) }
    var noteActingAt by remember { mutableStateOf<Rect?>(null) }
    val placedIn: (LayoutCoordinates) -> Rect? = { placed -> content[0]?.takeIf { it.isAttached && placed.isAttached }?.localBoundingBoxOf(placed, clipBounds = false) }
    val margin = with(LocalDensity.current) { PhoneTheme.space4.roundToPx() }
    val typed: Rect? = when {
        !shown || !keyboardUp -> null
        replyFocused -> replyAt
        // INF-3746: the note's comment rests with its whole editor in view, heading and quote included, or, on a card
        // with no room for them, with the comment and its buttons; on a phone on its side they are the editor's one row.
        notes.pick != null && notes.typing -> noteAt?.let { whole ->
            noteActingAt?.takeIf { !onItsSide && whole.height + margin > scroll.viewportSize } ?: whole
        }
        else -> bodyBox?.let { Rect(0f, bodyAt + it.top * density, 1f, bodyAt + it.bottom * density) }
    }
    RestsTypedBox(typed, scroll, margin)
    // While a box types in a card that runs past its scroller, the content runs 16 dp further, so a box at the card's
    // foot can still rest with that margin under it; a card that shows whole keeps still.
    val further = remember { intArrayOf(0) }
    val runsFurther = typed != null && scroll.maxValue - further[0] > 0
    SideEffect { further[0] = if (runsFurther) margin else 0 }
    // A reply holding the keyboard grows no taller than the card shows, scrolling its own lines past that, so it stays
    // wholly in view however many lines it holds.
    val replyRoom = with(LocalDensity.current) { if (replyFocused && typed != null && scroll.viewportSize > 0) scroll.viewportSize.toDp() else Dp.Infinity }
    // The card's reply takes notes on its body, by the home's own say.
    val takesNotes = !card.isPast && session.cardNotes && CardBody.supported
    SideEffect { notes.takes = takesNotes; notes.shown = shown; notes.changing = busy }
    LaunchedEffect(takesNotes, shown) {
        if (!takesNotes) notes.pick = null
        if (!takesNotes || !shown) notes.pointAt = false
    }
    // INF-4353: a body kept loaded beside the shown card hears how the notes stand once it shows, and on every change since.
    LaunchedEffect(takesNotes, shown, notes.pointAt, notes.pick?.note, queuedNotes) { notes.sync() }
    LaunchedEffect(notes.revealed) {
        val shownNote = notes.revealed ?: return@LaunchedEffect
        showInBody(shownNote.top.toDouble(), maxOf(1f, shownNote.height).toDouble())
    }

    val inReach = session.reach.collectAsState().value == PhoneReach.InReach
    // Its sound clip stops when the card leaves the front, ends or goes.
    LaunchedEffect(shown, card.isPast) { if (!shown || card.isPast) CardSound.stop(card.id) }
    DisposableEffect(card.id) { onDispose { CardSound.stop(card.id) } }
    ReadsCard(session, card, shown, inReach, settled = atRest && draw.countsAsRead, onRead)

    // A stopped body's choices use its last reading, the last saved answers, and never call it fresh (docs/android.md, "Home").
    fun submission(): JsonElement = card.submission(reading, fresh = reading != null && drawNow != PhoneCardDraw.Stopped)

    /** A stopped body that gave no reading has no saved answers to send, so a choice or reply waits for Retry, as on the iPhone. */
    fun unread(): Boolean {
        if (drawNow != PhoneCardDraw.Stopped || reading != null) return false
        session.say(PhoneMessages.`phoneCardWebNotReady`(), card.id)
        return true
    }

    /** What a press takes from the field now, or null while the computer would refuse a press that took it. */
    fun held(): CardHeld? = fieldNow().takeUnless { carryOf(it).holds }

    /** The field lets go of what a press took, keeping whatever was added meanwhile. */
    fun letGo(held: CardHeld) {
        if (held.isEmpty) return
        fieldPhotos[card.id] = held.photosLeft(fieldPhotos[card.id])
        drafts.note(card.id, held.notesLeft(drafts.notes.value[card.id].orEmpty()))
    }

    /** A refusal puts what the press took back in the field, within the pictures the computer takes. */
    fun putBack(held: CardHeld) {
        if (held.isEmpty) return
        fieldPhotos[card.id] = PhonePictureBudget.kept(held.photosBack(fieldPhotos[card.id]), session.homeTakesPictureSets.value) { it.data.size }
        drafts.note(card.id, held.notesBack(drafts.notes.value[card.id].orEmpty()))
    }

    /** The body's answers as the home reads them; a body control named as the field's answer gives way to the field. */
    fun bodyAnswers(): List<JsonElement> = reading?.get("answers").list.filter { it["name"].text != PhoneCardWords.anythingElse }
        .map { if (session.homeReadsSkips || it !is JsonObject) it else JsonObject(it - "skipped") }

    /** What a choice carries: the body's answers, and the field's words as the `anything_else` answer the Mac's footer sends. */
    fun answers(): List<JsonElement> {
        val read = bodyAnswers()
        val written = replyNow()
        return if (written.isEmpty()) read else read + PhoneJson.obj(
            "name" to JsonPrimitive(PhoneCardWords.anythingElse), "values" to JsonArray(emptyList()),
            "changed" to JsonPrimitive(true), "written" to JsonPrimitive(written),
        )
    }

    /** Runs one press of a Secrets card; what the computer refused stays under the choices in its words. */
    fun perform(block: suspend () -> String?) {
        busy = true; problem = null
        session.launch {
            try {
                problem = block()
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Exception) {
                problem = error.message ?: PhoneMessages.`phoneJoinUnavailable`()
            } finally { busy = false }
        }
    }

    /** Sends what was typed with the Save button's pass in its own request, never as a card choice. */
    fun keepSecrets(ask: PhoneSecretAsk) {
        CharacterReactions.pressed(card.id)
        val values = secretValues
        perform {
            when (val outcome = ask.keep(values, session.secretsHome)) {
                PhoneSecretAsk.Outcome.Kept -> { secretValues = emptyMap(); null }
                is PhoneSecretAsk.Outcome.Refused -> outcome.words
            }
        }
    }

    /**
     * Sends the pass and the ticked rows in their own request. A bring that gives kept keys to its program goes with this
     * phone's confirmed Allow, read from the computer's answer now; a phone not set up says how and sends nothing.
     */
    fun bringSecrets(bring: PhoneSecretBring) {
        val picked = ticks
        if (picked.isEmpty()) return
        CharacterReactions.pressed(card.id)
        perform {
            var decision: JsonObject? = null
            if (secrets != null) {
                secrets.read()
                val keyed = secrets.keyBring(card.id)
                if (keyed != null) {
                    if (!secrets.allows(keyed)) {
                        return@perform PhoneSecrets.Choice.SetUpFirst.notice(computer, secrets.approvals.value?.approvers)
                            ?: PhoneMessages.`phoneCardsApprovalTurnOn`(`computer` = computer)
                    }
                    decision = secrets.bringDecision(keyed)
                }
            }
            when (val outcome = bring.bring(picked, session.secretsHome, decision)) {
                PhoneSecretBring.Outcome.Brought -> null
                is PhoneSecretBring.Outcome.Refused -> outcome.words
            }
        }
    }

    /**
     * A footer action's press, built now from the body's answers and the field and sent when called: a tap calls it at
     * once, and a throw or a menu pick holds it for Undo first, so both send the same request. Null while the button
     * could not go, saying why where its tap would.
     */
    fun prepareChoice(action: JsonElement): CardSend? {
        if (!drawNow.ready) return null
        val id = action["id"].text ?: return null
        if (unread()) return null
        if (action["default"].flag && card.waitsOnAnswers(reading)) {
            session.say(PhoneMessages.`phoneCardsAnswerRequiredFirst`(), card.id); return null
        }
        val held = held() ?: return null
        val words = replyNow()
        // The field's photos and queued notes go in the same press, beside its answers (`choice-attachments`).
        val args = listOf(JsonPrimitive(card.id), JsonPrimitive(id), JsonPrimitive("chrome"),
            PhoneReviewModels.carry(held.value(answers()), PhoneReviewModels.pick(drafts.reviewModels.value[card.id], action, drafts.takesReviewModels.value)), submission())
        val kind = PhoneIntent.Kind.Choose(card.id, card.lifecycleId, card.offerId)
        return {
            CharacterReactions.pressed(card.id)
            // Critique and Advise leave the stage at once too: the computer sends the card away until that read is in.
            session.change(kind, PhoneCardRequest.`act`, args, restore = { drafts.type(card.id, words) }, taps = true)
            drafts.type(card.id, "")
            letGo(held)
        }
    }

    /** A live note's one button, Done or Got it, built as [prepareChoice] builds a footer action's. */
    fun prepareNoteDone(): CardSend? {
        if (!drawNow.ready) return null
        val held = held() ?: return null
        val words = replyNow()
        val args = mutableListOf<JsonElement>(JsonPrimitive(card.id), submission())
        if (words.isNotEmpty() || !held.isEmpty) args += held.value(if (words.isEmpty()) emptyList() else listOf(PhoneJson.obj(
            "name" to JsonPrimitive(PhoneCardWords.anythingElse), "values" to JsonArray(emptyList()),
            "changed" to JsonPrimitive(true), "written" to JsonPrimitive(words),
        )))
        val kind = PhoneIntent.Kind.Close(card.id, card.lifecycleId, card.offerId)
        return {
            CharacterReactions.pressed(card.id)
            session.change(kind, PhoneCardRequest.`noteDone`, args, restore = { drafts.type(card.id, words) }, taps = true)
            drafts.type(card.id, "")
            letGo(held)
        }
    }

    /** Putting a live card aside, built as [prepareChoice] builds a footer action's. */
    fun prepareAside(): CardSend {
        val kind = PhoneIntent.Kind.PutAside(card.id, card.lifecycleId, card.offerId)
        return {
            CharacterReactions.pressed(card.id)
            session.change(kind, PhoneCardRequest.`minimize`, listOf(JsonPrimitive(card.id), JsonPrimitive(true)))
        }
    }

    /** Sends a tapped button's press now; a choice the deck holds for Undo goes first, as a tap sends it at once. */
    fun pressNow(send: CardSend) {
        deck?.flush?.invoke()
        busy = true
        session.launch {
            try { send() } catch (_: Exception) {
            } finally { busy = false }
        }
    }

    var discard by remember(PhoneSwipeCardVersion.of(card), shown, showsBack) { mutableStateOf<JsonElement?>(null) }
    // INF-16705: Review carefully on someone else's pull request whose author's record covers this version asks first.
    var careful by remember(PhoneSwipeCardVersion.of(card), shown, showsBack) { mutableStateOf<JsonElement?>(null) }
    fun choose(action: JsonElement) {
        if (!drawNow.ready) return
        if (action["confirmDiscard"].flag) { discard = action; return }
        if (PhoneTheirs.carefulQuestion(card.value, action) != null) { careful = action; return }
        if (PhoneSecrets.onComputer(action, card)) { session.say(PhoneMessages.`phoneCardsDoThisOn`(`computer` = computer), card.id); return }
        if (ask != null && PhoneSecretAsk.isKeep(action)) { deck?.flush?.invoke(); keepSecrets(ask); return }
        if (bring != null && PhoneSecretBring.isBring(action)) { deck?.flush?.invoke(); bringSecrets(bring); return }
        prepareChoice(action)?.let(::pressNow)
    }

    /** A live note's one button, Done or Got it: words, photos and notes in the field go with it, as on the iPhone. */
    fun noteDone() { prepareNoteDone()?.let(::pressNow) }

    /** Sends the field as one reply: its words, its photos and every queued note, which leave the field at the tap. */
    fun send() {
        val text = replyNow().trim()
        // A reply takes photos and notes on every computer that takes replies, so it is the way out of a held choice.
        val held = fieldNow()
        if (!PhoneCard.canSendReply(text, !held.isEmpty) || addingPhotos || unread()) return
        deck?.flush?.invoke()
        val before = PhoneIntentLedger.captainMessages(session.threads.value[card.id])
        // The field's words are the reply itself, never an answer beside it, as the Mac and the iPhone send a reply: the
        // computer stores a reply's answers as a settings block under its words, which would echo them.
        val payload = JsonObject(buildMap {
            put("text", JsonPrimitive(text)); put("answers", JsonArray(bodyAnswers())); held.addTo(this)
        })
        drafts.type(card.id, "")
        letGo(held)
        photoProblem = null
        // INF-1919: a send from either side shows its line on the back, the first included, with the keyboard down.
        turned = true
        focusTo = null
        focusManager.clearFocus()
        session.launch {
            runCatching {
                session.change(
                    PhoneIntent.Kind.Reply(card.id, held.sending(text), before), PhoneCardRequest.`reply`,
                    listOf(JsonPrimitive(card.id), payload, submission(), JsonPrimitive(false)),
                    restore = { drafts.type(card.id, text); putBack(held) }, taps = true,
                )
            }
        }
    }

    fun putAside() {
        // A past card was never on the computer's stack: Hide only lets it go from this phone's Home.
        if (card.isPast) { onHidePast(); return }
        deck?.flush?.invoke()
        val send = prepareAside()
        session.launch { runCatching { send() } }
    }
    CardAsideKeys.Register(shown && (refusal == null || card.isPast)) { putAside() }

    /** A press on one of a use card's own choices: decided here, sent as the card's choice, or said where to make it. */
    fun decide(action: JsonElement, choice: PhoneSecrets.Choice) {
        if (!drawNow.ready) return
        val secrets = secrets ?: return
        val answers = reading?.get("answers").list
        val use = secrets.use(card.id, answers) ?: return
        when {
            choice == PhoneSecrets.Choice.SetUpFirst || choice == PhoneSecrets.Choice.OnComputer ->
                choice.notice(computer, secrets.approvals.value?.approvers)?.let { session.say(it, card.id) }
            choice == PhoneSecrets.Choice.Deny && secrets.shares(card.id) -> choose(action)
            else -> {
                deck?.flush?.invoke()
                CharacterReactions.pressed(card.id)
                perform {
                    when (val outcome = secrets.decide(choice, use, card.id, action["id"].text, answers)) {
                        PhoneSecrets.Outcome.Accepted -> null
                        PhoneSecrets.Outcome.StillWaiting -> PhoneMessages.`phoneCardsApprovalStillWaiting`(`computer` = computer)
                        is PhoneSecrets.Outcome.Refused -> outcome.words
                    }
                }
            }
        }
    }

    val use = if (card.isPast) null else secrets?.use(card.id, reading?.get("answers").list)
    // The shown card tells Swipe to decide's deck how it stands and how its presses go, read when a throw asks.
    if (deck != null && shown) {
        val canChange = inReach && refusal == null
        SideEffect {
            deck.cardId = card.id
            deck.state = {
                PhoneSwipeCardState(
                    canChange = canChange, changing = busy || discard != null, revealed = draw.ready, showsBack = showsBack,
                    requiredUnanswered = card.waitsOnAnswers(reading), carryHolds = carryOf(fieldNow()).holds,
                    isSecretsApproval = use != null,
                )
            }
            deck.prepare = { outcome ->
                when (outcome) {
                    is PhoneSwipeOutcome.PressAction -> prepareChoice(outcome.action)
                    is PhoneSwipeOutcome.PressNote -> prepareNoteDone()
                    PhoneSwipeOutcome.PutAside -> prepareAside()
                    else -> null
                }
            }
            // A menu row that needs another step follows the same path as its button.
            deck.press = { action ->
                val choice = use?.let { secrets?.choice(action["id"].text, it) }
                if (choice != null) decide(action, choice) else choose(action)
            }
            deck.answerFirst = { stepQuestion(1, unpicked = true, keyboard = false) }
        }
    }
    val keyboardNow = rememberKeyboardUp()
    val keyboardDown = rememberKeyboardDown()
    // INF-2568, the captain: "scrolling a card should dismiss the keyboard if keyboard is up". Only a finger's drag starts
    // this; the scroller following the caret never does.
    LaunchedEffect(scroll, keyboardNow, keyboardDown) {
        scroll.interactionSource.interactions.collect { if (it is DragInteraction.Start && keyboardNow()) keyboardDown() }
    }
    // The captain's full-screen cards: the shown card on the bottom row's Home feeds the chrome's rule its scroll, and
    // while the chrome is hidden its words run the end zone further, over which its bottom edge rises with the row.
    val chrome = LocalHomeChrome.current
    val tucked = shown && chrome?.beside == true
    TellsChromeScroll(chrome, tucked && !showsBack, scroll, density)
    val endZone = tucked && chrome?.overRow == true
    val rise = if (endZone) chrome!!.edgeRise * chrome.span * density else 0f
    val surface = Modifier.cardSurface(snug, if (rise > 0f) RisenCardShape(PhoneTheme.cardRadius, rise) else RoundedCornerShape(PhoneTheme.cardRadius))
    // The turn: the face swings away about its upright middle while the back swings in, each shown only on its own half.
    val angle by animateFloatAsState(
        if (showsBack) 180f else 0f, tween(PhoneTheme.surfaceMillis, easing = PhoneTheme.surfaceMove), label = "card-turn",
    )
    val faceUp = angle < 90f
    // Once the back has turned in the face's foot leaves, so the field and choices are only ever the back's.
    val faceAway = showsBack && angle >= 180f
    val enabled = !busy && refusal == null
    // INF-5448's plan, as the iPhone's `PhoneCardPane.replyTyping`: while the reply holds the software keyboard and holds
    // words or a photo, the choices draw quiet in place and a tap on one only puts the keyboard down, so a tap meant for
    // send never decides the card. With a hardware keyboard and no software keyboard up they stay lit.
    val replyTyping = (replyFocused || backReplyFocused) && keyboardUp && (reply.isNotBlank() || photos.isNotEmpty())

    /** The choices, on either side: Chat leads them on a secret ask's face, and the back leaves Save secret and Bring on the face. */
    @Composable
    fun Choices(back: Boolean) {
        val question = discard
        val carefulAsk = careful
        val face = if (back) null else CardFacePlace(scroll, { bodySpan.second - bodySpan.first }, { factsPlace.laid }, { typingNow }, placedIn)
        val carefulWords = carefulAsk?.let { PhoneTheirs.carefulQuestion(card.value, it) }
        if (question != null && back == showsBack && shown && !card.isPast) {
            DiscardQuestion(enabled && draw.ready && !carry.holds, face) { confirm ->
                discard = null
                if (confirm) prepareChoice(question)?.let(::pressNow)
            }
        } else if (carefulAsk != null && carefulWords != null && back == showsBack && shown && !card.isPast) {
            ConfirmQuestion(carefulWords, PhoneMessages.`cardCarefulConfirmYes`(), danger = false, tag = "card-careful",
                enabled = enabled && draw.ready && !carry.holds, face = face) { confirm ->
                careful = null
                if (confirm) prepareChoice(carefulAsk)?.let(::pressNow)
            }
        } else if (use != null && secrets != null) {
            ApprovalFoot(card, use, secrets, computer, enabled && draw.ready, ::decide)
        } else {
            // The line names what goes with a button, so it shows only over a foot that has one.
            if (card.actions.isNotEmpty() || card.value["noteDone"]["label"].text != null) CarriedLine(carry)
            CardChoices(
                card, reading, enabled = enabled && draw.ready && !carry.holds,
                onChoose = { if (replyTyping) keyboardDown() else choose(it) }, onNoteDone = { if (replyTyping) keyboardDown() else noteDone() },
                quiet = replyTyping,
                waiting = if (bring != null && ticks.isEmpty()) card.actions.filter(PhoneSecretBring::isBring).mapNotNull { it["id"].text }.toSet() else emptySet(),
                // Chat turns an ask to its back with the caret in the back's field, as Chat opens the Mac's thread.
                leading = if (!back && ask != null) {
                    { PhoneButton(PhoneCardWords.chat, enabled = refusal == null, tag = "card-chat") { focusTo = true; turned = true } }
                } else null,
                onStep = if (draw == PhoneCardDraw.Drawn) { step, unpicked -> stepQuestion(step, unpicked, keyboard = false) } else null,
                omitted = { back && ((ask != null && PhoneSecretAsk.isKeep(it)) || (bring != null && PhoneSecretBring.isBring(it))) },
                armed = callArmed?.takeIf { it.card == card.id }?.action,
                review = if (takesReviewModels) ReviewModelChoices(
                    pick = { PhoneReviewModels.pick(reviewModel, it, takesReviewModels) },
                    read = { session.read(PhoneCardRequest.`reviewModels`.raw, listOf(JsonPrimitive(card.id), JsonPrimitive(it))) },
                    choose = { if (replyTyping) keyboardDown(); drafts.pick(card.id, it) },
                ) else null,
            )
        }
    }

    /**
     * The field, on either side: its words, photos, queued notes and send; only the face's rests the card while it types,
     * and only the face's offers Point at, since the body it points at turns away with the face.
     */
    @Composable
    fun Field(face: Boolean, focus: FocusRequester, onFocus: (Boolean) -> Unit, onPlaced: (LayoutCoordinates) -> Unit, room: Dp, modifier: Modifier = Modifier) = CardField(
        reply, refusal, photos,
        canSend = PhoneCard.canSendReply(reply.trim(), !field.isEmpty) && !addingPhotos,
        onType = { drafts.type(card.id, it) }, onSend = ::send,
        onAddPhotos = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        addsPhotos = !addingPhotos && PhonePictureBudget.hasRoom(photos.map { it.data.size }, sets),
        onRemovePhoto = { photo -> fieldPhotos[card.id] = fieldPhotos[card.id].filter { it.id != photo.id }; photoProblem = null },
        // A reply past the computer's limit says so, as the iPhone's does; Send stays off (`canSendReply`).
        line = if (addingPhotos) PhoneMessages.`phoneComposerAddingPhotos`()
            else if (reply.length > PhoneLimits.reply) PhoneMessages.`phoneCardsReplyTooLong`(count = PhoneLimits.reply) else photoProblem,
        lineWarns = !addingPhotos && (reply.length > PhoneLimits.reply || photoProblem != null),
        onTakePhoto = takePhoto,
        onPastePictures = { pictures, grant -> addFieldPhotos(pictures, PhoneMessages.`phoneComposerPhotoFailed`(), grant) },
        focus = focus, onFocus = onFocus, onPlaced = onPlaced, room = room,
        above = if (queuedNotes.isEmpty()) null else {
            {
                QueuedNotes(queuedNotes, if (face) notes.joined else 0, fieldInView.takeIf { face }, enabled = refusal == null && !busy,
                    failures = notes.failures, onEdit = { note -> turnOver(false); scope.launch { notes.edit(note, bodyWidth) } }, onRemove = notes::remove,
                    onFollowed = notes::followed)
            }
        },
        leading = if (!face || !takesNotes) null else {
            {
                PointAtButton(on = notes.pointAt, enabled = refusal == null && !busy && draw == PhoneCardDraw.Drawn) {
                    notes.pointAt = !notes.pointAt
                    if (notes.pointAt) softKeyboard?.hide()
                }
            }
        },
        modifier = modifier,
    )

    // INF-6136, as on the iPhone: on an upright phone only the bar stays, and the rest of the face scrolls under it in one
    // scroller; on a phone on its side, a window short of the regular height, the bar scrolls too, so the little room
    // left keeps the card's words. The keyboard can leave an upright card less than the bar's own height, and a bar in
    // place then leaves the scroller none, so the reply and its Send never show: the bar stays only while the card holds
    // it and as much again, and comes back as the keyboard closes. The card's height never depends on where the bar sits,
    // so the two cannot trade places.
    var cardHeight by remember { mutableIntStateOf(0) }
    val barStays = LocalConfiguration.current.screenHeightDp >= PhoneLayout.REGULAR_HEIGHT &&
        (cardHeight == 0 || cardHeight >= (CARD_BAR * 2).value * density)
    // A tap on the bar, as on the card's head before, puts the keyboard down and brings back what reading stepped aside;
    // the minus keeps its own tap.
    val bar: @Composable () -> Unit = {
        Box(Modifier.fillMaxWidth().pointerInput(keyboardNow, keyboardDown, chrome) {
            detectTapGestures { if (keyboardNow()) keyboardDown(); chrome?.showAll() }
        }) {
            CardBar(session, card, enabled = (refusal == null || card.isPast) && !faceAway, onPutAside = ::putAside,
                count = if (tucked && chrome?.hidden == true) chrome.count else null)
        }
    }

    Box(Modifier.fillMaxSize().cardDrawn(shown && draw.ready)) {
        Column(
            Modifier.fillMaxSize().zIndex(if (faceUp) 1f else 0f)
                .graphicsLayer { rotationY = angle; alpha = if (angle < 90f) 1f else 0f; cameraDistance = 12f * density }
                // Turned away, the face is gone from a screen reader and the keys; it keeps its place under the back.
                .then(if (faceUp) Modifier else Modifier.clearAndSetSemantics {})
                .then(surface)
                .dragPutsKeyboardDown(keyboardNow, keyboardDown)
                .onFocusChanged { focused.face.any = it.hasFocus }
                .cardEdge(PhoneTheme.cardEdgeHeight(dark), PhoneTheme.cardEdge(dark)).onSizeChanged { cardHeight = it.height }
                .testTag("card-${card.id}"),
        ) {
            if (barStays) bar()
            Column(Modifier.weight(1f).fillMaxWidth().underBar(scroll, barStays, palette.line).verticalScroll(scroll).testTag("card-scroll")
                .onPlaced { content[0] = it }.measuresAgain(scrollMeasuresAgain)) {
                if (!barStays) bar()
                CardHead(card, keyboardNow, keyboardDown)
                if (card.isPast) PastEnding(card)
                CardSteps(card, beforeBody = true)
                val bodyHeight = if (height > 0) pageHeight(height, density) else 48.dp
                // Until the body draws in this page, its place stands at the height it last drew; the WebView itself keeps the
                // placeholder's height until then, since Home's frost counts only the heights bodies drew (`PhoneGpu`).
                val bodyPlace = if (height > 0) 0.dp else pageHeight(keptHeight, density)
                // A card past the cap holds its body's last height with no page, so the row keeps its place without a WebView.
                // A stopped body's notice takes its place, and Retry builds the body again from the drafts' fill.
                if (!keepsBody) Box(placesBody.fillMaxWidth().height(maxOf(bodyHeight, bodyPlace)).testTag("card-body-held"))
                else if (stopped) CardStopped(saved = reading["of"].numeric != null, enabled = !busy) { reading = null; retries += 1 }
                // The key wraps the Box holding the body and the note editor, so a body drawn again replaces the whole Box in the
                // card's scroll, the layout that measures again once the body is released (`MeasuresAgain`).
                else if (CardBody.supported) key(bodyKey) { Box(placesBody.fillMaxWidth().heightIn(min = bodyPlace)) { PressPage(
                    modifier = Modifier.fillMaxWidth().height(bodyHeight).padding(horizontal = PhoneTheme.space4)
                        .onSizeChanged { bodyWidth = it.width / density }.testTag("card-body")
                        .onGloballyPositioned { placed -> placedIn(placed)?.let { bodyAt = it.top } },
                    factory = { viewContext ->
                        // A past card's body shows the answers its closing choice sent.
                        val fill = if (card.isPast) card.value["answers"] ?: JsonArray(emptyList()) else drafts.fill(card.id)
                        val events = object : CardBody.Events {
                            override fun drawn(height: Int) { bodyDrawn(height); drewBody = true }
                            override fun answers(reading: JsonElement) {
                                bodyRead(reading)
                                if (!card.isPast) reading["answers"]?.let { drafts.read(card.id, it) }
                            }
                            override fun draft(text: String) { drafts.type(card.id, text) }
                            override fun link(uri: android.net.Uri) { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } }
                            override fun notice(words: String) { session.say(words, card.id) }
                            override fun present(presentation: JsonElement) { opens(presentation) }
                            override fun sound(clip: JsonElement) {
                                if (front && !card.isPast) CardSound.play(context, card.id, clip, CardBody.assets(context, session)) { session.call.on }
                            }
                            override fun expand(place: PhoneCardPlace) { expands(place) }
                            override fun questioned(top: Double, height: Double) { showInBody(top, height) }
                            override fun focus(box: RectF?) { bodyFocused(box) }
                            override suspend fun action(id: String, value: JsonElement): JsonElement {
                                CharacterReactions.pressed(card.id)
                                return session.change(
                                    PhoneIntent.Kind.Choose(card.id, card.lifecycleId, card.offerId), PhoneCardRequest.`act`,
                                    listOf(JsonPrimitive(card.id), JsonPrimitive(id), JsonPrimitive("frame"), value, submission()),
                                )
                            }
                            override fun stopped() { stoppedVersion = version }
                            override fun facts(html: String?) { facts.split(html) }
                            override fun ready() { notes.sync() }
                            override fun annotate(note: JsonElement, box: CardBody.NoteBox) { notes.annotated(note, box) }
                            override fun annotationIdle() { notes.sync() }
                            override fun pointExit() { notes.pointAt = false }
                        }
                        // A body parked while another tab showed comes back as it was; its draft stayed attached while it waited.
                        val parked = keeper?.take(card.id, bodyKey)
                        val body = parked
                            ?: CardBody(viewContext, card, dark, colorTheme, fill, events, scope, CardBody.assets(viewContext, session), session, shared = linkRevision != null).also { body ->
                                // Every body of a live card writes its answers to the card's draft and takes another screen's picks.
                                if (!card.isPast) body.detach = drafts.attach(card.id) { body.fill(it) }
                            }
                        parked?.rebind(events, scope)
                        keeper?.drawing(card.id, body)
                        drawnBody.set(body)
                        body
                    },
                    // A card its author ended keeps its offer, so the same body stays and only stops its live reads. A body's
                    // watchdog counts only while its card is at the front.
                    // Turned away, the page draws nothing and takes no touch or focus.
                    update = {
                        it.declare(card); it.front = front; it.visibility = if (faceUp) View.VISIBLE else View.INVISIBLE
                        linkInput?.let(it::votes)
                        it.privateSites(privateSites)
                    },
                    onRelease = { body ->
                        drawnBody.compareAndSet(body, null)
                        if (keeper?.park(card.id, bodyKey, body, wanted = keeps) != true) { body.detach?.invoke(); body.close() }
                        bodyFocused(null)
                        scrollMeasuresAgain.now()
                    },
                )
                    // The note editor sits inside the card under the part it notes, as wide as the card's field (INF-3746).
                    notes.pick?.let { pick ->
                        NoteEditor(
                            pick, compact = onItsSide, enabled = refusal == null && !busy,
                            onComment = { words -> notes.pick?.let { notes.pick = it.copy(comment = words) } },
                            onCancel = notes::cancel,
                            onQueue = { andSend -> notes.queue(); if (andSend) send() },
                            modifier = Modifier.padding(start = PhoneTheme.space3, end = PhoneTheme.space3, top = pick.box.bottom.dp + PhoneTheme.space2)
                                .onPlaced { placed -> placedIn(placed)?.let { noteAt = it } },
                            onFocus = { notes.typing = it },
                            onActing = { placed -> placedIn(placed)?.let { noteActingAt = it } },
                        )
                    }
                } }
                CardSteps(card, beforeBody = false)
                if (!faceAway) {
                    card.value["attachment"].takeIf { it["kind"].text == "browser" }?.let { CardBrowserStrip(session, card, it) }
                    if (!card.isPast && CardSound.clip?.cardId == card.id) CardSoundStrip()
                    // A card's files, open or past, each with Open, from its latest version (INF-9315 part 1).
                    PhoneCardFile.list(card.value["files"]).takeIf { it.isNotEmpty() }?.let { CardFileRows(session, card.id, it) }
                    // A card with no status line composes no strip at all: the call alone, drawing nothing, crashed the card
                    // pager when a focused body left it (Compose's "pending composition has not been applied", in the
                    // cards-form and cards-run journeys).
                    if (facts.stands) CardFactsStrip(card, facts, drawsBody, session, front, faceUp)
                    if (messages.isNotEmpty()) ThreadCue(messages, working, unread) { turnOver(true) }
                    else if (workingBefore) WorkingCue {
                        card.workTaskId?.let { id -> RecordVoiceTabs.asked.value = id to "crewmate"; openers?.task?.invoke(id) }
                    }
                    ask?.let { SecretAskFields(it, secretValues, enabled, onValue = { field, value -> secretValues = secretValues + (field to value) }, onKeep = { keepSecrets(it) }) }
                    bring?.let { b ->
                        BringRows(b, ticks, bringNote(secrets, card, computer), enabled) { row ->
                            bringTicked = b.pass to (if (row.id in ticks) ticks - row.id else ticks + row.id)
                        }
                    }
                    // The iPhone's foot order: the thread's latest line, then the reply, then the choices last, so the card's end
                    // shows them. On an ask to keep a secret no plain field sits beside the masked ones: its reply is on the back.
                    if (!card.isPast && ask == null) {
                        Field(face = true, focus = faceReply, onFocus = { focused.face.field = it; replyFocused = it }, onPlaced = { placed -> placedIn(placed)?.let { replyAt = it } }, room = replyRoom,
                            modifier = Modifier.bringIntoViewRequester(fieldInView))
                        if (focusTo == false) LaunchedEffect(Unit) { faceReply.requestFocus(); focusTo = null }
                    }
                    if (card.isPast) PastCarried(session, card)
                    Choices(back = false)
                    problem?.let {
                        Text(it, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.warning,
                            modifier = Modifier.padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("card-error"))
                    }
                }
                Spacer(Modifier.height(PhoneTheme.space3 + if (runsFurther) PhoneTheme.space4 else 0.dp))
                if (endZone) Spacer(Modifier.height((chrome!!.endZone * chrome.span).dp))
            }
        }
        if (showsBack || angle > 0f) CardBack(
            session, card.title, messages, working, updated, asideEnabled = refusal == null || card.isPast,
            typing = shown && backReplyFocused && keyboardUp,
            onReturn = { turnOver(false) }, onAside = ::putAside,
            onNote = if (CardBody.supported) revealNote else null,
            modifier = Modifier.fillMaxSize().zIndex(if (faceUp) 0f else 1f)
                .graphicsLayer { rotationY = angle - 180f; alpha = if (angle >= 90f) 1f else 0f; cameraDistance = 12f * density }
                .then(if (faceUp) Modifier.clearAndSetSemantics {} else Modifier)
                .then(surface)
                .onFocusChanged { focused.back.any = it.hasFocus },
            card = card,
            chromeReads = tucked && showsBack,
        ) {
            problem?.let {
                Text(it, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.warning,
                    modifier = Modifier.padding(horizontal = PhoneTheme.space4).testTag("card-error"))
            }
            if (!card.isPast) {
                Field(face = false, focus = backReply, onFocus = { focused.back.field = it; backReplyFocused = it }, onPlaced = {}, room = Dp.Infinity)
                if (focusTo == true) LaunchedEffect(Unit) { backReply.requestFocus(); focusTo = null }
            }
            // The back leaves whole once the face has turned in, its own focus listener with it.
            DisposableEffect(Unit) { onDispose { focused.back.any = false; backReplyFocused = false } }
            Choices(back = true)
        }
    }
    presentation?.let { CardPresentation(it, session) { presentation = null } }
    expansion?.let { opened ->
        CardDiagramCover(card, opened, session) { place ->
            expansion = null
            place?.let { drawnBody.get()?.handBack(it) }
        }
    }
}

/**
 * A body that stopped answering, in its place, as the iPhone draws it: the line saying so, the line saying its choices use
 * the last saved answers when the body gave any, and Retry, which builds the body again from the card's draft.
 */
@Composable
internal fun CardStopped(saved: Boolean, enabled: Boolean, onRetry: () -> Unit) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("card-stopped"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Text(PhoneMessages.`phoneCardWebStopped`(), style = PhoneFonts.callout, color = palette.secondary)
        if (saved) Text(PhoneMessages.`phoneCardsRetryNote`(), style = PhoneFonts.caption, color = palette.secondary)
        PhoneButton(PhoneMessages.`phoneCommonRetry`(), enabled = enabled, tag = "retry-card", onClick = onRetry)
    }
}

/**
 * The card's foot: its choices, or a live note's one button, after the count of its answers when its body asks
 * questions. The default is drawn muted while the body's reading counts a required question with no answer, the same
 * rule its press checks, as on the iPhone.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardChoices(
    card: PhoneCard,
    reading: JsonElement?,
    enabled: Boolean,
    onChoose: (JsonElement) -> Unit,
    onNoteDone: () -> Unit,
    /** The reply is typing, so every choice draws muted in its place. */
    quiet: Boolean = false,
    /** Choices that wait for something on the card first, such as Bring into Secrets for a tick. */
    waiting: Set<String> = emptySet(),
    /** A control at the row's leading end, such as an ask card's Chat. */
    leading: (@Composable () -> Unit)? = null,
    /** A step through the body's questions, which makes the count a stepper; without one the count is only words. */
    onStep: ((step: Int, unpicked: Boolean) -> Unit)? = null,
    /** Choices this side leaves out, such as Save secret on the card's back, which stays with its masked fields on the face. */
    omitted: (JsonElement) -> Boolean = { false },
    /** The button a call's voice got ready, by its id, lit while it waits for the captain's yes (docs/live-voice.md). */
    armed: String? = null,
    /** The model menu of Critique, Advise and Review carefully, on a computer that reads a pick. */
    review: ReviewModelChoices? = null,
) {
    val actions = card.actions.filterNot(omitted)
    val noteLabel = card.noteDoneLabel.takeIf { card.actions.isEmpty() && !card.isPast }
    if (actions.isEmpty() && noteLabel == null) return
    val waits = card.waitsOnAnswers(reading)
    val chosen = pastChosen(card)
    // Choices that do not fit one line wrap onto the next, each line at the trailing edge, as the iPhone's row does.
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2),
        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2, Alignment.End),
    ) {
        leading?.invoke()
        // The count takes the rest of its line, so it starts the line at the leading edge and the choices after it keep the
        // trailing edge, as the iPhone's `PhoneChoiceRow.Leading` places it.
        if (actions.isNotEmpty() && CardAnswers.counts(card, reading)) CardAnswersCount(reading, onStep, Modifier.weight(1f))
        noteLabel?.let { label -> PhoneButton(label, primary = true, muted = quiet, enabled = enabled, tag = "note-done", onClick = onNoteDone) }
        // The iPhone's footer order (`PhoneSwipeDecision.footerOrder`): quiet choices such as the app's Decline lead, and
        // the default goes last, at the trailing edge.
        for (action in actions.sortedBy { if (it["variant"].text == "ghost") 0 else if (it["default"].flag) 2 else 1 }) {
            val default = action["default"].flag
            val label = card.label(action) ?: PhoneMessages.`phoneCardsChooseFallback`()
            if (review != null && !card.isPast && PhoneReviewModels.offers(action)) {
                val id = action["id"].text.orEmpty()
                ReviewModelButton(
                    id, label, review, review.pick(action),
                    primary = default, danger = action["danger"].flag, muted = quiet || (default && waits),
                    enabled = enabled && id !in waiting, armed = armed != null && id == armed,
                ) { onChoose(action) }
                continue
            }
            PhoneButton(
                label,
                primary = default, danger = action["danger"].flag, muted = quiet || (default && waits),
                enabled = enabled && !card.isPast && action["id"].text !in waiting, tag = "card-action-${action["id"].text}",
                chosen = chosen != null && action["id"].text == chosen,
                armed = armed != null && !card.isPast && action["id"].text == armed,
            ) { onChoose(action) }
        }
    }
}

/**
 * Where focus is on each side of a card, read when the card turns: in the side's reply field, or anywhere on it. Layout
 * state, never drawn from.
 */
private class CardSidesFocus {
    class Side {
        var field = false
        var any = false
    }
    val face = Side()
    val back = Side()
}

@Composable
private fun DiscardQuestion(enabled: Boolean, face: CardFacePlace?, answer: (Boolean) -> Unit) =
    ConfirmQuestion(PhoneMessages.`cardMergeDiscardConfirm`(), PhoneMessages.`cardMergeDiscard`(), danger = true,
        tag = "card-discard", enabled = enabled, face = face, answer = answer)

/**
 * A choice that asks first, in place of the foot's choices: its question, then Cancel, focused, and the choice itself.
 * It stands taller than the choices it replaces, so it scrolls into view as it opens, its buttons last: they win a card
 * too short for both. On the card's face (`face`) they then stay in view as the card loses room or its status line changes height (`keepsInView`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ConfirmQuestion(words: String, yes: String, danger: Boolean, tag: String, enabled: Boolean, face: CardFacePlace?, answer: (Boolean) -> Unit) {
    val cancel = remember { FocusRequester() }
    val whole = remember { BringIntoViewRequester() }
    val buttons = remember { BringIntoViewRequester() }
    var buttonsAt by remember { mutableStateOf<Rect?>(null) }
    val chrome = LocalHomeChrome.current
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(whole).padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2)) {
        Text(words, color = LocalPalette.current.secondary)
        FlowRow(Modifier.fillMaxWidth().bringIntoViewRequester(buttons).onGloballyPositioned { placed -> face?.of(placed)?.let { buttonsAt = it } }, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2, Alignment.End)) {
            Box(Modifier.focusRequester(cancel)) {
                PhoneButton(PhoneMessages.`recordDropCancel`(), tag = "$tag-cancel") { answer(false) }
            }
            Box(Modifier.onPreviewKeyEvent { it.key == Key.Enter || it.key == Key.NumPadEnter }) {
                PhoneButton(yes, primary = !danger, danger = danger, enabled = enabled, tag = "$tag-confirm") { answer(true) }
            }
        }
    }
    LaunchedEffect(cancel) {
        cancel.requestFocus()
        // While reading holds the chrome aside, the card's drawn edge stands above its scroller's own bottom, where the
        // buttons would come into view behind the bottom row, so the chrome comes back first and its room settles.
        chrome?.showAll()
        if (chrome != null) snapshotFlow { chrome.hidden || chrome.fold == 0f }.first { it }
        // The first frame lays out that room and the question's height, which the scroller reads in the second.
        repeat(2) { withFrameNanos {} }
        whole.bringIntoView()
        buttons.bringIntoView()
        face?.keepsInView { buttonsAt }
    }
}
