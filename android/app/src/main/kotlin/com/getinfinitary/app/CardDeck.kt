package com.getinfinitary.app

import android.animation.ValueAnimator
import android.app.ActivityManager
import android.os.Build
import android.os.SystemClock
import android.view.View
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardDeckOrder
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneChrome
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneNewWalk
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSwipeBlockReason
import com.getinfinitary.kit.PhoneSwipeBookmark
import com.getinfinitary.kit.PhoneSwipeCardState
import com.getinfinitary.kit.PhoneSwipeCardVersion
import com.getinfinitary.kit.PhoneSwipeDecideMotion
import com.getinfinitary.kit.PhoneSwipeDecision
import com.getinfinitary.kit.PhoneSwipeFlights
import com.getinfinitary.kit.PhoneSwipeHold
import com.getinfinitary.kit.PhoneSwipeMenuRow
import com.getinfinitary.kit.PhoneSwipeOutcome
import com.getinfinitary.kit.PhoneSwipeSide
import com.getinfinitary.kit.PhoneSwipeWait
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTheirs
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sign

/** A card's press, built when its button, throw or menu pick asked and sent when called. */
typealias CardSend = suspend () -> Unit

/**
 * How Swipe to decide's deck reaches the shown card's page ([CardPage]), which fills it in while it is the card shown:
 * the card's state a throw reads, the press a throw or a menu pick holds, a menu row's own press, and the step to the
 * first open question when a throw asks for an answer first. `flush` is the deck's, which every button's tap calls first.
 */
class CardDeckBridge {
    var cardId: String? = null
    var state: () -> PhoneSwipeCardState = { PhoneSwipeCardState(canChange = false) }
    var prepare: (PhoneSwipeOutcome) -> CardSend? = { null }
    var press: (JsonElement) -> Unit = {}
    var answerFirst: () -> Unit = {}
    var flush: (() -> Unit)? = null
}

/** The throw's menu, kept with the card version it opened on, so a card that changes under it closes it. */
/**
 * The menu a throw opened. `under` and `stack` are the cards underneath and the deck as they stood at the throw, so a card
 * arriving while the menu is open never changes the card a row brings up (INF-11143).
 */
private class DeckMenu(
    val version: PhoneSwipeCardVersion, val rows: List<PhoneSwipeMenuRow>, val openedAt: Long,
    val under: List<String>, val stack: List<String>,
)

/**
 * What the finger's drag reads now: the side it heads to, what letting go would do, and the words for it. Equal drags draw
 * nothing again, so how far the finger went never sits here: the deck would draw again at every step of it.
 */
private data class DeckDrag(val side: PhoneSwipeSide, val outcome: PhoneSwipeOutcome, val words: String?, val past: Boolean)

/**
 * The deck as it stood when a finger or a throw took its card: the cards underneath and the stack, so a card arriving
 * meanwhile never changes the one that comes up.
 */
private class DeckGrab(val under: List<String>, val stack: List<String>)

/** What a finger on the shown card does to the deck, as the composition that made it sees the cards. */
private class DeckFinger(
    val grabbed: () -> Unit, val dragged: (PhoneCard, Float) -> Unit, val released: (PhoneCard, Float, Float?) -> Unit, val glideBack: () -> Unit,
)

/** How much of the card underneath is built: its edge alone, its page without its body, or the whole page. */
private enum class DeckBuilt { Edge, Page, Whole }

/** The deck lies still this long before it builds the card underneath, so a quick next throw is not met by that work. */
internal const val DECK_SETTLES_MS = 450L

/**
 * Swipe to decide's deck (docs/android.md, "Swipe to decide"), which takes the card row's place while the switch is on:
 * the shown card on top, the next one drawn under it and a third card's edge, a sideways throw that presses the main
 * choice or the other side, the reason a throw cannot decide, the menu, and the 4-second hold with Undo and Ctrl+Z.
 *
 * The card follows the finger on screen in both layout directions: its offset is a physical `translationX`, never a
 * mirrored offset, and the side a throw heads to is read from the finger's travel (`PhoneSwipeSide.from`). A drag that
 * starts in Android's edge Back gesture area is left to Back.
 */
