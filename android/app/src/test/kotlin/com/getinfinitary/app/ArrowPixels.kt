package com.getinfinitary.app

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.SemanticsNodeInteractionsProvider
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

/** Which way an arrow such as a row's chevron points on screen. */
internal enum class Pointing { Left, Right }

/**
 * A node's box in the pixels its window draws. The node's own window, a sheet's or the activity's, is drawn whole as
 * Robolectric's PixelCopy draws a window, and read within the node's bounds.
 */
internal class DrawnBox(interaction: SemanticsNodeInteraction) {
    val node = interaction.fetchSemanticsNode("Nothing drawn to read")
    private val drawn = (node.root as ViewRootForTest).view.rootView.let { window ->
        Bitmap.createBitmap(window.width, window.height, Bitmap.Config.ARGB_8888).also { window.draw(Canvas(it)) }
    }
    val box = node.boundsInWindow
    val xs = box.left.roundToInt() until box.right.roundToInt()
    val ys = box.top.roundToInt() until box.bottom.roundToInt()

    // The box's corner lies outside an arrow's strokes and over a line's first letter, so it shows what they are drawn on.
    private val surface = drawn.getPixel(xs.first, ys.first)

    /** How far a pixel stands from the surface, in its most changed channel. */
    fun far(x: Int, y: Int): Int {
        val seen = drawn.getPixel(x, y)
        return (0..24 step 8).maxOf { shift -> abs((seen shr shift and 0xff) - (surface shr shift and 0xff)) }
    }

    /**
     * Which way the arrow drawn in these columns points. Its tip is its ink in the middle of its height and its arms end
     * in its top rows, so a tip right of the arms' ends points right.
     */
    fun pointing(columns: IntRange): Pointing {
        val furthest = columns.maxOf { x -> ys.maxOf { y -> far(x, y) } }
        require(furthest > 0) { "The arrow at $box draws nothing" }
        val ink = columns.flatMap { x -> ys.filter { y -> far(x, y) * 2 >= furthest }.map { y -> x to y } }
        val top = ink.minOf { it.second }
        val bottom = ink.maxOf { it.second }
        val band = (bottom - top) / 8
        val tip = ink.filter { abs(it.second * 2 - (top + bottom)) <= band * 2 }.map { it.first }
        val ends = ink.filter { it.second <= top + band }.map { it.first }
        require(tip.isNotEmpty() && ends.isNotEmpty() && bottom - top >= 8) { "The arrow at $box draws no chevron" }
        return if (tip.average() > ends.average()) Pointing.Right else Pointing.Left
    }
}

/** The arrow [RowChevron] draws at the end of the row tagged [row]. */
internal fun SemanticsNodeInteractionsProvider.rowArrow(row: String) =
    onNode(hasTestTag("row-chevron") and hasAnyAncestor(hasTestTag(row)), useUnmergedTree = true)

/** Which way the arrow this node draws points, read from the pixels its window draws. */
internal fun SemanticsNodeInteraction.pointing(): Pointing = DrawnBox(this).let { it.pointing(it.xs) }

/**
 * Which way the arrow at this node's end points, for a control that speaks as one node and so gives its arrow none, as a
 * card's thread cue does. The arrow is the ink nearest the node's end, its right in a left-to-right layout and its left
 * in a right-to-left one, up to the first [gap] with no ink.
 */
internal fun SemanticsNodeInteraction.endArrowPointing(gap: Dp = 4.dp): Pointing {
    val drawn = DrawnBox(this)
    val apart = with(drawn.node.layoutInfo.density) { gap.roundToPx() }
    val inward = if (drawn.node.layoutInfo.layoutDirection == LayoutDirection.Ltr) drawn.xs.reversed().toList() else drawn.xs.toList()
    val furthest = drawn.xs.maxOf { x -> drawn.ys.maxOf { y -> drawn.far(x, y) } }
    require(furthest > 0) { "The control at ${drawn.box} draws nothing" }
    // A quarter of the box's strongest ink keeps a muted arrow beside darker words.
    val inked = inward.map { x -> drawn.ys.any { y -> drawn.far(x, y) * 4 >= furthest } }
    val first = inked.indexOf(true)
    var last = first
    for (at in first until inward.size) {
        if (inked[at]) last = at else if (at - last > apart) break
    }
    val columns = listOf(inward[first], inward[last])
    return drawn.pointing(columns.min()..columns.max())
}
