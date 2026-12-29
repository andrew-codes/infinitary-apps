package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneAsked
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneRecord
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.isNull
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonElement

/**
 * Where a card's links lead, given once by the workspace that holds Home: a task key opens its record, and an asked line
 * that names a card opens that card on Home, as the iPhone's `onTask` and `openCard` do. Without a workspace, such as in a
 * part drawn alone, the key and line read as plain words.
 */
internal class CardOpeners(
    val task: (String) -> Unit,
    val card: (String) -> Unit,
    /** Words a past card's part hands the message box, as From the link's Use in my reply, which a past card has no reply for. */
    val quote: ((String) -> Unit)? = null,
)

internal val LocalCardOpeners = compositionLocalOf<CardOpeners?> { null }

/**
 * What happens after the merge, as the iPhone's `PhoneAfterMerge` and the Mac's AfterMergeStrip (INF-3149): the person's
 * own steps first under a lead in the warning color, then the steps the crew starts on its own, each with its goal, what it
 * waits for and who does it. A merge card draws them below its body; a card that merges nothing, such as a plan, leads its
 * body with its steps for the person, in the words that say no merge comes first (docs/required-actions.md, "A plan's
 * steps"). `beforeBody` names the place being drawn, so each card draws the strip once, in its own place.
 */
@Composable
internal fun CardSteps(card: PhoneCard, beforeBody: Boolean) {
    val merges = card.merges
    if (beforeBody == merges) return
    val actions = card.captainSteps(merges)
    val steps = card.afterMerge
    if (actions.isEmpty() && steps.isEmpty()) return
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Column(
        Modifier.padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).fillMaxWidth()
            .border(1.dp, palette.line, shape).padding(PhoneTheme.space3),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
    ) {
        if (actions.isNotEmpty()) {
            StepGroup(if (merges) PhoneCardWords.requiredActionsLead else PhoneCardWords.captainStepsLead, palette.warning, "card-required-actions") {
                for (action in actions) {
                    StepEntry("${action["title"].text ?: ""} · ${action["target"].text ?: ""}", listOfNotNull(
                        action["consequence"].text,
                        action["whyOnlyYou"].text?.let { PhoneMessages.`cardWhyOnlyYou`(reason = it) },
                    ) + stepMomentLines(action))
                }
            }
        }
        if (steps.isNotEmpty()) {
            StepGroup(PhoneCardWords.afterMergeLead, palette.text, "card-after-merge") {
                for (step in steps) {
                    val waits = step["waitsFor"].list.mapNotNull { it.text }
                    StepEntry((step["key"].text?.let { "$it " } ?: "") + (step["title"].text ?: ""), listOfNotNull(
                        step["goal"].text,
                        waits.takeIf { it.isNotEmpty() }?.let(PhoneCardWords::afterMergeWait),
                        PhoneCardWords.afterMergeDoer[step["doer"].text ?: "crewmate"],
                    ))
                }
            }
        }
    }
}

@Composable
private fun StepGroup(lead: String, color: Color, tag: String, rows: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(lead, style = PhoneFonts.callout, color = color)
        rows()
    }
}

@Composable
private fun StepEntry(title: String, lines: List<String>) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.text)
        for (line in lines) Text(line, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary)
    }
}

/** A risk level's color in the checks' language, as the iPhone's `PhoneRiskDots.color`. */
@Composable
private fun riskColor(level: String?): Color {
    val palette = LocalPalette.current
    return when (PhoneCardWords.riskTone[level ?: ""]) {
        "ok" -> palette.ok
        "warn" -> palette.warning
        "danger" -> palette.danger
        else -> palette.muted
    }
}

/**
 * A merge card's risk as one row of seven dots, one per dimension in the Mac's order and in its level's color, as the
 * iPhone's `PhoneRiskDots` (INF-1524 piece 3). A press, a tap or Enter, opens a sheet naming each dimension, its level's
 * words and the crewmate's why.
 */
