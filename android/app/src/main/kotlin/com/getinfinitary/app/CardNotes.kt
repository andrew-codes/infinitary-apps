package com.getinfinitary.app

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardDrafts
import com.getinfinitary.kit.PhoneCardNotes
import com.getinfinitary.kit.PhoneLimits
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement

/**
 * INF-3296's phone piece on Android, the iPhone's `PhoneNotePick`: a part of a card's body, or words selected in it,
 * picked to note. `box` is where the part or the words sit in the body view, in dp.
 */
internal data class CardNotePick(val note: JsonElement, val box: CardBody.NoteBox, val comment: String) {
    val written: JsonElement get() = PhoneCardNotes.written(note, comment)

    companion object {
        fun of(note: JsonElement, box: CardBody.NoteBox) = CardNotePick(note, box, note["comment"].text.orEmpty())
    }
}

/**
 * How one card's notes stand: Point at, the note being written, the queued notes the card's draft keeps
 * (`PhoneCardDrafts.notes`), an Edit that could not show its part, and where the body last showed a note. The body hears
 * every target and never a comment; the reply that sends the queued notes is the card's field's.
 */
@Stable
internal class CardNotes(private val cardId: String, private val drafts: PhoneCardDrafts, private val body: () -> CardBody?) {
    var pick by mutableStateOf<CardNotePick?>(null)
    var pointAt by mutableStateOf(false)
    /** The open editor's comment holds the focus, which counts as the card's own field holding the keyboard. */
    var typing by mutableStateOf(false)
    var failures by mutableStateOf(emptyMap<String, String>())
    /** Where the body last showed a note, in dp from its top; `seq` makes each showing a new one for the card to follow. */
    var revealed by mutableStateOf<Revealed?>(null)
        private set
    /**
     * Counts the editor's Queues since the card last followed one, so the card shows the queued notes each time one joins
     * them or takes its place again, and not again when they are drawn anew, as the face's are when it turns back.
     */
    var joined by mutableIntStateOf(0)
        private set

    /** The card brought the queued notes into view for the Queues counted so far. */
    fun followed() { joined = 0 }

    /** Read by the body's messages, which the card page keeps current after each composition. */
    var takes = false
    var shown = false
    var changing = false

    data class Revealed(val top: Float, val height: Float, val seq: Int)

    val queued: List<JsonElement> get() = drafts.notes.value[cardId].orEmpty()

    /** Tells the body how the notes stand, which it lights: Point at, every queued note and the one being written. */
    fun sync() {
        val body = body() ?: return
        body.annotates = takes && shown
        if (!takes) { body.annotate(false, emptyList(), null); return }
        body.annotate(pointAt && pick == null && shown, queued, pick?.note)
    }

    /** The frame's pick: the note editor opens under it, unless a comment is being written in one already open. */
    fun annotated(note: JsonElement, box: CardBody.NoteBox) {
        if (!takes || !shown || changing || pick?.comment?.isNotEmpty() == true) { sync(); return }
        // Point at turns off once it has picked, as on the Mac; pointing at another part takes it again.
        pointAt = false
        pick = CardNotePick.of(note, box)
    }

    /** The editor's Queue: the note joins the queue, or takes its own place there again; a text note leaves no selection. */
    fun queue() {
        val picked = pick ?: return
        if (changing) return
        val queue = PhoneCardNotes.queuing(picked.written, queued)
        drafts.note(cardId, queue)
        failures = failures - PhoneCardNotes.id(picked.note)
        pick = null
        joined += 1
        if (picked.note["span"] != null) body()?.annotate(pointAt && shown, queue, null, clear = true)
    }

    /**
     * The editor's Cancel, or Escape on an empty comment: a text note's words leave the selection too, as the iPhone's do,
     * so the next long press beside them is not taken as a press on a selection still there (INF-19379).
     */
    fun cancel() {
        val picked = pick ?: return
        pick = null
        if (picked.note["span"] != null) body()?.annotate(pointAt && shown, queued, null, clear = true)
    }

    fun remove(note: JsonElement) {
        drafts.note(cardId, PhoneCardNotes.removing(note, queued))
        if (pick?.let { PhoneCardNotes.same(it.note, note) } == true) pick = null
    }

