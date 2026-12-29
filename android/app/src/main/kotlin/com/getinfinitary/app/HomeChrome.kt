package com.getinfinitary.app

import android.accessibilityservice.AccessibilityServiceInfo
import android.os.Build
import android.view.accessibility.AccessibilityManager
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.getinfinitary.kit.PhoneChrome
import dev.chrisbanes.haze.HazeState
import kotlin.math.roundToInt

/**
 * The captain's full-screen cards (docs/android/reading-nearly-full-screen.md): on a compact phone showing a card, upright
 * or on its side, Home's bottom row holds the pager's pill beside a narrower message box, and reading the card's words steps the top bar and that row
 * aside while the card takes their room. One holder per workspace feeds the kit's [PhoneChrome] rule and publishes only
 * its outputs, so a scroll reading that changes nothing redraws nothing. Panels keeps a second rule for its top bar.
 */
@Stable
class HomeChrome {
    private val rule = PhoneChrome()
    private val panelsRule = PhoneChrome()
    /** Home lays out the bottom row (pill beside the box) and lets reading step the chrome aside. */
    var beside by mutableStateOf(false)
    /** The message box holds the focus, so it takes the whole row and the pill steps aside. */
    var composerFocused by mutableStateOf(false)
    var hidden by mutableStateOf(false)
        private set
    var barHidden by mutableStateOf(false)
        private set
    /** At the end of the words, how far the row has ridden back in, 0 to 1; it follows the finger. */
    var ride by mutableFloatStateOf(0f)
        private set
    /** The bottom row's height and the navigation bar's, in dp, which the card's end zone rides over. */
    var rowHeight by mutableFloatStateOf(0f)
    var bottomSafe by mutableFloatStateOf(0f)
    /** The pager pill's width, which the message box starts after. */
    var pillWidth by mutableFloatStateOf(0f)
    /** The pill's room for the pager with the count and "N new" in it, which the pager keeps while Undo is there. */
    var restingPager = 0f
    /** The least width the message box keeps beside the pill now, in dp. */
    var boxLeast = BOX_LEAST
    /**
     * The message box's capsule at rest, in dp: its top within the bottom row and its height. The pill stands level with
     * it and as tall, never with the lines above or under it, such as a call's words or its notice.
     */
    var boxTop by mutableFloatStateOf(0f)
    var boxHeight by mutableFloatStateOf(0f)
    /** The shown card's count, which its bar shows while the pill has stepped aside. */
    var count by mutableStateOf<String?>(null)
    /** The workspace's frost, which the pill draws as the message box does. */
    var haze by mutableStateOf<HazeState?>(null)
    var frosted by mutableStateOf(false)
    /** The bottom row stands in place: the pill beside the box rather than the pager row under the card. */
    val inRow: Boolean get() = beside && !composerFocused
    /** A software keyboard is up or moving. */
    var keyboardUp by mutableStateOf(false)
    /**
     * The stage runs on over the standing row and draws the row's room under the card. Never while a keyboard is up: the
     * stage then ends above the box, as it always did, and room drawn under the card as well took the row's height twice
     * out of the little left above the keyboard.
     */
    val overRow: Boolean get() = inRow && !keyboardUp
    var panelsReadable by mutableStateOf(false)
    var panelsBarHidden by mutableStateOf(false)
        private set
    private var restOverflow = 0.0

    /**
     * How far the card's bottom edge drops while hidden, and the row with it: the row and the navigation bar. The card's
     * own 8 dp margin keeps its edge that far above the row at rest and above the screen's edge while hidden.
     */
    val span: Float get() = rowHeight + bottomSafe

    /** The room the top bar and the lines under it take while they show, in dp: the words' offset drops by as much as they leave. */
    var topLift = 0f
    /**
     * How far reading has moved the page's top in all, in dp, down positive ([readingBar]): the top bar's leaving or
     * return, which the shown card's side or Panels' column scrolls by ([holdWords]), so the words keep their place.
     */
    var topMoved by mutableFloatStateOf(0f)
        private set
    private var readingPage: PhoneTab? = null
    /** The shown page's own reading moved the bar; a bar still returning from the page before moves no words of this one. */
    private var readingMoves = false
    private var readingAside = false
    private var readingFraction = 0f