@Composable
internal fun CardRiskDots(declared: JsonElement) {
    var open by rememberSaveable { mutableStateOf(false) }
    val described = PhoneCardWords.riskDimensions.mapNotNull { dimension ->
        declared[dimension.id]["level"].text?.let { dimension.levels[it] }?.let { "${dimension.label}: $it" }
    }.joinToString(", ")
    val label = PhoneMessages.`phoneCardRisk`()
    Row(
        Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clickable(role = Role.Button) { open = true }
            .semantics { contentDescription = label; stateDescription = described }.testTag("card-risk")
            // The dots start where the title does; the touch area reaches past them.
            .padding(end = PhoneTheme.space2),
        horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        for (dimension in PhoneCardWords.riskDimensions) {
            Box(Modifier.size(8.dp).background(riskColor(declared[dimension.id]["level"].text), CircleShape))
        }
    }
    if (open) PhoneSheet(frosted = false, onClose = { open = false }) {
        ViewerHead(label, onDone = { open = false })
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(PhoneTheme.space4).testTag("risk-sheet")) {
            for (dimension in PhoneCardWords.riskDimensions) {
                val level = declared[dimension.id]["level"].text
                Row(
                    Modifier.fillMaxWidth().padding(vertical = PhoneTheme.space3).testTag("risk-${dimension.id}"),
                    horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
                ) {
                    Box(Modifier.padding(top = 7.dp).size(8.dp).background(riskColor(level), CircleShape))
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("${dimension.label} · ${level?.let { dimension.levels[it] } ?: ""}", style = PhoneFonts.callout, color = LocalPalette.current.text)
                        Text(declared[dimension.id]["why"].text ?: "", style = PhoneFonts.caption.ownDirectionFromLeading(), color = LocalPalette.current.secondary)
                    }
                }
            }
        }
    }
}

/** The Mac's revised line under the title, as the iPhone's `revised`: when the card last changed, and how much of it. */
internal fun revisedLine(card: PhoneCard, now: Double = System.currentTimeMillis().toDouble()): String? {
    val changes = card.value["changes"]
    if (card.isPast || changes.isNull) return null
    val at = changes["at"].numeric ?: return null
    val zone = java.time.ZoneId.systemDefault()
    val time = if (PhoneFormats.sameDay(at, now, zone)) PhoneFormats.time(at) else PhoneFormats.dateTime(at)
    return PhoneCardWords.revisedLine(
        time, (changes["added"].numeric ?: 0.0).toInt(), (changes["removed"].numeric ?: 0.0).toInt(), changes["rewritten"].flag,
    )
}

/**
 * The card's asked line, as the iPhone's `PhoneAskedLine` (INF-1610, INF-2326): the label says who asked and when, a click
 * or an automation, or the task the work came from, and opens the card a click or reply was on. The person's own words sit
 * in a bubble folded to two lines, which a press opens and folds; an automation's name or a task's title sits without one.
 */