    /** A queued note's Edit: the body shows its part again and its editor opens under it, with its comment. */
    suspend fun edit(note: JsonElement, width: Float) {
        when (val result = reveal(note)) {
            is CardBody.NoteReveal.Revealed -> {
                failures = failures - PhoneCardNotes.id(note)
                pick = CardNotePick.of(note, CardBody.NoteBox(result.top, result.top + maxOf(1f, result.height), 0f, width))
            }
            CardBody.NoteReveal.Missing -> failures = failures + (PhoneCardNotes.id(note) to PhoneCardWords.staleNote)
            CardBody.NoteReveal.Unavailable -> failures = failures + (PhoneCardNotes.id(note) to PhoneCardWords.unavailableNote)
        }
    }

    /** Shows a note's part, or its words, in the body, and the card's scroller brings them into view. */
    suspend fun reveal(note: JsonElement): CardBody.NoteReveal {
        val result = body()?.reveal(note) ?: CardBody.NoteReveal.Unavailable
        if (result is CardBody.NoteReveal.Revealed) revealed = Revealed(result.top, result.height, (revealed?.seq ?: 0) + 1)
        return result
    }
}

/**
 * Point at, at the reply field's leading edge as on the Mac: while it is on, a tap on a part of the body opens its note.
 * The Mac's outline pointer, lit in a 32 dp circle inside the field's rounded end, in a 44 dp touch area as Add photos'.
 */
@Composable
internal fun PointAtButton(on: Boolean, enabled: Boolean, onToggle: () -> Unit) {
    val palette = LocalPalette.current
    Box(
        Modifier.size(44.dp).clickable(enabled = enabled, role = Role.Button, onClick = onToggle)
            .semantics { contentDescription = PhoneCardWords.pointAt; selected = on }.testTag("point-at"),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(32.dp).then(if (on) Modifier.background(palette.accentDim, CircleShape) else Modifier), contentAlignment = Alignment.Center) {
            Icon(PhoneIcons.pointer, contentDescription = null, tint = if (!enabled) palette.muted else if (on) palette.accent else palette.secondary,
                modifier = Modifier.size(18.dp))
        }
    }
}

