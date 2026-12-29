package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.fail
import java.util.regex.Pattern

/**
 * What the Secrets and take over parts share (scripts/android-test-plan.ts): the emulator's screen lock, which answers
 * the system's question where the iPhone's simulator answers with Face ID, and the card's own scrolling to a choice
 * below the fold. The emulator has no fingerprint, so the system asks for the screen lock's PIN, which the journey types
 * as a person would.
 */
abstract class SecretsJourney : Journey() {
    private var locked = false

    /**
     * Sets the emulator's screen lock PIN, which Android Keystore needs before it makes a key that asks for the person,
     * and keeps the screen on so the lock never closes over the app.
     */
    protected fun setScreenLock() {
        device.executeShellCommand("svc power stayon true")
        // A run that ended before its own clean-up leaves the PIN set, and a new PIN then needs the old one.
        device.executeShellCommand("locksettings clear --old $PIN")
        val said = device.executeShellCommand("locksettings set-pin $PIN")
        if (!said.contains("set to", ignoreCase = true)) fail("The emulator refused its screen lock PIN: $said")
        locked = true
    }

    @After fun clearScreenLock() {
        if (locked) device.executeShellCommand("locksettings clear --old $PIN")
        locked = false
    }

    /**
     * Answers the system's own question with the screen lock's PIN: the field is the system's, never the app's, and the
     * question closes once the PIN is entered.
     */
    protected fun answerScreenLock() {
        device.wait(Until.findObject(SYSTEM_FIELD), WAIT_MS) ?: fail("The system never asked for the screen lock\n${dump()}")
        // The question focuses its own field and asks for the keyboard, which then pushes the question up above it. At
        // times the emulator's SystemUI starts the field's input but never asks for the keyboard, and the field waits,
        // focused, with no keyboard until a person taps it. A tap where the field stood before the keyboard showed lands
        // on a key and types a digit of its own, and the wrong PIN keeps the question up. So the journey clicks the field
        // through accessibility, which raises the keyboard wherever the field stands and presses no key, until the field
        // holds input focus with the keyboard up; keys sent before then reach the app instead.
        var clicks = 0
        eventually("The system's field never held input focus with the keyboard up") {
            focusedSystemField() != null || false.also { if (clickSystemField()) clicks += 1 }
        }
        Log.i(TAG, "The system's field held input focus with the keyboard up after $clicks accessibility clicks")
        device.executeShellCommand("input text $PIN")
        var held = -1
        eventually("The system's field never held the PIN's ${PIN.length} digits", 5_000) {
            held = heldCharacters()
            held >= PIN.length
        }
        if (held != PIN.length) fail("The system's field held $held characters for the PIN's ${PIN.length}\n${dump()}")
        device.executeShellCommand("input keyevent 66")
        if (!device.wait(Until.gone(SYSTEM_FIELD), WAIT_MS)) fail("The system's question stayed after the PIN\n${dump()}")
    }

    /** The system's field when it holds input focus and the keyboard shows, or null. */
    private fun focusedSystemField(): AccessibilityNodeInfo? {
        val automation = instrumentation.getUiAutomation(Configurator.getInstance().uiAutomationFlags)
        if (automation.windows.none { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }) return null
        return automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?.takeIf { it.className?.toString() == "android.widget.EditText" && it.packageName?.toString() != PACKAGE }
    }

    /**
     * Clicks the system's field through accessibility, in whichever window holds it, and says whether the field took the
     * click. A focused text field's accessibility click asks for the keyboard (TextView calls showSoftInput), as a tap does.
     */
    private fun clickSystemField(): Boolean {
        val automation = instrumentation.getUiAutomation(Configurator.getInstance().uiAutomationFlags)
        val field = automation.windows.firstNotNullOfOrNull { window ->
            window.root?.let { root -> first(root) { it.className?.toString() == "android.widget.EditText" && it.packageName?.toString() != PACKAGE } }
        }
        return field?.tapWhenStill() == true
    }

