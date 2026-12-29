package com.getinfinitary.app

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneAutomationPage
import com.getinfinitary.kit.PhoneChoice
import com.getinfinitary.kit.PhoneDotTone
import com.getinfinitary.kit.PhoneFact
import com.getinfinitary.kit.PhoneIntelligencePage
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneProjectsPage
import com.getinfinitary.kit.PhoneRuleAction
import com.getinfinitary.kit.PhoneRulePage
import com.getinfinitary.kit.PhoneRunbooksPage
import com.getinfinitary.kit.PhoneSettings
import com.getinfinitary.kit.PhoneUsagePage
import com.getinfinitary.kit.PhoneWords
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/*
 * The computer's own Settings pages on the phone (docs/android.md, "Settings pages in the computer's words"), the
 * iPhone's `PhoneIntelligenceView`, `PhoneAutomationView`, `PhoneRuleView`, `PhoneRuleReviewView`, `PhoneUsageView`,
 * `PhoneProjectsView`, `PhoneProjectView` and `PhoneRunbooksView`. Every word on them is the script's
 * (`SettingsScript`); these only draw it. A change goes through `PhoneSettings` only while the computer lets this phone
 * change things, `changes` here, so a phone that may only read sees its buttons and switches off.
 *
 * From a hardware keyboard each row, button and switch is a stop the arrows and Tab move through and Enter or Space
 * presses; a set of choices is one stop whose left and right arrows step its choice, as the theme tiles are.
 */

/**
 * Settings → Intelligence: every account, grouped by the computer it is on. With more than one computer, a pick above
 * shows one computer's accounts at a time, as the computer's tabs do, the first mate's computer first, with the warn dot
 * on a computer whose accounts wait for a sign-in or that is out of reach. It only shows.
 */
@Composable
internal fun IntelligencePage(page: PhoneIntelligencePage) {
    val palette = LocalPalette.current
    // The computer shown while the page offers a pick: the first mate's computer until one is chosen.
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val picking = page.computers != null
    val shown = if (picking) listOfNotNull(page.groups.firstOrNull { it.id == chosen } ?: page.groups.firstOrNull()) else page.groups
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(page.summary, style = PhoneFonts.callout, color = palette.secondary,
                modifier = Modifier.weight(1f).testTag("intelligence-summary"))
            page.asOf?.let { Text(it, style = PhoneFonts.mono, color = palette.muted, modifier = Modifier.testTag("intelligence-as-of")) }
        }
        page.computers?.let { name ->
            Box(Modifier.semantics { contentDescription = name }) {
                Pills(
                    page.groups.map { PhoneChoice(it.id, it.label ?: it.id) },
                    shown.firstOrNull()?.id.orEmpty(),
                    tag = "intelligence-computers",
                    marked = page.groups.mapNotNull { group -> group.marked?.let { group.id to it } }.toMap(),
                ) { chosen = it }
            }
        }
        for (group in shown) {
            Column(Modifier.testTag("intelligence-group-${group.id}"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                // The pick names the computer shown, so its group says only why it is away.
                if (picking) group.note?.let { Text(it, style = PhoneFonts.micro, color = palette.warning, modifier = Modifier.testTag("intelligence-away-${group.id}")) }
                else group.label?.let { label ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { SectionLabel(label) }
                        group.note?.let { Text(it, style = PhoneFonts.micro, color = palette.warning, modifier = Modifier.testTag("intelligence-away-${group.id}")) }
                    }
                }
                group.line?.let { Text(it, style = PhoneFonts.caption, color = palette.secondary) }
                val empty = group.empty
                if (empty != null) NoteLine(empty, palette.muted)
                else Rows(group.rows) { row ->
                    // A row is a stop of its own so the arrows read each account in turn; it presses nothing.
                    AccountRow(row, Modifier.focusable().testTag("intelligence-account-${row.id}"))
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            for (mark in page.marks) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                    AccountMark(mark.mark)
                    Text(mark.words, style = PhoneFonts.caption, color = palette.secondary)
                }
            }
            NoteLine(page.foot, tag = "intelligence-foot")
        }
    }
}