@Composable
internal fun CardDeck(
    session: PhoneSession, stage: List<PhoneCard>, bodies: MutableMap<String, Int>, fieldPhotos: CardFieldPhotos, modifier: Modifier, panels: PanelsModel?,
    pagerKeys: PagerKeys?, keeper: CardBodyKeeper?, typing: CardTyping?, pagerAside: Boolean, snug: Boolean, inView: (PhoneCard?) -> Unit,
    onHidePast: () -> Unit, scene: CrewSceneHost,
) {
    val drawn = LocalDrawn.current
    SideEffect { drawn("deck") }
    val palette = LocalPalette.current
    val context = LocalContext.current
    val density = LocalDensity.current
    val view = LocalView.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val scope = rememberCoroutineScope()
    val bridge = remember { CardDeckBridge() }
    val hold = remember { PhoneSwipeHold<CardSend>() }
    val flights = remember { PhoneSwipeFlights() }
    // The hold and the flights are plain objects, so a change to either bumps this for the deck to draw again.
    var held by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf(stage.firstOrNull()?.id) }
    var x by remember { mutableFloatStateOf(0f) }
    var dim by remember { mutableFloatStateOf(0f) }
    var progress by remember { mutableFloatStateOf(0f) }
    var drag by remember { mutableStateOf<DeckDrag?>(null) }
    var grab by remember { mutableStateOf<DeckGrab?>(null) }
    // Counts the moves begun, so one that starts and ends between two compositions still lets the held arrivals go.
    var moves by remember { mutableIntStateOf(0) }
    var built by remember { mutableStateOf("" to DeckBuilt.Edge) }
    var menu by remember { mutableStateOf<DeckMenu?>(null) }
    var reason by remember { mutableStateOf<String?>(null) }
    var notSent by remember { mutableStateOf<String?>(null) }
    var heldAt by remember { mutableLongStateOf(0L) }
    var heldDirection by remember { mutableFloatStateOf(1f) }
    var cardWidth by remember { mutableIntStateOf(0) }
    var cardHeight by remember { mutableIntStateOf(0) }
    var deckLeft by remember { mutableFloatStateOf(0f) }
    var stageWidth by remember { mutableIntStateOf(0) }
    val jobs = remember { arrayOfNulls<Job>(3) } // 0: the card's move, 1: the hold's timer, 2: the reason's fade
    val reach by session.reach.collectAsState()
    val changesOff by session.changesOff.collectAsState()
    val inReach = reach == PhoneReach.InReach
    val computer = session.mac.collectAsState().value.name
    val canChange = inReach && changesOff == null
    // Animations removed in the phone's settings: the deck settles with no motion, the card darkens and a chip names the
    // choice where it would have travelled, and cards trade places with a cut.
    val motion = ValueAnimator.areAnimatorsEnabled()
    val stageNow by rememberUpdatedState(stage)
    val canChangeNow by rememberUpdatedState(canChange)
    val hidden = held.let { hold.hidden }
    val ids = stage.map { it.id }
    val previous = remember { arrayOf(ids) }
    val shownId = PhoneCardDeckOrder.keeps(selected, previous = previous[0], ids = ids, hidden = hidden)
    SideEffect { previous[0] = ids; if (selected != shownId) selected = shownId }
    val top = stage.firstOrNull { it.id == shownId }
    val kept = (grab?.under ?: menu?.under).orEmpty().filter { it != shownId && it !in hidden && it in ids }
    val fresh = shownId?.let { PhoneCardDeckOrder.underneath(it, ids, hidden) }.orEmpty()
    val under = (kept + fresh.filter { it !in kept }).take(2).mapNotNull { id -> stage.firstOrNull { it.id == id } }
    val showable = stage.filter { it.id !in hidden }

    // The frame rate the crew scene's level allows (docs/android.md, "The crew scene"), asked of the window while the deck
    // moves; a still scene still lets the deck move at the lean level's 30.
    val level by scene.kept
    // `x` changes at every step of a move, so only whether it is zero reaches the composition.
    val away by remember { derivedStateOf { x != 0f } }
    val moving = drag != null || grab != null || held.let { flights.flying } || away
    if (Build.VERSION.SDK_INT >= 35) {
        val top = view.display?.refreshRate ?: 60f
        val rate = level.rate(top).takeIf { it > 0f } ?: min(top, 30f)
        DisposableEffect(moving, rate) {
            if (moving) view.requestedFrameRate = rate
            onDispose { view.requestedFrameRate = View.REQUESTED_FRAME_RATE_CATEGORY_DEFAULT }
        }
    }

    // What arrives for the cards waits while one moves (`PhonePushHold`), and is shown once the frame that brought the
    // deck to rest was drawn, never in it.
    fun begins() { moves++; session.cardsMove(true) }
    LaunchedEffect(session, moving, moves) {
        if (moving) return@LaunchedEffect
        repeat(2) { withFrameNanos {} }
        session.cardsMove(false)
    }
    DisposableEffect(session) { onDispose { session.cardsMove(false) } }

    // The card underneath is built once the deck rests, in two frames: its page, then its body's WebView. A throw that
    // comes sooner builds it at the touch.
    val next = under.firstOrNull()
    val nextBuilt = if (built.first == next?.id) built.second else DeckBuilt.Edge
    // How often a touch or a turn said what stays whole. The preparing below ends only when the deck draws again, so its
    // next step can still run after one: it would take the page from the card Undo flies back over, which went empty.
    val claims = remember { intArrayOf(0) }
    fun staysWhole(id: String) { claims[0]++; built = id to DeckBuilt.Whole }
    LaunchedEffect(next?.id, moving) {
        val id = next?.id ?: return@LaunchedEffect
        if (moving || nextBuilt == DeckBuilt.Whole) return@LaunchedEffect
        val claim = claims[0]
        delay(DECK_SETTLES_MS)
        if (claims[0] != claim) return@LaunchedEffect
        built = id to DeckBuilt.Page
        repeat(2) { withFrameNanos {} }
        if (claims[0] == claim) built = id to DeckBuilt.Whole
    }

    fun move(to: Float, done: () -> Unit = {}) {
        jobs[0]?.cancel()
        begins()
        if (!motion) { x = 0f; dim = 0f; done(); return }
        jobs[0] = scope.launch {
            animate(x, to, animationSpec = tween(PhoneSwipeDecideMotion.FLY_MS)) { value, _ -> x = value }
            done()
        }
    }

    fun glideBack() { drag = null; move(0f) { grab = null } }

    /** A finger takes the shown card: a card gliding back stops under it, and the card underneath is whole from here. */
    fun grabbed() {
        jobs[0]?.cancel()
        begins()
        grab = DeckGrab(under.map { it.id }, stage.map { it.id })
        next?.let { staysWhole(it.id) }
        notSent = null; reason = null
    }

    /** The shown card left while a finger held it: the card in its place stands still. */
    fun lost() { jobs[0]?.cancel(); x = 0f; dim = 0f; drag = null; grab = null }

    fun say(words: String?) {
        reason = words
        jobs[2]?.cancel()
        if (words != null) jobs[2] = scope.launch { delay(2_000); reason = null }
    }

    fun send(entry: PhoneSwipeHold.Entry<CardSend>) {
        held++
        session.launch {
            try { entry.payload() } catch (_: Exception) {
            } finally { hold.settled(entry.version.cardId); held++ }
        }
    }

    fun take(effect: PhoneSwipeHold.Effect<CardSend>) {
        if (effect is PhoneSwipeHold.Effect.Send) send(effect.entry)
        held++
    }

    /** Sends a held choice at once: the next throw, a button's tap, opening the menu, leaving the app or the switch going off. */
    fun flush() { jobs[1]?.cancel(); take(hold.flush()) }
    SideEffect { bridge.flush = ::flush }

    /** The card on screen makes way for another: it keeps the page it has, wherever the deck puts it next. */
    fun makesWay(to: String) { shownId?.takeIf { it != to }?.let(::staysWhole) }

    fun undo(): Boolean {
        val effect = hold.undo() as? PhoneSwipeHold.Effect.Undone ?: return false
        jobs[1]?.cancel()
        flights.cancel()
        menu = null
        notSent = null
        drag = null
        grab = null
        held++
        makesWay(effect.entry.version.cardId)
        selected = effect.entry.version.cardId
        // The card comes back from the side it went, over the one on screen, which stays drawn until it lands.
        if (motion) {
            grab = DeckGrab(listOfNotNull(shownId), ids)
            x = heldDirection * (cardWidth + 64 * density.density)
            move(0f) { grab = null }
        } else { x = 0f; dim = 0f }
        return true
    }

    fun drop(effect: PhoneSwipeHold.Effect<CardSend>, words: (Boolean) -> String?) {
        val dropped = effect as? PhoneSwipeHold.Effect.Dropped ?: return
        jobs[1]?.cancel()
        val open = stageNow.any { it.id == dropped.entry.version.cardId }
        notSent = words(open)
        if (open) { makesWay(dropped.entry.version.cardId); selected = dropped.entry.version.cardId }
        held++
    }

    val versions = stage.map(PhoneSwipeCardVersion::of)
    LaunchedEffect(versions) {
        drop(hold.stackChanged(versions)) { open -> if (open) PhoneMessages.`phoneCardsSwipeNotSentChanged`() else PhoneMessages.`phoneCardsSwipeNotSentClosed`() }
        menu?.let { opened -> if (versions.firstOrNull { it.cardId == opened.version.cardId } != opened.version) menu = null }
        held++
    }
    LaunchedEffect(canChange) {
        if (!canChange) menu = null
        drop(hold.reachChanged(canChange)) { if (inReach) null else PhoneMessages.`phoneCardsSwipeNotSentOutOfReach`(`computer` = computer) }
    }
    // Leaving the app and turning the switch off send a held choice at once.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) flush() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); flush(); flights.cancel() }
    }

    fun commit(card: PhoneCard, side: PhoneSwipeSide, outcome: PhoneSwipeOutcome, label: String, from: DeckMenu? = null) {
        if (flights.flying) return
        val send = bridge.takeIf { it.cardId == card.id }?.prepare?.invoke(outcome) ?: run { glideBack(); return }
        val token = flights.begin()
        begins()
        val version = PhoneSwipeCardVersion.of(card)
        if (from != null) grab = DeckGrab(from.under, from.stack)
        val before = grab?.stack ?: stageNow.map { it.id }
        val drawn = grab?.under?.firstOrNull() ?: PhoneCardDeckOrder.underneath(card.id, before, hold.hidden).firstOrNull()
        val direction = side.physicalDirection(rtl).toFloat()
        heldDirection = direction
        held++
        val land = {
            val live = stageNow.firstOrNull { it.id == card.id }
            if (!flights.isCurrent(token)) Unit
            else if (!canChangeNow || live == null || PhoneSwipeCardVersion.of(live) != version) {
                flights.cancel(); held++
                if (live != null) glideBack() else { x = 0f; dim = 0f; drag = null; grab = null }
            } else if (flights.land(token)) {
                val (holding, effect) = hold.hold(version, label, send)
                selected = PhoneCardDeckOrder.comesUp(card.id, drawn, before, stageNow.map { it.id }, hold.hidden)
                x = 0f; dim = 0f; drag = null; grab = null
                notSent = null
                heldAt = SystemClock.uptimeMillis()
                jobs[1]?.cancel()
                take(effect)
                jobs[1] = scope.launch {
                    delay(PhoneSwipeDecideMotion.UNDO_HOLD_MS)
                    take(hold.timerFired(holding))
                }
            }
        }
        if (motion) move(direction * (cardWidth + 64 * density.density)) { land() }
        else { dim = 1f; jobs[0]?.cancel(); jobs[0] = scope.launch { delay(PhoneSwipeDecideMotion.FADE_MS.toLong()); land() } }
    }

    fun words(card: PhoneCard, outcome: PhoneSwipeOutcome, state: PhoneSwipeCardState): String? = when (outcome) {
        is PhoneSwipeOutcome.PressAction -> outcome.action["label"].text ?: PhoneMessages.`phoneCardsChooseFallback`()
        is PhoneSwipeOutcome.PressNote -> outcome.label
        PhoneSwipeOutcome.PutAside -> card.value["corner"]["label"].text ?: PhoneMessages.`cardLeaveAside`()
        is PhoneSwipeOutcome.OpenMenu -> PhoneMessages.`phoneCardsSwipeChoose`()
        is PhoneSwipeOutcome.Resist -> outcome.reason.words(computer) ?: PhoneSwipeWait.of(card, state, inReach)?.words
    }

    fun pick(row: PhoneSwipeMenuRow) {
        val opened = menu ?: return
        menu = null
        val live = stageNow.firstOrNull { it.id == opened.version.cardId }
        if (live == null || PhoneSwipeCardVersion.of(live) != opened.version || bridge.cardId != live.id) return
        val state = bridge.state()
        // A question must open on the card, not send a choice through the deck’s Undo hold.
        if (row.action["confirmDiscard"].flag || PhoneTheirs.carefulQuestion(live.value, row.action) != null ||
            PhoneSwipeDecision.onMac(row.action, live) || PhoneSwipeDecision.isSecretAction(row.action, state.isSecretsApproval)) {
            bridge.press(row.action); return
        }
        commit(live, PhoneSwipeSide.TowardOther, PhoneSwipeOutcome.PressAction(row.action), row.action["label"].text ?: PhoneMessages.`phoneCardsChooseFallback`(), opened)
    }

    val decideLine = { PhoneSwipeDecideMotion.decideDistance(cardWidth / density.density.toDouble()) }

    fun dragged(card: PhoneCard, dx: Float) {
        val start = PhoneSwipeDecideMotion.START_DP.toFloat() * density.density
        val travel = sign(dx) * max(0f, abs(dx) - start)
        val side = PhoneSwipeSide.from(travel.toDouble(), rtl)
        if (side == null || bridge.cardId != card.id) { drag = null; x = 0f; dim = 0f; return }
        val state = bridge.state()
        val outcome = PhoneSwipeDecision.resolve(card, side, state)
        val dp = abs(travel) / density.density
        val line = decideLine()
        progress = if (line > 0) min(1f, (dp / line).toFloat()) else 0f
        val shown = if (outcome is PhoneSwipeOutcome.Resist) travel * PhoneSwipeDecideMotion.HELD_MOVES_SHARE.toFloat() else travel
        drag = DeckDrag(side, outcome, words(card, outcome, state), dp >= line)
        if (motion) x = shown else dim = progress * 0.4f
    }

    fun released(card: PhoneCard, dx: Float, velocity: Float?) {
        // Compose lifts the finger itself as the page it holds leaves the deck.
        if (stageNow.none { it.id == card.id }) { lost(); return }
        val now = drag ?: run { glideBack(); return }
        val start = PhoneSwipeDecideMotion.START_DP.toFloat() * density.density
        val travel = sign(dx) * max(0f, abs(dx) - start) / density.density
        val decides = PhoneSwipeDecideMotion.decides(travel.toDouble(), velocity?.let { it / density.density.toDouble() }, cardWidth / density.density.toDouble())
        if (!decides) { glideBack(); return }
        when (val outcome = now.outcome) {
            is PhoneSwipeOutcome.Resist -> {
                say(now.words)
                if (outcome.reason == PhoneSwipeBlockReason.AnswerFirst) bridge.answerFirst()
                glideBack()
            }
            is PhoneSwipeOutcome.OpenMenu -> {
                flush()
                glideBack()
                val stack = grab?.stack ?: stageNow.map { it.id }
                menu = DeckMenu(
                    PhoneSwipeCardVersion.of(card), outcome.rows, SystemClock.uptimeMillis(),
                    grab?.under ?: PhoneCardDeckOrder.underneath(card.id, stack, hold.hidden), stack,
                )
            }
            else -> commit(card, now.side, outcome, now.words ?: PhoneMessages.`phoneCardsChooseFallback`())
        }
    }

    // The deck's turns: chevrons, the count's menu, "N new", Ctrl+Shift+] and [ and a card shown elsewhere each cancel a
    // flight and show their card, going round the cards the deck shows.
    fun show(id: String?) {
        if (id == null) return
        if (flights.flying) { flights.cancel(); held++ }
        jobs[0]?.cancel(); x = 0f; dim = 0f; drag = null; grab = null; menu = null; notSent = null
        makesWay(id)
        selected = id
    }
    fun turn(by: Int) {
        val round = showable.map { it.id }
        val at = round.indexOf(shownId)
        if (round.size > 1 && at >= 0) show(round[(at + by + round.size) % round.size])
    }
    // The effect below outlives the composition that ran it, so the chords call the turn each composition makes: one kept
    // from the first walked the cards and the shown card the deck first drew. A lambda, never `::turn`, which Compose keeps
    // from the first composition.
    val turnHere: (Int) -> Unit = { by -> turn(by) }
    val turnNow by rememberUpdatedState(turnHere)
    val undoHere: () -> Boolean = { undo() }
    val undoNow by rememberUpdatedState(undoHere)
    DisposableEffect(pagerKeys) {
        val turns: (Int) -> Unit = { turnNow(it) }
        val undoes: () -> Boolean = { undoNow() }
        pagerKeys?.turn = turns
        pagerKeys?.undo = undoes
        onDispose {
            if (pagerKeys?.turn === turns) pagerKeys.turn = null
            if (pagerKeys?.undo === undoes) pagerKeys.undo = null
        }
    }
    val shownCard by session.shownCard.collectAsState()
    LaunchedEffect(shownCard) { shownCard?.card?.takeIf { id -> id in ids && id !in hold.hidden }?.let(::show) }
    LaunchedEffect(top?.id) { panels?.shownCard = top?.panelEntryId }
    DisposableEffect(top) {
        inView(top)
        onDispose { inView(null) }
    }
    val neighbours = remember { if (context.getSystemService(ActivityManager::class.java).memoryClass >= 192) 1 else 0 }
    SideEffect { keeper?.keep(only = (listOfNotNull(top?.id) + under.take(neighbours).map { it.id }).toSet()) }
    var walk by remember { mutableStateOf(PhoneNewWalk()) }
    val isNew: (PhoneCard) -> Boolean = { card -> card.panelEntryId?.let { panels?.isNew(it) == true } ?: !card.currentUpdateSeen }
    fun showNew() { walk.press(showable, top, isNew)?.let { press -> walk = press.walk; show(press.card.id) } }
    // A lambda, never `::showNew`, as in Home's row (`CardRow`): that reference kept the cards the deck first drew.
    val pressNew: () -> Unit = { showNew() }
    // Ctrl+Alt+Shift+] shows the next new card, as the row's New does and as ⌥⇧⌘] does on the desktop.
    val freshPress by rememberUpdatedState(pressNew)
    DisposableEffect(pagerKeys) {
        val mine: () -> Unit = { freshPress() }
        pagerKeys?.fresh = mine
        onDispose { if (pagerKeys != null && pagerKeys.fresh === mine) pagerKeys.fresh = null }
    }

    // A card's gesture starts at the first touch on it and outlives every composition after, so it too calls the deck as it
    // is now: one kept from that touch grabbed the cards that stood underneath then.
    val fingerHere = DeckFinger({ grabbed() }, { card, dx -> dragged(card, dx) }, { card, dx, velocity -> released(card, dx, velocity) }, { glideBack() })
    val finger by rememberUpdatedState(fingerHere)

    val systemGestures = WindowInsets.systemGestures
    val edgeLeft = systemGestures.getLeft(density, LayoutDirection.Ltr)
    val edgeRight = systemGestures.getRight(density, LayoutDirection.Ltr)
    val keyboardUp = WindowInsets.isImeVisible
    val keyboardNow by rememberUpdatedState(keyboardUp)
    val windowWidth = view.rootView.width
    val shape = RoundedCornerShape(PhoneTheme.cardRadius)
    // The card leans with its travel, up to 8 degrees at the decide line, about the middle of its foot.
    val lean = { if (cardWidth > 0) (PhoneSwipeDecideMotion.LEAN_DEG * (x / (decideLine() * density.density)).coerceIn(-1.0, 1.0)).toFloat() else 0f }
    val peek = PhoneSwipeDecideMotion.PEEK_DP.dp

    Column(modifier.fillMaxWidth().onSizeChanged { stageWidth = it.width }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.weight(1f).widthIn(max = 576.dp).fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = peek * 2).testTag("card-deck")
                .onGloballyPositioned { deckLeft = it.localToWindow(Offset.Zero).x },
        ) {
            // The third card shows only its edge under the second, and so does the second until its page is built.
            if (under.size > 1) Box(
                Modifier.fillMaxSize().graphicsLayer {
                    translationY = peek.toPx() * 2; scaleX = PhoneSwipeDecideMotion.PEEK_SCALE * PhoneSwipeDecideMotion.PEEK_SCALE
                    scaleY = scaleX; transformOrigin = TransformOrigin(0.5f, 1f)
                }.clip(shape).background(palette.raised).border(1.dp, palette.line, shape),
            )
            if (next != null && nextBuilt == DeckBuilt.Edge) Box(
                Modifier.fillMaxSize().graphicsLayer {
                    translationY = peek.toPx(); scaleX = PhoneSwipeDecideMotion.PEEK_SCALE; scaleY = scaleX; transformOrigin = TransformOrigin(0.5f, 1f)
                }.cardSurface(snug),
            )
            val now = drag
            if (motion && now?.words != null && top != null && cardWidth > 0) Bookmark(
                now, now.words, x = { x }, lean = lean, progress = { progress }, card = { IntSize(cardWidth, cardHeight) }, stage = { stageWidth },
                modifier = Modifier.align(AbsoluteAlignment.TopLeft).zIndex(0.5f),
            )
            // The card underneath and the shown card are one list keyed by card, so the card that comes up keeps the page it
            // had underneath: only its place, its touch and what it says of being shown change. The page underneath takes no
            // touch and no focus.
            for (card in listOfNotNull(next?.takeIf { nextBuilt != DeckBuilt.Edge }, top)) key(card.id) {
                val shown = card.id == top?.id
                // The gesture outlives a redraw of the same card, such as a plan after its Critique, so it reads the
                // card as it is now: a throw holding the version before would land on a stale card and send nothing.
                val cardNow by rememberUpdatedState(card)
                Box(
                    Modifier.fillMaxSize().zIndex(if (shown) 1f else 0f).onSizeChanged { cardWidth = it.width; cardHeight = it.height }
                        .then(if (!shown) Modifier.clearAndSetSemantics {} else Modifier.pointerInput(card.id, rtl, edgeLeft, edgeRight, windowWidth) {
                            val slop = viewConfiguration.touchSlop
                            awaitEachGesture {
                                val down = awaitFirstDown(requireUnconsumed = false)
                                val atX = deckLeft + down.position.x
                                // Android's edge Back gesture keeps its edges; a drag that starts there is Back's.
                                if (atX < edgeLeft || atX > windowWidth - edgeRight) return@awaitEachGesture
                                if (keyboardNow || flights.flying || menu != null) return@awaitEachGesture
                                val tracker = VelocityTracker()
                                tracker.addPosition(down.uptimeMillis, down.position)
                                var dx = 0f
                                var dy = 0f
                                var claimed = false
                                while (true) {
                                    val event = awaitPointerEvent()
                                    // A second finger ends the throw where it stands.
                                    if (event.changes.count { it.pressed } > 1) { if (claimed) finger.glideBack(); break }
                                    val change = event.changes.firstOrNull { it.id == down.id } ?: run { if (claimed) finger.glideBack(); null } ?: break
                                    if (!change.pressed) { if (claimed) finger.released(cardNow, dx, tracker.calculateVelocity().x); break }
                                    // The body's own sideways scroll and the card's scroller keep what they took.
                                    if (!claimed && change.isConsumed) break
                                    val step = change.positionChange()
                                    dx += step.x; dy += step.y
                                    tracker.addPosition(change.uptimeMillis, change.position)
                                    if (!claimed) {
                                        // A drag is a throw once it goes half again as far sideways as up or down.
                                        if (abs(dx) > slop && abs(dx) > 1.5f * abs(dy)) { claimed = true; finger.grabbed() }
                                        else if (abs(dy) > slop) break
                                        else continue
                                    }
                                    change.consume()
                                    finger.dragged(cardNow, dx)
                                }
                            }
                        }),
                ) {
                    Box(Modifier.fillMaxSize().graphicsLayer {
                        if (shown) { translationX = x; rotationZ = lean() }
                        else { translationY = peek.toPx(); scaleX = PhoneSwipeDecideMotion.PEEK_SCALE; scaleY = scaleX }
                        transformOrigin = TransformOrigin(0.5f, 1f)
                    }) {
                        if (card.panelEntryId != null && panels != null) PanelCardPage(panels, card.id, shown)
                        else CardPage(
                            session, card, shown, keepsBody = shown || (neighbours > 0 && nextBuilt == DeckBuilt.Whole), bodies, keeper, fieldPhotos, typing, snug,
                            atRest = shown && !moving && menu == null, onRead = { walk = walk.reading(cardNow) },
                            onHidePast = onHidePast, deck = bridge,
                        )
                        // With animations removed the card stays put, darkens with the drag and names the choice in a chip.
                        if (shown && !motion) {
                            Box(Modifier.fillMaxSize().clip(shape).drawBehind { if (dim > 0f) drawRect(palette.background, alpha = dim) })
                            if (now?.words != null) Text(
                                now.words, style = PhoneFonts.callout.ownDirection(), fontWeight = FontWeight.Medium, color = palette.onAccent, maxLines = 1,
                                modifier = Modifier.align(Alignment.Center).clip(RoundedCornerShape(PhoneTheme.controlRadius))
                                    .background(if (now.outcome is PhoneSwipeOutcome.Resist) palette.secondary else palette.accent)
                                    .padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2).testTag("swipe-chip"),
                            )
                        }
                    }
                    if (!shown) Box(Modifier.fillMaxSize().pointerInput(Unit) {
                        awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } }
                    })
                    // The menu opens at the side the throw went, rows a beat after it opens so the finger's lift picks none.
                    if (shown) menu?.let { opened ->
                        fun awake() = SystemClock.uptimeMillis() - opened.openedAt >= PhoneSwipeDecideMotion.MENU_WAKE_MS
                        PhoneMotion.Signal(opened) { awake() }
                        Box(Modifier.align(if ((PhoneSwipeSide.TowardOther.physicalDirection(rtl) > 0)) AbsoluteAlignment.CenterRight else AbsoluteAlignment.CenterLeft)) {
                            DropdownMenu(
                                true, onDismissRequest = { menu = null }, containerColor = palette.panel,
                                modifier = Modifier.semantics { testTagsAsResourceId = true; contentDescription = PhoneMessages.`phoneCardsSwipeOtherChoices`() }.testTag("swipe-menu"),
                            ) {
                                opened.rows.forEach { row ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(card.label(row.action) ?: PhoneMessages.`phoneCardsChooseFallback`(), style = PhoneFonts.callout.ownDirectionFromLeading(),
                                                color = if (row.isDanger) palette.danger else palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        },
                                        onClick = { if (awake()) pick(row) },
                                        modifier = Modifier.testTag("swipe-menu-row-${row.id}"),
                                    )
                                }
                            }
                        }
                    }
                }
            }
            // The reason a throw cannot decide, over the top of the deck, while the finger holds it there and a moment after.
            val pill = now?.takeIf { it.outcome is PhoneSwipeOutcome.Resist && it.past }?.words ?: reason
            if (pill != null) Text(
                pill, style = PhoneFonts.callout.ownDirection(), fontWeight = FontWeight.Medium, color = palette.text, maxLines = 1,
                modifier = Modifier.align(Alignment.TopCenter).zIndex(2f).padding(top = PhoneTheme.space2)
                    .clip(RoundedCornerShape(50)).background(palette.panel).border(1.dp, palette.lineStrong, RoundedCornerShape(50))
                    .padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("swipe-reason"),
            )
        }
        notSent?.let {
            Text(it, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.warning,
                modifier = Modifier.padding(horizontal = PhoneTheme.space4, vertical = 4.dp).testTag("swipe-not-sent"))
        }
        val holding = held.let { hold.current }
        // Undo, its not-sent words, the reason pill and the swipe menu each hold the chrome shown while up (`PhoneChrome.Pin`).
        val chrome = LocalHomeChrome.current
        val reasonUp = reason != null || drag?.let { it.outcome is PhoneSwipeOutcome.Resist && it.past } == true
        LaunchedEffect(chrome, holding != null || notSent != null, reasonUp, menu != null) {
            chrome?.change {
                pin(PhoneChrome.Pin.Undo, holding != null || notSent != null)
                pin(PhoneChrome.Pin.Reason, reasonUp)
                pin(PhoneChrome.Pin.Menu, menu != null)
            }
        }
        // The captain's "Short Undo with arrows": beside the message box Undo leaves out the choice's name, and "N new" waits.
        // With both, the pill outgrew the row, so the pager moved under the card and the card shrank as each choice landed,
        // and grew back four seconds later.
        val undoInPill = holding != null && chrome?.overRow == true
        PagerPlace((showable.size > 1 || holding != null) && !pagerAside, PhoneMessages.`phoneCardsPagerPosition`(`position` = PhoneCardLinks.number(showable.indexOfFirst { it.id == shownId } + 1), `total` = PhoneCardLinks.number(showable.size)), undoInPill = undoInPill, pager = {
            Row(
                Modifier.fillMaxHeight().widthIn(min = if (undoInPill) chrome!!.restingPager.dp else 0.dp).testTag("card-pager"),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                PagerArrow(PhoneIcons.chevronLeft, PhoneNewWalk.newBefore(showable, top, isNew), "card-new-dot-previous") { turn(-1) }
                if (holding != null) UndoCapsule(holding.label, heldAt, motion, level.rate(view.display?.refreshRate ?: 60f), inPill = undoInPill, modifier = if (undoInPill) Modifier.weight(1f, fill = false) else Modifier) { undo() }
                else {
                    var pagerMenu by remember { mutableStateOf(false) }
                    Box {
                        Text(
                            PhoneMessages.`phoneCardsPagerPosition`(`position` = PhoneCardLinks.number(showable.indexOfFirst { it.id == shownId } + 1), `total` = PhoneCardLinks.number(showable.size)),
                            style = PhoneFonts.mono, color = palette.secondary,
                            modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { pagerMenu = true }
                                .wrapContentHeight().padding(horizontal = PhoneTheme.space2).testTag("card-pager-count"),
                        )
                        DropdownMenu(pagerMenu, onDismissRequest = { pagerMenu = false }, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
                            showable.forEach { card ->
                                DropdownMenuItem(
                                    text = { Text(card.title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                    onClick = { pagerMenu = false; show(card.id) },
                                    modifier = Modifier.testTag("card-pager-pick-${card.id}"),
                                )
                            }
                        }
                    }
                }
                PagerArrow(PhoneIcons.chevronRight, PhoneNewWalk.newAfter(showable, top, isNew), "card-new-dot-next") { turn(1) }
            }
        }) {
            if (!undoInPill && walk.unshown(showable, top, isNew).isNotEmpty()) NewCards(walk.fresh(showable, top, isNew).size, pressNew)
        }
    }
}