    /** How many characters the system's field holds: a password field reads as one dot a character, or as its hint when empty. */
    private fun heldCharacters(): Int {
        val field = focusedSystemField() ?: return -1
        return if (field.isShowingHintText) 0 else field.text?.length ?: 0
    }

    /** Waits until the system's question shows, then backs out of it as a person who changes their mind would. */
    protected fun cancelScreenLock() {
        device.wait(Until.findObject(SYSTEM_FIELD), WAIT_MS) ?: fail("The system never asked for the screen lock\n${dump()}")
        device.pressBack()
        if (!device.wait(Until.gone(SYSTEM_FIELD), WAIT_MS)) fail("The system's question stayed after Back\n${dump()}")
    }

    /**
     * The control `selector` finds on the shown card, scrolled into view the way a person scrolls until `where` places it
     * inside the card: UiAutomator sees only what is on the screen, and the card's foot sits below the fold once its
     * body, note and choices are drawn. The card is drawn again as its body draws in and whenever the computer sends it
     * again, and a redraw can replace a node the reveal found before it reads where that node stands; the reveal then
     * starts again on the redrawn card.
     */
    private fun reveal(selector: BySelector, why: String, where: () -> Rect?, whole: (Rect) -> Boolean): UiObject2 =
        withLatest(why, find = { scrollTo(selector, why, where, whole) }) { it }

    private fun scrollTo(selector: BySelector, why: String, where: () -> Rect?, whole: (Rect) -> Boolean): UiObject2 {
        if (waitFor(selector, 2_000) != null) shown(selector)?.takeIf { whole(it.visibleBounds) }?.let { return it }
        // A node the card's foot clips reads with its clipped bounds, a few pixels inside the card, which the card's
        // scroll takes as already in view; bounds that short count as unknown, so the card scrolls on.
        // A card redrawn while it scrolls can move the control again, so a pass that finds nothing tries again.
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        do {
            CardNodes.reveal(device) { where()?.takeIf { it.height() >= MIN_SHOWN } }
            if (shown(selector) == null) pageThrough(selector)
        } while (shown(selector) == null && SystemClock.uptimeMillis() < deadline)
        requireVisible(selector, why, 5_000)
        return shown(selector) ?: throw AssertionError("Only a neighbouring card showed $why\n${dump()}")
    }

    /**
     * A control with this tag, scrolled until all of it shows, as a person scrolls before pressing it: a press lands at the
     * middle of what shows, which on a control the card's foot clips to a sliver is its very edge.
     */
    protected fun reveal(tag: String, why: String = tag): UiObject2 = reveal(By.res(tag), why) { laidOut(tag) ?: CardNodes.bounds(instrumentation, tag) }

    /**
     * A control found by `selector`, scrolled until all of it shows as [reveal] by tag does. It says where it is only once
     * some of it shows on the shown card. Its tag, or for a button's words the button's tag, then gives its whole bounds;
     * one with neither counts what shows.
     */
    protected fun reveal(selector: BySelector, why: String): UiObject2 = reveal(selector, why) {
        shown(selector)?.let { node ->
            val tag = runCatching { tagOf(node) ?: node.parent?.takeIf { it.isClickable }?.let(::tagOf) }.getOrNull()
            tag?.let { laidOut(it) ?: CardNodes.bounds(instrumentation, it) } ?: node.visibleBounds
        }
    }

    /**
     * Where the shown card lays out the node tagged `tag`, on screen or below the fold, read from the app's own layout. The
     * accessibility tree holds only what shows, so a node below the fold gives the scroll nothing to place it by; the
     * layout says which way to scroll and how far.
     */
    private fun laidOut(tag: String): Rect? = CardNodes.layout(instrumentation, tag)?.bounds

    private fun tagOf(node: UiObject2): String? = node.resourceName?.takeIf { it.isNotEmpty() }

    private fun reveal(selector: BySelector, why: String, where: () -> Rect?): UiObject2 =
        reveal(selector, why, where) { shown -> where()?.let { shown.height() >= it.height() } ?: true }