/** A mark beside an account's name: the crew's preferred account in the accent, the first mate's as a small tag. */
@Composable
private fun AccountMark(mark: String) {
    val palette = LocalPalette.current
    if (mark.length == 1) Text(mark, style = PhoneFonts.callout, color = palette.accent)
    else Text(
        mark, style = PhoneFonts.micro, color = palette.secondary,
        modifier = Modifier.border(1.dp, palette.line, CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

@Composable
private fun AccountRow(row: PhoneIntelligencePage.Row, modifier: Modifier) {
    val palette = LocalPalette.current
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(horizontal = PhoneTheme.space4)) {
        row.group?.let { seat ->
            OneActiveRail(seat, Modifier.testTag("intelligence-stop-${row.id}"))
            Spacer(Modifier.width(PhoneTheme.space3))
        }
        Column(Modifier.weight(1f).padding(vertical = PhoneTheme.space3), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                Dot(row.dot)
                // A row after the first of a one-at-a-time group names its provider dimmed.
                Text(row.provider, style = PhoneFonts.body, color = if (row.group != null && row.group?.place != "first") palette.muted else palette.text)
                for (mark in row.marks) AccountMark(mark)
                Spacer(Modifier.weight(1f))
                row.verdict?.let { verdict ->
                    Text(verdict.text, style = PhoneFonts.mono, color = verdictColor(verdict.tone), textAlign = TextAlign.End,
                        modifier = Modifier.testTag("intelligence-verdict-${row.id}"))
                }
            }
            row.group?.caption?.let { Text(it, style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.testTag("intelligence-caption-${row.id}")) }
            Column(Modifier.alpha(if (row.group?.dimmed == true) 0.62f else 1f), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text(if (row.sub.isEmpty()) PhoneWords.apart(row.name) else PhoneWords.led(row.name, row.sub, " · "), style = PhoneFonts.mono,
                    color = palette.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                for (meter in row.meters) AllowanceMeter(meter)
            }
            row.state?.let { state ->
                Text(state.text, style = PhoneFonts.callout, color = if (state.danger) palette.danger else palette.secondary,
                    modifier = Modifier.testTag("intelligence-state-${row.id}"))
            }
            row.signIn?.let { Text(it, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.testTag("intelligence-sign-in-${row.id}")) }
        }
    }
}

@Composable
private fun verdictColor(tone: String): Color {
    val palette = LocalPalette.current
    return when (tone) {
        "ok" -> palette.ok
        "warn" -> palette.warning
        "danger" -> palette.danger
        else -> palette.secondary
    }
}

/**
 * An account's stop on its provider's rail, as the computer draws it (design skill `OneAtATime.prompt.md`): lit in the
 * accent for the account in use, hollow for another, the rail running on to the next row's stop. It only shows.
 */
@Composable
private fun OneActiveRail(seat: PhoneIntelligencePage.Seat, modifier: Modifier) {
    val palette = LocalPalette.current
    Column(modifier.width(20.dp).fillMaxHeight().semantics { contentDescription = seat.stop }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.width(2.dp).height(PhoneTheme.space3 + 4.dp).background(if (seat.place == "first") Color.Transparent else palette.lineStrong))
        Box(
            Modifier.size(20.dp).background(if (seat.inUse) palette.accentDim else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(14.dp).background(if (seat.inUse) palette.accent else palette.panel, CircleShape)
                .border(2.dp, if (seat.inUse) palette.accent else palette.muted, CircleShape))
        }
        Box(Modifier.width(2.dp).weight(1f).background(if (seat.place == "last") Color.Transparent else palette.lineStrong))
    }
}

/**
 * One allowance window, as the computer's micro meter: its name, how much is left as a bar and a number, where the reset
 * clock stands as a tick on the bar, and when it resets, in the computer's own tones.
 */
@Composable
private fun AllowanceMeter(meter: PhoneIntelligencePage.Meter) {
    val palette = LocalPalette.current
    val bar = when (meter.bar) {
        "warn" -> palette.warning
        "accent" -> palette.accent
        "ok" -> palette.ok
        "danger" -> palette.danger
        else -> palette.idle
    }
    val figure = when (meter.figure) {
        "fg-1" -> palette.text
        "warn" -> palette.warning
        "danger" -> palette.danger
        else -> palette.muted
    }
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // The label's and figure's columns grow with the text size, so 200% text still reads whole and the bars line up.
    val scale = LocalDensity.current.fontScale
    val label = 64.dp * scale
    Column(
        Modifier.semantics(mergeDescendants = true) { contentDescription = listOfNotNull(meter.label, meter.text, meter.reset).joinToString(", ") }
            .testTag("intelligence-meter-${meter.id}"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            Text(meter.label, style = PhoneFonts.micro, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.width(label))
            Canvas(Modifier.weight(1f).height(8.dp)) {
                val track = 4.dp.toPx()
                val top = (size.height - track) / 2
                val radius = CornerRadius(track / 2)
                fun x(at: Float) = if (rtl) size.width - at else at
                drawRoundRect(palette.line, Offset(0f, top), Size(size.width, track), radius)
                val fill = size.width * (meter.fill / 100).toFloat().coerceIn(0f, 1f)
                drawRoundRect(bar, Offset(if (rtl) size.width - fill else 0f, top), Size(fill, track), radius)
                meter.clock?.let { clock ->
                    val tick = 1.5.dp.toPx()
                    val at = minOf(size.width - tick, size.width * (clock / 100).toFloat())
                    drawRect(palette.text, Offset(if (rtl) x(at) - tick else at, 0f), Size(tick, size.height))
                }
            }
            Text(meter.text, style = PhoneFonts.mono, color = figure, textAlign = TextAlign.End, maxLines = 1, modifier = Modifier.width(40.dp * scale))
        }
        meter.reset?.let { Text(it, style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.padding(start = label + PhoneTheme.space2)) }
    }
}

/** Settings → Automation: each rule with its state, schedule and next run, and the computer's Pause, Resume and Pause all. */
@Composable
internal fun AutomationPage(page: PhoneAutomationPage, settings: PhoneSettings, changes: Boolean, open: (String) -> Unit, review: (String) -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val changing by settings.changing.collectAsState()
    val problem by settings.problem.collectAsState()
    var confirming by remember { mutableStateOf(false) }
    val canPauseAll = page.pauseAll.enabled && changes && PhoneSettings.PAUSE_ALL !in changing
    fun act(id: String, action: PhoneRuleAction) {
        if (!changes || id in changing) return
        val commit = action.commit
        when {
            action.id == "review" -> review(id)
            action.id == "apply" && commit != null -> scope.launch { settings.applyRule(id, commit) }
            else -> scope.launch { settings.setRule(id, action.id) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        NoteLine(page.lead)
        page.unreadable?.let { NoteLine(it, palette.warning, tag = "automation-unreadable") }
        page.empty?.let { NoteLine(it, palette.muted, tag = "automation-empty") }
        if (page.rules.isNotEmpty()) {
            Rows(page.rules) { rule ->
                RuleRow(rule, enabled = changes, open = { open(rule.id) }) { action -> act(rule.id, action) }
            }
            Row {
                PhoneButton(page.pauseAll.label, enabled = page.pauseAll.enabled && changes, tag = "automation-pause-all") { if (canPauseAll) confirming = true }
            }
        }
        ProblemLine(problem)
        NoteLine(page.foot, tag = "automation-foot")
    }
    if (confirming) {
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { confirming = false },
            containerColor = palette.panel,
            title = { Text(page.pauseAll.ask, style = PhoneFonts.headline, color = palette.text) },
            dismissButton = { PhoneButton(PhoneMessages.`phoneCommonCancel`(), tag = "automation-pause-all-cancel") { confirming = false } },
            confirmButton = {
                PhoneButton(page.pauseAll.label, primary = true, tag = "automation-pause-all-confirm") {
                    confirming = false
                    scope.launch { settings.pauseAll() }
                }
            },
        )
    }
}

/**
 * One automation on the list, as the iPhone draws it: its name across the whole width ending in the row's arrow, then
 * its schedule over its next run, with its one action at the end of those lines. The row opens the rule and its action
 * is drawn over it, not inside it, so each keeps its own press; Down moves between rules, and the line's end key (Right
 * in a left-to-right language) from a rule rests on its action and the start key goes back.
 */
@Composable
private fun RuleRow(rule: PhoneAutomationPage.Rule, enabled: Boolean, open: () -> Unit, act: (PhoneRuleAction) -> Unit) {
    val palette = LocalPalette.current
    val ruleFocus = remember { FocusRequester() }
    val actionFocus = remember { FocusRequester() }
    val action = rule.action
    val button: @Composable (Boolean) -> Unit = { live ->
        if (action != null) PhoneButton(
            action.label, primary = action.id == "review" || action.id == "apply", enabled = enabled && live,
            tag = if (live) "automation-${action.id}-${rule.id}" else null,
        ) { if (live) act(action) }
    }
    Box(Modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().focusRequester(ruleFocus)
                .focusProperties { if (action != null) end = actionFocus }
                .clickable(role = Role.Button, onClick = open).heightIn(min = 48.dp)
                .padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3)
                .testTag("automation-rule-${rule.id}"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                Dot(rule.tone)
                Text(rule.title, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text, modifier = Modifier.weight(1f))
                RowChevron()
            }
            // The two lines start under the name, past the dot.
            Row(Modifier.fillMaxWidth().padding(start = 8.dp + PhoneTheme.space2), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
                Column(Modifier.weight(1f).align(Alignment.CenterVertically), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(rule.`when`, style = PhoneFonts.caption, color = palette.secondary)
                    NextRun(rule.next)
                }
                // The room the action takes, so the lines wrap before it; the action itself is drawn over this room,
                // outside the row's press, at the row's bottom end.
                if (action != null) Box(Modifier.align(Alignment.Bottom).alpha(0f).clearAndSetSemantics {}) { button(false) }
            }
        }
        if (action != null) Box(
            Modifier.align(Alignment.BottomEnd).padding(end = PhoneTheme.space4, bottom = PhoneTheme.space3)
                .focusRequester(actionFocus).focusProperties { start = ruleFocus },
        ) { button(true) }
    }
}