/**
 * The bookmark: the choice's words on a tab behind the edge the card moves away from. The card's place is read only as the
 * tab is placed and drawn, so a finger's step never composes it again.
 */
@Composable
private fun Bookmark(
    now: DeckDrag, words: String, x: () -> Float, lean: () -> Float, progress: () -> Float, card: () -> IntSize, stage: () -> Int, modifier: Modifier,
) {
    val palette = LocalPalette.current
    val density = LocalDensity.current.density
    var tabWidth by remember { mutableIntStateOf(0) }
    Text(
        words, style = PhoneFonts.callout.ownDirection(), fontWeight = FontWeight.Medium, maxLines = 1,
        color = if (now.outcome is PhoneSwipeOutcome.Resist) palette.secondary else palette.onAccent,
        // Placed on screen's own left and right, as the card's travel is, whatever the layout's direction.
        modifier = modifier.absoluteOffset {
            val at = x()
            val direction = sign(at)
            val (width, height) = card()
            val slide = PhoneSwipeBookmark.slide(
                tabWidth / density.toDouble(), direction.toDouble(), at / density.toDouble(), lean().toDouble(),
                16.0, width / density.toDouble(), height / density.toDouble(), stage() / density.toDouble(),
            )
            val slidePx = (slide * density).toFloat()
            // The tab's far end shows `slide` past the card's moved and leaned edge at the tab's middle; the rest stays
            // tucked under the card. A point `rise` above the foot moves rise·sin(lean) sideways as the card leans.
            val angle = Math.toRadians(lean().toDouble())
            val rise = height - (PhoneSwipeBookmark.TOP_DP + PhoneSwipeBookmark.HEIGHT_DP / 2) * density
            val edge = width / 2f + ((at - direction * width / 2f) * kotlin.math.cos(angle) + rise * kotlin.math.sin(angle)).toFloat()
            val tabLeft = if (direction > 0) edge - slidePx else edge + slidePx - tabWidth
            IntOffset(tabLeft.roundToInt(), (PhoneSwipeBookmark.TOP_DP * density).roundToInt())
        }
            .graphicsLayer { alpha = min(1f, progress() / PhoneSwipeBookmark.FADE_IN_SHARE.toFloat()) }
            .onSizeChanged { tabWidth = it.width }
            .height(PhoneSwipeBookmark.HEIGHT_DP.dp)
            .clip(RoundedCornerShape(PhoneTheme.controlRadius))
            .background(if (now.outcome is PhoneSwipeOutcome.Resist) palette.panel else if (now.side == PhoneSwipeSide.TowardMain) palette.accent else palette.secondary)
            .padding(horizontal = PhoneSwipeBookmark.PADDING_DP.dp / 2).wrapContentHeight(Alignment.CenterVertically)
            .testTag("swipe-bookmark"),
    )
}

