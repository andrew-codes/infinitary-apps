package com.getinfinitary.app

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFacts
import com.getinfinitary.kit.PhoneTaskRowWords
import kotlin.math.max
import kotlin.math.min

/**
 * A crewmate's summary, the desktop's crew summary (src/renderer/src/character/crew/CrewSummary.tsx and
 * design/core/TaskFacts.tsx) in its words and order, as the iPhone's `PhoneCrewSummary`: the board row at once, then the
 * task record's own read, live. A key shows that task here; Open task opens its record. Reasoning, its footnote, the
 * check counts and a refusal's reason are the record's, so the summary leaves them out.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CrewSummary(
    session: PhoneSession,
    task: PhoneTask,
    /** The board's tasks, which name its blockers, the task it reviews, its program and a program's parts. */
    tasks: List<PhoneTask>,
    show: (PhoneTask) -> Unit,
    open: (PhoneTask) -> Unit,
) {
    val palette = LocalPalette.current
    val board by session.taskBoard.collectAsState()
    // The record's read for the task shown, null when it could not be read.
    var read by remember { mutableStateOf<Pair<String, PhoneTask?>?>(null) }
    var now by remember { mutableDoubleStateOf(System.currentTimeMillis().toDouble()) }
    LaunchedEffect(session, task.id) {
        session.follow(pollMs = 1_000) {
            read = task.id to attempt { PhoneTask.read(session.readDetail(task.id)) }.getOrNull()
            now = System.currentTimeMillis().toDouble()
        }
    }
    val answered = read?.takeIf { it.first == task.id }
    val shown = answered?.second ?: task
    val facts = PhoneTaskFacts(shown, modelName = { shown.modelLabel ?: modelTail(it) }, unreadable = answered != null && answered.second == null)
    val project = listOfNotNull(board?.projects.orEmpty().firstOrNull { it.id == task.projectId }?.name, task.place?.where)
        .filter { it.isNotEmpty() }.joinToString(" · ")
    val plan = if (facts.status.mark == "done" || facts.status.mark == "dropped") null else facts.plan?.takeIf { it.items.isNotEmpty() }
    val labels = widestLabel(task)

    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, top = PhoneTheme.space2, bottom = PhoneTheme.space4).testTag("crew-preview"),
    ) {
        // The head: the key, a pinned task's pin, the status mark and its words.
        Row(Modifier.padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            Text(facts.key, style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
            if (task.pinnedAt != null) {
                Icon(PhoneIcons.pin, contentDescription = PhoneTaskRowWords.pinned, tint = palette.muted, modifier = Modifier.size(12.dp).testTag("crew-summary-pinned"))
            }
            TaskMark(facts.status)
            Text(facts.status.label, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-status"))
        }
        task.reviewOf?.let { builderID ->
            val builder = tasks.firstOrNull { it.id == builderID }
            KeyRow(PhoneMessages.`crewSummaryReviewing`(), "crew-summary-reviewing") {
                if (builder != null) KeyButton(builder.key) { show(builder) }
                else Text(PhoneMessages.`crewSummaryAnotherTask`(), style = PhoneFonts.micro, color = palette.secondary)
            }
        }
        task.parentId?.let { parentID -> tasks.firstOrNull { it.id == parentID && it.program == true } }?.let { program ->
            KeyRow(PhoneMessages.`crewSummaryPartOf`(), "crew-summary-part-of") { KeyButton(program.key) { show(program) } }
        }
        if (task.blockedBy.isNotEmpty()) {
            // Each blocker by its key only; when each wait was recorded is the task record's.
            KeyRow(PhoneMessages.`crewSummaryBlockedBy`(), "crew-summary-blocked") {
                for (key in task.blockedBy) {
                    val blocker = tasks.firstOrNull { it.key == key }
                    if (blocker != null) KeyButton(key) { show(blocker) } else Text(key, style = PhoneFonts.micro, color = palette.secondary)
                }
            }
        }
        if (task.program == true) Parts(task, tasks, labels, show)
        Column(verticalArrangement = Arrangement.spacedBy(ROW_GAP)) {
            FactRow(PhoneMessages.`uiTaskFactsTask`(), labels) {
                Text(facts.title, style = PhoneFonts.subheadline.ownDirectionFromLeading(), fontWeight = FontWeight.Medium, color = palette.text, modifier = Modifier.testTag("crew-summary-task"))
            }
            if (project.isNotEmpty()) FactRow(PhoneMessages.`uiTaskFactsProject`(), labels) {
                Text(project, style = PhoneFonts.subheadline.ownDirectionFromLeading(), fontWeight = FontWeight.Medium, color = palette.text, modifier = Modifier.testTag("crew-summary-project"))
            }
            // Held open while the record is read, so the sheet does not jump.
            if (!facts.read || facts.now != null) FactRow(PhoneMessages.`uiTaskFactsNow`(), labels) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                    val current = facts.now
                    if (current != null) {
                        Text(current.text, style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-now"))
                        Text(PhoneTaskFacts.relativeAge(current.at, maxOf(now, current.at)), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                    } else Text(" ", style = PhoneFonts.subheadline)
                }
            }
            plan?.let { shownPlan ->
                val counts = PhoneTaskFacts.planCounts(shownPlan.items)
                FactRow(PhoneMessages.`uiTaskFactsProgress`(), labels) {
                    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                        Text(counts.countWords, style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                        if (counts.skipped > 0) Text(PhoneMessages.`uiTaskFactsPlanSkipped`(`count` = counts.skipped), style = PhoneFonts.micro, color = palette.muted, maxLines = 1)
                        Text("·", style = PhoneFonts.subheadline, color = palette.muted)
                        Text(
                            counts.current ?: if (counts.done == counts.total) PhoneMessages.`uiTaskFactsAllDone`() else PhoneMessages.`uiTaskFactsBetweenItems`(),
                            style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-plan"),
                        )
                        shownPlan.at?.let { at -> Text(PhoneTaskFacts.relativeAge(at, maxOf(now, at)), style = PhoneFonts.micro, color = palette.muted, maxLines = 1) }
                    }
                }
            }
        }
        plan?.let { PlanDots(PhoneTaskFacts.planNodes(it.items)) }
        if (facts.model != null || facts.delivery != null || facts.priority != null) Strip(facts, now)
        Row(Modifier.padding(top = PhoneTheme.space4)) {
            PhoneButton(PhoneMessages.`phoneCrewSummaryOpenTask`(), tag = "open-crew-task") { open(shown) }
        }
    }
}

/** The host's own name for a model the catalog does not name: the id after its provider. */
internal fun modelTail(model: String): String = model.substringAfter('/')

/** How wide the widest label is, in pixels, of every row this task can take, shown yet or not, so a row the record's read adds moves none of the others. */
@Composable
private fun widestLabel(task: PhoneTask): Int {
    val measurer = rememberTextMeasurer()
    val labels = listOf(PhoneMessages.`uiTaskFactsTask`(), PhoneMessages.`uiTaskFactsProject`(), PhoneMessages.`uiTaskFactsNow`(), PhoneMessages.`uiTaskFactsProgress`()) +
        if (task.program == true) listOf(PhoneMessages.`crewSummaryParts`(), PhoneMessages.`crewSummaryRunning`()) else emptyList()
    return labels.maxOf { measurer.measure(it.uppercase(), PhoneFonts.micro, maxLines = 1).size.width }
}

/**
 * One fact: its small label in a side column on the first line of its value, its value beside it. The column is as wide
 * as the `widest` label, so every value starts at one edge and no label loses its end (INF-17253). It keeps the desktop's
 * 66 dp where the labels are shorter, and takes no more than a third of the row, where a longer label ends in an
 * ellipsis, as the iPhone's `PhoneFactRow`.
 */
@Composable
private fun FactRow(label: String, widest: Int, value: @Composable () -> Unit) {
    val column = Modifier.layout { words, row ->
        val placed = words.measure(Constraints.fixedWidth(max(LABEL_WIDTH.roundToPx(), min(widest, row.maxWidth / 3))))
        layout(placed.width, placed.height) { placed.placeRelative(0, 0) }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(LABEL_GAP)) {
        FactLabel(label, Modifier.alignByBaseline().then(column), TextOverflow.Ellipsis)
        Box(Modifier.weight(1f).alignByBaseline()) { value() }
    }
}

@Composable
private fun FactLabel(text: String, modifier: Modifier = Modifier, overflow: TextOverflow = TextOverflow.Clip) {
    Text(text.uppercase(), style = PhoneFonts.micro, color = LocalPalette.current.muted, maxLines = 1, overflow = overflow, modifier = modifier)
}

/** Reviewing, Part of and Blocked by: a small label, then each key, which shows that task here. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KeyRow(label: String, tag: String, keys: @Composable () -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().padding(bottom = 10.dp).testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, style = PhoneFonts.micro, color = LocalPalette.current.muted)
        keys()
    }
}

/**
 * A task's key that shows that task in the summary. It keeps its text's height so a wrapped row of keys stays close, as
 * on the iPhone: Compose already widens a touch on a node smaller than the 48 dp minimum touch target.
 */
@Composable
private fun KeyButton(key: String, show: () -> Unit) {
    Box(Modifier.clickable(role = Role.Button, onClick = show), contentAlignment = Alignment.Center) {
        Text(key, style = PhoneFonts.micro, color = LocalPalette.current.secondary)
    }
}

/** A program's parts: the counts, one bar with each state's share, and each running part's key. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Parts(program: PhoneTask, tasks: List<PhoneTask>, labels: Int, show: (PhoneTask) -> Unit) {
    val palette = LocalPalette.current
    val parts = tasks.filter { it.parentId == program.id && it.kind == "work" && it.reviewOf == null && it.status != "dropped" }
        .sortedWith(compareBy<PhoneTask>({ it.createdAt }, { it.key }))
    val finished = parts.count { it.status == "done" }
    val running = parts.filter { it.status == "active" }
    val waiting = parts.count { it.status == "open" }
    val total = finished + running.size + waiting
    if (total == 0) return
    Column(Modifier.padding(bottom = 10.dp)) {
        FactRow(PhoneMessages.`crewSummaryParts`(), labels) {
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(
                    PhoneMessages.`crewPartsCount`(`finished` = PhoneCardLinks.number(finished), `running` = PhoneCardLinks.number(running.size), `waiting` = PhoneCardLinks.number(waiting)),
                    style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-program-counts"),
                )
                Row(Modifier.fillMaxWidth().height(3.dp).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    for ((part, count) in listOf("finished" to finished, "running" to running.size, "waiting" to waiting).filter { it.second > 0 }) {
                        val shape = RoundedCornerShape(2.dp)
                        val bar = Modifier.weight(count.toFloat()).height(3.dp)
                        Box(if (part == "waiting") bar.border(1.dp, palette.lineStrong, shape) else bar.background(if (part == "finished") palette.muted else palette.accent, shape))
                    }
                }
            }
        }
        if (running.isNotEmpty()) {
            Spacer(Modifier.height(ROW_GAP))
            FactRow(PhoneMessages.`crewSummaryRunning`(), labels) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (part in running) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            KeyButton(part.key) { show(part) }
                            part.place?.where?.takeIf { it.isNotEmpty() }?.let { Text(" $it", style = PhoneFonts.micro, color = palette.muted) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The footer, one row that never wraps: the model with its level's badge, then the change with its checks as one state
 * and its time (`#612 passed in 14m`), as on the iPhone (INF-2528). `ModelThenChange` says what gives way, and in which
 * order; the badge and a pull request's number never do. A priority other than normal and a review's verdict take a
 * second row.
 */
@Composable
private fun Strip(facts: PhoneTaskFacts, now: Double) {
    val palette = LocalPalette.current
    val change = facts.delivery?.change
    val checks = facts.delivery?.checks
    val review = facts.delivery?.review
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(palette.line).testTag("crew-summary-line"))
        Spacer(Modifier.height(10.dp))
        Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            if (facts.model != null || change != null || checks != null) {
                val numbered = change?.pullRequest == true
                ModelThenChange(numbered) {
                    facts.model?.let { model ->
                        FactLabel(PhoneMessages.`uiTaskFactsModel`(), Modifier.layoutId(FooterPart.ModelLabel))
                        Text(model, style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.layoutId(FooterPart.Model).testTag("crew-summary-model"))
                        facts.tier?.let { Box(Modifier.layoutId(FooterPart.Badge)) { SlotBadge(it) } }
                    }
                    if (change != null || checks != null) {
                        FactLabel(change?.noun ?: PhoneMessages.`uiTaskFactsChecks`(), Modifier.layoutId(FooterPart.ChangeLabel), TextOverflow.Ellipsis)
                        Row(Modifier.layoutId(FooterPart.Change), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                            // A Row measures its weighted part last, so the part with the weight is the one that gives way.
                            val givesWay = Modifier.weight(1f, fill = false)
                            change?.let {
                                Text(it.label ?: it.noun, style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                    modifier = (if (numbered) Modifier else givesWay).testTag("crew-summary-change"))
                            }
                            checks?.let {
                                Row(if (numbered) givesWay else Modifier, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                    FactDot(it.dot)
                                    Text(it.stateWords(now), style = PhoneFonts.subheadline, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false).testTag("crew-summary-checks"))
                                }
                            }
                        }
                    }
                }
            }
            if (facts.priority != null || review != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
                    facts.priority?.let { priority ->
                        FactCell(PhoneMessages.`uiTaskFactsPriority`()) {
                            Text(priority, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-priority"))
                        }
                    }
                    review?.let {
                        FactCell(PhoneMessages.`uiTaskFactsReview`()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                FactDot(it.dot)
                                Text(it.words, style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("crew-summary-review"))
                            }
                        }
                    }
                }
            }
        }
    }
}

