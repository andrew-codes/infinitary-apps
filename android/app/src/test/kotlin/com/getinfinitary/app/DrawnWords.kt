package com.getinfinitary.app

import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/**
 * A text as its window's pixels show it. The text layout Compose's semantics hand a test takes an unset direction from
 * the words themselves, so it reads right where the screen draws them wrong.
 */
internal class DrawnWords(words: SemanticsNodeInteraction) {
    private val drawn = DrawnBox(words)
    private val direction = drawn.node.layoutInfo.layoutDirection
    private val furthest = drawn.xs.maxOf { x -> drawn.ys.maxOf { y -> drawn.far(x, y) } }

    // Taller than a full stop and shorter than a letter.
    private val dot = with(drawn.node.layoutInfo.density) { 4.dp.toPx() }

    /** The rows of pixels each line of English words takes, from the top. In Arabic a letter's dots and hamza stand in rows of their own, so one line is several of these. */
    val lines = runs(drawn.ys) { y -> drawn.xs.any { x -> ink(x, y) } }

    /** The rows of pixels the whole text takes, in any script. */
    val whole get() = lines.first().first..lines.last().last

    fun roomAtLeft(line: IntRange) = letters(line).first().first - drawn.xs.first

    fun roomAtRight(line: IntRange) = drawn.xs.last - letters(line).last().last

    /** The ends of a line whose outermost character stands on a dot, as a full stop and a question mark do. */
    fun dottedEnds(line: IntRange) = listOf("left" to letters(line).first(), "right" to letters(line).last()).filter { (_, letter) ->
        runs(line) { y -> letter.any { x -> ink(x, y) } }.last().count() <= dot
    }.map { it.first }

    /** English words that end in a full stop or a question mark end in it on the right, on a screen laid out in `direction`. */
    fun assertEndsInItsDot(words: String, direction: LayoutDirection) {
        assertEquals("the reading direction around \"$words\"", direction, this.direction)
        assertEquals("the ends of \"$words\" with a dot", listOf("right"), dottedEnds(lines.last()))
    }

    /** Words that take more than one line end, on the last, in a capital I at the left: a bar thinner than any other character. */
    fun assertWrapsToAnIAtTheLeft() = with(drawn.node.layoutInfo.density) {
        // The dots under an Arabic letter take rows of their own.
        val tall = lines.filter { it.count() > 8.dp.toPx() }
        assertTrue("the words take ${tall.size} line", tall.size > 1)
        val width = letters(tall.last()).first().count()
        assertTrue("the last line's leftmost character is $width px wide", width <= 3.dp.toPx())
    }

    /** Every line begins at the side the app's language reads from. */
    fun assertBeginsAtTheAppsSide(words: String) {
        for (line in lines) assertBeside("$words: the side it begins from", if (direction == LayoutDirection.Rtl) roomAtRight(line) else roomAtLeft(line))
    }

    /** `room` holds no more than the letters' own margins, which are under 2 dp at these sizes. */
    fun assertBeside(what: String, room: Int) =
        assertTrue("$what is $room px away", room <= with(drawn.node.layoutInfo.density) { 2.dp.toPx() })

    /** The columns each character takes, from the left. */
    private fun letters(line: IntRange) = runs(drawn.xs) { x -> line.any { y -> ink(x, y) } }

    private fun ink(x: Int, y: Int) = furthest > 0 && drawn.far(x, y) * 2 >= furthest

    private fun runs(within: IntRange, holds: (Int) -> Boolean): List<IntRange> {
        val found = mutableListOf<IntRange>()
        for (at in within) if (holds(at)) {
            if (found.lastOrNull()?.last == at - 1) found[found.lastIndex] = found.last().first..at else found += at..at
        }
        return found
    }
}