/** The next run under its term, or the rule's state alone when it has none. */
@Composable
private fun NextRun(next: PhoneAutomationPage.Next) {
    val palette = LocalPalette.current
    val term = next.term
    if (term == null) Text(next.value, style = PhoneFonts.caption, color = palette.secondary)
    else Text(
        androidx.compose.ui.text.buildAnnotatedString {
            pushStyle(androidx.compose.ui.text.SpanStyle(color = palette.muted)); append(term); pop()
            append(" ")
            pushStyle(androidx.compose.ui.text.SpanStyle(color = palette.secondary)); append(next.value); pop()
        },
        style = PhoneFonts.caption,
    )
}

/** One automation: its state, what it is, the prompt as the first mate gets it, its one action and what it ran. */
@Composable
internal fun RulePage(page: PhoneRulePage, settings: PhoneSettings, changes: Boolean, review: () -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val changing by settings.changing.collectAsState()
    val problem by settings.problem.collectAsState()
    var shown by rememberSaveable(page.id) { mutableStateOf(setOf<Int>()) }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PageName(page.title)
            Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                Dot(page.tone)
                Text(page.state, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.testTag("rule-state"))
            }
            for (note in page.notes) NoteLine(note)
        }
        Facts(page.facts, "rule")
        page.action?.let { action ->
            Row {
                PhoneButton(action.label, primary = action.id != "pause", enabled = changes, tag = "rule-${action.id}") {
                    if (!changes || page.id in changing) return@PhoneButton
                    val commit = action.commit
                    when {
                        action.id == "review" -> review()
                        action.id == "apply" && commit != null -> scope.launch { settings.applyRule(page.id, commit) }
                        else -> scope.launch { settings.setRule(page.id, action.id) }
                    }
                }
            }
        }
        ProblemLine(problem)
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            SectionLabel(page.history.title)
            if (page.history.runs.isEmpty()) {
                if (page.history.read) NoteLine(page.history.empty, palette.muted, tag = "rule-history-empty")
            } else Rows(page.history.runs) { run ->
                RunRow(run, page.history.ledTo, run.id in shown) { shown = if (run.id in shown) shown - run.id else shown + run.id }
            }
        }
        NoteLine(page.foot)
    }
}

