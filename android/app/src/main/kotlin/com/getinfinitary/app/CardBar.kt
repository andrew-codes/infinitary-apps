package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.ScrollState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTheirs
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.isNull
import com.getinfinitary.kit.text

/** The bar's one line: Android's touch row, the height of the minus, as the iPhone's bar keeps its 44 points. */
internal val CARD_BAR = 48.dp

/**
 * INF-6136 on Android, the iPhone's `bar`: the one line of a card that stays in place on an upright phone, holding the
 * kind of card, its review and quick marks, its task's key and where the task runs, which shortens first, then a shared
 * card's count and the card menu (`CardShareControls`), Report on a card a model wrote and the minus, all centred on one
 * line. The title, body, thread, reply and choices scroll beneath it. `links` and `counts` are the computer's, given
 * here only where the bar is drawn without one.
 */
@Composable
internal fun CardBar(
    session: PhoneSession, card: PhoneCard, enabled: Boolean, onPutAside: () -> Unit,
    links: PhoneCardLinks.View? = session.cardLinks.collectAsState().value,
    counts: PhoneCardLinks.Counts? = session.cardLinkCounts.collectPart(card.id) { it[card.id] }.value,
    /** The captain's full-screen cards: the pager's count, which the bar shows while the pager's pill has stepped aside. */
    count: String? = null,
) {
    val palette = LocalPalette.current
    val taskId = card.aboutTaskId
    // The computer sends a live card's task by its id; the key comes from the board, and only that key's own change
    // redraws the bar, never another task's move.
    val key by session.taskBoard.collectPart(taskId) { board -> taskId?.let { id -> board?.tasks?.firstOrNull { it.id == id }?.key } }
    Row(
        Modifier.fillMaxWidth().heightIn(min = CARD_BAR).padding(start = PhoneTheme.space4, end = PhoneTheme.space2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            CardKind(card)
            if (card.reviewTaskId != null) {
                Text(PhoneCardWords.reviewFinding, style = PhoneFonts.caption, color = palette.warning, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            // INF-4344: the app's Quick answer mark on a crewmate's card from a task sorted as a quick answer.
            if (card.value["quick"].flag) {
                Text(
                    PhoneMessages.`cardQuickAnswer`(), style = PhoneFonts.micro, color = palette.secondary, maxLines = 1,
                    modifier = Modifier.border(1.dp, palette.line, CircleShape).padding(horizontal = 6.dp, vertical = 2.dp).testTag("card-quick"),
                )
            }
            // The key of a task on the board opens its record, as the iPhone's does; a key the board does not hold reads as words.
            val openTask = LocalCardOpeners.current?.task
            (key ?: card.value["taskKey"].text)?.let {
                val opens = key != null && taskId != null && openTask != null
                val hint = PhoneMessages.`phoneCardsTaskKeyHint`()
                Text(it, style = PhoneFonts.mono, color = palette.secondary, maxLines = 1, modifier = Modifier
                    .then(if (opens) Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClickLabel = hint) { openTask(taskId) }
                        .wrapContentHeight() else Modifier)
                    .testTag("card-task-key"))
            }
            card.value["place"].text?.let {
                Text(
                    it, style = PhoneFonts.mono.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false).testTag("card-place"),
                )
            }
        }
        if (count != null) Text(count, style = PhoneFonts.mono, color = palette.secondary, maxLines = 1,
            modifier = Modifier.padding(horizontal = PhoneTheme.space2).testTag("card-head-count"))
        CardShareControls(session, card, links, counts)
        CardSizeButton()
        CardReportButton(session, card)
        // The card's one leave control: it puts the card aside, waiting on its task's row, or hides a past card. A tap
        // the card's scroll or the row took still lands (`tapThroughScroll`).
        IconButton(
            onClick = onPutAside, enabled = enabled,
            modifier = Modifier.size(CARD_BAR).tapThroughScroll(enabled = enabled, onTap = onPutAside).testTag("card-aside")
                .semantics { contentDescription = if (card.isPast) PhoneCardWords.panelLeave else PhoneMessages.`phoneRecordCardAside`() },
        ) {
            Icon(PhoneIcons.minus, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
        }
    }
}

/**
 * INF-16705: someone else's pull request the card is about, named by its author, as the Mac's head names it. It leads
 * the head's first line, under the bar, since a 320-wide bar's kind, key and controls leave it no width; it shortens in
 * the middle, as the iPhone's does, so a long handle keeps "pull request".
 */
@Composable
internal fun CardTheirsChip(theirs: PhoneTheirs, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    Text(
        theirs.label, style = PhoneFonts.micro, color = palette.secondary, maxLines = 1, overflow = TextOverflow.MiddleEllipsis,
        modifier = modifier.border(1.dp, palette.line, CircleShape).padding(horizontal = 6.dp, vertical = 2.dp)
            .semantics { contentDescription = "${theirs.label}. ${theirs.rest}" }.testTag("card-theirs"),
    )
}

/** The kind of card in the Mac's chip: Past, Ended, Attention in the danger color, Note or Decision, as the iPhone's `kind`. */
@Composable
private fun CardKind(card: PhoneCard) {
    val palette = LocalPalette.current
    val attention = !card.isPast && card.author == "host"
    val ended = !card.isPast && !card.value["ended"].isNull
    val words = when {
        card.isPast -> PhoneMessages.`cardPastMark`()
        ended -> PhoneMessages.`uiCardKindEnded`()
        attention -> PhoneMessages.`uiCardKindAttention`()
        card.actions.isEmpty() -> PhoneMessages.`uiCardKindNote`()
        else -> PhoneMessages.`uiCardKindDecision`()
    }
    val color = when {
        attention -> palette.danger
        card.actions.isEmpty() || card.isPast -> palette.secondary
        else -> palette.accent
    }
    Text(
        words, style = PhoneFonts.micro, color = color, maxLines = 1,
        modifier = Modifier.background(palette.background, RoundedCornerShape(PhoneTheme.controlRadius))
            .padding(horizontal = PhoneTheme.space2, vertical = 4.dp).testTag("card-kind"),
    )
}

/**
 * The card's light line inside its top, drawn over whatever is under it, so the bar keeps its whole 48 dp below the
 * card's top edge.
 */
internal fun Modifier.cardEdge(height: Dp, color: Color): Modifier = drawWithContent {
    drawContent()
    drawRect(color, size = Size(size.width, height.toPx()))
}

/**
 * The line at the foot of the bar while the card's scroller runs under it, as the iPhone's scroller draws its band
 * under the bar; read at draw time, so a scroll redraws only the line.
 */
internal fun Modifier.underBar(scroll: ScrollState, shown: Boolean, color: Color): Modifier = drawWithContent {
    drawContent()
    if (shown && scroll.value > 0) drawLine(color, Offset(0f, 0f), Offset(size.width, 0f), strokeWidth = 1.dp.toPx())
}
