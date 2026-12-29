package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import com.getinfinitary.app.keyboardLooksToCome
import org.junit.Assert.fail
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * What the keyboard parts share (`keyboard-pinned`, `keyboard-scrolling`, `keyboard-ways-out` and `body-field`): the
 * iPhone's `keyboardViewportProbe`, `cardReplyRoom` and `bodyFieldProbe` (ios/Infinitary/InfinitaryUITests/
 * PhoneJourney.swift and PhoneJourney+BodyField.swift), read on Android.
 *
 * A look reads the app's own Compose tree from inside its process, since UiAutomator reports a node only as far as its
 * scrollers show it: a field the card's scroller clips must read whole to say how far past the card's edge it runs.
 * The keyboard is the window's IME inset. Every situation is recorded before the test fails, as on the iPhone, so one run
 * names each situation that leaves the room.
 *
 * The iPhone's names map to Android's tags: its `message-box` field is `message-input` inside the `message-box`
 * composer, `send-reply` is `card-send` and `send-message` is `send-button`; `card-scroll` keeps its name, the shown card's
 * own scroller under the card's bar, inside the card's `card-<id>` page. The bar's Done the iPhone closes the keyboard
 * with is Android's Back.
 */
abstract class KeyboardJourney : CardBodyJourney() {
    private val density = instrumentation.targetContext.resources.displayMetrics.density
    private val failures = mutableListOf<String>()
    private val resting = mutableMapOf<String, Int>()

    /**
     * A tagged node: drawn whole at `whole`, shown where its scrollers and the window leave `shown`, in screen pixels;
     * `scroll` is how far a scroller has scrolled, in pixels.
     */
    protected class Part(val tag: String, val whole: Rect, val shown: Rect, val focused: Boolean, val text: String?, val card: String?, val scroll: Float?)

    /**
     * One reading of the screen. `card` is the shown card's id (`shownOf`); `keyTop` the keyboard's drawn top, null while it
     * is down; `barFoot` the floating bar's foot; `lines` the words drawn in the shown card.
     */
    protected class Look(val window: Rect, val keyTop: Int?, val barFoot: Int, val card: String?, val parts: List<Part>, val lines: List<String>) {
        /** The part with this tag in the shown card, or outside every card. */
        fun part(tag: String): Part? = parts.firstOrNull { it.tag == tag && (it.card == null || it.card == card) }
        fun all(match: (String) -> Boolean): List<Part> = parts.filter { match(it.tag) && (it.card == null || it.card == card) }
        /** The shown card's scroller, as far as its page shows it. */
        val scroller: Rect? get() = scrollPart?.shown
        /** How far the shown card has scrolled. */
        val scrolled: Float? get() = scrollPart?.scroll
        private val scrollPart: Part? get() = card?.let { id -> parts.firstOrNull { it.tag == "card-scroll" && it.card == id } }
    }

    protected fun dp(value: Int): Int = (value * density).roundToInt()
    private fun inDp(px: Int): String = "%.0f dp".format(px / density)