private enum class FooterPart { ModelLabel, Model, Badge, ChangeLabel, Change }

/**
 * The footer's first row: the model's cell, then the change's, each its label over its value and as wide as its own words
 * while both fit. Where they do not, the model's name gives way first, down to its label's width (INF-17018). A branch's
 * name gives way next. A pull request's number never does (INF-17238): the change's label ends in an ellipsis over its
 * value, then the model's name goes on down to its ellipsis alone, and only then do the checks' words end in one.
 * `PhoneFooterRow` is the iPhone's.
 */
@Composable
private fun ModelThenChange(numbered: Boolean, content: @Composable () -> Unit) {
    // i18n-exempt: the ellipsis a cut name ends in, measured and never shown
    val ellipsis = rememberTextMeasurer().measure("…", PhoneFonts.subheadline).size.width
    Layout(content) { parts, constraints ->
        fun part(id: FooterPart) = parts.firstOrNull { it.layoutId == id }
        fun whole(id: FooterPart) = part(id)?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val gap = PhoneTheme.space4.roundToPx()
        val beforeBadge = PhoneTheme.space2.roundToPx()
        val belowLabel = VALUE_GAP.roundToPx()
        val room = constraints.maxWidth
        val hasModel = part(FooterPart.Model) != null
        val hasChange = part(FooterPart.Change) != null
        val name = whole(FooterPart.Model)
        val label = whole(FooterPart.ModelLabel)
        val badge = if (part(FooterPart.Badge) == null) 0 else beforeBadge + whole(FooterPart.Badge)
        fun modelCell(kept: Int) = max(label, min(name, kept) + badge)
        fun besideModel(kept: Int) = if (hasModel) room - gap - modelCell(kept) else room
        val value = whole(FooterPart.Change)
        val free = besideModel(label)
        val change = min(max(whole(FooterPart.ChangeLabel), value), if (numbered) max(free, min(value, besideModel(ellipsis))) else free).coerceAtLeast(0)
        val model = min(modelCell(name), if (hasChange) room - gap - change else room).coerceAtLeast(0)

        fun measured(id: FooterPart, width: Int) = part(id)?.measure(Constraints(maxWidth = max(0, width)))
        val modelLabel = measured(FooterPart.ModelLabel, model)
        val modelName = measured(FooterPart.Model, model - badge)
        val modelBadge = measured(FooterPart.Badge, model)
        val changeLabel = measured(FooterPart.ChangeLabel, change)
        val changeValue = measured(FooterPart.Change, change)
        val modelLine = max(modelName?.height ?: 0, modelBadge?.height ?: 0)
        val modelTop = (modelLabel?.height ?: 0) + belowLabel
        val changeTop = (changeLabel?.height ?: 0) + belowLabel
        val changeStart = if (hasModel) model + gap else 0
        val width = if (hasChange) changeStart + change else model
        val height = max(if (hasModel) modelTop + modelLine else 0, if (hasChange) changeTop + changeValue!!.height else 0)
        layout(width.coerceIn(constraints.minWidth, room), height.coerceIn(constraints.minHeight, constraints.maxHeight)) {
            modelLabel?.placeRelative(0, 0)
            modelName?.let { it.placeRelative(0, modelTop + (modelLine - it.height) / 2) }
            modelBadge?.let { it.placeRelative(modelName!!.width + beforeBadge, modelTop + (modelLine - it.height) / 2) }
            changeLabel?.placeRelative(changeStart, 0)
            changeValue?.placeRelative(changeStart, changeTop)
        }
    }
}