/**
 * The Undo capsule in the count's place while a choice is held: the undo mark, "Undo · <choice>", or "Undo" alone
 * in the pill beside the message box ([inPill]), and a ring that drains over the 4 seconds, drawn again no faster than the crew scene's level allows, and whole and still with animations off.
 */
@Composable
private fun UndoCapsule(label: String, since: Long, motion: Boolean, rate: Float, inPill: Boolean, modifier: Modifier, onUndo: () -> Unit) {
    val palette = LocalPalette.current
    val words = PhoneMessages.`phoneCardsSwipeUndoChoice`(`choice` = label)
    var left by remember(since) { mutableFloatStateOf(1f) }
    if (motion) LaunchedEffect(since, rate) {
        val step = (1000f / rate.coerceIn(1f, 120f)).toLong()
        while (left > 0f) {
            left = max(0f, 1f - (SystemClock.uptimeMillis() - since) / PhoneSwipeDecideMotion.UNDO_HOLD_MS.toFloat())
            delay(step)
        }
    }
    Row(
        // The tag sits outside the cleared words, which would clear it too.
        modifier.testTag("swipe-undo").heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onUndo)
            .clearAndSetSemantics { contentDescription = words },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            // In the pager's pill, which is the button's surface, it draws none of its own.
            Modifier.widthIn(max = 220.dp).height(30.dp)
                .then(
                    if (inPill) Modifier
                    else Modifier.clip(RoundedCornerShape(50)).background(palette.raised).border(1.dp, palette.lineStrong, RoundedCornerShape(50))
                        .padding(start = 10.dp, end = 8.dp)
                ),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(PhoneIcons.undo, contentDescription = null, tint = palette.text, modifier = Modifier.size(14.dp))
            Text(if (inPill) PhoneMessages.`phoneCardsSwipeUndo`() else words, style = PhoneFonts.caption.ownDirectionFromLeading(), fontWeight = FontWeight.Medium, color = palette.text, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            val accent = palette.accent
            val track = palette.line
            Canvas(Modifier.size(16.dp)) {
                val stroke = Stroke(width = 2.dp.toPx())
                drawArc(track, 0f, 360f, false, style = stroke)
                drawArc(accent, -90f, 360f * left, false, style = stroke)
            }
        }
    }
}
