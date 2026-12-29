package com.getinfinitary.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.key
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneStandby
import com.getinfinitary.kit.capability
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.flow.first

/**
 * Your computer: the computer shown, its reach and the address reached, and Leave, or Forget while it is out of reach;
 * the other kept computers, and Add another computer.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ComputerSheet(home: PhoneHome, session: PhoneSession, frosted: Boolean, onClose: () -> Unit) {
    PhoneSheet(frosted, onClose, onEnter = if (session.isSample) home::leaveSample else null) {
        // The computer's page runs past a short phone's screen, so the sheet scrolls.
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space4)
                .padding(bottom = PhoneTheme.space5),
        ) {
            Text(PhoneMessages.`phoneComputerTitle`(), style = PhoneFonts.headline, color = LocalPalette.current.text)
            Spacer(Modifier.height(PhoneTheme.space3))
            ComputerPanel(home, session, onClose)
        }
    }
}

/**
 * The sample is not kept, so its page lists only itself, with Leave the sample as its one control. The control takes
 * focus as the page opens, so from a keyboard Enter or Space leaves at once.
 */
@Composable
private fun SamplePanel(home: PhoneHome, session: PhoneSession) {
    val palette = LocalPalette.current
    val leave = remember { FocusRequester() }
    // Asked once the sheet's window is focused, since a focus asked before then is lost.
    val window = LocalWindowInfo.current
    LaunchedEffect(window.isWindowFocused) { if (window.isWindowFocused) runCatching { leave.requestFocus() } }
    Row(
        Modifier.fillMaxWidth().background(palette.raised, RoundedCornerShape(PhoneTheme.cardRadius)).border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius))
            .padding(PhoneTheme.space3).testTag("computer-row"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(PhoneIcons.computer, contentDescription = null, tint = palette.text, modifier = Modifier.size(22.dp))
        Spacer(Modifier.size(PhoneTheme.space3))
        Column(Modifier.weight(1f)) {
            Text(PhoneMessages.`phoneSampleComputer`(), style = PhoneFonts.headline, color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("home-name"))
            Text(PhoneMessages.`phoneSampleReach`(), style = PhoneFonts.micro, color = palette.secondary)
        }
        Box(Modifier.focusRequester(leave)) {
            PhoneButton(PhoneMessages.`phoneSampleLeave`(), tag = "computer-leave-sample", onClick = home::leaveSample)
        }
    }
    // The sample's page says what this phone may do too; it offers no update and no Tailscale (INF-14041).
    ThisPhoneLines(session)
}

/** What this phone may do on the computer and that the conversation stays there, under the computers on their page. */
@Composable
private fun ThisPhoneLines(session: PhoneSession) {
    val palette = LocalPalette.current
    val changesOff by session.changesOff.collectAsState()
    Spacer(Modifier.height(PhoneTheme.space2))
    Text(session.capability(changesOff), style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("this-phone-capability"))
    Text(PhoneMessages.`phoneSettingsConversationStays`(`computer` = session.mac.collectAsState().value.name), style = PhoneFonts.callout, color = palette.secondary)
}

/**
 * Your computer's one list, which Settings shows too: the computer shown with its reach and address and Leave, or Forget
 * while it is out of reach, behind one question; the other kept computers, each with whether it answered the phone's
 * last look; and Add another computer last. Under it, what this phone may do there, the computer's own update and
 * Tailscale in this app. A press on another computer shows it: the phone never switches by itself.
 * A choice there closes the sheet before it acts (`onClose`), so the computer shown next opens with no sheet over it.
 */