@Composable
internal fun FactCell(label: String, modifier: Modifier = Modifier, value: @Composable () -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(VALUE_GAP)) {
        FactLabel(label)
        value()
    }
}

/** A fact cell's state at 10 dp, as the Mac's FactDot: a disc with a tick, cross or bang, or a ring. */
@Composable
internal fun FactDot(state: String) {
    val palette = LocalPalette.current
    Canvas(Modifier.size(10.dp).clearAndSetSemantics {}) {
        val unit = size.width / 10f
        val center = Offset(5 * unit, 5 * unit)
        val fill: Color = when (state) {
            "ok" -> palette.ok
            "failed" -> palette.danger
            "warn" -> palette.warning
            else -> {
                drawCircle(if (state == "running") palette.accent else palette.idle, 4 * unit, center, style = Stroke(1.5f * unit))
                return@Canvas
            }
        }
        drawCircle(fill, 4.5f * unit, center)
        val mark = Path()
        when (state) {
            "ok" -> { mark.moveTo(3 * unit, 5.2f * unit); mark.lineTo(4.4f * unit, 6.6f * unit); mark.lineTo(7.2f * unit, 3.7f * unit) }
            "failed" -> {
                mark.moveTo(3.4f * unit, 3.4f * unit); mark.lineTo(6.6f * unit, 6.6f * unit)
                mark.moveTo(6.6f * unit, 3.4f * unit); mark.lineTo(3.4f * unit, 6.6f * unit)
            }
            else -> { mark.moveTo(5 * unit, 2.6f * unit); mark.lineTo(5 * unit, 5.6f * unit); mark.moveTo(5 * unit, 7.2f * unit); mark.lineTo(5 * unit, 7.4f * unit) }
        }
        drawPath(mark, palette.surface, style = Stroke(1.4f * unit, cap = StrokeCap.Round))
    }
}

