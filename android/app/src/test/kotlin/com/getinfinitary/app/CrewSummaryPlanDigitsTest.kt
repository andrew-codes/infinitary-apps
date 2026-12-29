package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.onNodeWithText
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * INF-17456: in Arabic a crewmate's summary read "8 من 23", its done and total counts in Latin digits, beside a skipped
 * count and folded ends in Arabic ones. All of a plan's counts are in the digits the phone's own region writes: Egypt's
 * Arabic ones and the Emirates' Latin ones. The plan is the desktop's own recorded one, which skips an item and folds
 * both its ends; the summary draws it from the board row, since its computer has not answered.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class CrewSummaryPlanDigitsTest : PhoneScreenFixture() {
    @Test @Config(qualifiers = "ar-rEG") fun egyptsPlanCountsAreAllInArabicDigits() =
        reads("٨ من ٢٣", "· تم تخطي ١", "تم: ٧", "٧ أخرى")

    @Test @Config(qualifiers = "ar-rAE") fun theEmiratesPlanCountsAreAllInLatinDigits() =
        reads("8 من 23", "· تم تخطي 1", "تم: 7", "7 أخرى")

    private fun reads(vararg counts: String) {
        val task = PhoneTask.read(StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list
            .single { it["name"].text == "a long plan, folded and clipped" }["row"]!!)
        val session = PhoneSession(mac, { StandInComputer() }, scope, "1.0.0")
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, task, listOf(task), show = {}, open = {}) } }
        // The dots clear their labels' semantics, so only the unmerged tree holds the folded ends.
        for (count in counts) compose.onNodeWithText(count, useUnmergedTree = true).assertExists()
    }
}
