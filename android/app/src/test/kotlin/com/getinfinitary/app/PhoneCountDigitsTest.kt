package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSwipeToDecide
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.StandInComputer.Companion.json
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17522: in Arabic these counts were in Latin digits whatever the region, beside counts and dates in Arabic ones.
 * Each is in the digits the phone's own region writes, as on the desktop: Egypt's Arabic ones and the Emirates' Latin ones.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneCountDigitsTest : PhoneScreenFixture() {
    @Test @Config(qualifiers = "+ar-rEG") fun egyptsPartsAreInArabicDigits() = parts("eg", "١ منتهٍ، ٢ قيد التشغيل، ٣ بالانتظار")
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesPartsAreInLatinDigits() = parts("ae", "1 منتهٍ، 2 قيد التشغيل، 3 بالانتظار")

    /** A recorded program with one part done, two running and three waiting. */
    private fun parts(look: String, counts: String) {
        val rows = StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list
        fun row(name: String) = rows.single { it["name"].text == name }["row"]!!.jsonObject
        val program = PhoneTask.read(row("a program waiting on its parts"))
        val parts = listOf("done", "active", "active", "open", "open", "open").mapIndexed { index, status ->
            PhoneTask.read(JsonObject(row("working before its record answers") +
                json(mapOf("id" to "t-190$index", "key" to "INF-190$index", "parentId" to program.id, "status" to status)).jsonObject))
        }
        val session = PhoneSession(mac, { StandInComputer() }, scope, "1.0.0")
        compose.setContent { PhoneLook(dark = false) {
            Box(Modifier.background(LocalPalette.current.panel)) { CrewSummary(session, program, listOf(program) + parts, show = {}, open = {}) }
        } }
        picture("digits-parts-$look")
        compose.onNodeWithTag("crew-program-counts").assertTextEquals(counts)
    }

    @Test @Config(qualifiers = "+ar-rEG") fun egyptsTasksCountsAreInArabicDigits() = tasks("eg", group = "٤", tag = "٣")
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesTasksCountsAreInLatinDigits() = tasks("ae", group = "4", tag = "3")

    /** The recorded board's Backlog holds four tasks, and three of its tasks carry the feature tag. */
    private fun tasks(look: String, group: String, tag: String) {
        val board = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list.single { it["name"].text == "the tag row" }["board"]!!
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("group-backlog"))
        picture("digits-tasks-$look")
        val header = compose.onNodeWithTag("group-backlog").fetchSemanticsNode().config
        assertEquals("shown", group, header[SemanticsProperties.Text].last().text)
        assertEquals("spoken", group, header[SemanticsProperties.ContentDescription].single().substringAfterLast(", "))
        compose.onNodeWithTag("tasks-search-open").performClick()
        compose.waitForIdle()
        picture("digits-tags-$look")
        compose.onNode(hasText(tag) and hasAnyAncestor(hasTestTag("tag-chip-tag-feature")), useUnmergedTree = true).assertExists()
    }

    @Test @Config(qualifiers = "+ar-rEG") fun egyptsFilterCountsAreInArabicDigits() = filter("eg", "١ بانتظارك · ٣ قيد العمل · ٣ خامل")
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesFilterCountsAreInLatinDigits() = filter("ae", "1 بانتظارك · 3 قيد العمل · 3 خامل")

    private fun filter(look: String, counts: String) {
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to StandInComputer.recorded("PhoneProjectFocus.generated.json")["board"]!!)))
        compose.onNodeWithTag("project-filter").performClick()
        compose.waitForIdle()
        picture("digits-filter-$look")
        compose.onNode(hasText(counts) and hasAnyAncestor(hasTestTag("filter-p-inf")), useUnmergedTree = true).assertExists()
    }

    @Test @Config(qualifiers = "+ar-rEG") fun egyptsCardPlaceIsInArabicDigits() = pager("eg", "١ من ٢", deck = false)
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesCardPlaceIsInLatinDigits() = pager("ae", "1 من 2", deck = false)
    @Test @Config(qualifiers = "+ar-rEG") fun egyptsDeckPlaceIsInArabicDigits() = pager("eg", "١ من ٢", deck = true)
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesDeckPlaceIsInLatinDigits() = pager("ae", "1 من 2", deck = true)

    private fun pager(look: String, place: String, deck: Boolean) {
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(deck, saved)
        inReach(StandInComputer(), cards = JsonArray(StandInComputer.home.list.take(2)), appearance = PhoneAppearance(saved))
        compose.onNodeWithTag(if (deck) "card-deck" else "card-row").assertExists()
        picture("digits-${if (deck) "deck" else "row"}-$look")
        compose.onNodeWithTag("card-pager-count").assertTextEquals(place)
    }

    @Test @Config(qualifiers = "+ar-rEG") fun egyptsPicturesBudgetIsInArabicDigits() =
        assertEquals("تحمل الرسالة حتى ١٢ ميغابايت من الصور معًا.", picturesBudgetWords(sets = true, failed = ""))
    @Test @Config(qualifiers = "+ar-rAE") fun theEmiratesPicturesBudgetIsInLatinDigits() =
        assertEquals("تحمل الرسالة حتى 12 ميغابايت من الصور معًا.", picturesBudgetWords(sets = true, failed = ""))
}