/** The level - On demand, Hard, Normal, Simple - as four rising bars and its word, in the level's own color. */
@Composable
internal fun SlotBadge(slot: String) {
    val palette = LocalPalette.current
    val (label, color) = when (slot) {
        "premium" -> PhoneMessages.`uiSlotPremium`() to palette.slotPremium
        "high" -> PhoneMessages.`uiSlotHigh`() to palette.slotHigh
        "low" -> PhoneMessages.`uiSlotLow`() to palette.slotLow
        else -> PhoneMessages.`uiSlotMedium`() to palette.slotMedium
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        SlotBars(slot)
        Text(label.uppercase(), style = PhoneFonts.micro, fontWeight = FontWeight.Medium, color = color, maxLines = 1)
    }
}

/** The badge's bars alone, in the level's color: a menu row names the level beside them. */
@Composable
internal fun SlotBars(slot: String) {
    val palette = LocalPalette.current
    val (color, bars) = when (slot) {
        "premium" -> palette.slotPremium to 4
        "high" -> palette.slotHigh to 3
        "low" -> palette.slotLow to 1
        else -> palette.slotMedium to 2
    }
    Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.Bottom) {
        for (i in 0 until 4) Box(Modifier.width(3.dp).height((4 + i * 2).dp).background(if (i < bars) color else palette.raised, RoundedCornerShape(1.dp)))
    }
}

