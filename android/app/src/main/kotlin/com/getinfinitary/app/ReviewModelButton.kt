package com.getinfinitary.app

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReviewModels
import com.getinfinitary.kit.PhoneReviewPick
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement

/** What a card's review buttons need for their model menu, on a computer that reads a pick (`review-model-menu`). */
class ReviewModelChoices(
    /** The pick a button shows and its press carries. */
    val pick: (JsonElement) -> PhoneReviewPick?,
    /** Reads what the menu lists for a button, by the button's id. */
    val read: suspend (String) -> JsonElement,
    val choose: (PhoneReviewPick?) -> Unit,
)

private val CHEVRON = 34.dp
private val CHEVRON_TOUCH = 48.dp
private val HAIRLINE_INSET = 8.dp

/**
 * A review button with its model menu, the Mac's `ReviewModelSplit`: one pill whose border wraps the words and a chevron,
 * parted by a hairline. A tap on the words presses the button; the chevron, and a long press on the words, open the menu.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ReviewModelButton(
    id: String,
    label: String,
    choices: ReviewModelChoices,
    pick: PhoneReviewPick?,
    primary: Boolean,
    danger: Boolean,
    muted: Boolean,
    enabled: Boolean,
    armed: Boolean,
    onPress: () -> Unit,
) {
    val palette = LocalPalette.current
    var open by remember(id) { mutableStateOf(false) }
    val color = choiceWords(palette, primary, danger, muted)
    val words = pick?.words(label)?.let { (before, name, after) ->
        buildAnnotatedString {
            append(before)
            withStyle(SpanStyle(color = if (primary || muted) color else palette.accent)) { append(name) }
            append(after)
        }
    } ?: AnnotatedString(label)
    val chevronLabel = PhoneMessages.`cardReviewModelChevron`(label)
    val hairline = if (primary && !muted) palette.onAccent.copy(alpha = 0.35f) else palette.line
    val wordsTouch = remember { MutableInteractionSource() }
    val chevronTouch = remember { MutableInteractionSource() }
    Box(Modifier.sizeIn(minHeight = 48.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier.choiceFace(palette, primary, danger, muted, chosen = false, armed = armed, enabled = enabled)
                .drawBehind {
                    val x = if (layoutDirection == LayoutDirection.Ltr) size.width - CHEVRON.toPx() else CHEVRON.toPx()
                    drawLine(hairline, Offset(x, HAIRLINE_INSET.toPx()), Offset(x, size.height - HAIRLINE_INSET.toPx()), 1.dp.toPx())
                }
                .clip(RoundedCornerShape(PhoneTheme.controlRadius)).height(IntrinsicSize.Min)
                .clearAndSetSemantics {},
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f, fill = false).fillMaxHeight().indication(wordsTouch, ripple()), contentAlignment = Alignment.Center) {
                Text(words, style = PhoneFonts.callout.ownDirection(), color = color, textAlign = TextAlign.Center,
                    modifier = Modifier.padding(start = PhoneTheme.space4, end = PhoneTheme.space3, top = PhoneTheme.space2, bottom = PhoneTheme.space2))
            }
            Box(Modifier.width(CHEVRON).fillMaxHeight().indication(chevronTouch, ripple()), contentAlignment = Alignment.Center) {
                Icon(PhoneIcons.chevronDown, contentDescription = null, tint = if (primary || danger || muted) color else palette.secondary, modifier = Modifier.size(16.dp))
            }
        }
        // The touch halves stand over the drawn pill, each a button of its own to a finger, a keyboard and TalkBack. They are
        // taller than the pill, so the pill's own halves draw their presses, inside its border.
        Row(Modifier.matchParentSize()) {
            Box(Modifier.weight(1f).fillMaxHeight().testTag("card-action-$id")
                .semantics {
                    text = words
                    if (armed) stateDescription = PhoneMessages.`uiCallArmed`()
                }
                .combinedClickable(wordsTouch, indication = null, enabled = enabled, role = Role.Button, onLongClickLabel = chevronLabel, onLongClick = { open = true }, onClick = onPress))
            Box(Modifier.width(CHEVRON_TOUCH).fillMaxHeight().testTag("review-model-$id")
                .semantics {
                    contentDescription = chevronLabel
                    stateDescription = pick?.shown ?: PhoneMessages.`recordModelMenuAuto`()
                }
                .clickable(chevronTouch, indication = null, enabled = enabled, role = Role.DropdownList) { open = true })
        }
        if (open) ReviewModelMenu(id, label, choices, pick) { open = false }
    }
}

/**
 * The menu: Auto, then each level, whose row opens its own Auto and models in the menu's place. The levels are read from
 * the computer each time the menu opens.
 */