    /**
     * The words on the shown card, waited for as they arrive and scrolled into view as [reveal] scrolls to a control. The
     * app's views publish no node for what the card's scroll holds out of sight, so each try scrolls the card through.
     */
    protected fun revealText(words: String, why: String = "the words \"$words\"", timeout: Long = WAIT_MS): UiObject2 {
        val selector = By.text(words)
        eventually("Never showed: $why", timeout) {
            shown(selector) != null || CardNodes.reveal(device) { shown(selector)?.visibleBounds } != null
        }
        return reveal(selector, why)
    }

    protected fun showDrawnCard(title: String) {
        showCard(title)
        waitForShownBodyRevealed()
    }

    /**
     * Brings the card titled `title` to the stage and reveals its control `tag`, which only that card carries. The row
     * keeps the card it shows by its id, but a card the computer sends again just after it arrives can take the stage
     * back to its neighbour, so the card is paged to again until its control is on screen.
     */
    protected fun onCard(title: String, tag: String, why: String = tag): UiObject2 {
        repeat(MOST_PAGINGS) {
            // A card scrolled past its title shows no title to page by, and its control on screen says it is the one shown.
            if (!onStage(tag) && stageTitle() != title) pageTo(title)
            if (waitFor(By.res(tag), 3_000) != null && onStage(tag)) return reveal(tag, why)
            if (stageTitle() == title) return reveal(tag, why)
        }
        return reveal(tag, why)
    }

    /**
     * Whether a control with this tag sits on the card the stage shows. The pager's neighbours peek in at the screen's
     * edges, a few pixels wide, and their controls read as on the screen there too.
     */
    private fun onStage(tag: String): Boolean = runCatching { device.findObjects(By.res(tag)).any(::onStage) }.getOrDefault(false)

    /** The title of the card the stage shows, never a neighbour's peeking in at the edge, or null. */
    private fun stageTitle(): String? =
        runCatching { device.findObjects(By.res("card-title")).firstOrNull(::onStage)?.text }.getOrNull()

    /**
     * Pages through the pager's chevrons toward the card titled `title`, forward until the stage stops moving and then
     * back, since a card can arrive on either side of the one shown.
     */
    private fun pageTo(title: String) {
        var forward = true
        repeat(MOST_CARDS * 2) {
            val before = stageTitle()
            if (before == title) return
            val chevrons = waitFor(By.res("card-pager"), 2_000)?.let { pager -> runCatching { pager.children.filter { it.isClickable } }.getOrNull() }
            val chevron = (if (forward) chevrons?.lastOrNull() else chevrons?.firstOrNull()) ?: return@repeat
            runCatching { chevron.tapWhenStill() }
            CardNodes.awaitSettled()
            if (stageTitle() == before) forward = !forward
        }
    }

    /**
     * Pages the shown card down to its end, then back up to its top, until `selector` shows. The drag [CardNodes.reveal]
     * makes turns back once nothing it reads has moved, which is all it reads while the card's web body fills the card and
     * publishes none of its words; the scroll action moves the card's own scroller with no touch on the body.
     */
    private fun pageThrough(selector: BySelector) {
        for (forward in listOf(true, false)) {
            for (step in 0 until MOST_PAGES) {
                val page = stagePage() ?: return
                if (!CardNodes.scroll(page, forward)) break
                if (shown(selector) != null) return
            }
        }
    }

    /**
     * The scroller of the card page the stage shows, `card-scroll` under the card's bar, through the accessibility service,
     * where a scroll action can reach it.
     */
    private fun stagePage(): AccessibilityNodeInfo? {
        // UiDevice's own flags: asking for the automation with others connects it again, and UiDevice then reads one window.
        val root = instrumentation.getUiAutomation(Configurator.getInstance().uiAutomationFlags).rootInActiveWindow ?: return null
        val pages = outermost(root) { it.viewIdResourceName?.startsWith("card-card-") == true }
        val page = shownOf(pages) { node -> Rect().also(node::getBoundsInScreen).width() } ?: return null
        return first(page) { it.viewIdResourceName == "card-scroll" } ?: page
    }