/**
 * The plan on the line (PlanDots): one dot per item with its short label under it, the line filled in behind the
 * finished dots. Past eight dots the labels stagger above and below. A row of labels is as tall as its words, which grow
 * with the phone's text size, so they stay clear of the dots and of the footer's line (INF-17262).
 */
@Composable
private fun PlanDots(nodes: List<PhoneTaskFacts.PlanNode>) {
    val palette = LocalPalette.current
    val stagger = nodes.size > 8
    BoxWithConstraints(
        Modifier.fillMaxWidth().padding(top = 8.dp, start = 2.dp, end = 2.dp)
            .testTag("crew-summary-plan-dots").clearAndSetSemantics {},
    ) {
        val column = maxWidth / maxOf(1, nodes.size)
        // A canvas draws from the left in every language, while the labels' offset starts where reading does, so in a
        // right-to-left language the dots and their line are turned over to stand with their labels (INF-17292).
        val turn = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
        Column {
            if (stagger) PlanLabels(nodes, column, above = true)
            Canvas(Modifier.fillMaxWidth().height(12.dp).scale(scaleX = turn, scaleY = 1f)) {
                val step = size.width / maxOf(1, nodes.size)
                val y = 6.dp.toPx()
                nodes.forEachIndexed { index, node ->
                    val center = step * (index + 0.5f)
                    if (index > 0) {
                        drawLine(if (nodes[index - 1].state == "done") palette.muted else palette.lineStrong,
                            Offset(center - step + 6.dp.toPx(), y), Offset(center - 6.dp.toPx(), y), 1.dp.toPx())
                    }
                    val unit = 12.dp.toPx() / 16f
                    when (node.state) {
                        "skipped" -> drawLine(palette.muted, Offset(center - 4 * unit, y), Offset(center + 4 * unit, y), 1.5f * unit, StrokeCap.Round)
                        "done" -> drawCircle(palette.secondary, 4 * unit, Offset(center, y))
                        "current" -> {
                            drawCircle(palette.accentDim, 5 * unit, Offset(center, y))
                            drawCircle(palette.accent, 5 * unit, Offset(center, y), style = Stroke(1.8f * unit))
                        }
                        else -> drawCircle(palette.idle, 4 * unit, Offset(center, y), style = Stroke(1.2f * unit))
                    }
                }
            }
            PlanLabels(nodes, column, above = false)
        }
    }
}