@Composable
private fun ReviewModelMenu(id: String, label: String, choices: ReviewModelChoices, pick: PhoneReviewPick?, close: () -> Unit) {
    val palette = LocalPalette.current
    var listing by remember { mutableStateOf<PhoneReviewModels.Listing?>(null) }
    var page by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id) {
        listing = try {
            PhoneReviewModels.listing(choices.read(id), id, pick)
        } catch (caught: CancellationException) {
            throw caught
        } catch (caught: Exception) {
            PhoneReviewModels.Listing.Unread(caught.message ?: caught.toString())
        }
    }
    val choose = { picked: PhoneReviewPick? -> close(); choices.choose(picked) }
    val shown = (listing as? PhoneReviewModels.Listing.Levels)?.levels?.firstOrNull { it.id == page }
    DropdownMenu(true, onDismissRequest = close, containerColor = palette.panel,
        modifier = Modifier.sizeIn(minWidth = 240.dp).semantics { testTagsAsResourceId = true }.testTag("review-model-menu")) {
        if (shown != null) {
            DropdownMenuItem(
                text = { Text(shown.heading, style = PhoneFonts.callout.ownDirectionFromLeading(), color = palette.secondary) },
                leadingIcon = { BackChevron(18.dp, palette.secondary) },
                onClick = { page = null }, modifier = Modifier.testTag("review-model-back"),
            )
            HorizontalDivider(color = palette.line)
            ModelRow(shown.auto, choose)
            shown.models.forEach { ModelRow(it, choose) }
            return@DropdownMenu
        }
        Text(PhoneMessages.`cardReviewModelHead`(label), style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary,
            modifier = Modifier.padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2))
        ModelRow(PhoneReviewModels.auto(pick), choose)
        HorizontalDivider(color = palette.line)
        when (val read = listing) {
            null -> ModelRow(PhoneReviewModels.Row("reading", PhoneMessages.`recordModelMenuReading`(), enabled = false), choose)
            is PhoneReviewModels.Listing.Unread ->
                ModelRow(PhoneReviewModels.Row("unread", PhoneMessages.`recordModelMenuUnread`(), detail = read.why, enabled = false), choose)
            is PhoneReviewModels.Listing.Levels -> read.levels.forEach { level ->
                DropdownMenuItem(
                    text = { RowWords(level.title, listOfNotNull(level.chosenTitle), lit = true) },
                    leadingIcon = { SlotBars(level.id) }, trailingIcon = { RowChevron() },
                    onClick = { page = level.id }, modifier = Modifier.testTag("review-model-level-${level.id}"),
                )
            }
        }
    }
}

@Composable
private fun ModelRow(row: PhoneReviewModels.Row, choose: (PhoneReviewPick?) -> Unit) {
    DropdownMenuItem(
        text = { RowWords(row.title, row.under, enabled = row.enabled) },
        leadingIcon = {
            if (row.chosen) Icon(PhoneIcons.check, contentDescription = null, tint = LocalPalette.current.accent, modifier = Modifier.size(18.dp))
        },
        enabled = row.enabled, onClick = { choose(row.pick) },
        modifier = Modifier.semantics { selected = row.chosen }.testTag("review-model-${row.id}"),
    )
}

/** A row's title over the smaller lines that say whose it is, what Auto picks or why it cannot be picked. */
@Composable
private fun RowWords(title: String, under: List<String>, enabled: Boolean = true, lit: Boolean = false) {
    val palette = LocalPalette.current
    Column {
        Text(title, style = PhoneFonts.callout.ownDirectionFromLeading(), color = if (enabled) palette.text else palette.secondary)
        under.forEach { Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = if (lit) palette.accent else palette.secondary) }
    }
}
