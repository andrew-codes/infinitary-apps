package com.getinfinitary.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneHomeUpdate
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.CancellationException
import java.text.NumberFormat
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The computer's own update, seen and started from the phone, the iPhone's `PhoneHomeUpdateControls` (docs/android.md,
 * "Updating the computer"). The line under the message box shows while the versions differ or an update moves or
 * failed; the computer's page in Settings always shows the row, with Check for updates beside Update where the computer
 * answers it. Update asks first, naming the work that finishes before the restart.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HomeUpdateControls(session: PhoneSession, row: Boolean = false) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val update by session.homeUpdate.collectAsState()
    val line by session.homeUpdateLine.collectAsState()
    val polls by session.homeUpdatePolls.collectAsState()
    val restartingNow by session.homeRestarting.collectAsState()
    val notBack by session.homeNotBack.collectAsState()
    val reach by session.reach.collectAsState()
    val access by session.access.collectAsState()
    val mac by session.mac.collectAsState()
    val checking by session.homeUpdateChecking.collectAsState()
    val checkFailed by session.homeUpdateCheckFailed.collectAsState()
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val restarting = restartingNow || notBack
    val name = mac.name
    LaunchedEffect(session) { session.follow { if (session.homeUpdates) runCatching { session.readHomeUpdate() } } }
    LaunchedEffect(polls) {
        while (polls) {
            delay(PhoneHomeUpdate.POLL_MS)
            runCatching { session.readHomeUpdate() }.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        }
    }

    fun press(ask: suspend () -> Unit, then: () -> Unit = {}) {
        busy = true
        problem = null
        scope.launch {
            try { ask() } catch (error: CancellationException) { throw error } catch (error: Exception) { problem = error.message }
            busy = false
            then()
        }
    }

    // The confirmation names the version it installs and what the restart stops now, so Update checks the computer's
    // release source again first where it answers a check, and reads it again where it does not.
    val arm = {
        press({
            if (session.homeUpdateChecks) session.checkHomeUpdate()
            session.readHomeUpdate()
        }) { if (problem == null && session.homeUpdate.value?.offersUpdate == true) confirming = true }
    }
    // Check for updates sits on the row beside Update while nothing moves; out of reach it waits, unpressable.
    val offersCheck = row && session.homeUpdateChecks && update?.underWay == false

    val buttons: @Composable () -> Unit = {
        val shown = update
        if (!restarting && shown != null && (shown.offersUpdate || shown.offersLater || offersCheck)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                if (offersCheck) {
                    PhoneButton(
                        if (checking) PhoneMessages.`phoneHomeUpdateChecking`() else PhoneMessages.`phoneHomeUpdateCheck`(),
                        enabled = !busy && !checking && reach == PhoneReach.InReach, tag = "home-update-check",
                    ) { scope.launch { session.checkHomeUpdate() } }
                }
                if (shown.offersUpdate) {
                    PhoneButton(
                        if (shown.step == "failed") PhoneMessages.`viewHomeUpdateTryAgain`() else PhoneMessages.`viewHomeUpdateButton`(`name` = name),
                        primary = row, enabled = !busy && !checking, tag = "home-update", onClick = arm,
                    )
                }
                if (shown.offersLater) {
                    PhoneButton(PhoneMessages.`viewHomeUpdateLater`(), enabled = !busy, tag = "home-update-later") {
                        press({ session.laterHomeUpdate() })
                    }
                }
            }
        }
        problem?.let { Text(it, style = PhoneFonts.caption, color = palette.warning, modifier = Modifier.testTag("home-update-problem")) }
    }

    if (row) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Text(PhoneMessages.`viewHomeUpdateRow`(`name` = name), style = PhoneFonts.headline, color = palette.text, modifier = Modifier.semantics { heading() })
            Text(
                (if (restarting) line else null)
                    ?: update?.status(name, session.homeUpdateChecks, System.currentTimeMillis().toDouble(), checkFailed) ?: "", style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.testTag("home-update-status"),
            )
            val saving = update
            if (!restarting && saving != null && saving.step == "saving" && saving.waitingFor.isNotEmpty()) {
                HomeUpdateNames(PhoneMessages.`settingsHomeUpdateStopsTasksLabel`(), saving.waitingFor, emptyList())
            }
            buttons()
        }
    } else if (line != null && (restarting || access != "full" || update?.underWay == true || update?.step == "failed")) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Text(
                line!!, style = PhoneFonts.caption, color = palette.secondary, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().testTag("home-update-line"),
            )
            buttons()
        }
    }

    if (confirming) {
        val confirm = (update ?: return).confirm(name)
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { confirming = false },
            containerColor = palette.panel,
            title = {
                Text(confirm.title, style = PhoneFonts.headline, color = palette.text, modifier = Modifier.testTag("home-update-confirm-title"))
            },
            text = { HomeUpdateConfirmBody(confirm) },
            dismissButton = { PhoneButton(PhoneMessages.`viewHomeUpdateNotNow`(), tag = "home-update-not-now") { confirming = false } },
            confirmButton = {
                PhoneButton(PhoneMessages.`viewHomeUpdateButton`(`name` = name), primary = true, tag = "home-update-confirm") {
                    confirming = false
                    press({ session.installHomeUpdate() })
                }
            },
        )
    }
}

