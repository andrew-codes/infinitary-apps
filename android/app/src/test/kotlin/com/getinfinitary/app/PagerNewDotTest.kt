package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.PhoneSwipeToDecide
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.list
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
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
 * The pager's arrows each carry the accent dot while a new card lies their way before the stack's end, as on iPhone, iPad
 * and the desktop (INF-4541); Android drew the arrows alone. Data: three cards made from the Home fixture's chart card, the
 * first and second new and the third already seen, at a Pixel 9 Pro XL's 412 by 915 dp. On the first card only the next
 * arrow has its dot; on the third, reached through the count's menu past the unread second, only the previous arrow has it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w412dp-h915dp-xxhdpi")
class PagerNewDotTest : PhoneScreenFixture() {
    private val cards = JsonArray((1..3).map { at ->
        JsonObject(StandInComputer.home.list[0].jsonObject + mapOf(
            "id" to JsonPrimitive("c-$at"), "title" to JsonPrimitive("Tide table $at"), "lifecycleId" to JsonPrimitive("life-$at"),
            "offerId" to JsonPrimitive("offer-$at"), "currentUpdateId" to JsonPrimitive("update-$at"),
            "currentUpdateSeen" to JsonPrimitive(at == 3),
        ))
    })

    /** Which arrows show their dot, previous then next. */
    private fun dots() = listOf(showing("card-new-dot-previous"), showing("card-new-dot-next"))

    /** The pill as drawn, kept with the check's pictures (docs/testing.md, "Capturing pictures of a change"). */
    private fun pill(name: String) =
        compose.onNode(hasTestTag("card-pager-pill"), useUnmergedTree = true).captureRoboImage(File("build/outputs/roborazzi", "$name.png").path)

    private fun walk(name: String, dark: Boolean, appearance: PhoneAppearance? = null) {
        inReach(StandInComputer(), dark = dark, cards = cards, appearance = appearance)
        until { showing("card-pager-pill") && showing("card-new") }
        compose.waitForIdle()
        pill("pager-new-dot-$name-first")
        picture("pager-new-dot-$name-first-screen")
        val first = dots()
        compose.onNodeWithTag("card-pager-count").performClick()
        compose.onNodeWithTag("card-pager-pick-c-3").performClick()
        until { !showing("card-new-dot-next") }
        compose.waitForIdle()
        pill("pager-new-dot-$name-last")
        // Both pictures are taken before either reading is judged, so a run without the dots still pictures both cards.
        assertEquals("On the first card only the next arrow marks a new card", listOf(false, true), first)
        assertEquals("On the last card only the previous arrow marks a new card", listOf(true, false), dots())
    }

    @Test fun theRowsArrowsMarkWhereTheNewCardsLie() = walk("row-light", dark = false)

    @Test fun theRowsArrowsMarkWhereTheNewCardsLieInDark() = walk("row-dark", dark = true)

    @Test fun theDecksArrowsMarkWhereTheNewCardsLie() {
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(true, saved)
        walk("deck-light", dark = false, appearance = PhoneAppearance(saved))
    }
}
