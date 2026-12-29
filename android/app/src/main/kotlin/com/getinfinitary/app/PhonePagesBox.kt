package com.getinfinitary.app

import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneMessages
import kotlin.math.max
import kotlin.math.roundToInt

/** The parts `PhonePagesBox` places, by their `layoutId`. */
enum class PagePart { Panel, Divider, Stage, Composer }

/**
 * Places the panel, the line beside it, Home's stage and the message box where `PhonePages.place` says, in every pose.
 * Each part keeps its place in the composition whatever the pose, so a turn, a fold or a resize moves it without making
 * it again. A part that waits under the keyboard is placed below the window, where nothing draws, presses or reads it,
 * and no key reaches it; it keeps its size, so a card comes back with its shape.
 */
@Composable
fun PhonePagesBox(
    room: PhonePages.Room,
    choices: PhonePages.Choices,
    pages: PhonePages.Pages,
    keyboard: Float,
    modifier: Modifier = Modifier,
    /**
     * The captain's full-screen cards: the stage runs on over the message box's row and this many dp past the box, to the
     * screen's edge, and draws the room under the card itself (`PagerPlace`), the pager's pill beside the box. Null keeps
     * the stage above the box.
     */
    stageOverRow: Float? = null,
    content: @Composable () -> Unit,
) {
    Layout(content, modifier) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val scale = density
        fun part(which: PagePart) = measurables.firstOrNull { it.layoutId == which }
        // The message box is measured once, at the width the placement gives it.
        var composer: Placeable? = null
        val placement = PhonePages.place(room.copy(width = width / scale, height = height / scale), choices, keyboard, pages) { boxWidth ->
            val px = (boxWidth * scale).roundToInt().coerceIn(0, width)
            composer = composer ?: part(PagePart.Composer)?.measure(Constraints(minWidth = px, maxWidth = px, maxHeight = height))
            (composer?.height ?: 0) / scale
        }
        fun measured(which: PagePart, frame: PageRect?): Pair<Placeable, PageRect>? {
            val measurable = part(which) ?: return null
            val box = frame ?: return null
            val w = max(0, (box.width * scale).roundToInt())
            val h = max(0, (box.height * scale).roundToInt())
            return measurable.measure(Constraints.fixed(w, h)) to box
        }
        // One column shows a panel only as the strip's own tab, in Home's place: it then takes the whole room above the keyboard.
        val columnPanel = PageRect(0f, 0f, width / scale, max(0f, height / scale - keyboard)).takeIf { pages is PhonePages.Pages.Column }
        val panel = measured(PagePart.Panel, placement.panel ?: columnPanel)
        val divider = measured(PagePart.Divider, placement.divider)
        val stage = measured(PagePart.Stage, placement.stage?.let { frame ->
            val box = placement.composer
            if (stageOverRow == null || box == null) frame
            else PageRect(frame.left, frame.top, frame.right, box.bottom + stageOverRow)
        })
        val box = placement.composer
        layout(width, height) {
            // Below the window, a waiting part stays laid out at its own size and out of sight. The frames run from the
            // leading edge, so a right-to-left language mirrors them; the room's folds came in mirrored to match.
            val away = height * 2
            fun Placeable.at(frame: PageRect, waits: Boolean = false) =
                placeRelative((frame.left * scale).roundToInt(), (frame.top * scale).roundToInt() + if (waits) away else 0)
            panel?.let { (placeable, frame) -> placeable.at(frame, placement.panelWaits) }
            divider?.let { (placeable, frame) -> placeable.at(frame) }
            stage?.let { (placeable, frame) -> placeable.at(frame, placement.homeWaits) }
            if (box != null) composer?.at(box, placement.homeWaits)
        }
    }
}

/** A waiting part takes no key and no press, and a screen reader skips it. */
fun Modifier.waits(waiting: Boolean): Modifier =
    if (!waiting) this else clearAndSetSemantics {}.focusProperties { onEnter = { cancelFocusChange() } }

/** Maximize card and Restore card, where a panel shares the window with the card. */
class CardSizeControl(val maximized: Boolean, val toggle: () -> Unit)

/** The card's size control while a panel shares the window with Home; null where none does. */
val LocalCardSize = compositionLocalOf<CardSizeControl?> { null }

/** The widest the card row reads at: the Mac's column, or the stage's width while the card is maximized. */
val LocalCardRowWidth = compositionLocalOf { (PhonePages.CARD_WIDTH + 2 * PhonePages.GUTTER).dp }

/**
 * Maximize card, with outward arrows, or Restore card, with inward ones, just before a card's minus on its face and its
 * thread, as the Mac's card has (the iPhone's `PhoneCardSizeButton`).
 */
@Composable
internal fun CardSizeButton(enabled: Boolean = true) {
    val control = LocalCardSize.current ?: return
    val palette = LocalPalette.current
    val words = if (control.maximized) PhoneMessages.`uiCardRestore`() else PhoneMessages.`uiCardMaximize`()
    IconButton(
        onClick = control.toggle, enabled = enabled,
        modifier = Modifier.size(CARD_BAR).tapThroughScroll(enabled = enabled, onTap = control.toggle).testTag("card-size")
            .semantics { contentDescription = words },
    ) {
        Icon(if (control.maximized) PhoneIcons.restore else PhoneIcons.open, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
    }
}
