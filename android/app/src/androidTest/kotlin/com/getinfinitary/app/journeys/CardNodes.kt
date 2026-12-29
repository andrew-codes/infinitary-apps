package com.getinfinitary.app.journeys

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Instrumentation
import android.app.UiAutomation
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.core.view.WindowInsetsCompat
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import com.getinfinitary.app.PhoneMotion
import org.junit.Assert.fail
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.regex.Pattern

/** One node of the screen's accessibility tree, read once: what a card body's page and the app's own views publish. */
data class CardNode(
    val className: String,
    val text: String,
    val description: String,
    val id: String,
    val checkable: Boolean,
    val checked: Boolean,
    val visible: Boolean,
    val bounds: Rect,
    /** The window's kind (`AccessibilityWindowInfo.TYPE_*`) and its place in the stack, the highest drawn on top. */
    val window: Int,
    val layer: Int,
) {
    /** The words a person hears for it: a web node names itself in either field. */
    val label: String get() = text.ifEmpty { description }
}

/**
 * The iPhone part's facts checked one at a time, so a fact the phone app cannot meet yet still lets the ones after it
 * be read; the journey fails once at its end, naming each fact that did not hold with the screen it failed on.
 */
class Facts(private val screen: () -> String) {
    private val missed = mutableListOf<String>()

    /** Whether the fact held, for a journey whose later facts can only be read on what this one shows. */
    fun check(name: String, test: () -> Unit): Boolean {
        try {
            test()
            return true
        } catch (failure: AssertionError) {
            missed += "$name\n${failure.message}"
        } catch (failure: Exception) {
            missed += "$name\n$failure\n${screen()}"
        }
        return false
    }

    fun requireAll() {
        if (missed.isNotEmpty()) fail("${missed.size} of the iPhone part's facts did not hold:\n\n" + missed.joinToString("\n\n---\n\n"))
    }
}

/**
 * Reads the whole accessibility tree of every window, the nodes scrolled out of sight included. UiAutomator's selectors
 * match only nodes visible to the user, so a card body's rows that sit below the card's fold, or a checked state, read
 * here instead; a step that presses a node still finds it on the screen first.
 */
object CardNodes {
    private const val MOST_DEPTH = 120
    private const val MOST_SCROLLS = 16
    private val CARD_PAGE: Pattern = Pattern.compile("card-(card|integration-ask)-.+")
    /** How far past the card's edge a revealed target comes to rest, so its whole frame shows. */
    private const val REVEAL_PAD = 24
    /** The finger's place inside the card's left edge, in the card's padding beside the body. */
    private const val MARGIN_DP = 6f
    /** The distance a finger moves before the card scrolls, which a drag adds to its travel. */
    private const val SLOP_DP = 8f
    /** How far inside the card's top or foot a drag starts, clear of the row's own edges. */
    private const val EDGE = 12
    /** About five milliseconds a step for the move, then as long again resting before the lift. */
    private const val DRAG_STEPS = 40
    /** The accent's least saturation, max less min channel: the default accent reads 194 in light and 128 in dark. */
    private const val ACCENT_CHROMA = 80

    private fun automation(instrumentation: Instrumentation): UiAutomation {
        val automation = instrumentation.getUiAutomation(Configurator.getInstance().uiAutomationFlags)
        val info = automation.serviceInfo
        if (info.flags and AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS == 0) {
            info.flags = info.flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            automation.serviceInfo = info
        }
        return automation
    }

    /**
     * Every node of every window. The read starts from a clean cache, so it answers what the app's windows hold now and
     * never a node as an earlier read kept it.
     */
    fun read(instrumentation: Instrumentation): List<CardNode> {
        val automation = automation(instrumentation)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val windows = runCatching { automation.windows }.getOrDefault(emptyList())
        val roots = windows.mapNotNull { window -> window.root?.let { Triple(it, window.type, window.layer) } }
            .ifEmpty { listOfNotNull(automation.rootInActiveWindow?.let { Triple(it, AccessibilityWindowInfo.TYPE_APPLICATION, 0) }) }
        val nodes = mutableListOf<CardNode>()
        fun walk(node: AccessibilityNodeInfo?, window: Int, layer: Int, depth: Int) {
            if (node == null || depth > MOST_DEPTH) return
            nodes += node(node, window, layer)
            for (index in 0 until node.childCount) walk(node.getChild(index), window, layer, depth + 1)
        }
        roots.forEach { (root, type, layer) -> walk(root, type, layer, 0) }
        return nodes
    }