    /** The first node under `root`, itself included, that `matches`, read breadth first. */
    private fun first(root: AccessibilityNodeInfo, matches: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
        val nodes = ArrayDeque(listOf(root))
        while (nodes.isNotEmpty()) {
            val node = nodes.removeFirst()
            if (matches(node)) return node
            for (index in 0 until node.childCount) node.getChild(index)?.let(nodes::addLast)
        }
        return null
    }

    /**
     * Every node under `root` that `matches` with no match above it, read breadth first. A card's page holds its body's
     * whole web tree, so the read stops at each page rather than walking every card's body.
     */
    private fun outermost(root: AccessibilityNodeInfo, matches: (AccessibilityNodeInfo) -> Boolean): List<AccessibilityNodeInfo> {
        val found = mutableListOf<AccessibilityNodeInfo>()
        val nodes = ArrayDeque(listOf(root))
        while (nodes.isNotEmpty()) {
            val node = nodes.removeFirst()
            if (matches(node)) found += node else for (index in 0 until node.childCount) node.getChild(index)?.let(nodes::addLast)
        }
        return found
    }

    /** Whether the node sits outside every card page, or inside the one the stage shows. */
    private fun onStage(node: UiObject2): Boolean {
        var page: UiObject2? = node
        while (page != null && page.resourceName?.startsWith("card-card-") != true) page = page.parent
        if (page == null) return true
        // Each card's page carries its own card's id, so the shown page is the one of that name.
        return shownOf(device.findObjects(By.res(CARD_PAGE))) { it.visibleBounds.width() }?.resourceName == page.resourceName
    }

    /** The first match on screen on the shown card; a node a redraw replaced reads as stale and counts as none. */
    private fun shown(selector: BySelector): UiObject2? =
        runCatching { device.findObjects(selector).firstOrNull { onStage(it) && onScreen(it) } }.getOrNull()

    private fun onScreen(node: UiObject2): Boolean {
        val bounds = node.visibleBounds
        return bounds.height() >= MIN_SHOWN && bounds.bottom <= device.displayHeight
    }

    protected fun waitUntilEnabled(selector: BySelector, why: String, timeout: Long = 20_000) {
        waitForShownBodyRevealed(timeout)
        reveal(selector, why)
        eventually("$why never took a press", timeout) { shown(selector)?.isEnabled == true }
    }

    /** The words a control shows, its own or its first child's. */
    protected fun textOf(node: UiObject2): String? =
        node.text?.takeIf { it.isNotEmpty() } ?: node.findObject(By.text(ANY_WORDS))?.text

    /**
     * Waits for the card titled `title` to leave the row. While the keyboard is up a small phone's card scrolls its title
     * out of sight, where UiAutomator finds none, so the app's own layout must hold no such title either: a card still
     * waiting for the computer to finish its Keep has not gone.
     */
    protected fun cardGone(title: String, timeout: Long = 20_000) {
        eventually("The card \"$title\" stayed", timeout) {
            !exists(By.res("card-title").text(title)) && CardNodes.layout(instrumentation, "card-title")?.text != title
        }
    }

    protected fun JSONObject.list(name: String): List<JSONObject> = optJSONArray(name)?.objects().orEmpty()

    protected fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

    protected fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

    companion object {
        const val PIN = "1234"
        private const val TAG = "SecretsJourney"
        private const val MOST_PAGINGS = 3
        private const val MOST_CARDS = 12
        /** The fewest pixels of a node's height that count as showing it, rather than a sliver the card's edge clips. */
        private const val MIN_SHOWN = 8
        /** More pages than the longest card the Secrets parts show takes on the check's 320 by 640 emulator. */
        private const val MOST_PAGES = 12
        /** The system's own password field, in whatever package shows it on this Android version. */
        private val SYSTEM_FIELD: BySelector = By.clazz("android.widget.EditText").pkg(Pattern.compile("^(?!com\\.getinfinitary\\.app$).+"))
        private val ANY_WORDS: Pattern = Pattern.compile(".+")
        private val CARD_PAGE: Pattern = Pattern.compile("card-card-.+")
    }
}