@Composable
private fun RunRow(run: PhoneRulePage.Run, ledTo: String, open: Boolean, toggle: () -> Unit) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4).padding(top = PhoneTheme.space3).testTag("rule-run-${run.id}"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            Dot(run.tone)
            Text(run.state, style = PhoneFonts.body, color = palette.text)
        }
        Text(run.line, style = PhoneFonts.mono, color = palette.secondary)
        run.note?.let { Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary) }
        if (run.led.isNotEmpty()) {
            Text(ledTo, style = PhoneFonts.caption, color = palette.muted, modifier = Modifier.padding(top = 2.dp))
            for (led in run.led) Text(led, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.text)
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = toggle).testTag("rule-run-prompt-${run.id}"),
            horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically,
        ) {
            // The chevron points the way a line reads, and turns down once the prompt shows.
            Icon(PhoneIcons.chevronRight, contentDescription = null, tint = palette.secondary,
                modifier = Modifier.size(14.dp).rotate(if (open) 90f else 0f))
            Text(run.promptTitle, style = PhoneFonts.caption, color = palette.secondary)
        }
        if (open) {
            SelectionContainer {
                Text(run.prompt, style = PhoneFonts.mono.ownDirection(), color = palette.text,
                    modifier = Modifier.fillMaxWidth().background(palette.surface, RoundedCornerShape(PhoneTheme.controlRadius)).padding(PhoneTheme.space3))
            }
        }
    }
}

/** The computer's review before a draft turns on; Turn on saves it through the computer's own action, Back leaves it a draft. */
@Composable
internal fun RuleReviewPage(page: PhoneRulePage, review: PhoneRulePage.Review, settings: PhoneSettings, changes: Boolean, turnOn: () -> Unit, back: () -> Unit) {
    val palette = LocalPalette.current
    val changing by settings.changing.collectAsState()
    val problem by settings.problem.collectAsState()
    val canTurnOn = review.canTurnOn && changes && page.id !in changing
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PageName(review.title)
            Text(page.title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.secondary, modifier = Modifier.testTag("review-rule"))
        }
        Facts(review.facts, "review")
        Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PhoneButton(review.back, tag = "review-back", onClick = back)
            PhoneButton(review.turnOn, primary = true, enabled = review.canTurnOn && changes, tag = "review-turn-on") {
                if (canTurnOn) turnOn()
            }
        }
        ProblemLine(problem)
    }
}

/** Settings → Usage: the period's total, its days, its models and where it went. Period and unit change nothing on the computer. */
@Composable
internal fun UsagePage(page: PhoneUsagePage, settings: PhoneSettings) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            Pills(page.periods, page.period, tag = "usage-period") { scope.launch { settings.setUsagePeriod(it) } }
            Pills(page.units, page.unit, tag = "usage-unit") { scope.launch { settings.setUsageUnit(it) } }
            Text(page.label, style = PhoneFonts.mono, color = palette.muted, modifier = Modifier.testTag("usage-label"))
        }
        val empty = page.empty
        if (empty != null) {
            Column(Modifier.focusable().testTag("usage-empty"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text(empty.title, style = PhoneFonts.headline, color = palette.text)
                NoteLine(empty.line)
            }
        } else {
            Readouts(page.readouts)
            Daily(page.daily)
            Column(Modifier.focusable(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                SectionLabel(page.models.title)
                Rows(page.models.rows) { model ->
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3).testTag("usage-model-${model.id}"),
                        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(model.name, style = PhoneFonts.body, color = palette.text)
                            Text(model.line, style = PhoneFonts.caption, color = palette.secondary)
                        }
                        Text(model.value, style = PhoneFonts.mono, color = palette.text)
                    }
                }
            }
            Column(Modifier.focusable(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                SectionLabel(page.places.title)
                Rows(page.places.rows) { place ->
                    val top = place.depth == 0
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = if (top) PhoneTheme.space3 else PhoneTheme.space2)
                            .testTag("usage-where-${place.id}"),
                        horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
                    ) {
                        Text(place.name, style = (if (top) PhoneFonts.body else PhoneFonts.callout).ownDirectionFromLeading(), color = if (top) palette.text else palette.secondary,
                            modifier = Modifier.weight(1f).padding(start = if (top) 0.dp else PhoneTheme.space4))
                        Text(place.value, style = PhoneFonts.mono, color = if (top) palette.text else palette.secondary)
                    }
                }
                Text(page.places.legend, style = PhoneFonts.caption, color = palette.muted)
            }
        }
        Column(Modifier.focusable().testTag("usage-milestone"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(page.milestone.title, style = PhoneFonts.callout, color = palette.text)
            Text(page.milestone.note, style = PhoneFonts.caption, color = palette.secondary)
        }
        NoteLine(page.foot, tag = "usage-foot")
    }
}