@Composable
internal fun ComputerPanel(home: PhoneHome, session: PhoneSession, onClose: () -> Unit) {
    if (session.isSample) { SamplePanel(home, session); return }
    val palette = LocalPalette.current
    val mac by session.mac.collectAsState()
    val reach by session.reach.collectAsState()
    val overTailscale by session.overTailscale.collectAsState()
    val reached by session.reachedAddress.collectAsState()
    val kept by home.kept.collectAsState()
    val answering by home.answering.collectAsState()
    val lost by session.homeLost.collectAsState()
    var asking by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<String?>(null) }
    val inReach = reach == PhoneReach.InReach
    LaunchedEffect(Unit) { home.lookAtOthers() }
    // With other computers kept the page opens with the first of them focused, so a keyboard's arrows and Enter reach the
    // list at once; asked once the sheet's window is focused, since a focus asked before then is lost.
    val first = remember { FocusRequester() }
    val window = LocalWindowInfo.current
    val others = kept.others.filter { it.pin != mac.pin }
    LaunchedEffect(window.isWindowFocused, others.isNotEmpty()) {
        if (window.isWindowFocused && others.isNotEmpty()) runCatching { first.requestFocus() }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Row(
                Modifier.fillMaxWidth().background(palette.raised, RoundedCornerShape(PhoneTheme.cardRadius)).border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius))
                    .padding(PhoneTheme.space3).testTag("computer-row"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(PhoneIcons.computer, contentDescription = null, tint = palette.text, modifier = Modifier.size(22.dp))
                Spacer(Modifier.size(PhoneTheme.space3))
                Column(Modifier.weight(1f)) {
                    Text(mac.name, style = PhoneFonts.headline.ownDirectionFromLeading(), color = palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag("home-name"))
                    Text(PhoneMessages.`phoneComputerCurrentConnection`(), style = PhoneFonts.caption, color = palette.secondary)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(7.dp).background(if (inReach) palette.ok else palette.warning, CircleShape))
                        Spacer(Modifier.size(6.dp))
                        Text(
                            reachWords(reach, overTailscale),
                            style = PhoneFonts.micro, color = palette.text,
                        )
                        Spacer(Modifier.size(PhoneTheme.space2))
                        reached?.let {
                            Text(it, style = PhoneFonts.micro, color = palette.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.testTag("reached-address"))
                        }
                    }
                }
                PhoneButton(
                    if (inReach) PhoneMessages.`phoneComputerLeaveShort`() else PhoneMessages.`phoneComputerForgetShort`(),
                    tag = "computer-leave",
                ) { asking = true }
            }
            refused?.let { Text(it, style = PhoneFonts.callout, color = palette.warning) }
            if (!inReach) ReachAnother(session, mac.name)
            others.forEachIndexed { index, other ->
                val words = when (answering[other.pin]) {
                    true -> PhoneMessages.`phoneComputerAnswers`()
                    false -> PhoneMessages.`phoneComputerNotAnswering`()
                    null -> PhoneMessages.`phoneComputerLooking`()
                }
                KeptRow(
                    PhoneIcons.computer, other.name, words, "kept-computer", answers = answering[other.pin] == true,
                    hint = PhoneMessages.`phoneComputerShowHint`(),
                    // A key opening the page, such as Ctrl+I, leaves the phone in touch mode, where a clickable row cannot
                    // take focus, so the first row may take it anyway and Enter shows its computer.
                    modifier = if (index == 0) Modifier.focusRequester(first).focusProperties { canFocus = true } else Modifier,
                ) { onClose(); home.show(other.pin) }
            }
            KeptRow(PhoneIcons.plus, PhoneMessages.`phoneComputerAddTitle`(), PhoneMessages.`phoneComputerAddLine`(), "add-computer") {
                onClose(); home.addAnother()
            }
            // While the home is out of reach, a computer that keeps a copy can take over, right under the list as on the
            // iPhone, ahead of the lines below that only inform. It stays through a reopen's Reaching, as the screen
            // lock's question makes, so a takeover under way keeps its row.
            val standbys = PhoneStandby.of(mac)
            if (lost && standbys.isNotEmpty()) {
                Spacer(Modifier.height(PhoneTheme.space3))
                TakeOverSection(home, mac.name, standbys)
            }
            // INF-14041: what this phone may do on the computer, then Infinitary on the computer and its update where it
            // answers them, then Tailscale in this app, which exists only to reach the computer.
            ThisPhoneLines(session)
            if (session.homeUpdates) {
                Spacer(Modifier.height(PhoneTheme.space2))
                HomeUpdateControls(session, row = true)
            }
            TailscaleSection(home)
    }
    if (asking) {
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { asking = false },
            containerColor = palette.panel,
            title = {
                Text(
                    if (inReach) PhoneMessages.`phoneComputerLeaveAsk`(`computer` = mac.name) else PhoneMessages.`phoneComputerForgetAsk`(`computer` = mac.name),
                    style = PhoneFonts.headline, color = palette.text,
                )
            },
            text = {
                Text(
                    if (inReach) PhoneMessages.`phoneComputerLeaveWarning`(`computer` = mac.name) else PhoneMessages.`phoneComputerForgetWarning`(`computer` = mac.name),
                    style = PhoneFonts.callout, color = palette.secondary,
                )
            },
            dismissButton = { PhoneButton(PhoneMessages.`phoneComputerKeep`()) { asking = false } },
            confirmButton = {
                PhoneButton(
                    if (inReach) PhoneMessages.`phoneComputerLeaveConfirm`(`computer` = mac.name) else PhoneMessages.`phoneComputerForgetConfirm`(`computer` = mac.name),
                    danger = true, tag = "computer-leave-confirm",
                ) {
                    asking = false
                    // The panel belongs to one computer's workspace, kept by its pin, so a switch closes this question.
                    if (inReach) home.leave(session) { refused = it } else home.forget(mac.pin)
                }
            },
        )
    }
}

/**
 * A row of Your computer's list under the computer shown: another kept computer, with a dot while it answers, or Add
 * another computer. Enter or Space presses it, and the arrows move among the rows.
 */
@Composable
private fun KeptRow(
    icon: ImageVector, title: String, line: String, tag: String, answers: Boolean = false, hint: String? = null,
    modifier: Modifier = Modifier, onPress: () -> Unit,
) {
    val palette = LocalPalette.current
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(PhoneTheme.cardRadius))
            .background(palette.raised).border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.cardRadius))
            .clickable(role = Role.Button, onClickLabel = hint, onClick = onPress)
            .padding(PhoneTheme.space3).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = palette.accent, modifier = Modifier.size(22.dp))
        }
        Spacer(Modifier.size(PhoneTheme.space3))
        Column(Modifier.weight(1f)) {
            Text(title, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (answers) {
                    Box(Modifier.size(7.dp).background(palette.ok, CircleShape))
                    Spacer(Modifier.size(6.dp))
                }
                Text(line, style = PhoneFonts.caption, color = palette.secondary)
            }
        }
        RowChevron(20.dp)
    }
}
