package com.getinfinitary.app

import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.junit.Assert.fail
import org.junit.Test

/**
 * Whatever height a card's page says it drew, on a phone of any screen density, the height the app lays it out at is one
 * Compose can measure, and a height that fits stands as drawn (INF-21069). The bug: Google Play's crash report "Can't
 * represent a width of 0 and height of" more than that, which ended the app over a card whose page kept growing.
 *
 * Every whole height up to the 100,000 dp `CardBody` hands on, at every whole density from Android's smallest named one,
 * 120 dpi, to its largest, 640 dpi, since a display size setting puts a phone between the named ones.
 */
class PageHeightTest {
    @Test fun everyHeightAPageCanSayIsOneComposeCanMeasure() {
        for (dpi in 120..640) with(Density(dpi / 160f)) {
            for (drawn in 0..100_000) {
                val pixels = pageHeight(drawn, density).roundToPx()
                if (runCatching { Constraints.fixed(WIDEST, pixels) }.isFailure) fail("$drawn dp at $dpi dpi: Compose cannot measure $pixels pixels")
                val expected = minOf(drawn.dp.roundToPx(), TALLEST)
                if (pixels != expected) fail("$drawn dp at $dpi dpi: laid out at $pixels pixels, not $expected")
            }
        }
    }

    private companion object {
        /** The widest window, in pixels, beside which Compose measures a height in 18 bits, one value of them its infinity. */
        const val WIDEST = 8_190
        const val TALLEST = (1 shl 18) - 2
    }
}