@Composable
private fun Readouts(readouts: List<PhoneUsagePage.Readout>) {
    val palette = LocalPalette.current
    Column(Modifier.focusable(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
        readouts.firstOrNull()?.let { total ->
            Column(Modifier.semantics(mergeDescendants = true) {}.testTag("usage-total"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(total.label, style = PhoneFonts.caption, color = palette.secondary)
                Text(total.value, style = PhoneFonts.display, color = palette.text, maxLines = 1)
                Text(total.note, style = PhoneFonts.caption, color = palette.muted)
            }
        }
        // The tiles stand as tall as the tallest, so a note that wraps in one leaves them level.
        Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            for (readout in readouts.drop(1)) {
                Column(
                    Modifier.weight(1f).fillMaxHeight().background(palette.panel, RoundedCornerShape(PhoneTheme.controlRadius))
                        .border(1.dp, palette.line, RoundedCornerShape(PhoneTheme.controlRadius)).padding(PhoneTheme.space3)
                        .semantics(mergeDescendants = true) {},
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(readout.label, style = PhoneFonts.caption, color = palette.secondary)
                    Text(readout.value, style = PhoneFonts.title, color = palette.text)
                    Text(readout.note, style = PhoneFonts.caption, color = palette.muted)
                }
            }
        }
    }
}

/** One bar a day against the period's largest day, today last and lighter because it is still filling. */
@Composable
private fun Daily(daily: PhoneUsagePage.Daily) {
    val palette = LocalPalette.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Column(Modifier.focusable().testTag("usage-daily"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { SectionLabel(daily.title) }
            Text(daily.note, style = PhoneFonts.micro, color = palette.muted)
        }
        Text(daily.peak, style = PhoneFonts.micro, color = palette.muted)
        Canvas(Modifier.fillMaxWidth().height(72.dp)) {
            val bars = daily.bars
            if (bars.isEmpty()) return@Canvas
            val gap = if (bars.size > 60) 0f else 2.dp.toPx()
            val width = maxOf(1f, (size.width - gap * (bars.size - 1)) / bars.size)
            drawRect(palette.line, Offset(0f, size.height - 1), Size(size.width, 1f))
            bars.forEachIndexed { index, bar ->
                if (bar.share <= 0) return@forEachIndexed
                val height = maxOf(2f, (size.height - 1) * bar.share.toFloat())
                val left = index * (width + gap)
                drawRoundRect(
                    palette.accent.copy(alpha = if (index == bars.lastIndex) 0.45f else 1f),
                    Offset(if (rtl) size.width - left - width else left, size.height - 1 - height), Size(width, height),
                    CornerRadius(minOf(2.dp.toPx(), width / 2)),
                )
            }
        }
        Row {
            Text(daily.first, style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.weight(1f))
            Text(daily.last, style = PhoneFonts.micro, color = palette.muted)
        }
    }
}

/** The projects the Settings row counts, a project of several repositories in a list of its own, then the personal workspace. */
private fun projectGroups(page: PhoneProjectsPage): List<List<PhoneProjectsPage.Project>> {
    val lists = mutableListOf<MutableList<PhoneProjectsPage.Project>>()
    for (project in page.projects.filter { !it.personal }) {
        val last = lists.lastOrNull()?.lastOrNull()
        if (last != null && last.group?.id == project.group?.id) lists.last() += project else lists += mutableListOf(project)
    }
    return (lists + listOf(page.projects.filter { it.personal })).filter { it.isNotEmpty() }
}

/** Settings → Projects: each project with how it differs from a new one. Adding or removing one stays on the computer. */
@Composable
internal fun ProjectsPage(page: PhoneProjectsPage, open: (String) -> Unit) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        page.empty?.let { NoteLine(it, palette.muted, tag = "projects-empty") }
        for (group in projectGroups(page)) {
            Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                group.first().group?.let { named ->
                    Column(Modifier.testTag("project-group-${named.id}"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        SectionLabel(named.name)
                        Text(named.line, style = PhoneFonts.caption, color = palette.secondary)
                    }
                }
                Rows(group) { project ->
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button) { open(project.id) }.heightIn(min = 48.dp)
                            .padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3).testTag("project-${project.id}"),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(project.name, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text)
                            if (project.line.isNotEmpty()) Text(project.line, style = PhoneFonts.caption, color = palette.secondary)
                        }
                        RowChevron()
                    }
                }
            }
        }
        NoteLine(page.foot, tag = "projects-foot")
    }
}

/**
 * One project's standing choices: where its changes go, whether it asks before merging, who answers its decision cards,
 * its rigor and its cost limit. Each saves through the computer's own project settings as it is chosen, and reads back
 * what the computer kept.
 */
