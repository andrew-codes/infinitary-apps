package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.launch

/**
 * From the link, the Mac's LinkInputPanel on the phone (docs/card-links.md, "What came in from the link"; docs/android.md,
 * "Sharing a card as a link"): every vote with who cast it and every note with its place on the card, Use in my reply and
 * Remove, then what sits on an earlier version. Every word here was typed by someone with the link and is drawn as text;
 * names are what people typed and are never checked. It reads the card's input on opening and again on each change.
 * `onUse` takes a note's quote, which goes where the person's own unsent words for the card are.
 */
@Composable
internal fun LinkInputSheet(session: PhoneSession, cardId: String, onUse: (String) -> Unit, onClose: () -> Unit) {
    val counts by session.cardLinkCounts.collectAsState()
    val revision = counts[cardId]?.revision
    var input by remember { mutableStateOf<PhoneCardLinks.Input?>(null) }
    var failed by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(cardId, revision) { session.cardLinkInput(cardId)?.let { input = it } }
    PhoneSheet(frosted = false, onClose = onClose, tall = true) {
        LinkInputSheetBody(
            input, failed, removing,
            onUse = { note -> onUse(PhoneCardLinks.noteQuote(note)); onClose() },
            onRemove = { note ->
                removing = note.id
                failed = false
                scope.launch {
                    try {
                        if (session.removeLinkNote(cardId, note.id)) session.cardLinkInput(cardId)?.let { input = it } else failed = true
                    } finally { removing = null }
                }
            },
            onClose = onClose,
        )
    }
}

/** From the link's content, drawn from the card's input alone, as the sheet shows it and its pictures draw it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LinkInputSheetBody(
    input: PhoneCardLinks.Input?,
    failed: Boolean,
    removing: String?,
    onUse: (PhoneCardLinks.Note) -> Unit,
    onRemove: (PhoneCardLinks.Note) -> Unit,
    onClose: () -> Unit,
) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space4)
            .padding(bottom = PhoneTheme.space5).testTag("link-input-sheet"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
    ) {
        Row(Modifier.fillMaxWidth().padding(top = PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            Text(PhoneMessages.`cardLinkInputTitle`(), style = PhoneFonts.headline, color = palette.text,
                modifier = Modifier.weight(1f).semantics { heading() })
            PhoneButton(PhoneMessages.`shareClose`(), tag = "link-input-close", onClick = onClose)
        }
        Text(PhoneMessages.`cardLinkInputLead`(), style = PhoneFonts.subheadline, color = palette.secondary)
        if (failed) Text(PhoneMessages.`cardLinkNoteRemoveFailed`(), style = PhoneFonts.subheadline, color = palette.danger,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("link-input-failed"))
        if (input == null) return@Column
        if (input.empty) {
            Text(PhoneMessages.`cardLinkInputEmpty`(), style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("link-input-empty"))
            return@Column
        }
        val questions = input.questions.filter { it.options.isNotEmpty() }
        if (questions.isNotEmpty() || input.buttons.isNotEmpty()) Column(Modifier.testTag("link-input-votes"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Heading(PhoneMessages.`cardLinkInputVotes`())
            for (question in questions) Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                for (option in question.options) VoteRow(option)
            }
            if (input.buttons.isNotEmpty()) {
                Text(PhoneMessages.`shareWhatWouldYouDo`(), style = PhoneFonts.subheadline, color = palette.secondary)
                for (button in input.buttons) VoteRow(button)
            }
        }
        Notes(input.now, PhoneMessages.`shareNotesHeading`(), removing, onUse, onRemove)
        if (input.earlier.isNotEmpty() || input.earlierVotes.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            Heading(PhoneMessages.`shareEarlierVersion`())
            for (vote in input.earlierVotes) VoteRow(vote)
            Notes(input.earlier, null, removing, onUse, onRemove)
        }
    }
}

@Composable
private fun Heading(words: String) {
    Text(words, style = PhoneFonts.headline, color = LocalPalette.current.text, modifier = Modifier.semantics { heading() })
}

/** One option or button with its count, and who voted for it underneath. */
@Composable
private fun VoteRow(vote: PhoneCardLinks.Counted) {
    val palette = LocalPalette.current
    Column(Modifier.fillMaxWidth().testTag("link-input-vote"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(vote.label, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text, modifier = Modifier.weight(1f))
            Text(PhoneCardLinks.number(vote.count), style = PhoneFonts.mono, color = palette.text)
        }
        if (vote.voters.isNotEmpty()) Text(PhoneCardLinks.votersWords(vote.voters), style = PhoneFonts.caption, color = palette.secondary)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Notes(
    notes: List<PhoneCardLinks.Note>, heading: String?, removing: String?,
    onUse: (PhoneCardLinks.Note) -> Unit, onRemove: (PhoneCardLinks.Note) -> Unit,
) {
    if (notes.isEmpty()) return
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Column(Modifier.fillMaxWidth().testTag("link-input-notes"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        heading?.let { Heading(it) }
        for (note in notes) Column(
            Modifier.fillMaxWidth().background(palette.background, shape).border(1.dp, palette.line, shape)
                .padding(horizontal = PhoneTheme.space3, vertical = PhoneTheme.space2).testTag("link-input-note"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            Text(PhoneCardLinks.placeWords(note), style = PhoneFonts.caption, color = palette.secondary)
            NoteText(note)
            if (note.replies.isNotEmpty()) Row(Modifier.height(IntrinsicSize.Min)) {
                Box(Modifier.width(2.dp).fillMaxHeight().background(palette.line))
                Column(Modifier.padding(start = PhoneTheme.space3), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                    for (reply in note.replies) NoteText(reply)
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                PhoneButton(PhoneMessages.`cardLinkNoteUse`(), tag = "link-input-use") { onUse(note) }
                PhoneButton(PhoneMessages.`cardLinkNoteRemove`(), tag = "link-input-remove", enabled = removing == null || removing == note.id) { onRemove(note) }
            }
        }
    }
}

/** A note's writer and words, each drawn as plain text. */
@Composable
private fun NoteText(note: PhoneCardLinks.Note) {
    val palette = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(PhoneCardLinks.voterWords(note.voter), style = PhoneFonts.subheadline, fontWeight = FontWeight.Medium, color = palette.text,
            modifier = Modifier.testTag("link-input-voter"))
        Text(note.text, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text, modifier = Modifier.testTag("link-input-text"))
    }
}