/** The most the names take before they scroll inside their box. */
private val STOPS_LIST_HEIGHT = 200.dp

/**
 * The confirmation Update asks (the captain: "this gigantic text blob is bad UX that needs improvement"): open lines that
 * say only how many tasks finish first, how many background jobs stop, the computers that follow and that nothing undoes
 * it from afar; the names wait closed under What stops, in a box of capped height, so the two buttons always sit right
 * under the question.
 */
@Composable
private fun HomeUpdateConfirmBody(confirm: PhoneHomeUpdate.Confirm) {
    val palette = LocalPalette.current
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            confirm.lines.forEach { line ->
                Row(Modifier.semantics(mergeDescendants = true) {}.testTag("home-update-stops-line"), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    Text("•", style = PhoneFonts.callout, color = palette.secondary)
                    Text(line, style = PhoneFonts.callout, color = palette.secondary)
                }
            }
        }
        if (confirm.listed > 0) HomeUpdateNames(PhoneMessages.`settingsHomeUpdateStopsList`(), confirm.tasks, confirm.jobsBy)
    }
}

/**
 * Task names and whose background jobs stop, closed under a toggle that counts them (the captain: "this gigantic text
 * blob is bad UX that needs improvement"): open, one row per name in a box of capped height, so what follows stays in
 * reach. The confirmation lists what stops under What stops, and the computer's row what a save waits on.
 */
@Composable
private fun HomeUpdateNames(label: String, tasks: List<String>, jobsBy: List<PhoneHomeUpdate.JobsBy>) {
    val palette = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp)
                .clickable(role = Role.Button) { open = !open }
                .testTag("home-update-stops-toggle"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            val count = NumberFormat.getIntegerInstance(PhoneFormats.locale).format(tasks.size + jobsBy.size)
            Text("$label ($count)", style = PhoneFonts.callout, color = palette.text, modifier = Modifier.weight(1f))
            Icon(if (open) PhoneIcons.chevronUp else PhoneIcons.chevronDown, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
        }
        if (open) {
            Column(
                Modifier.fillMaxWidth().heightIn(max = STOPS_LIST_HEIGHT).verticalScroll(rememberScrollState()).testTag("home-update-stops-list"),
                verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
            ) {
                if (tasks.isNotEmpty()) {
                    StopsSection(PhoneMessages.`settingsHomeUpdateStopsTasksLabel`()) {
                        tasks.forEach { Text(it, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.secondary) }
                    }
                }
                if (jobsBy.isNotEmpty()) {
                    StopsSection(PhoneMessages.`settingsHomeUpdateStopsJobsLabel`()) {
                        jobsBy.forEach { owner ->
                            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
                                Text(owner.task, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.secondary, modifier = Modifier.weight(1f))
                                Text(PhoneMessages.`settingsHomeUpdateStopsJobCount`(`count` = owner.jobs), style = PhoneFonts.micro, color = palette.warning)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StopsSection(title: String, rows: @Composable () -> Unit) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2 / 2)) {
        Text(title.uppercase(PhoneFormats.locale), style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.semantics { heading() })
        rows()
    }
}