@Composable
internal fun ProjectPage(project: PhoneProjectsPage.Project, settings: PhoneSettings, changes: Boolean) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val changing by settings.changing.collectAsState()
    val problem by settings.problem.collectAsState()
    // Its controls stay on while a change is on its way, as a switch's do, so a keyboard's focus stays where it was;
    // `configure` ignores a press until the computer answers.
    val canChange = changes && project.id !in changing
    fun configure(vararg patch: Pair<String, kotlinx.serialization.json.JsonElement>) {
        if (canChange) scope.launch { settings.configure(project.id, PhoneJson.obj(*patch)) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space5)) {
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PageName(project.name)
            project.path?.let { path ->
                SelectionContainer { Text(path, style = PhoneFonts.mono.ownDirection(), color = palette.muted, modifier = Modifier.testTag("project-path")) }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            ChoiceHeading(project.delivery.title, project.delivery.description)
            val fixed = project.delivery.fixed
            if (fixed != null) Text(fixed, style = PhoneFonts.callout, color = palette.muted)
            else Rows(project.delivery.choices) { choice ->
                val on = choice.value == project.delivery.value
                Row(
                    Modifier.fillMaxWidth().semantics { selected = on }
                        .clickable(enabled = changes, role = Role.RadioButton) { if (!on) configure("delivery" to JsonPrimitive(choice.value)) }
                        .heightIn(min = 48.dp).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3)
                        .testTag("project-delivery-${choice.value}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(choice.label, style = PhoneFonts.body, color = palette.text, modifier = Modifier.weight(1f))
                    Radio(on)
                }
            }
            for (note in project.notes) Text(note.text, style = PhoneFonts.caption, color = if (note.warn) palette.warning else palette.secondary)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(project.asks.title, style = PhoneFonts.headline, color = palette.text)
                Text(project.asks.label, style = PhoneFonts.callout, color = palette.text, modifier = Modifier.testTag("project-asks-label"))
                Text(project.asks.description, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("project-asks-words"))
            }
            if (!project.asks.fixed) {
                SettingsSwitch(project.asks.asksFirst, enabled = changes, name = project.asks.title, tag = "project-asks") { on ->
                    if (on != project.asks.asksFirst) configure("autonomy" to JsonPrimitive(!on))
                }
            }
        }
        project.mergeNotes?.let { notes ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Text(notes.title, style = PhoneFonts.headline, color = palette.text, modifier = Modifier.weight(1f, fill = false))
                    InfoMark(notes.info, tag = "project-merge-notes-info")
                }
                SettingsSwitch(notes.on, enabled = changes, name = notes.title, tag = "project-merge-notes") { on ->
                    if (on != notes.on) configure("mergeNotes" to JsonPrimitive(on))
                }
            }
        }
        project.decisionCards?.let { cards ->
            Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                ChoiceHeading(cards.title, cards.description)
                Pills(cards.choices, cards.value, enabled = changes, tag = "project-decision-cards") { configure("decisionCards" to JsonPrimitive(it)) }
                Text(cards.consents, style = PhoneFonts.caption, color = palette.secondary)
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            ChoiceHeading(project.rigor.title, project.rigor.description)
            val fixed = project.rigor.fixed
            if (fixed != null) Text(fixed, style = PhoneFonts.callout, color = palette.muted)
            else Pills(project.rigor.choices, project.rigor.value, enabled = changes, tag = "project-rigor") { configure("rigor" to JsonPrimitive(it)) }
        }
        project.cost?.let { cost -> CostLimit(project.id, cost, changes, canChange, ::configure) }
        ProblemLine(problem)
    }
}

@Composable
private fun CostLimit(id: String, cost: PhoneProjectsPage.Cost, changes: Boolean, canChange: Boolean, configure: (Array<out Pair<String, kotlinx.serialization.json.JsonElement>>) -> Unit) {
    val palette = LocalPalette.current
    var amount by rememberSaveable(id) { mutableStateOf(amountWords(cost.usd)) }
    var editing by remember { mutableStateOf(false) }
    LaunchedEffect(cost.usd) { if (!editing) amount = amountWords(cost.usd) }
    val entered = amount.replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }
    fun save() {
        // While another change of the project is on its way the typed amount stays, to save once that change settles.
        if (!canChange) return
        if (entered == null || entered == cost.usd) { amount = amountWords(cost.usd); return }
        configure(arrayOf("costLimit" to PhoneJson.obj("usd" to JsonPrimitive(entered))))
    }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        ChoiceHeading(cost.title, cost.description)
        Pills(cost.choices, cost.value, enabled = changes, tag = "project-cost") { value ->
            val limit = when (value) {
                "follow" -> JsonNull
                "none" -> PhoneJson.obj("none" to JsonPrimitive(true))
                else -> PhoneJson.obj("usd" to JsonPrimitive(cost.usd))
            }
            configure(arrayOf("costLimit" to limit))
        }
        if (cost.value == "amount") {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text("$", style = PhoneFonts.body, color = palette.muted)
                Box(Modifier.widthIn(max = 140.dp).onFocusChanged { editing = it.hasFocus }) {
                    PhoneField(
                        amount, { amount = it }, cost.amountLabel, tag = "project-cost-field", singleLine = true, enabled = changes,
                        keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal), onDone = ::save, label = cost.amountLabel,
                    )
                }
                Spacer(Modifier.weight(1f))
                PhoneButton(cost.save, enabled = changes && entered != null && entered != cost.usd, tag = "project-cost-save", onClick = ::save)
            }
        }
    }
}

private fun amountWords(usd: Double): String = if (usd == Math.rint(usd)) usd.toLong().toString() else usd.toString()

/**
 * Settings → Runbooks: the crew's guidance, built in, the person's own and each project's own, each with the computer's
 * own switch, Apply beside a project runbook's waiting change, and Update, Turn back on and Remove on an added one.
 */
@Composable
internal fun RunbooksPage(page: PhoneRunbooksPage, settings: PhoneSettings, changes: Boolean) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val changing by settings.changing.collectAsState()
    val problem by settings.problem.collectAsState()
    var asking by remember { mutableStateOf<Pair<String, PhoneRunbooksPage.Press>?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        NoteLine(page.lead)
        for (group in page.groups) {
            Column(Modifier.testTag("runbooks-group-${group.id}"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                SectionLabel(group.label)
                group.empty?.let { NoteLine(it, palette.muted, tag = "runbooks-empty-${group.id}") }
                if (group.books.isNotEmpty()) Rows(group.books) { book ->
                    RunbookRow(
                        book, enabled = changes,
                        apply = { commit ->
                            if (changes && book.id !in changing) scope.launch { settings.applyRunbook(book.id, commit) }
                        },
                        press = { press ->
                            if (press.ask != null) asking = book.id to press
                            else if (changes && book.id !in changing) scope.launch { settings.pressAdded(book.id, press) }
                        },
                    ) { on ->
                        if (changes && book.id !in changing && on != book.enabled) scope.launch { settings.setRunbook(book.id, on) }
                    }
                }
            }
        }
        ProblemLine(problem)
        NoteLine(page.foot, tag = "runbooks-foot")
    }
    asking?.let { (book, press) ->
        val ask = press.ask ?: return@let
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            onDismissRequest = { asking = null },
            containerColor = palette.panel,
            title = { Text(ask.question, style = PhoneFonts.headline, color = palette.text) },
            dismissButton = { PhoneButton(ask.keep, tag = "runbook-remove-keep") { asking = null } },
            confirmButton = {
                PhoneButton(ask.confirm, danger = true, tag = "runbook-remove-confirm") {
                    asking = null
                    scope.launch { settings.pressAdded(book, press) }
                }
            },
        )
    }
}