    /**
     * The top bar as reading [page] moves it: [aside] while its rule holds it aside, when the lines under the bar fold at
     * once, and [fraction] of the bar's own [barHeight] in dp folded so far. Only these moves scroll the words; a turn, a resized
     * window, a keyboard and the bar's own step aside for a field's keyboard on a phone on its side are new layouts where
     * the card keeps its offset, and measuring the stage's top could not tell them apart: the system bars come back some
     * frames after a keyboard on its side, and scrolling by them took a note's editor out of view.
     */
    fun readingBar(page: PhoneTab, aside: Boolean, fraction: Float, barHeight: Float) {
        if (page != readingPage) {
            readingPage = page
            readingMoves = false; readingAside = false; readingFraction = fraction
        }
        if (aside) readingMoves = true
        var moved = 0f
        if (aside != readingAside) moved += (topLift - barHeight).coerceAtLeast(0f) * (if (aside) -1f else 1f)
        moved -= (fraction - readingFraction) * barHeight
        readingAside = aside; readingFraction = fraction
        if (readingMoves && (beside || panelsReadable) && moved != 0f) topMoved += moved
    }

    /**
     * Scrolls the words by the top bar's own moves ([topMoved]) for as long as it is collected, both rules measuring travel
     * afresh from there; [follows] says whether the words can take one now.
     */
    suspend fun holdWords(scroll: ScrollState, density: Float, follows: () -> Boolean = { true }) {
        var seen = topMoved
        snapshotFlow { topMoved }.collect { moved ->
            val by = moved - seen
            seen = moved
            if (by != 0f && follows()) {
                change { rebase() }
                panels { rebase() }
                scroll.dispatchRawDelta(by * density)
            }
        }
    }

    /** The row's room under the card as it folds, 0 to 1, which the workspace animates and every part of the row reads. */
    var rowAside: State<Float>? = null
    /** Where the row's room stands: animated, or cut where animations are off (the iPhone's Reduce Motion). */
    val fold: Float get() = if (chromeMoves()) rowAside?.value ?: 0f else if (hidden) 1f else 0f
    /** How far the row had ridden back in when the chrome last showed; the end zone gives way with the room from there. */
    private var shownRide = 0f
    /** How far the card's edge stands up from its box's foot, as a share of [span]: the ride while hidden, then folding with the room. */
    val edgeRise: Float get() = if (hidden) ride else shownRide * fold
    /** The room under the words while hidden, as a share of [span], which gives way with the row's room once it shows, so a reader at the end stays there. */
    val endZone: Float get() = if (hidden) 1f else shownRide * fold

    private var lastReading: Pair<Double, Long>? = null
    private var lastTravel: Double? = null

    /**
     * One reading of the shown card's scroller, in dp; `zone` is the end zone the row rides over. Its speed is the move
     * since the last reading over the time between them, so an upward flick shows the chrome.
     */
    fun scrolled(offset: Double, travel: Double, zone: Double, byReader: Boolean = true) {
        val now = System.nanoTime()
        val last = lastReading
        lastReading = offset to now
        if (!beside || composerFocused) return
        // The app's own moves, such as keeping the words' place through a turn, are no reader's travel: counted, a turn
        // back upright stepped the chrome aside again with nobody reading.
        if (!byReader) { change { rebase() }; lastTravel = travel; return }
        // The top bar's leaving or return grows or shrinks the words' room, and the face scrolls by as much, both in one
        // reading: its travel moves with its offset. A finger's reading can land between the step and that scroll, after
        // the scroll's own rebase, so a reading whose travel changed starts afresh: counted, the hide's own scroll read as
        // an upward run, and a flick, that showed the chrome again.
        val relaid = lastTravel != travel
        if (relaid) rule.rebase()
        lastTravel = travel
        if (!rule.hidden) restOverflow = travel
        // A reading more than a tenth of a second after the last starts a new move, whose speed is unknown; so does one
        // the room's change moved, whose speed would read as a flick.
        val seconds = last?.let { (now - it.second) / 1e9 }
        val speed = if (!relaid && last != null && seconds != null && seconds > 0 && seconds < 0.1) (offset - last.first) / seconds else null
        change { scrolled(PhoneChrome.Reading(offset, travel, restOverflow, zone, speed, topLift.toDouble())) }
    }

    fun change(block: PhoneChrome.() -> Unit) {
        val wasHidden = hidden
        val wasRide = ride
        rule.block()
        hidden = beside && rule.hidden
        barHidden = beside && rule.barHidden
        ride = if (hidden) rule.ride.toFloat() else 0f
        if (wasHidden && !hidden) shownRide = wasRide
    }

    private var panelsTravel: Double? = null
    private var panelsOverflow = 0.0