/**
 * The Mac's annotation popover, drawn by the captain's direction B (INF-3746): a raised panel inside the card, under the
 * part it notes and as wide as the reply box. It holds what is picked, a comment that may stay empty, Cancel and Queue.
 * Return in the comment queues it, Ctrl- or Meta-Return queues it and sends every queued note, and Escape closes it
 * while the comment is empty. On a phone on its side it sets a short excerpt, the comment and its buttons on one row.
 * While the comment holds the keyboard, the card keeps the editor in view as it keeps any box that types, told where the
 * comment with its buttons sits (`onActing`) for a card with no room for the whole editor.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun NoteEditor(
    pick: CardNotePick,
    compact: Boolean,
    enabled: Boolean,
    onComment: (String) -> Unit,
    onCancel: () -> Unit,
    onQueue: (send: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    onFocus: (Boolean) -> Unit = {},
    onActing: (LayoutCoordinates) -> Unit = {},
) {
    val palette = LocalPalette.current
    var hint by remember(pick.note) { mutableStateOf(false) }
    val whole = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    // As on the iPhone, the editor opens without the keyboard: a tap on the comment, or Tab, brings it.
    LaunchedEffect(pick.note) { whole.bringIntoView() }
    val shape = RoundedCornerShape(PhoneTheme.cardRadius)
    val field: @Composable (Modifier) -> Unit = { fieldModifier ->
        PhoneField(
            pick.comment,
            onValue = { words ->
                // Return queues, as the Mac's Enter does; a field of several lines would otherwise take it as a new line.
                if (words.endsWith("\n")) { onComment(words.dropLast(1).take(PhoneLimits.reply)); onQueue(false) }
                else { hint = false; onComment(words.take(PhoneLimits.reply)) }
            },
            PhoneCardWords.notePlaceholder, tag = "note-comment", enabled = enabled, label = PhoneCardWords.noteCommentLabel,
            singleLine = compact, keyboard = KeyboardOptions(imeAction = ImeAction.Done), onDone = { onQueue(false) },
            modifier = fieldModifier.onFocusChanged { focused = it.isFocused; onFocus(it.isFocused) },
        )
    }
    val excerpt: @Composable (Modifier) -> Unit = { excerptModifier ->
        Text(
            pick.note["excerpt"].text.orEmpty(), style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary,
            maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis,
            modifier = excerptModifier.noteBar(palette.line).padding(start = PhoneTheme.space2).testTag("note-excerpt"),
        )
    }
    val buttons: @Composable () -> Unit = {
        PhoneButton(PhoneCardWords.noteCancel, tag = "note-cancel", onClick = onCancel)
        PhoneButton(PhoneCardWords.queueNote, primary = true, enabled = enabled, tag = "note-queue") { onQueue(false) }
    }
    Column(
        modifier.fillMaxWidth().bringIntoViewRequester(whole)
            .shadow(12.dp, shape, ambientColor = palette.background, spotColor = palette.background)
            .background(palette.raised, shape).border(1.dp, palette.lineStrong, shape)
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (event.key) {
                    Key.Enter, Key.NumPadEnter -> if (focused) { onQueue(event.isCtrlPressed || event.isMetaPressed); true } else false
                    Key.Escape -> { if (pick.comment.isEmpty()) onCancel() else hint = true; true }
                    else -> false
                }
            }
            .padding(if (compact) PhoneTheme.space2 else PhoneTheme.space3)
            .testTag("note-editor"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        val hinted: @Composable () -> Unit = {
            if (hint) Text(PhoneCardWords.noteDiscardHint, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("note-hint"))
        }
        if (compact) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                excerpt(Modifier.widthIn(max = 160.dp))
                field(Modifier.weight(1f))
                buttons()
            }
            hinted()
        } else {
            Text("${PhoneCardWords.annotate} ${pick.note["kind"].text.orEmpty()}", style = PhoneFonts.headline, color = palette.text,
                modifier = Modifier.semantics { heading() })
            excerpt(Modifier)
            Column(Modifier.onPlaced(onActing), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                field(Modifier)
                hinted()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2, Alignment.End)) { buttons() }
            }
        }
    }
}

/**
 * The notes waiting for the reply, above the card's field: how many, then each with what it points at on one line, its
 * comment on at most two, and Edit and Remove. The field's send takes them all. Each Queue (`joined`) brings the field
 * holding them (`field`), with Point at and its send, into view once the editor's keyboard has closed and the card has
 * its height back, then the notes themselves, so the count shows the note was queued even when both cannot show; then
 * it tells `onFollowed`. The back's field, whose card has no editor, passes no `joined` and no `field`.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun QueuedNotes(
    notes: List<JsonElement>,
    joined: Int,
    field: BringIntoViewRequester?,
    enabled: Boolean,
    failures: Map<String, String>,
    onEdit: (JsonElement) -> Unit,
    onRemove: (JsonElement) -> Unit,
    onFollowed: () -> Unit = {},
) {
    val palette = LocalPalette.current
    val inView = remember { BringIntoViewRequester() }
    val density = LocalDensity.current
    val ime = WindowInsets.ime
    // The press counts the join before the draft's list grows, so the follow also waits on the list's length.
    val count by rememberUpdatedState(notes.size)
    LaunchedEffect(joined) {
        if (joined == 0) return@LaunchedEffect
        withTimeoutOrNull(QUEUE_FOLLOW_MS) {
            snapshotFlow { ime.getBottom(density) to count }.collectLatest {
                delay(KEYBOARD_SETTLE_MS)
                field?.bringIntoView()
                inView.bringIntoView()
            }
        }
        onFollowed()
    }
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(inView).padding(bottom = PhoneTheme.space2), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(PhoneCardWords.queuedNotes(notes.size), style = PhoneFonts.mono, color = palette.accent, modifier = Modifier.testTag("queued-notes-count"))
        for (note in notes) {
            NoteRow(note, queued = true, commentLines = 2, modifier = Modifier.testTag("queued-note"), label = { words ->
                Text(words, style = PhoneFonts.caption, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }) {
                failures[PhoneCardNotes.id(note)]?.let {
                    Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.warning, modifier = Modifier.testTag("queued-note-status"))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2, Alignment.End)) {
                    NoteLink(PhoneCardWords.noteEdit, enabled, "queued-note-edit") { onEdit(note) }
                    NoteLink(PhoneCardWords.noteRemove, enabled, "queued-note-remove") { onRemove(note) }
                }
            }
        }
    }
}

/**
 * A sent reply's notes in its thread, in the queued notes' row: each names what it points at, a press lights it in the
 * card, and a part the card no longer has, or a body that cannot show it, says so.
 */