@Composable
private fun RunbookRow(
    book: PhoneRunbooksPage.Book, enabled: Boolean, apply: (String) -> Unit,
    press: (PhoneRunbooksPage.Press) -> Unit, set: (Boolean) -> Unit,
) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(book.name, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text)
            if (book.description.isNotEmpty()) Text(book.description, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary)
            book.from?.let { Text(it, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("runbook-from-${book.id}")) }
            for (note in book.notes.orEmpty()) Text(note, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary)
            book.error?.let { Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.warning, modifier = Modifier.testTag("runbook-error-${book.id}")) }
            book.apply?.let { change ->
                PhoneButton(change.label, enabled = enabled, tag = "runbook-apply-${book.id}") { apply(change.commit) }
            }
            book.presses?.let { presses ->
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    for (one in presses) PhoneButton(
                        one.label, danger = one.kind == "remove", enabled = enabled, tag = "runbook-${one.kind}-${book.id}",
                    ) { press(one) }
                }
            }
        }
        SettingsSwitch(book.enabled, enabled = enabled, name = book.name, tag = "runbook-${book.id}", set = set)
    }
}

// Parts the pages share

/** What a row's words leave out, behind an info mark beside its title as the computer's row keeps it; TalkBack reads the words themselves. */
@Composable
private fun InfoMark(words: String, tag: String) {
    val palette = LocalPalette.current
    var open by rememberSaveable { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.testTag(tag).semantics { contentDescription = words }) {
            Icon(PhoneIcons.info, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(open, onDismissRequest = { open = false }, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
            Text(
                words, style = PhoneFonts.callout, color = palette.text,
                modifier = Modifier.widthIn(max = 320.dp).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("$tag-words"),
            )
        }
    }
}

/**
 * A switch the computer answers. It stays on while its change is on the way, its handler ignoring a second press, so a
 * keyboard's focus stays on it; only a phone that may not change anything, or a computer out of reach, turns it off.
 */
@Composable
private fun SettingsSwitch(on: Boolean, enabled: Boolean, name: String, tag: String, set: (Boolean) -> Unit) {
    val palette = LocalPalette.current
    Switch(
        checked = on, onCheckedChange = set, enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = palette.onAccent, checkedTrackColor = palette.accent,
            uncheckedThumbColor = palette.secondary, uncheckedTrackColor = palette.panel, uncheckedBorderColor = palette.lineStrong,
        ),
        modifier = Modifier.testTag(tag).semantics { contentDescription = name },
    )
}

/**
 * A short set of choices as one segmented control: a tap picks a choice, and from a keyboard the set is one stop whose
 * left and right arrows step the choice, the ends holding, as the theme tiles do. When a word would not fit its share
 * of the row, as at large text sizes, the choices stack one a line; up and down still move between stops, so walking a
 * page with them never changes a choice on the computer. A choice in `marked` carries the warn dot after its words,
 * and TalkBack reads it by its spoken words there.
 */
@Composable
internal fun Pills(
    choices: List<PhoneChoice>,
    value: String,
    enabled: Boolean = true,
    tag: String,
    marked: Map<String, String> = emptyMap(),
    choose: (String) -> Unit,
) {
    val palette = LocalPalette.current
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    val style = PhoneFonts.subheadline
    val measurer = rememberTextMeasurer()
    fun step(by: Int): Boolean {
        val index = choices.indexOfFirst { it.value == value }
        val next = choices.getOrNull(index + by)?.takeIf { index >= 0 && enabled } ?: return false
        choose(next.value)
        return true
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Side by side each choice gets an equal share, and a word wider than its share would break inside itself.
        val inset = with(LocalDensity.current) { (2.dp * 2 + PhoneTheme.space2 * 2 * choices.size).roundToPx() }
        val share = (constraints.maxWidth - inset) / choices.size.coerceAtLeast(1)
        val bold = style.copy(fontWeight = FontWeight.Medium)
        val stacked = choices.any { choice ->
            choice.label.split(' ').any { word -> measurer.measure(word, bold, maxLines = 1, softWrap = false).size.width > share }
        }
        val frame = Modifier.fillMaxWidth().clip(shape).background(palette.panel, shape)
            .border(if (focused) 1.5.dp else 1.dp, if (focused) palette.accent else palette.line, shape)
            .onFocusChanged { focused = it.isFocused }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (event.key) {
                    Key.DirectionLeft -> { step(-1); true }
                    Key.DirectionRight -> { step(1); true }
                    else -> false
                }
            }
            .focusable().padding(2.dp).testTag(tag)
        @Composable
        fun Pill(choice: PhoneChoice, size: Modifier) {
            val on = choice.value == value
            val spoken = marked[choice.value]
            Box(
                size.heightIn(min = 36.dp).clip(RoundedCornerShape(PhoneTheme.controlRadius - 2.dp))
                    .background(if (on) palette.raised else Color.Transparent)
                    .focusProperties { canFocus = false }
                    .semantics { selected = on; if (spoken != null) contentDescription = spoken }
                    .clickable(enabled = enabled, role = Role.RadioButton) { if (!on) choose(choice.value) }
                    .alpha(if (enabled) 1f else 0.45f)
                    .padding(horizontal = PhoneTheme.space2, vertical = 6.dp).testTag("$tag-${choice.value}"),
                contentAlignment = Alignment.Center,
            ) {
                val words = @Composable {
                    Text(choice.label, style = style.copy(fontWeight = if (on) FontWeight.Medium else FontWeight.Normal).ownDirection(),
                        color = if (on) palette.text else palette.secondary, textAlign = TextAlign.Center)
                }
                if (spoken == null) words()
                else Row(
                    // The pill itself reads the spoken words, so its label and mark say nothing of their own.
                    Modifier.clearAndSetSemantics {},
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f, fill = false)) { words() }
                    Box(Modifier.size(6.dp).background(palette.warning, CircleShape))
                }
            }
        }
        if (stacked) Column(frame) { for (choice in choices) Pill(choice, Modifier.fillMaxWidth()) }
        else Row(frame.height(IntrinsicSize.Min)) { for (choice in choices) Pill(choice, Modifier.weight(1f).fillMaxHeight()) }
    }
}