    /** Reads the app's Compose tree and the keyboard on the main thread; null while no window of the app is resumed. */
    protected fun look(): Look? {
        var reading: Look? = null
        instrumentation.runOnMainSync {
            val activity = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull() ?: return@runOnMainSync
            val decor = activity.window.decorView
            val origin = IntArray(2).also { decor.getLocationOnScreen(it) }
            val window = Rect(origin[0], origin[1], origin[0] + decor.width, origin[1] + decor.height)
            val insets = ViewCompat.getRootWindowInsets(decor)
            val keyTop = insets?.takeIf { it.isVisible(WindowInsetsCompat.Type.ime()) }
                ?.let { window.bottom - it.getInsets(WindowInsetsCompat.Type.ime()).bottom }
            val roots = mutableListOf<ViewRootForTest>()
            fun walk(view: View) {
                if (view is ViewRootForTest) roots += view
                if (view is ViewGroup) for (i in 0 until view.childCount) walk(view.getChildAt(i))
            }
            walk(decor)
            val parts = mutableListOf<Part>()
            val lines = mutableMapOf<String, MutableList<String>>()
            fun tagOf(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.TestTag)
            fun holdsScroller(node: SemanticsNode): Boolean = node.children.any {
                (tagOf(it) == "card-scroll" && SemanticsProperties.VerticalScrollAxisRange in it.config) || holdsScroller(it)
            }
            fun visit(node: SemanticsNode, card: String?) {
                val tag = tagOf(node)
                // A card's page, tagged card-<id>, holds the card's bar and its own vertical scroller, `card-scroll`, which
                // holds the rest. The row of pages around them (`card-row`) holds scrollers too; every other card- tag names a
                // part of one card.
                val page = if (tag != null && tag.startsWith("card-") && tag != "card-row" && tag != "card-scroll" && holdsScroller(node)) {
                    tag.removePrefix("card-")
                } else null
                val inCard = page ?: card
                if (tag != null) {
                    val position = node.positionInWindow
                    val whole = Rect(
                        origin[0] + position.x.roundToInt(), origin[1] + position.y.roundToInt(),
                        origin[0] + position.x.roundToInt() + node.size.width, origin[1] + position.y.roundToInt() + node.size.height,
                    )
                    val clipped = node.boundsInWindow
                    val shown = Rect(
                        origin[0] + clipped.left.roundToInt(), origin[1] + clipped.top.roundToInt(),
                        origin[0] + clipped.right.roundToInt(), origin[1] + clipped.bottom.roundToInt(),
                    ).also { if (!it.intersect(window)) it.setEmpty() }
                    parts += Part(
                        tag, whole, shown, node.config.getOrNull(SemanticsProperties.Focused) == true,
                        node.config.getOrNull(SemanticsProperties.EditableText)?.text
                            ?: node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text },
                        if (page != null) card else inCard,
                        node.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)?.value?.invoke(),
                    )
                }
                if (inCard != null) node.config.getOrNull(SemanticsProperties.Text)?.forEach { lines.getOrPut(inCard) { mutableListOf() } += it.text }
                node.children.forEach { visit(it, inCard) }
            }
            roots.forEach { visit(it.semanticsOwner.unmergedRootSemanticsNode, null) }
            val pages = parts.filter { part -> part.tag.startsWith("card-") && parts.any { it.card == part.tag.removePrefix("card-") } }
            val shownCard = shownOf(pages) { it.shown.width() }?.tag?.removePrefix("card-")
            // The bar floats over the content, TOP_BAR (56 dp) tall around its 48 dp buttons.
            val barFoot = parts.firstOrNull { it.tag == "settings-button" }?.whole?.let { it.centerY() + (28 * density).roundToInt() } ?: window.top
            reading = Look(window, keyTop, barFoot, shownCard, parts, shownCard?.let { lines[it] }.orEmpty())
        }
        return reading
    }

    /** Waits until each reading `key` takes holds still across three looks, as the iPhone's `PhoneSteadyReading` does. */
    protected fun steadyLook(timeout: Long = WAIT_MS, key: (Look) -> Any?): Pair<Look?, Boolean> {
        var last: Look? = null
        var previous: Any? = null
        var same = 0
        val steady = CardNodes.waitUntil(timeout, 120) {
            val now = look()
            val reading = now?.let(key)
            same = if (reading != null && reading == previous && CardNodes.settled()) same + 1 else 0
            previous = reading
            if (now != null) last = now
            same >= 2
        }
        return last to steady
    }

    /**
     * `steadyLook` for a screen that should hold the keyboard, reading `key` beside the keyboard's top. Android can report
     * a keyboard up that it never drew, and the app then asks for it again (`KeyboardComesUp`, INF-14149), so a screen
     * without the keyboard, or without what `key` reads, is never still: the wait ends at a keyboard that holds still, or
     * at its limit, where the caller fails a last look without it.
     */
    protected fun steadyWithKeyboard(key: (Look) -> Any?): Pair<Look?, Boolean> =
        steadyLook { now -> now.keyTop?.let { top -> key(now)?.let { listOf(top, it) } } }

    protected fun waitForLook(why: String, timeout: Long = WAIT_MS, holds: (Look) -> Boolean): Look {
        return waitForLookOrNull(timeout, holds) ?: throw AssertionError("Never held: $why\n${dump()}")
    }

    protected fun keyboardUp(): Boolean = look()?.keyTop != null

    /** The shown card is still the one titled so, read from the app's tree, where a head scrolled under the bar reads too. */
    protected fun keepsCard(title: String) {
        waitForLook("the card titled $title stays shown") { it.part("card-title")?.text == title }
    }

    /** Leaves the shown card holding a neighbour, so Android draws the pager the iPhone draws under any card. */
    protected fun withANeighbour(title: String) {
        // Android draws the pager only while the stage holds two cards or more, where the iPhone draws it under one card
        // too; the first mate's reading note beside the card gives the pager facts a pager to read.
        home("stream-reset")
        requireVisible(By.res("card-pager"), "the pager under two cards")
        showCard(title)
    }

    /** Taps the shown card's or the screen's field and waits until it holds the keyboard's focus with the keyboard up. */
    protected fun focus(tag: String) {
        press(tag)
        waitForLook("$tag holds the keyboard's focus with the keyboard up") { look -> look.keyTop != null && look.part(tag)?.focused == true }
    }

    /**
     * Taps the field as a thumb does, leaving whether it took the keyboard to the probe that follows, as the iPhone's tap
     * does. Keeps the field's height with the keyboard down, the height a probe reads it squeezed from.
     */
    protected fun press(tag: String) {
        if (tag == "message-input") rowBack()
        val look = waitForLook("the $tag field shows") { it.part(tag)?.shown?.isEmpty == false }
        val field = look.part(tag)!!
        if (look.keyTop == null) resting[tag] = field.whole.height()
        device.tapWhenStill(field.shown.centerX(), field.shown.centerY())
    }

    /**
     * Reading a card steps Home's bottom row aside, as a person scrolling down sees; a slow scroll back up brings the
     * message box in, as a person reaching for it does, before a press on it.
     */
    private fun rowBack() {
        if (look()?.part("message-input")?.shown?.isEmpty == false) return
        val scroller = waitForLook("the card's scroller shows") { it.scroller != null }.scroller!!
        val x = scroller.centerX()
        drag(x, scroller.top + scroller.height() * 3 / 10, x, scroller.top + scroller.height() * 6 / 10, millis = 600)
        waitForLook("the message box is back after a scroll up") { it.part("message-input")?.shown?.isEmpty == false }
    }

    /**
     * Types as a person does on the keyboard: each line's words, then Enter for the next line. Waits until the field reads
     * the words, so the next look reads the field they grew.
     *
     * The words go after what the field holds, as the iPhone's typing adds them: a tap in a field's middle leaves Android's
     * caret there, inside words already typed, so End takes it to the line's end first.
     */
    protected fun type(words: String, reads: String, into: () -> String?) {
        typeKeys(words, into)
        if (CardNodes.waitUntil(WAIT_MS, 100) { into()?.replace("\r", "") == reads }) return
        fail("The field never read \"$reads\": it reads \"${into()}\"\n${dump()}")
    }

    /**
     * The keys of `type`, for a field whose words the caller reads later. The keyboard can put a letter sent after Enter
     * into the field before Enter's new line, so each line waits until `into` reads the new line before it.
     */
    protected fun typeKeys(words: String, into: () -> String?) {
        fun newLines() = into().orEmpty().count { it == '\n' }
        device.executeShellCommand("input keyevent ${KeyEvent.KEYCODE_MOVE_END}")
        words.split("\n").forEachIndexed { index, line ->
            if (index > 0) {
                val before = newLines()
                device.executeShellCommand("input keyevent ${KeyEvent.KEYCODE_ENTER}")
                if (!CardNodes.waitUntil(WAIT_MS) { newLines() > before }) fail("Enter's new line never reached the field: it reads \"${into()}\"")
            }
            if (line.isNotEmpty()) device.executeShellCommand("input text ${line.replace(" ", "%s")}")
        }
    }

    protected fun typeInto(tag: String, words: String) {
        val before = look()?.part(tag)?.text.orEmpty()
        type(words, before + words) { look()?.part(tag)?.text }
    }

    /**
     * Android's Back, the system's own way to put the keyboard down, standing in for the iPhone's bar Done. A keyboard a
     * situation never raised, which its probe recorded, is left down: Back then would leave the screen.
     *
     * Back waits for the app's look at the field's keyboard (`KeyboardComesUp`): a keyboard closed before it comes back
     * once, as the app means it to, and the wait for it to go down would then fail on the app's own choice.
     */
    protected fun dismissKeyboard() {
        if (waitForLookOrNull(2_000) { it.keyTop != null } == null) return
        waitForLook("the app looked at the keyboard of the field that asked for it") { keyboardLooksToCome() == 0 }
        back()
        waitForLook("the keyboard went down") { it.keyTop == null }
    }

    private val naturalIsWide: Boolean by lazy {
        device.setOrientationNatural()
        CardNodes.awaitSettled()
        device.displayWidth > device.displayHeight
    }

    /**
     * Turns the phone and waits until the window has turned with it and holds still. The window made again draws its bar,
     * except on its side with the keyboard up, where the bar steps aside for the field.
     *
     * A turn can replace the body without changing its height. Wait on the new window's draw even for a short body.
     */
    protected fun turn(onItsSide: Boolean) {
        // A tablet's natural pose is the wide one, so turned on its side it is the taller window; read it before turning.
        val wideWhenSide = !naturalIsWide
        val hadCard = look()?.card != null
        if (onItsSide) device.setOrientationLeft() else device.setOrientationNatural()
        waitForLook(if (onItsSide) "the window turned on its side" else "the window turned upright") {
            (it.window.width() > it.window.height()) == (onItsSide == wideWhenSide) && (it.part("settings-button") != null || it.keyTop != null)
        }
        if (hadCard) waitForShownBodyRevealed()
        CardNodes.awaitSettled()
    }

    /** Leaves the phone upright and free to turn, whatever a failed step left. */
    protected fun upright() {
        runCatching { device.setOrientationNatural() }
        runCatching { device.unfreezeRotation() }
    }

    /**
     * A finger's drag on the screen: down for `pressMillis`, moving for `millis`, then held `holdMillis` before it lifts,
     * so a held finger lifts with no fling and a short one flings as a flick does.
     */
    protected fun drag(fromX: Int, fromY: Int, toX: Int, toY: Int, millis: Long, holdMillis: Long = 0, pressMillis: Long = 0) {
        val automation = instrumentation.uiAutomation
        val down = SystemClock.uptimeMillis()
        fun send(action: Int, x: Int, y: Int, at: Long) {
            val event = MotionEvent.obtain(down, at, action, x.toFloat(), y.toFloat(), 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN }
            automation.injectInputEvent(event, true)
            event.recycle()
        }
        send(MotionEvent.ACTION_DOWN, fromX, fromY, down)
        if (pressMillis > 0) SystemClock.sleep(pressMillis)
        val steps = (millis / 10).coerceAtLeast(2).toInt()
        for (step in 1..steps) {
            SystemClock.sleep(10)
            send(MotionEvent.ACTION_MOVE, fromX + (toX - fromX) * step / steps, fromY + (toY - fromY) * step / steps, SystemClock.uptimeMillis())
        }
        if (holdMillis > 0) {
            SystemClock.sleep(holdMillis)
            send(MotionEvent.ACTION_MOVE, toX, toY, SystemClock.uptimeMillis())
        }
        send(MotionEvent.ACTION_UP, toX, toY, SystemClock.uptimeMillis())
    }

    /** What the shown card's scroller shows above the keyboard. */
    protected fun cardView(look: Look): Rect? {
        val scroller = look.scroller ?: return null
        return Rect(scroller).apply {
            top = maxOf(top, look.barFoot)
            look.keyTop?.let { bottom = minOf(bottom, it) }
        }.takeIf { it.height() > 0 }
    }

    /**
     * Where a finger drags the card without pressing anything in it: the card's own margin, beside the reply, the choices
     * and the body. A short slow drag that starts on a text field is a long press there, which focuses it.
     */
    protected fun margin(view: Rect): Int = view.left + dp(6)

    /**
     * Drags the shown card, a slow held drag in what shows of it, until the rectangle `where` reads lies inside: strictly
     * inside, or, with `pressable`, with its middle inside, where a thumb presses it, as the iPhone's `revealForProbe`
     * brings a field it then taps. As on the iPhone, a drag that moved the card is progress, not a try, so a long card is
     * read down to its element however far it starts from it; the card's scroll ends, so the drags do too.
     */
    protected fun reveal(why: String, pressable: Boolean = false, where: (Look) -> Rect?) {
        // Strictly inside: a box the card's edge cuts reads its shown part touching that edge.
        fun inside(target: Rect?, view: Rect) = target != null && !target.isEmpty &&
            if (pressable) target.centerY() > view.top && target.centerY() < view.bottom else target.top > view.top && target.bottom < view.bottom
        var tries = 0
        while (tries < 8) {
            val look = steadyLook { listOf(it.scroller, where(it), it.keyTop, it.scrolled) }.first ?: break
            val view = cardView(look) ?: break
            val target = where(look)
            if (inside(target, view)) return
            val dy = if (target == null || target.isEmpty) -(view.height() * 0.4).toInt()
            else (view.centerY() - target.centerY()).coerceIn(-(view.height() * 0.4).toInt(), (view.height() * 0.4).toInt())
            drag(margin(view), view.centerY() - dy / 2, margin(view), view.centerY() + dy / 2, 300, holdMillis = 300)
            val after = steadyLook { listOf(it.scroller, where(it), it.scrolled) }.first
            val moved = after?.scrolled != null && look.scrolled != null && abs(after.scrolled!! - look.scrolled!!) >= 1
            if (!moved) tries += 1
        }
        val look = look()
        val target = look?.let(where)
        val view = look?.let(::cardView)
        if (view == null || !inside(target, view)) fail("$why never came ${if (pressable) "under a thumb" else "wholly"} into the card's view: $target in $view\n${dump()}")
    }

    /** Brings the field where a thumb presses it, as the iPhone's `revealForProbe` does before its probe's tap. */
    protected fun revealForProbe(tag: String) = reveal("the shown card's $tag", pressable = true) { it.part(tag)?.whole }

    /** Records one failed situation; the test fails once every situation is read. */
    protected fun failed(line: String) {
        failures += line
    }

    protected fun finishKeyboardChecks() {
        if (failures.isNotEmpty()) fail("${failures.size} keyboard situations failed:\n" + failures.joinToString("\n"))
    }

    protected fun note(line: String) {
        Log.i("KeyboardJourney", line)
    }

    /**
     * INF-2568's KeyboardViewportProbe, for the captain's report: "both the main chat input and a card's reply input don't
     * always stay in viewport when ios keyboard is up. that makes typing very difficult". With the keyboard up on one
     * field, it records each way that field is not wholly between the bar's foot and the keyboard's top: the card's
     * scroller clipping it, the message box or the pager covering it, or the message box itself behind the keyboard.
     */
    protected fun viewportProbe(situation: String, tag: String) {
        waitForLookOrNull { it.keyTop != null && it.part(tag)?.focused == true }
        // A field can hold the keyboard for a moment before the screen lays itself out again without it, as a reply on
        // a phone on its side does, so the verdict reads the screen once it holds still with the keyboard up, never that
        // first moment.
        val (look, held) = steadyWithKeyboard { listOf(it.part(tag)?.whole, it.part(tag)?.focused, it.part("message-box")?.whole) }
        val field = look?.part(tag)
        val keyTop = look?.keyTop
        if (look == null || field == null || keyTop == null || !field.focused) {
            val lost = when {
                look == null -> listOf("the screen was never read")
                else -> listOfNotNull(
                    "the keyboard is down".takeIf { keyTop == null },
                    "$tag is no longer on the screen".takeIf { field == null },
                    "$tag lost its focus".takeIf { field != null && !field.focused },
                )
            }
            failed("KEYBOARD VIEWPORT $situation: ${lost.joinToString("; ")}")
            return
        }
        val f = field.whole
        val problems = mutableListOf<String>()
        val inCard = tag == "card-reply"
        val composer = look.part("message-box")?.takeIf { !it.shown.isEmpty }
        val pager = look.part("card-pager")?.takeIf { !it.shown.isEmpty }
        // Android lays the screen out again above the keyboard, which can squeeze a field to a sliver no typing shows in.
        resting[tag]?.let { if (f.height() < it - 1) problems += "the keyboard squeezes it to ${inDp(f.height())} of its ${inDp(it)}" }
        if (f.bottom > keyTop + 1) problems += "its foot is ${inDp(f.bottom - keyTop)} behind the keyboard"
        if (f.top < look.barFoot - 1) problems += "its top is ${inDp(look.barFoot - f.top)} above the bar's foot"
        if (inCard) {
            // The card's scroller clips its reply: a whole reply reads the same drawn and shown.
            if (f.bottom > field.shown.bottom + 1) problems += "its foot is ${inDp(f.bottom - field.shown.bottom)} past the card's lower edge"
            for (cover in listOfNotNull(composer, pager)) if (Rect.intersects(cover.shown, f)) problems += "${cover.tag} covers it at ${cover.shown}"
            // INF-3468, the captain: "hide pager and everything below the card (the main chat input etc) to make more
            // space". While a card's reply holds the keyboard the message box steps aside and the pager leaves.
            if (composer != null) problems += "the message box stayed in view"
            if (pager != null) problems += "the pager stayed in view"
            cardReplyRoom(look, f, keyTop, problems)
        } else if (composer == null) {
            problems += "the message box stepped aside"
        }
        // The captain named both fields: whichever one holds the keyboard, the message box stays above it too.
        if (composer != null && composer.whole.bottom > keyTop + 1) problems += "the message box is ${inDp(composer.whole.bottom - keyTop)} behind the keyboard"
        val line = "KEYBOARD VIEWPORT $situation: held $held field $f shown ${field.shown} keyboard-top $keyTop bar-foot ${look.barFoot}" +
            " card-scroll ${look.scroller} pager ${pager?.shown ?: "absent"} composer ${composer?.shown ?: "aside"} window ${look.window} -> " +
            (if (problems.isEmpty()) "in view" else problems.joinToString("; "))
        note(line)
        picture("keyboard $situation")
        if (problems.isNotEmpty()) failed(line)
    }

    /**
     * INF-3468, the captain: "have a little margin between the focused textbox and the bottom edge of the card", and the
     * captain's pick of where a card's reply comes to rest: with the card's choices showing under it where they fit,
     * otherwise with 16 dp between it and the card's visible foot. Where the card shows less room than the box and that
     * margin, as on a phone on its side, the caret's line is the rule (the field's foot above the keyboard).
     */
    private fun cardReplyRoom(look: Look, f: Rect, keyTop: Int, problems: MutableList<String>) {
        val card = look.scroller ?: run { problems += "no card around the reply"; return }
        val top = maxOf(card.top, look.barFoot)
        val foot = minOf(card.bottom, keyTop)
        val margin = dp(16)
        val box = Rect(f).apply { look.part("card-send")?.let { union(it.whole) } }
        if (box.height() + margin > foot - top) return
        val under = look.all { it.startsWith("card-action-") || it == "note-done" }
            .any { it.whole.top >= box.bottom - 1 && it.whole.bottom <= foot + 1 && it.whole.height() > 0 }
        // A foot past the card's edge is recorded as that; the margin is read for a box the card shows whole.
        if (!under && box.bottom <= foot + 1 && box.bottom > foot - margin + 1) {
            problems += "no choice shows under it and its foot is ${inDp(foot - box.bottom)} above the card's visible foot, under the 16 dp margin"
        }
    }

    protected fun waitForLookOrNull(timeout: Long = WAIT_MS, holds: (Look) -> Boolean): Look? {
        return CardNodes.readUntil(timeout) { look()?.takeIf(holds) }
    }
}