    /**
     * One reading of the Panels column, in dp. As on the card, one whose travel changed is the bar's own move or a panel's
     * new height, not the finger's, and the overflow is the one with the bar in place: the room its leaving adds would
     * otherwise bring it straight back over a column that barely overflows.
     */
    fun panelsScrolled(offset: Double, travel: Double) {
        if (!panelsReadable) return
        if (panelsTravel != travel) { panelsTravel = travel; panelsRule.rebase() }
        if (!panelsRule.hidden) panelsOverflow = travel
        panels { scrolled(PhoneChrome.Reading(offset, travel, panelsOverflow, 0.0, lift = topLift.toDouble())) }
    }

    fun panels(block: PhoneChrome.() -> Unit) {
        panelsRule.block()
        panelsBarHidden = panelsReadable && panelsRule.barHidden
    }

    /** Every signal that brings both rules' chrome back. */
    fun showAll() { change { show() }; panels { show() } }
}

val LocalHomeChrome = staticCompositionLocalOf<HomeChrome?> { null }

/**
 * How far a part has stepped aside, 0 to 1: it leaves over `--dur-med` and comes back over `--dur-quick`, both a plain
 * fade under reduced motion, whose caller reads the fraction as opacity rather than travel.
 */
@Composable
fun chromeAside(aside: Boolean, label: String): State<Float> = animateFloatAsState(
    if (aside) 1f else 0f,
    tween(if (!chromeMoves()) PhoneTheme.fadeMillis else if (aside) PhoneTheme.surfaceMillis else PhoneTheme.quickMillis, easing = PhoneTheme.surfaceMove),
    label = label,
)

/** Whether the system draws animations; off, every chrome move is a fade (the iPhone's Reduce Motion). */
fun chromeMoves(): Boolean = android.animation.ValueAnimator.areAnimatorsEnabled()

/** The card's rounded frame with its bottom edge `rise` px above its box's, as the bottom row rides back in. */
class RisenCardShape(private val radius: Dp, private val rise: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        RoundedCornerShape(radius).createOutline(Size(size.width, (size.height - rise).coerceAtLeast(0f)), layoutDirection, density)

    override fun equals(other: Any?) = other is RisenCardShape && other.radius == radius && other.rise == rise
    override fun hashCode() = 31 * radius.hashCode() + rise.hashCode()
}

/** The pill's own padding at each end, in dp. */
private const val PILL_PADDING = 4f

/**
 * How far "N new" moves in the pill over the next chevron's touch area, in dp. The arrow is drawn in the middle of 48 dp, so
 * unmoved the badge has 29 empty dp before it and 12 after; moved, it has the 14 or so it has above and below, with the
 * end padding [NewCards] keeps.
 */
private const val PILL_NEW_OVERLAP = 14f

/**
 * The least width the message box keeps beside the pill, in dp: the send button and a few letters of the short hint. Where the pill
 * leaves less, as on a small phone with "N new", the pager stays under the card above a full-width box.
 */
internal const val BOX_LEAST = 104f

/**
 * The least width the box keeps beside the pill during a call, in dp: its row holds End, the time, the call's words such as
 * Muted and Mute, which [BOX_LEAST] leaves no room to read on a small phone.
 */
internal const val CALL_BOX_LEAST = 200f

/**
 * The pager under Home's card: a row under it, or, while the stage runs over the bottom row ([HomeChrome.overRow]), the room the row
 * takes under the card with the pager's pill at its start, beside the message box. That room folds away as the chrome
 * steps aside, which grows the card to the screen's edge, and the pill rides back in with the end of the words.
 *
 * While Undo is in the pill ([undoInPill]) the pager keeps at least the width it had and never takes more than the row gives
 * it, so neither the card nor, as a rule, the message box moves as a choice lands.
 */