@Composable
private fun Radio(on: Boolean) {
    val palette = LocalPalette.current
    Box(Modifier.size(20.dp).border(1.5.dp, if (on) palette.accent else palette.lineStrong, CircleShape), contentAlignment = Alignment.Center) {
        if (on) Box(Modifier.size(11.dp).background(palette.accent, CircleShape))
    }
}

/** A page's facts as the computer lists them: each term over its value, the prompt in its own box, a list one entry a line. */
@Composable
private fun Facts(facts: List<PhoneFact>, name: String) {
    val palette = LocalPalette.current
    if (facts.isEmpty()) return
    Rows(facts) { fact ->
        Column(
            Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3)
                .then(if (fact.prompt == true) Modifier.testTag("$name-prompt") else Modifier),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(fact.term, style = PhoneFonts.caption, color = palette.secondary)
            if (fact.prompt == true) SelectionContainer {
                Text(fact.value, style = PhoneFonts.mono.ownDirection(), color = palette.text,
                    modifier = Modifier.fillMaxWidth().background(palette.surface, RoundedCornerShape(PhoneTheme.controlRadius)).padding(PhoneTheme.space3))
            } else for (line in fact.lines ?: listOf(fact.value)) Text(line, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text)
        }
    }
}

/** Rows in one rounded group with a hairline between each, as the rest of Settings draws its groups. */
@Composable
internal fun <T> Rows(items: List<T>, row: @Composable (T) -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.cardRadius)
    Column(Modifier.fillMaxWidth().clip(shape).background(palette.raised).border(1.dp, palette.line, shape)) {
        items.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = palette.line, thickness = 1.dp, modifier = Modifier.padding(start = PhoneTheme.space4))
            row(item)
        }
    }
}

@Composable
private fun ChoiceHeading(title: String, description: String) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = PhoneFonts.headline, color = palette.text, modifier = Modifier.semantics { heading() })
        Text(description, style = PhoneFonts.caption, color = palette.secondary)
    }
}

/** The name a page under a section leads with: a rule's, a project's, or a review's question. It wraps rather than cuts. */
@Composable
internal fun PageName(words: String) {
    Text(words, style = PhoneFonts.title.ownDirectionFromLeading(), color = LocalPalette.current.text,
        modifier = Modifier.semantics { heading() }.testTag("phone-settings-page-name"))
}

@Composable
internal fun SectionLabel(words: String) {
    Text(words.uppercase(), style = PhoneFonts.micro.copy(letterSpacing = PhoneFonts.micro.fontSize * 0.06f).ownDirectionFromLeading(), color = LocalPalette.current.secondary,
        modifier = Modifier.semantics { heading() })
}

/** A quiet line under a page or a group: what it is, or where the rest is done. */
@Composable
internal fun NoteLine(words: String, color: Color = LocalPalette.current.secondary, tag: String? = null) {
    Text(words, style = PhoneFonts.callout, color = color, modifier = if (tag != null) Modifier.testTag(tag) else Modifier)
}

/** Why a change did not go through, in the computer's words. */
@Composable
private fun ProblemLine(problem: String?) {
    if (problem != null) Text(problem, style = PhoneFonts.callout.ownDirectionFromLeading(), color = LocalPalette.current.warning, modifier = Modifier.testTag("phone-settings-problem"))
}

/** The computer's status dot: one small dot a row, a hollow ring for nothing read yet. */
@Composable
private fun Dot(tone: PhoneDotTone) {
    val palette = LocalPalette.current
    val color = when (tone) {
        PhoneDotTone.Ok -> palette.ok
        PhoneDotTone.Warn -> palette.warning
        PhoneDotTone.Danger -> palette.danger
        PhoneDotTone.Idle, PhoneDotTone.Ring -> palette.idle
        PhoneDotTone.Busy -> palette.hot
        PhoneDotTone.Captain -> palette.captain
    }
    Box(
        Modifier.size(8.dp).then(
            if (tone == PhoneDotTone.Ring) Modifier.border(1.dp, palette.secondary, CircleShape) else Modifier.background(color, CircleShape),
        ),
    )
}
