package com.getinfinitary.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneAskList
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskGroup
import com.getinfinitary.kit.PhoneTaskList
import com.getinfinitary.kit.PhoneWords

/** The Tasks tab's switch, Tasks and Your asks, the iPhone's `PhoneTasksSwitch` (docs/ios.md, "Your asks"). */
@Composable
fun TasksSwitch(asks: Boolean, pick: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    SingleChoiceSegmentedButtonRow(
        modifier.testTag("tasks-show").semantics { contentDescription = PhoneMessages.`shellConversationShow`() },
    ) {
        val choices = listOf(false to PhoneMessages.`phoneTabTasks`(), true to PhoneMessages.`nowPanelBoardViewAsks`())
        choices.forEachIndexed { index, (choice, label) ->
            SegmentedButton(
                selected = asks == choice, onClick = { pick(choice) },
                shape = SegmentedButtonDefaults.itemShape(index, choices.size),
                colors = SegmentedButtonDefaults.colors(
                    activeContainerColor = palette.accentDim, activeContentColor = palette.text,
                    inactiveContainerColor = palette.panel, inactiveContentColor = palette.secondary,
                    activeBorderColor = palette.line, inactiveBorderColor = palette.line,
                ),
                icon = {},
                modifier = Modifier.testTag(if (choice) "tasks-show-asks" else "tasks-show-tasks"),
            ) { Text(label, style = PhoneFonts.subheadline, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/**
 * Your asks, the iPhone's `PhoneAskRows`: each message of the captain's that started work, newest first, with its tasks
 * under it, as the Mac's task board lists them (`PhoneAskList`). `list` is null until the computer's answer and the
 * board's closed rows are both read.
 */
@Composable
fun AsksList(list: PhoneAskList?, narrowed: Boolean, toggle: (String) -> Unit, open: (PhoneTask) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    if (list == null) return
    if (list.isEmpty) {
        Box(Modifier.fillMaxWidth().padding(PhoneTheme.space5), contentAlignment = Alignment.Center) {
            Text(
                if (narrowed) PhoneMessages.`phoneTasksNoMatch`() else PhoneMessages.`nowPanelBoardEmptyAsks`(),
                style = PhoneFonts.callout, color = palette.secondary, modifier = Modifier.testTag("asks-empty"),
            )
        }
        return
    }
    val scroll = rememberListAtTop()
    PhoneMotion.Scroll(scroll)
    LazyColumn(
        modifier.fillMaxWidth().testTag("asks-list"), state = scroll,
        contentPadding = PaddingValues(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
    ) {
        items(list.rows, key = { it.id }) { row ->
            Column(Modifier.fillMaxWidth().padding(top = PhoneTheme.space3, bottom = PhoneTheme.space2)) {
                Column(
                    Modifier.fillMaxWidth().padding(bottom = 4.dp).semantics(mergeDescendants = true) { heading() }.testTag("ask-${row.id}"),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                        Text(PhoneMessages.`nowPanelBoardAskedAt`(`when` = PhoneFormats.since(row.at)), style = PhoneFonts.caption,
                            color = palette.secondary, modifier = Modifier.weight(1f))
                        Text(PhoneMessages.`nowPanelBoardAskDone`(`done` = PhoneCardLinks.number(row.done), `total` = PhoneCardLinks.number(row.total)),
                            style = PhoneFonts.mono, color = palette.muted)
                    }
                    Text(row.words, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text, maxLines = 3, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag("ask-words-${row.id}"))
                }
                for (line in row.own) AskTask(line, open)
                row.fold?.let { AskFold(row.id, it, toggle) }
                for (line in row.folded) AskTask(line, open)
            }
            if (row !== list.rows.last()) HorizontalDivider(color = palette.line)
        }
    }
}

@Composable
private fun AskTask(line: PhoneAskList.TaskLine, open: (PhoneTask) -> Unit) {
    val palette = LocalPalette.current
    val task = line.task
    val priority = PhoneTaskList.priority(task)
    val title = buildAnnotatedString {
        val said = PhoneWords.led(task.key, task.shortTitle ?: task.title)
        val end = said.indexOf(' ', said.indexOf(task.key) + task.key.length) + 1
        withStyle(SpanStyle(color = palette.muted, fontFamily = PhoneFonts.data)) { append(said.take(end)) }
        withStyle(SpanStyle(color = if (task.group == PhoneTaskGroup.waiting) palette.text else palette.secondary)) { append(said.drop(end)) }
    }
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button) { open(task) }
            .semantics { contentDescription = listOfNotNull(task.key, task.title, line.note, priority?.word).joinToString(", ") }
            .heightIn(min = 44.dp).padding(vertical = PhoneTheme.space2).testTag("ask-task-${task.id}"),
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.width(20.dp).padding(top = 5.dp), contentAlignment = Alignment.Center) { TaskMark(line.status) }
        Spacer(Modifier.width(PhoneTheme.space3))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                priority?.let {
                    TaskPriorityMark(it, named = false, modifier = Modifier.padding(top = 5.dp))
                    Spacer(Modifier.width(PhoneTheme.space2))
                }
                Text(title, style = PhoneFonts.body, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
            Text(line.note, style = PhoneFonts.mono.ownDirectionFromLeading(), color = palette.muted)
        }
    }
}

/** An ask's done work, folded into one line a tap opens and closes; closed, it names what it holds. */
@Composable
private fun AskFold(ask: String, fold: PhoneAskList.Fold, toggle: (String) -> Unit) {
    val palette = LocalPalette.current
    val count = PhoneMessages.`nowPanelBoardAskFold`(`count` = fold.count)
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button) { toggle(ask) }
            .semantics {
                contentDescription = count
                stateDescription = if (fold.open) PhoneMessages.`phoneTasksGroupExpanded`() else PhoneMessages.`phoneTasksGroupCollapsed`()
            }
            .heightIn(min = 44.dp).padding(start = 20.dp + PhoneTheme.space3).testTag("ask-fold-$ask"),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        Text(count, style = PhoneFonts.mono, color = palette.secondary)
        Text(if (fold.open) "" else fold.keys, style = PhoneFonts.mono, color = palette.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f))
        Icon(if (fold.open) PhoneIcons.chevronDown else PhoneIcons.rowChevron, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(14.dp))
    }
}
