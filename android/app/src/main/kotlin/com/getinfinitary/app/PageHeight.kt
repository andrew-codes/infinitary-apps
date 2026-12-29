package com.getinfinitary.app

import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The tallest place Compose can measure in a window under 8,191 pixels wide; it packs both sides into one number. */
private val TALLEST_PIXELS = Constraints.fitPrioritizingWidth(0, 0, 0, Constraints.Infinity - 1).maxHeight

/**
 * The height to lay a page out at that says it drew `drawn` dp. A page can say any height, as one with a part as tall as
 * its own window beside other words grows for as long as it is shown, and Compose ends the app over a height it cannot
 * measure (Google Play's crash report, INF-21069). Pixels set the limit, so it is worked out at the layout for the density
 * there: a height kept from an earlier draw can outlive the density it was drawn at.
 */
internal fun pageHeight(drawn: Int, density: Float): Dp = minOf(drawn.dp, (TALLEST_PIXELS / density).dp)