@Composable
internal fun PagerPlace(shows: Boolean, count: String?, undoInPill: Boolean, pager: @Composable () -> Unit, new: @Composable () -> Unit) {
    val chrome = LocalHomeChrome.current
    SideEffect {
        chrome?.count = count?.takeIf { shows }
        if (!shows) chrome?.pillWidth = 0f
    }
    if (chrome == null || !chrome.overRow) {
        // Under the card the pill's parts are measured too, so the workspace can tell whether the row fits beside them.
        // The width is written only once the pager has been measured: the row's first frame reads 0, which would read as
        // fitting, take the row, measure the pill too wide again and come back here, flipping between the two each frame.
        val px = LocalDensity.current.density
        var pagerWidth by remember { mutableIntStateOf(0) }
        var newWidth by remember { mutableIntStateOf(0) }
        // Both widths are read here, in the composition, so "N new" going away recomposes and shrinks the pill; read only
        // inside the effect, its width stayed and the row went on not fitting.
        // The badge's move in the pill counts here too: a width that changed with the place would flip the pager between them.
        val measured = (pagerWidth + newWidth) / px - (if (newWidth > 0) PILL_NEW_OVERLAP else 0f) + 2 * PILL_PADDING
        if (chrome != null && shows && pagerWidth > 0) SideEffect { chrome.pillWidth = measured }
        if (shows) Row(Modifier.fillMaxWidth().height(48.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.weight(1f))
            Box(Modifier.onSizeChanged { pagerWidth = it.width }) { pager() }
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) { Box(Modifier.onSizeChanged { newWidth = it.width }) { new() } }
        }
        return
    }
    val palette = LocalPalette.current
    val moves = chromeMoves()
    // Without animations the room cuts to its new size and the pill fades (the iPhone's Reduce Motion).
    val fold = chrome.fold
    val span = chrome.span
    val px = LocalDensity.current.density
    Box(Modifier.fillMaxWidth().height((span * (1 - fold)).coerceAtLeast(0f).dp)) {
        val haze = chrome.haze
        if (shows && haze != null) Row(
            Modifier.align(Alignment.TopStart).wrapContentHeight(Alignment.Top, unbounded = true)
                .offset { IntOffset(0, ((chrome.boxTop - chrome.ride * span) * density).roundToInt()) }
                .padding(start = PhoneTheme.space4, end = if (undoInPill) PhoneTheme.space4 + PhoneTheme.space2 + chrome.boxLeast.dp else 0.dp)
                .graphicsLayer { alpha = if (moves) 1f else 1f - fold * (1f - chrome.ride) }
                // Keyboard focus moving to the pill, hidden or not, brings the chrome back.
                .onFocusChanged { if (it.hasFocus) chrome.showAll() }
                .height(chrome.boxHeight.coerceAtLeast(48f).dp)
                .floating(haze, RoundedCornerShape(24.dp), palette, chrome.frosted)
                .testTag("card-pager-pill")
                .onSizeChanged { chrome.pillWidth = it.width / px; if (!undoInPill) chrome.restingPager = chrome.pillWidth - 2 * PILL_PADDING }
                .padding(horizontal = PILL_PADDING.dp),
            horizontalArrangement = Arrangement.spacedBy((-PILL_NEW_OVERLAP).dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // On top, so the next chevron keeps its whole 48 dp under the badge's edge.
            Box(Modifier.zIndex(1f)) { pager() }
            new()
        }
    }
}

/**
 * An assistive service is on, which holds the chrome shown: TalkBack's touch exploration, or from Android 12 any enabled
 * service that calls itself an accessibility tool, as Switch Access and Voice Access do and a password manager's does
 * not. Followed as services come and go.
 */
@Composable
fun rememberAssistiveOn(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(AccessibilityManager::class.java) }
    fun reading(): Boolean {
        manager ?: return false
        if (manager.isTouchExplorationEnabled) return true
        if (Build.VERSION.SDK_INT < 31) return false
        return manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any { it.isAccessibilityTool }
    }
    var on by remember(manager) { mutableStateOf(reading()) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.AccessibilityStateChangeListener { on = reading() }
        val touch = AccessibilityManager.TouchExplorationStateChangeListener { on = reading() }
        manager?.addAccessibilityStateChangeListener(listener)
        manager?.addTouchExplorationStateChangeListener(touch)
        on = reading()
        onDispose {
            manager?.removeAccessibilityStateChangeListener(listener)
            manager?.removeTouchExplorationStateChangeListener(touch)
        }
    }
    return on
}

/**
 * Whether the scroller's current move is the reader's: from a finger's drag until the scroll, its fling included, comes
 * to rest. Read when each reading arrives, so the chrome's rule counts only the reader's travel.
 */
@Composable
fun rememberReaderMoves(scroll: ScrollState): State<Boolean> {
    val moves = remember(scroll) { mutableStateOf(false) }
    LaunchedEffect(scroll) {
        scroll.interactionSource.interactions.collect { if (it is DragInteraction.Start) moves.value = true }
    }
    LaunchedEffect(scroll) {
        snapshotFlow { scroll.isScrollInProgress }.collect { if (!it) moves.value = false }
    }
    return moves
}