@Composable
internal fun ThreadNotes(notes: List<JsonElement>, onReveal: (suspend (JsonElement) -> CardBody.NoteReveal)?) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val results = remember(notes) { mutableStateMapOf<Int, CardBody.NoteReveal>() }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        notes.forEachIndexed { index, note ->
            NoteRow(note, queued = false, commentLines = null, label = { words ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .clickable(enabled = onReveal != null, role = Role.Button) { onReveal?.let { reveal -> scope.launch { results[index] = reveal(note) } } }
                        .testTag("thread-note"),
                    contentAlignment = Alignment.CenterStart,
                ) { Text(words, style = PhoneFonts.caption, color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }) {
                val status = when (results[index]) {
                    CardBody.NoteReveal.Missing -> PhoneCardWords.staleNote
                    CardBody.NoteReveal.Unavailable -> PhoneCardWords.unavailableNote
                    else -> null
                }
                status?.let { Text(it, style = PhoneFonts.caption, color = palette.warning, modifier = Modifier.testTag("thread-note-status")) }
            }
        }
    }
}

/**
 * INF-3746: one row draws a note, queued or sent: a bar, one line naming what it points at, then the comment. Only the
 * bar's color differs, the accent for a note waiting for the reply.
 */
@Composable
private fun NoteRow(
    note: JsonElement,
    queued: Boolean,
    /** The lines the comment takes at most; null shows it whole, as a sent note in its thread does. */
    commentLines: Int?,
    modifier: Modifier = Modifier,
    label: @Composable (String) -> Unit,
    below: @Composable () -> Unit,
) {
    val palette = LocalPalette.current
    Column(modifier.fillMaxWidth().noteBar(if (queued) palette.accent else palette.lineStrong).padding(start = PhoneTheme.space3),
        verticalArrangement = Arrangement.spacedBy(2.dp)) {
        label(PhoneCardWords.noteLabel(note["kind"].text.orEmpty(), note["excerpt"].text.orEmpty()))
        Text(
            note["comment"].text?.takeIf { it.isNotEmpty() } ?: PhoneCardWords.emptyNote, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.text,
            maxLines = commentLines ?: Int.MAX_VALUE, overflow = TextOverflow.Ellipsis,
        )
        below()
    }
}

/** A small text press in the accent, as the iPhone's Edit and Remove, in a 48 dp touch area. */
@Composable
private fun NoteLink(label: String, enabled: Boolean, tag: String, onClick: () -> Unit) {
    val palette = LocalPalette.current
    Box(Modifier.heightIn(min = 48.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = PhoneTheme.space2).testTag(tag),
        contentAlignment = Alignment.Center) {
        Text(label, style = PhoneFonts.caption, color = if (enabled) palette.accent else palette.muted)
    }
}

/** The 2 dp bar at a note's leading edge. */
private fun Modifier.noteBar(color: androidx.compose.ui.graphics.Color): Modifier = drawBehind {
    val width = 2.dp.toPx()
    val x = if (layoutDirection == androidx.compose.ui.unit.LayoutDirection.Rtl) size.width - width else 0f
    drawRect(color, topLeft = androidx.compose.ui.geometry.Offset(x, 0f), size = Size(width, size.height))
}

/** How long the keyboard's slide takes to settle before the comment is brought back into view. */
private const val KEYBOARD_SETTLE_MS = 120L

/** How long after a Queue the queued notes follow the keyboard closing; past it the card scrolls only as the captain does. */
private const val QUEUE_FOLLOW_MS = 1_000L
