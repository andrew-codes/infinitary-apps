package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.list
import kotlin.math.abs
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The person's report: "spacing next to the new badge in the bottom left pill is not right". The badge nearly touched the
 * pill's end while more than twice as much space stood between it and the next arrow, because the space was counted from
 * the arrow's unseen touch area. Read from the drawn pill, the badge has the same space before it, after it, above it and
 * under it, give or take 2 dp. Data: the Home fixture's chart card, put up as many times as the count needs, at a Pixel 9
 * Pro XL's 412 by 915 dp.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w412dp-h915dp-xxhdpi")
class NewBadgeSpaceTest : PhoneScreenFixture() {
    private fun cards(count: Int) = JsonArray((1..count).map { at ->
        JsonObject(StandInComputer.home.list[0].jsonObject + mapOf(
            "id" to JsonPrimitive("c-$at"), "title" to JsonPrimitive("Tide table $at"), "lifecycleId" to JsonPrimitive("life-$at"),
            "offerId" to JsonPrimitive("offer-$at"), "currentUpdateId" to JsonPrimitive("update-$at"),
        ))
    })

    /** The empty space on each side of the badge in dp, as drawn: before it to the arrow, after it to the pill's end. */
    private class Space(val before: Float, val after: Float, val above: Float, val under: Float) {
        override fun toString() = "before $before, after $after, above $above, under $under"
    }

    private fun space(): Space {
        val pill: PixelMap = compose.onNode(hasTestTag("card-pager-pill"), useUnmergedTree = true).captureToImage().toPixelMap()
        val dp = compose.density.density
        val middle = pill.height / 2
        // The pill's own fill, between its rounded end and the badge's words, where nothing is drawn.
        val rim = (3 * dp).toInt()
        val fill = pill[pill.width - rim, middle]
        fun drawn(x: Int, y: Int) = pill[x, y].let { maxOf(abs(it.red - fill.red), abs(it.green - fill.green), abs(it.blue - fill.blue)) > 0.03f }
        // Level with the arrow's glyph and the badge's words, under the new-card dot that stands above the arrow's tip.
        val band = (middle - (4 * dp).toInt())..(middle + (4 * dp).toInt())
        fun column(x: Int) = band.any { drawn(x, it) }
        val right = (pill.width - rim downTo 0).first(::column)
        val left = (right downTo 0).first { !column(it) } + 1
        val arrow = (left - 1 downTo 0).first(::column)
        // A column inside the badge's own padding, clear of its words and of its rounded corner.
        val clear = left + (7 * dp).toInt()
        val top = (middle downTo 0).first { !drawn(clear, it) } + 1
        val foot = (middle until pill.height).first { !drawn(clear, it) } - 1
        return Space((left - arrow - 1) / dp, (pill.width - 1 - right) / dp, top / dp, (pill.height - 1 - foot) / dp)
    }

    private fun evenAt(count: Int) {
        inReach(StandInComputer(), cards = cards(count + 1))
        until { showing("card-pager-pill") && showing("card-new") }
        compose.waitForIdle()
        val space = space()
        for (side in listOf(space.before, space.after, space.under)) assertEquals("The badge's space is uneven: $space", space.above, side, 2f)
    }

    @Test fun aOneDigitCountHasEvenSpace() = evenAt(2)

    @Test fun aTwoDigitCountHasEvenSpace() = evenAt(12)
}