/**
 * One row of the plan's short labels, each in the column of its dot: every label, or past eight dots every other one,
 * with two columns of room. The plan's first and last labels then begin and end with the line, half a column off their
 * dots, so each ends its room where the words beside it in its row begin (INF-17316).
 */
@Composable
private fun PlanLabels(nodes: List<PhoneTaskFacts.PlanNode>, column: Dp, above: Boolean) {
    val palette = LocalPalette.current
    val stagger = nodes.size > 8
    val style = PhoneFonts.caption.ownDirection()
    fun weight(node: PhoneTaskFacts.PlanNode) = if (node.state == "current") FontWeight.Medium else FontWeight.Normal
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    fun wordsWidth(node: PhoneTaskFacts.PlanNode) =
        with(density) { measurer.measure(node.short, style.copy(fontWeight = weight(node)), maxLines = 1).size.width.toDp() }
    Box(Modifier.fillMaxWidth().heightIn(min = 15.dp)) {
        for ((index, node) in nodes.withIndex().filter { (index) -> above == (stagger && index % 2 == 0) }) {
            val widest = if (stagger) column * 2 - LABELS_APART else column - 4.dp
            val first = stagger && index == 0
            val last = stagger && index == nodes.size - 1
            val beside = if (first) nodes[2] else if (last) nodes[index - 2] else null
            val room = if (beside == null) widest
                else minOf(widest, column * 2.5f - minOf(widest, wordsWidth(beside)) / 2 - LABELS_APART)
            val left = when {
                first -> 0.dp
                last -> column * (index + 1) - room
                else -> column * index + column / 2 - room / 2
            }
            Text(
                node.short, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis,
                textAlign = if (first) leadingSide() else if (last) trailingSide() else TextAlign.Center,
                fontWeight = weight(node),
                color = when (node.state) { "current" -> palette.text; "done" -> palette.secondary; else -> palette.muted },
                modifier = Modifier.offset(x = left).width(room),
            )
        }
    }
}

/** The least room between two labels of a staggered row. */
private val LABELS_APART = 6.dp
private val LABEL_WIDTH = 66.dp
private val LABEL_GAP = 10.dp
private val ROW_GAP = 6.dp
private val VALUE_GAP = 5.dp