@Composable
internal fun CardAskedLine(card: PhoneCard, asked: PhoneAsked) {
    val palette = LocalPalette.current
    val openCard = LocalCardOpeners.current?.card
    var open by rememberSaveable(card.id) { mutableStateOf(false) }
    Column(Modifier.padding(top = PhoneTheme.space2).fillMaxWidth().testTag("card-asked"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val label = asked.label()
        val source = asked.cardId
        if (source != null && openCard != null) {
            Text(
                label, style = PhoneFonts.micro.copy(textDecoration = TextDecoration.Underline), color = palette.muted,
                modifier = Modifier.clickable(role = Role.Button) { openCard(source) }.testTag("card-asked-label"),
            )
        } else Text(label, style = PhoneFonts.micro, color = palette.muted, modifier = Modifier.testTag("card-asked-label"))
        if (asked.inBubble) {
            QuestionBubble(asked.shown, open, onToggle = { open = !open }, tag = "card-asked-toggle")
        } else if (asked.text.isNotBlank()) {
            Text(asked.text, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary, modifier = Modifier.testTag("card-asked-name"))
        }
    }
}

/**
 * The question bubble, as the iPhone's `PhoneQuestionBubble` (INF-1963): it folds a long message to two lines and opens
 * and folds it on a press, with no separate Show all; a message that fits takes no press.
 */
@Composable
internal fun QuestionBubble(text: String, open: Boolean, onToggle: () -> Unit, tag: String) {
    val palette = LocalPalette.current
    var cut by remember(text) { mutableStateOf(false) }
    val presses = open || cut
    Text(
        com.getinfinitary.kit.phoneQuestionWords(text, open), style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary,
        maxLines = if (open) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
        onTextLayout = { if (!open) cut = it.hasVisualOverflow },
        modifier = Modifier
            .background(palette.text.copy(alpha = 0.08f), RoundedCornerShape(topStart = 4.dp, topEnd = 11.dp, bottomEnd = 11.dp, bottomStart = 11.dp))
            .then(if (presses) Modifier.clickable(role = Role.Button, onClick = onToggle) else Modifier)
            .padding(horizontal = 10.dp, vertical = 3.dp).testTag(tag),
    )
}

/**
 * A crewmate's browser on its card, as the iPhone's `PhoneBrowserStrip` (INF-1524 piece 4): Browser, the page's site and
 * who is driving, read from its task's record. The browser itself stays on the computer, so its button says where to open
 * it. The strip reads the record again as the task's activity or record moves (`PhoneRecord.browserLineRead`, INF-4578),
 * so a take and a return land on it, and each time the computer comes in reach (INF-14068).
 */
@Composable
internal fun CardBrowserStrip(session: PhoneSession, card: PhoneCard, attachment: JsonElement) {
    val palette = LocalPalette.current
    val computer = session.mac.collectAsState().value.name
    val taskId = attachment["taskId"].text
    val read by session.taskBoard.collectPart(taskId) { board -> PhoneRecord.browserLineRead(board?.tasks?.firstOrNull { it.id == taskId }) }
    var line by remember(attachment) { mutableStateOf<PhoneRecord.BrowserLine?>(null) }
    // Home draws the strip from the first cards read, and a record's read is refused until contact is In reach and cut off
    // by a reconnect. The board can land before that reach, or come back unchanged, so neither it nor the reach words say
    // when to ask again.
    LaunchedEffect(session, attachment, read) {
        session.follow {
            if (attachment["kind"].text != "browser" || taskId == null) return@follow
            runCatching { session.readDetail(taskId) }.getOrNull()?.let { line = PhoneRecord.browserLine(attachment, it) }
        }
    }
    val (site, words) = when (val shown = line) {
        null -> null to ""
        PhoneRecord.BrowserLine.Stale -> null to PhoneCardWords.staleBrowser
        is PhoneRecord.BrowserLine.Stopped -> shown.site to (PhoneCardWords.stopLineWords[shown.reason] ?: "")
        is PhoneRecord.BrowserLine.Driven -> shown.site to (PhoneCardWords.driverWords[shown.driver] ?: "")
    }
    // The line keeps room for a few words of its own beside the BROWSER label: where the button leaves it less, as at
    // larger text sizes, the button goes under the label and the line.
    val gap = PhoneTheme.space3
    Layout(
        content = {
            Text(PhoneMessages.`phoneCardBrowser`().uppercase(), style = PhoneFonts.micro, color = palette.secondary, maxLines = 1)
            Text(
                buildAnnotatedString {
                    if (site != null) {
                        withStyle(SpanStyle(fontFamily = PhoneFonts.mono.fontFamily, color = palette.text)) { append(site) }
                        append(" · ")
                    }
                    append(words)
                },
                style = PhoneFonts.caption, color = palette.secondary, maxLines = 3, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("card-browser-line"),
            )
            if (!attachment["handoff"].flag) {
                PhoneButton(attachment["label"].text ?: PhoneMessages.`phoneCardOpenBrowser`(), tag = "card-browser") {
                    session.say(PhoneMessages.`phoneCardsDoThisOn`(computer = computer), card.id)
                }
            }
        },
        modifier = Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2).testTag("card-browser-strip"),
    ) { parts, room ->
        val width = room.maxWidth
        val spacing = gap.roundToPx()
        val loose = room.copy(minWidth = 0, minHeight = 0)
        val label = parts[0].measure(loose)
        val button = parts.getOrNull(2)?.measure(loose)
        val besideLabel = width - label.width - spacing
        val beside = button == null || besideLabel - button.width - spacing >= BROWSER_LINE_ROOM.roundToPx()
        val lineWidth = (if (beside && button != null) besideLabel - button.width - spacing else besideLabel).coerceAtLeast(0)
        val line = parts[1].measure(Constraints(minWidth = lineWidth, maxWidth = lineWidth))
        val words = maxOf(label.height, line.height)
        val under = PhoneTheme.space2.roundToPx()
        val height = if (beside) maxOf(words, button?.height ?: 0) else words + under + button!!.height
        layout(width, height) {
            val top = if (beside) (height - words) / 2 else 0
            label.placeRelative(0, top + (words - label.height) / 2)
            line.placeRelative(label.width + spacing, top + (words - line.height) / 2)
            if (beside) button?.placeRelative(width - button.width, (height - button.height) / 2)
            else button.placeRelative(0, words + under)
        }
    }
}

// The line's own room, past the label: the default text size leaves it about 140dp beside the button.
private val BROWSER_LINE_ROOM = 120.dp

/**
 * The desktop's stepMomentLines: when a step for the captain asks beyond the
 * merge its lead names, a tag holding the merged work or an outside event.
 */
internal fun stepMomentLines(action: JsonElement?): List<String> = listOfNotNull(
    if (action["moment"].text == "tag") {
        action["moment_tag"].text?.let { PhoneMessages.`planNeedTagMatching`(expression = it) } ?: PhoneMessages.`planNeedTag`()
    } else null,
    action["waits_for"]["why"].text?.let { PhoneMessages.`planNeedEvent`(event = it) },
).map { PhoneMessages.`planStepAsksAfter`(need = it) }