    private fun node(node: AccessibilityNodeInfo, window: Int, layer: Int): CardNode = CardNode(
        node.className?.toString().orEmpty().substringAfterLast('.'), node.text?.toString().orEmpty(),
        node.contentDescription?.toString().orEmpty(), node.viewIdResourceName.orEmpty(), node.isCheckable,
        node.isChecked, node.isVisibleToUser, Rect().also(node::getBoundsInScreen), window, layer,
    )

    /** The editable field holding input focus, which a keyboard types into, or null while no field holds it. */
    fun focusedField(instrumentation: Instrumentation): CardNode? {
        val automation = automation(instrumentation)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val focused = automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable } ?: return null
        val window = focused.window
        return node(focused, window?.type ?: AccessibilityWindowInfo.TYPE_APPLICATION, window?.layer ?: 0)
    }

    /**
     * Whether the shown card's column, the widest scroll view on the row, offers a scroll toward its foot (`forward`) or
     * its top: Compose offers each scroll action only while the column has room left that way. A swipe that starts with
     * the column already at that end stretches it instead, and the swipe back that follows is spent releasing the
     * stretch, so the card does not move and a reveal reads it as stuck at that end too (INF-16235, CardsMergeJourney).
     */
    fun canScroll(instrumentation: Instrumentation, forward: Boolean): Boolean {
        val automation = automation(instrumentation)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val roots = runCatching { automation.windows }.getOrDefault(emptyList()).mapNotNull { it.root }
            .ifEmpty { listOfNotNull(automation.rootInActiveWindow) }
        fun find(node: AccessibilityNodeInfo?, depth: Int, test: (AccessibilityNodeInfo) -> Boolean, into: MutableList<AccessibilityNodeInfo>) {
            if (node == null || depth > MOST_DEPTH) return
            if (test(node)) into += node
            for (index in 0 until node.childCount) find(node.getChild(index), depth + 1, test, into)
        }
        val rows = mutableListOf<AccessibilityNodeInfo>()
        roots.forEach { find(it, 0, { node -> node.viewIdResourceName == "card-row" }, rows) }
        val columns = mutableListOf<AccessibilityNodeInfo>()
        rows.forEach { row ->
            find(row, 0, { node -> node !== row && node.className?.toString() == "android.widget.ScrollView" }, columns)
        }
        val column = columns.maxByOrNull { Rect().also(it::getBoundsInScreen).width() } ?: return false
        val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        return column.actionList.any { it.id == action }
    }

    data class Layout(val bounds: Rect, val text: String?)

    // The activity still lays out controls below the fold or behind a popup that hides it from accessibility.
    fun layout(instrumentation: Instrumentation, tag: String): Layout? {
        var found: Layout? = null
        instrumentation.runOnMainSync {
            val activity = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull() ?: return@runOnMainSync
            val width = activity.window.decorView.width
            composeRoots(activity.window.decorView).forEach { root ->
                val origin = IntArray(2).also { root.view.getLocationOnScreen(it) }
                semantics(root.semanticsOwner.unmergedRootSemanticsNode)
                    .filter { it.config.getOrNull(SemanticsProperties.TestTag) == tag }
                    .map { node ->
                        val x = origin[0] + node.positionInRoot.x.toInt()
                        val y = origin[1] + node.positionInRoot.y.toInt()
                        val bounds = Rect(x, y, x + node.size.width, y + node.size.height)
                        Layout(bounds, node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text })
                    }
                    // The pager composes its neighbours beside the shown card, at its sides.
                    .firstOrNull { it.bounds.centerX() in 0 until width && it.bounds.left >= 0 && it.bounds.right <= width }
                    ?.let { found = it }
            }
        }
        return found
    }

    private fun composeRoots(view: View): List<ViewRootForTest> = buildList {
        if (view is ViewRootForTest) add(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) addAll(composeRoots(view.getChildAt(index)))
    }

    private fun semantics(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::semantics)

    /** The nodes of the app's window drawn on top: a cover or sheet while one shows, Home otherwise. */
    fun topmost(instrumentation: Instrumentation): List<CardNode> {
        val nodes = read(instrumentation).filter { it.window == AccessibilityWindowInfo.TYPE_APPLICATION }
        val top = nodes.maxOfOrNull { it.layer } ?: return emptyList()
        return nodes.filter { it.layer == top }
    }

    /**
     * The bounds of the input method's window while a keyboard shows, or null. A failed read of the windows throws rather
     * than reading as no keyboard, so a check that no keyboard shows cannot pass on a read that saw nothing.
     */
    fun keyboard(instrumentation: Instrumentation): Rect? =
        automation(instrumentation).windows
            .firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
            ?.let { window -> Rect().also(window::getBoundsInScreen) }

    /** One line a node that names something, for a failure's message and the run's log. */
    fun describe(nodes: List<CardNode>): String = nodes
        .filter { it.label.isNotEmpty() || it.id.isNotEmpty() || it.checkable }
        .joinToString("\n") { node ->
            val state = if (node.checkable) (if (node.checked) "checked" else "unchecked") else ""
            "${node.layer} | ${node.id} | ${node.text} | ${node.description} | ${node.className} | $state | ${if (node.visible) "" else "hidden"} | ${node.bounds.toShortString()}"
        }

    /**
     * The bounds of the shown card's node with this tag, read wherever it sits, or null while it has none on the screen.
     * A neighbour card peeking in at the screen's edge holds the same tags, and its own reply or choices can stand inside
     * the shown card's height, so only a node across the widest card page, the shown one, answers.
     */
    fun bounds(instrumentation: Instrumentation, id: String): Rect? {
        val nodes = read(instrumentation)
        val matches = nodes.filter { it.id == id && !it.bounds.isEmpty }
        val shown = nodes.filter { CARD_PAGE.matcher(it.id).matches() }.maxByOrNull { it.bounds.width() }?.bounds
            ?: return matches.firstOrNull()?.bounds
        return matches.firstOrNull { it.bounds.centerX() in shown.left until shown.right }?.bounds
    }

    /**
     * Scrolls the shown card, the row's card page most of the screen shows, until `where` names bounds inside its scroller,
     * as the iPhone's `reveal` does, and answers them, or null when the card never shows them. Unknown bounds scroll on
     * down, then back up.
     */
    fun reveal(device: UiDevice, where: () -> Rect?): Rect? {
        var downward = true
        repeat(MOST_SCROLLS) {
            val scroller = scroller(device) ?: return where()?.takeUnless { it.isEmpty }
            val frame = scroller.visibleBounds
            val target = where()?.takeUnless { it.isEmpty }
            if (target != null && target.top >= frame.top && target.bottom <= frame.bottom) return target
            val step = when {
                target == null -> if (downward) frame.height() / 2 else -frame.height() / 2
                target.top < frame.top -> -(frame.top - target.top + REVEAL_PAD)
                else -> target.bottom - frame.bottom + REVEAL_PAD
            }
            val most = frame.height() * 3 / 5
            if (!drag(device, frame, step.coerceIn(-most, most)) && target == null) downward = !downward
        }
        return where()?.takeUnless { it.isEmpty }
    }

    /**
     * Scrolls the shown card, the widest card scroller on the row, to its top, and answers whether it moved. A card back on
     * the stage under the opening it had keeps the place it was read at (docs/android.md, "Home"), which can leave its
     * title above the card's view. The scroller is found by its own name, not through its page as `scroller` does: a
     * page is named by its card's id, and only the first mate's, a crewmate's and an approval's card ids match `CARD_PAGE`.
     */
    fun toTop(device: UiDevice): Boolean {
        var moved = false
        repeat(MOST_SCROLLS) {
            val frame = runCatching {
                device.findObjects(By.res("card-scroll")).maxByOrNull { it.visibleBounds.width() }?.visibleBounds
            }.getOrNull() ?: return moved
            if (!drag(device, frame, -frame.height() * 3 / 5)) return moved
            moved = true
        }
        return moved
    }

    /**
     * The shown card's scroller, `card-scroll` inside the card page most of the screen shows: the card's bar stays above
     * it, so a drag that starts on the bar moves nothing, and what the card shows lies between the scroller's top and foot.
     */
    private fun scroller(device: UiDevice): UiObject2? =
        device.findObjects(By.res(CARD_PAGE)).maxByOrNull { runCatching { it.visibleBounds.width() }.getOrDefault(0) }
            ?.let { page -> runCatching { page.findObject(By.res("card-scroll")) }.getOrNull() ?: page }

    /**
     * Drags the shown card `by` pixels of its content, down for a positive step, and answers whether anything on it moved.
     * The finger runs down the card's own margin beside the body, so no touch of a scroll reaches what the body draws: the
     * map takes a finger's press as its own, and Chromium sets a range input to wherever a touch lands. It rests before the
     * lift, so the card stops where the finger left it instead of flinging on.
     */
    private fun drag(device: UiDevice, frame: Rect, by: Int): Boolean {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val density = instrumentation.targetContext.resources.displayMetrics.density
        val x = frame.left + (MARGIN_DP * density).toInt()
        val travel = kotlin.math.abs(by) + (SLOP_DP * density).toInt()
        val foot = minOf(frame.bottom, gestureTop(instrumentation) ?: frame.bottom)
        val (from, to) = if (by > 0) foot - EDGE to foot - EDGE - travel else frame.top + EDGE to frame.top + EDGE + travel
        val before = layout(instrumentation)
        device.swipe(arrayOf(Point(x, from), Point(x, to), Point(x, to)), DRAG_STEPS)
        awaitSettled()
        return layout(instrumentation) != before
    }

    /**
     * The screen row where the shown window's bottom system gesture area starts, or null with no window resumed. A card
     * reading full screen runs under it, and a finger going up from there is the system's swipe to Home or Recents.
     */
    fun gestureTop(instrumentation: Instrumentation): Int? {
        var top: Int? = null
        instrumentation.runOnMainSync {
            val view = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()?.window?.decorView
                ?: return@runOnMainSync
            val insets = view.rootWindowInsets ?: return@runOnMainSync
            val origin = IntArray(2).also { view.getLocationOnScreen(it) }
            top = origin[1] + view.height - WindowInsetsCompat.toWindowInsetsCompat(insets, view).getInsets(WindowInsetsCompat.Type.systemGestures()).bottom
        }
        return top
    }

    /** Where every named node stands, which any scroll of the card changes. */
    private fun layout(instrumentation: Instrumentation): List<Int> =
        read(instrumentation).filter { it.label.isNotEmpty() }.map { it.bounds.top }

    fun settled(): Boolean {
        var ready = false
        InstrumentationRegistry.getInstrumentation().runOnMainSync { ready = PhoneMotion.settled }
        return ready
    }

    // A scroll accessibility action returns before Compose starts it. Cross the frame that consumes the input
    // before sampling its scroll state, even when no accessibility change event follows the lift.
    fun awaitSettled(compose: ComposeTestRule? = null) {
        val frame = CountDownLatch(1)
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val clock = Choreographer.getInstance()
            clock.postFrameCallback { clock.postFrameCallback { frame.countDown() } }
        }
        check(frame.await(10, TimeUnit.SECONDS)) { "The phone never drew the input frames" }
        // A Compose rule owns the pager's animation clock. Real display frames alone cannot finish a page turn.
        if (compose != null) {
            compose.mainClock.advanceTimeByFrame()
            compose.waitUntil(10_000) { settled() }
            return
        }
        check(waitUntil(10_000) { settled() }) {
            "The app did not finish scrolling, moving the keyboard or opening the sheet"
        }
    }

    fun scroll(page: AccessibilityNodeInfo, forward: Boolean): Boolean {
        val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        if (page.actionList.none { it.id == action }) return false
        if (!page.performAction(action)) return false
        awaitSettled()
        // Compose need not send a scroll event when instrumentation is the only accessibility listener.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            automation(InstrumentationRegistry.getInstrumentation()).clearCache()
        }
        return true
    }

    // The same marker belongs to a shown page or to the preview in its own sheet. Read it in the requested scope.
    fun waitForDrawn(timeout: Long, compose: ComposeTestRule? = null, shows: (String) -> Boolean) {
        awaitSettled(compose)
        if (!waitUntil(timeout) { shows("frame-drawn") && settled() }) {
            fail("The current card never settled with frame-drawn\n${tree(InstrumentationRegistry.getInstrumentation())}")
        }
    }

    /** Reads `test` until it holds or `timeout` passes; a read that throws, as a node redrawn under it does, reads false. */
    fun waitUntil(timeout: Long, test: () -> Boolean): Boolean = waitUntil(timeout, 200, tolerateRedraw = true, test = test)

    fun waitUntil(timeout: Long, interval: Long, tolerateRedraw: Boolean = false, test: () -> Boolean): Boolean {
        fun holds() = if (tolerateRedraw) runCatching(test).getOrDefault(false) else test()
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (holds()) return true
            SystemClock.sleep(minOf(interval, (deadline - SystemClock.uptimeMillis()).coerceAtLeast(0)))
        }
        return holds()
    }

    // An absent effect cannot pass at the first reading. A failed read is not evidence of absence either.
    fun staysTrue(duration: Long, why: String, interval: Long = 200, holds: () -> Boolean) {
        if (waitUntil(duration, interval) { !holds() }) throw AssertionError(why)
    }

    fun <T : Any> readUntil(timeout: Long, read: () -> T?): T? {
        var found: T? = null
        waitUntil(timeout) { read().also { found = it } != null }
        return found
    }

    /** Keep the last reading even on timeout so the assertion can show what the computer actually held. */
    fun <T> observe(timeout: Long, read: () -> T, interval: Long = 200, until: (T) -> Boolean): T {
        var value = read()
        var first = true
        waitUntil(timeout, interval) {
            if (!first) value = read()
            first = false
            until(value)
        }
        return value
    }

    /** The screen as it is drawn now, in memory a test can read, or null when the system gives no picture. */
    fun screen(instrumentation: Instrumentation): Bitmap? {
        val shot = automation(instrumentation).takeScreenshot() ?: return null
        // The system answers a hardware bitmap, whose pixels only the GPU reads.
        return if (shot.config == Bitmap.Config.HARDWARE) shot.copy(Bitmap.Config.ARGB_8888, false) else shot
    }

    /**
     * Whether a radio button shows as picked. The page's checked state reaches the tree only while a screen reader runs,
     * since Chromium serializes it in that mode alone and a UiAutomation run is none, so then the button's own drawing says
     * it: a picked one shows the accent's dot at its centre, an unpicked one plain white or grey.
     */
    fun picked(node: CardNode, shot: Bitmap?): Boolean {
        if (node.checkable) return node.checked
        if (shot == null || node.bounds.isEmpty) return false
        var coloured = 0
        var read = 0
        for (dx in -2..2) for (dy in -2..2) {
            val x = node.bounds.centerX() + dx
            val y = node.bounds.centerY() + dy
            if (x !in 0 until shot.width || y !in 0 until shot.height) continue
            val pixel = shot.getPixel(x, y)
            val channels = listOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
            read++
            if (channels.max() - channels.min() > ACCENT_CHROMA) coloured++
        }
        return read > 0 && coloured * 2 > read
    }

    /**
     * The whole tree, nodes below the card's fold included, for a failure's message. The app's windows lead, since the
     * message is cut at its length and a keyboard's or the status bar's nodes would otherwise fill it first.
     */
    fun tree(instrumentation: Instrumentation): String =
        describe(read(instrumentation).sortedBy { it.window != AccessibilityWindowInfo.TYPE_APPLICATION }).take(12_000)
}
