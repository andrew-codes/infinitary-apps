package com.getinfinitary.app

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.retain.retain
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCall
import com.getinfinitary.kit.PhoneCallTurns
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneIntent
import com.getinfinitary.kit.PhoneLastRound
import com.getinfinitary.kit.PhoneConversation
import com.getinfinitary.kit.PhoneConversationRound
import com.getinfinitary.kit.PhoneLimits
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneOutputReport
import com.getinfinitary.kit.PhonePictureBudget
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneShownRound
import com.getinfinitary.kit.PhoneTakeBack
import com.getinfinitary.kit.PhoneTurnLine
import com.getinfinitary.kit.PhoneTurnReadOut
import com.getinfinitary.kit.PhoneTurnWords
import com.getinfinitary.kit.TurnMark
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.lang.ref.Reference

/**
 * The message box, the iPhone's `MessageComposer`: the last two rounds above it, the newer in full and the older at half
 * strength, the newest alone while [cardUp] says Home's stage shows a card, then the box with Photos and Send. Each
 * round's press opens the Conversation. The box clears at the tap and the message stands as the newest round marked
 * sending; a refusal puts the words and photos back. Ctrl or Meta with Enter sends from a keyboard; dictation is the
 * keyboard's own. A copied picture pastes in as one more photo. For a minute after the computer names the newest
 * message, a revert icon beside it takes it back, and a long press on it (or the context-menu key) offers Revert and
 * Edit, whose send replaces it (docs/android.md, "The message box and the Conversation").
 * Call takes Send's place while there is nothing to send, and during a call the box grows by the call's row
 * (PhoneCallViews.kt).
 * While the box holds the software keyboard, the keyboard-down button sits just before send, on send's center line.
 *
 * `onItsSide` is a phone on its side, where the box draws no last rounds, as the iPhone's composer on its side, so the
 * card above keeps the little height there is. `short` is a phone on its side with the keyboard up, which leaves about
 * two lines of room: the box also drops the update controls and grows to two lines at most. `aside` is the box stepped
 * aside for a card's field, still composed so its sending state stays; it then answers to `message-box-aside`, as the
 * iPhone's composer answers to `phone-composer-aside`, so a reading of the message box never finds it undrawn.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
fun MessageBox(
    session: PhoneSession, draft: MessageDraft, focus: String?, cardUp: Boolean, hint: () -> Map<String, String>, haze: HazeState, frosted: Boolean,
    over: OverScene?, openConversation: () -> Unit,
    pastCard: String? = null,
    onItsSide: Boolean = false,
    short: Boolean = false,
    aside: Boolean = false,
    /**
     * A stylus moved the box to the top of Home's column (`PhonePages.composerOnTop`): only the newest round shows, card
     * or no card, so a card coming or going never moves the box, and the box keeps four lines of room with Photos and
     * Send beside its first line, where the words start.
     */
    onTop: Boolean = false,
    call: () -> Unit = {},
    /**
     * The captain's full-screen cards: Home's bottom row, where the box stands beside the pager's pill. Not focused, it is
     * the row's narrow field, with the short placeholder, no Photos and no last turn; focused, it takes the whole row and
     * they come back. Null elsewhere.
     */
    beside: HomeChrome? = null,
) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lastTurn by session.lastTurn.collectAsState()
    val busy by session.firstmateBusy.collectAsState()
    val sets by session.homeTakesPictureSets.collectAsState()
    val changesOff by session.changesOff.collectAsState()
    val canMessage by session.canMessage.collectAsState()
    val messageLine by session.messageLine.collectAsState()
    val intents by session.intents.collectAsState()
    val takesBack by session.homeTakesBack.collectAsState()
    val field = draft.text
    val text = field.text.toString()
    var replacing by draft.replacing
    val photos = draft.photos
    var problem by remember { mutableStateOf<String?>(null) }
    // Photos still being read, from the picker and pastes alike: Send waits for every one of them.
    var adding by remember { mutableIntStateOf(0) }
    val loading = adding > 0
    var sending by remember { mutableStateOf<String?>(null) }
    var focused by remember { mutableStateOf(false) }
    // Once the field has opened the box beside a card, focus anywhere in its column, as on the last turn a keyboard moved
    // to, keeps it open; the field alone would hide the last turn the moment focus reached it. Focus that lands in the
    // column without passing through the field, as a hardware keyboard's first focus can, leaves the box at rest.
    var within by remember { mutableStateOf(false) }
    var opened by remember { mutableStateOf(false) }
    val held = focused || (within && opened)
    SideEffect { if (opened != held) opened = held }
    val besideRest = beside != null && !held
    if (beside != null) {
        SideEffect { beside.composerFocused = held }
        DisposableEffect(beside) { onDispose { beside.composerFocused = false } }
    }
    // Report on the first mate's reply opens its sheet over the box (docs/sharing.md, "A report of a model's words").
    var reportingReply by rememberSaveable { mutableStateOf(false) }
    val hides = focused && WindowInsets.isImeVisible
    val onCall by session.call.shown.collectAsState()
    // Call stands where Send does while there is nothing to send.
    val callInSendsPlace = offersCall(session) && !onCall.on && text.isBlank() && photos.isEmpty() && !loading

    val rounds by session.stripRounds.collectAsState()
    // The sent words stand as the newest round until the computer's own last turn moves past the mark taken at the tap.
    // A message whose answer was lost stands, marked sending, until the snapshot after reconnecting settles it: the
    // session's ledger lets it go, and a message taken back is back in the box (INF-2553).
    var sentFrom by remember { mutableStateOf<TurnMark?>(null) }
    var lost by remember { mutableStateOf(false) }
    LaunchedEffect(lastTurn) { if (sending != null && TurnMark.of(lastTurn) != sentFrom) sending = null }
    LaunchedEffect(intents, lost) { if (lost && intents.none { it.kind is PhoneIntent.Kind.Send }) { lost = false; sending = null } }

    /**
     * Reads the photos into the box. A picture a keyboard hands over can be read only until the InputContentInfo inside
     * `grant` is collected, so the read holds `grant` until it ends.
     */
    fun addPhotos(picked: List<Uri>, grant: Any? = null) {
        scope.launch {
            adding++
            try {
                problem = addPickedPhotos(context.contentResolver, picked, { photos }, { photos.add(it) }, sets, PhoneMessages.`phoneComposerPhotoFailed`())
            } finally {
                adding--
                Reference.reachabilityFence(grant)
            }
        }
    }

    val picker = rememberLauncherForActivityResult(
        // The picker takes no fewer than two; one more than the room left is weighed and refused like any other.
        PhonePictureBudget.selectionLimit(photos.map { it.data.size }, sets)
            ?.let { ActivityResultContracts.PickMultipleVisualMedia(maxOf(2, it)) } ?: ActivityResultContracts.PickMultipleVisualMedia(),
    ) { picked ->
        if (picked.isNotEmpty()) addPhotos(picked)
    }


    val canChange = changesOff == null
    // The revert icon and Edit stand beside the newest message the computer named, not one still sending, for the minute
    // it may be taken back. The clock is read on every draw, as on the iPhone, since the strip can be hidden while the
    // minute ends; the tick only draws again when it does.
    val canTakeBack = takesBack && canChange
    val turns by session.call.turns.collectAsState()
    val turnsLeaving by session.call.turnsLeaving.collectAsState()
    // The message still on its way is the newest round until the computer names it.
    val strip = remember(rounds, turns, sending, besideRest, onCall.on) {
        val held = listOfNotNull(sending?.let { PhoneConversationRound.held(PhoneLastRound(it, null), "sending") }) + rounds
        if (besideRest) PhoneConversation.besideCard(held, turns, onCall = onCall.on) else PhoneConversation.strip(held, turns)
    }
    val newest = if (sending == null) rounds.firstOrNull() else null
    var tick by remember { mutableIntStateOf(0) }
    val revertible = if (canTakeBack && newest != null) tick.let { PhoneTakeBack.revertible(newest, System.currentTimeMillis()) } else null
    LaunchedEffect(newest?.askId, newest?.sentAt, newest?.takenBack, canTakeBack) {
        val left = newest?.takeIf { canTakeBack }?.let { PhoneTakeBack.remainingMs(it, System.currentTimeMillis()) } ?: return@LaunchedEffect
        delay(left)
        tick++
    }
    // The message the Edit draft still replaces, past the minute too.
    val replaces = if (canTakeBack) PhoneTakeBack.replaces(replacing, rounds.firstOrNull()) else null
    // Words changed in the box end the problem shown, and an emptied box replaces nothing: the next words are a new
    // message, as on the Mac. The words held when the box comes back on screen are not a change.
    LaunchedEffect(field) {
        snapshotFlow { field.text.toString() }.drop(1).collect { words ->
            problem = null
            if (words.isEmpty() && photos.isEmpty()) replacing = null
        }
    }
    val input = remember { FocusRequester() }
    val focusAsked by draft.focusAsked
    LaunchedEffect(focusAsked) {
        if (!focusAsked) return@LaunchedEffect
        withFrameNanos { }
        input.requestFocus()
        // Answered once: the box leaves the composition on a tab switch, and a return to Home asks nothing again.
        draft.focusAsked.value = false
    }
    var edits by remember { mutableIntStateOf(0) }
    // Words put in from outside, such as a greeting starter, leave the box focused with its keyboard up, as on the iPhone.
    val puts = draft.puts.intValue
    LaunchedEffect(puts) {
        if (puts <= draft.focusedFor) return@LaunchedEffect
        draft.focusedFor = puts
        withFrameNanos { }
        input.requestFocus()
    }
    LaunchedEffect(edits) {
        if (edits == 0) return@LaunchedEffect
        // The menu is a window of its own: the box takes focus once it has closed.
        withFrameNanos { }
        input.requestFocus()
    }

    /**
     * Edit on the newest message: its words come back to the box, in front of anything typed, marked as replacing it,
     * with the cursor at their end.
     */
    fun edit(round: PhoneConversationRound, ask: String) {
        val shown = round.shown
        field.setTextAndPlaceCursorAtEnd(if (field.text.isEmpty()) shown else shown + "\n" + field.text)
        replacing = ask
        problem = null
        edits++
    }

    // A read-only computer that hears messages takes plain words alone, so photos held from before hold Send until they
    // are removed rather than being dropped unsent; one that does not hear messages takes nothing from this box.
    val canSend = canMessage && (canChange || photos.isEmpty()) && (text.isNotBlank() || photos.isNotEmpty()) && !loading && sending == null

    fun send() {
        if (!canSend) return
        if (text.length > PhoneLimits.text) { problem = PhoneMessages.`phoneComposerTooLong`(); return }
        val words = text
        val pictures = photos.toList()
        val replaced = replaces
        // Reading only, words alone go, as one plain string, as the iPhone sends them. A project focus goes with the
        // words as a window's focus does on the Mac; All projects says nothing. The open record's task or the card in view
        // goes as a hint, never as the message's topic (`PhoneMessageHint`). A past card on Home goes as the one the words
        // were sent beside, as the iPhone names it.
        val args: List<JsonElement> = if (!canChange) listOf(JsonPrimitive(words)) else listOf(
            JsonObject(buildMap {
                put("text", JsonPrimitive(words))
                put("images", JsonArray(pictures.map { it.wire }))
                focus?.let { put("focusedProjectId", JsonPrimitive(it)) }
                replaced?.let { put("replaces", JsonPrimitive(it)) }
                hint().forEach { (field, id) -> put(field, JsonPrimitive(id)) }
                pastCard?.let { put("pastCardId", JsonPrimitive(it)) }
            }),
        )
        val mark = TurnMark.of(lastTurn)
        field.clearText(); photos.clear(); problem = null; replacing = null
        session.call.dismissProblem()
        sending = words.trim().ifEmpty { PhoneMessages.`phoneComposerPictureOnly`() }
        sentFrom = mark
        lost = false
        scope.launch {
            try {
                val intent = PhoneIntent.Kind.Send(words.trim(), mark)
                val restore: () -> Unit = {
                    field.setTextAndPlaceCursorAtEnd(if (field.text.isEmpty()) words else words + "\n" + field.text)
                    val kept = PhonePictureBudget.kept(pictures + photos, sets) { it.data.size }
                    photos.clear(); photos.addAll(kept)
                }
                if (replaced != null) session.replace(replaced, intent, args, restore)
                else session.change(intent, PhoneRequest.`converse`, args, restore = restore)
            } catch (error: kotlinx.coroutines.CancellationException) { throw error } catch (error: Exception) {
                // A lost answer leaves the message standing until the session settles it. Any other failure is a
                // refusal: the session already said why in the change notice and the restore above put the message back.
                if (error is PhoneError.Unconfirmed) lost = true else sending = null
            }
        }
    }

    // Beside the pill the capsule starts 8 dp after it; the lines above and under the capsule keep the whole row.
    val pill = if (besideRest) beside?.pillWidth ?: 0f else 0f
    val besideStart = if (pill > 0f) pill.dp + PhoneTheme.space2 else 0.dp
    val dpPx = LocalDensity.current.density
    Column(
        Modifier.fillMaxWidth().widthIn(max = 720.dp).onFocusChanged { within = it.hasFocus }
            .padding(horizontal = PhoneTheme.space4).padding(bottom = PhoneTheme.space2),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        // Beside a card's pager the last turn waits for focus, but a live call's newest exchange stays, as the call holds the row.
        if (!onItsSide) {
            LastRounds(
                strip, session.call, turnsLeaving, sending != null, busy, cardUp || onTop, openConversation, revertible,
                revert = { ask -> session.launch { takeBack(ask) } }, edit = ::edit, report = { reportingReply = true },
            )
        }
        // The Mac's mark on a recalled draft: an Edit put the newest message's words back, and the next send replaces it;
        // the cross drops the mark and keeps the words, so the next send goes as a new message.
        if (replaces != null) {
            Row(Modifier.fillMaxWidth().padding(start = PhoneTheme.space3), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(PhoneIcons.pencil, contentDescription = null, tint = palette.muted, modifier = Modifier.size(14.dp))
                Text(PhoneMessages.`composerReplacesLast`(), style = PhoneFonts.caption, color = palette.secondary,
                    modifier = Modifier.weight(1f).testTag("replacing-mark"))
                Box(
                    Modifier.size(44.dp, 32.dp).clickable(role = Role.Button) { replacing = null }
                        .semantics { contentDescription = PhoneMessages.`phoneComposerSendAsNew`() }.testTag("replacing-drop"),
                    contentAlignment = Alignment.Center,
                ) { Icon(PhoneIcons.close, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(14.dp)) }
            }
        }
        Column(
            Modifier.padding(start = besideStart)
                .then(if (besideRest && beside != null) Modifier.onGloballyPositioned { capsule ->
                    beside.boxTop = capsule.positionInParent().y / dpPx
                    beside.boxHeight = capsule.size.height / dpPx
                } else Modifier)
                .fillMaxWidth().floating(haze, RoundedCornerShape(24.dp), palette, frosted, over)
                .then(if (onCall.on) Modifier.border(1.dp, palette.accent.copy(alpha = 0.5f), RoundedCornerShape(24.dp)) else Modifier).padding(PhoneTheme.space2)
                .testTag(if (aside) "message-box-aside" else "message-box"),
        ) {
            if (photos.isNotEmpty()) {
                PhotoChips(photos, "photo-chip") { photos.remove(it) }
                Spacer(Modifier.size(PhoneTheme.space2))
            }
            // At the top, four lines tall, the first line centers on Photos and Send, which stand beside it: each control's
            // middle and the first line's middle share one line, at any font size.
            val firstLine = with(LocalDensity.current) { PhoneFonts.body.lineHeight.roundToPx() }
            Row(verticalAlignment = Alignment.CenterVertically) {
                val middle = if (onTop) Modifier.alignBy { it.measuredHeight / 2 } else Modifier
                // At rest beside the pill with nothing to send, Send and the field's own end gap would only take the short
                // hint's room, which beside a pill reading "1 new" on a 412 dp phone then held only "Ask fir…"; the capsule's
                // 8 dp still keeps the words off its edge.
                val restsEmpty = besideRest && text.isBlank() && photos.isEmpty() && !loading
                if (canChange && !besideRest) {
                    IconButton(
                        onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                        enabled = !loading && PhonePictureBudget.hasRoom(photos.map { it.data.size }, sets),
                        modifier = middle.size(44.dp).testTag("photos-button")
                            .semantics { contentDescription = PhoneMessages.`phoneComposerPhotos`() },
                    ) { Icon(PhoneIcons.image, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(20.dp)) }
                }
                Box(
                    Modifier.weight(1f).then(if (onTop) Modifier.alignBy { firstLine / 2 } else Modifier)
                        .padding(start = PhoneTheme.space2, end = if (restsEmpty) 0.dp else PhoneTheme.space2),
                    contentAlignment = if (onTop) Alignment.TopStart else Alignment.CenterStart,
                ) {
                    if (text.isEmpty()) Text(
                        when {
                            onCall.on -> PhoneMessages.`phoneCallPlaceholder`()
                            besideRest -> PhoneMessages.`phoneComposerAskPlaceholder`()
                            else -> PhoneMessages.`phoneComposerPlaceholder`()
                        },
                        style = PhoneFonts.body, color = palette.muted, maxLines = 1,
                        overflow = TextOverflow.Ellipsis)
                    BasicTextField(
                        state = field,
                        textStyle = PhoneFonts.body.copy(color = palette.text).ownDirectionFromLeading(), cursorBrush = SolidColor(palette.accent),
                        lineLimits = if (besideRest) TextFieldLineLimits.SingleLine
                            else TextFieldLineLimits.MultiLine(minHeightInLines = if (onTop) 4 else 1, maxHeightInLines = if (short) 2 else 6),
                        decorator = LinesCentered,
                        // A computer that lets the phone only read takes words alone, so there a copied picture offers no Paste.
                        modifier = (if (canChange) Modifier.contentReceiver { takePictures(it, ::addPhotos) } else Modifier)
                            .fillMaxWidth().focusRequester(input).testTag("message-input").tabLeavesField().stylusField(LocalStylus.current)
                            .onFocusChanged { focused = it.isFocused }
                            .onPreviewKeyEvent { event ->
                                if (event.type == KeyEventType.KeyDown && PhoneKeyCommand.Send.matches(event)) {
                                    send(); true
                                } else false
                            },
                    )
                }
                // Send's circle is drawn 48 dp wide, Material's minimum touch size, 4 dp past each side of its 40 dp box, so 12 dp
                // of room beside this circle leaves 8 dp between the two circles.
                if (hides) Box(middle) { HideKeyboardButton(circle = 40.dp, width = 40.dp + PhoneTheme.space3 * 2, height = 40.dp) }
                if (callInSendsPlace) Box(middle) { PhoneCallButton(call) } else if (!restsEmpty) IconButton(
                    onClick = ::send, enabled = canSend,
                    modifier = middle.size(40.dp).background(if (canSend) palette.accent else palette.raised, CircleShape)
                        .testTag("send-button").semantics { contentDescription = PhoneMessages.`phoneCommonSend`() },
                ) { Icon(PhoneIcons.send, contentDescription = null, tint = if (canSend) palette.onAccent else palette.muted, modifier = Modifier.size(18.dp)) }
                // A phone on its side has no height to spare, so there the call's row stands beside the words.
                if (onCall.on && onItsSide) PhoneCallRow(session.call, Modifier.width(260.dp))
            }
            if (onCall.on && !onItsSide) PhoneCallRow(session.call)
        }
        onCall.problem?.let { PhoneCallNotice(it, session.mac.collectAsState().value.name, call, session.call::dismissProblem) }
        val line = when {
            loading -> PhoneMessages.`phoneComposerAddingPhotos`()
            problem != null -> problem
            // Reading only, the first mate still hears plain words, and the line says so rather than that changes are off.
            else -> messageLine ?: changesOff
        }
        line?.let { Text(it, style = PhoneFonts.caption, color = if (problem != null) palette.warning else palette.secondary, modifier = Modifier.testTag("message-line")) }
        // The computer's own update, while the versions differ or it moves on (docs/android.md, "Updating the computer").
        if (!session.isSample && !short) HomeUpdateControls(session)
    }
    if (reportingReply) ReportSheet(session, PhoneOutputReport.Target.Reply) { reportingReply = false }
}

/**
 * The message box field's lines, at least 32 dp tall and centered in that height. Compose sets a field's lines at the top
 * of its height, while the box centers the hint beside them, so centering them here keeps the cursor and a one-line
 * message level with the hint. The lines keep the field's whole width, so a line written right to left still starts at
 * the field's right edge.
 */
private val LinesCentered = TextFieldDecorator { lines ->
    Box(Modifier.fillMaxWidth().heightIn(min = 32.dp).wrapContentHeight(), propagateMinConstraints = true) { lines() }
}

/**
 * The last two rounds, the iPhone's strip (INF-6366): the session's rounds from the conversation page, so a card the
 * captain answered stands as a round beside the messages. A message round is the captain's bubble at the right, up to
 * three quarters of the column, and the first mate's line under it; a card round is one row, the card's mark and title
 * beside Chose “…” or the typed words. While a card is up only the newest round shows, as the iPhone's `lastTurn` draws
 * it (INF-13077). After 15 seconds of a complete newest round on screen the older round dissolves
 * and keeps its room, so the box never moves. A press on either opens the Conversation. `revertible` names the newest
 * message while it may be taken back: the revert icon stands beside it then, and a long press on it offers Revert and
 * Edit; a card round offers neither. One exchange of a call is one round, from its first sound to its answer and after the
 * call (docs/live-voice/the-words.md): the same bubble and line, with nothing swapped as it is recorded.
 */
@Composable
private fun LastRounds(
    rounds: List<PhoneShownRound>,
    call: PhoneCall,
    turnsLeaving: Boolean,
    sending: Boolean,
    busy: Boolean,
    cardUp: Boolean,
    open: () -> Unit,
    revertible: String?,
    revert: (String) -> Unit,
    edit: (PhoneConversationRound, String) -> Unit,
    report: () -> Unit,
) {
    val newest = rounds.firstOrNull() ?: return
    val older = if (cardUp) null else rounds.getOrNull(1)
    // The reading clock waits on the newest round's complete reply, or on nothing for a card round, and restarts when a
    // new round becomes the newest.
    val key = if (sending) null else PhoneConversation.fadeKey(newest)
    var faded by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, busy) {
        if (key != null && !busy) { delay(PhoneCall.READING_MS); faded = true }
    }
    // The voice says the older turn's answer now: its round reads whole meanwhile.
    val spokenNow = older?.live?.speaking == true
    val olderAlpha by animateFloatAsState(if (spokenNow) 1f else if (faded) 0f else 0.5f, tween(700), label = "older-round")
    val readOut = remember { PhoneTurnReadOut() }
    val callWorking = call.shown.collectAsState().value.working
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3)) {
        for (shown in listOfNotNull(older, newest)) {
            val isNewest = shown === newest
            // A turn keeps its own state as it moves up, so its lines settle once; any other round is its place's.
            key(if (shown.isTurn) shown.id else if (isNewest) "newest" else "older") {
                val round = shown.round
                val line = mateLine(shown, busy = isNewest && busy && !sending && shown.sentAsMessage, sending = isNewest && sending)
                val hidden = !isNewest && faded && !spokenNow
                val ask = shown.parts.lastOrNull()?.takeIf { isNewest && !sending && round?.card == null }
                val moves = revertible?.takeIf { ask != null && it == ask.askId }?.let { id -> TakeBackMoves(revert = { revert(id) }, edit = { edit(ask!!, id) }) }
                Round(
                    shown, if (isNewest) "last-turn" else "last-turn-older", if (isNewest) Modifier else Modifier.alpha(olderAlpha), line, call,
                    busy = isNewest && busy && !sending,
                    working = (isNewest && busy && !sending && shown.sentAsMessage) || (shown.live?.turn?.working == true && round?.reply == null) ||
                        (shown.live?.captions == true && callWorking),
                    // What no request took is on no record, so it goes once the ended call's words were read.
                    leaving = turnsLeaving && shown.isTurn && round == null,
                    open = if (hidden) null else open, moves = moves,
                    report = report.takeIf { !hidden && !(isNewest && sending) && PhoneOutputReport.reportable(round?.reply) },
                    newest = isNewest,
                )
                if (isNewest && shown.live?.captions == false) {
                    readOut.ReadsOut("${shown.id} you", shown.words?.takeIf { !it.arriving }?.text)
                    readOut.ReadsOut("${shown.id} mate", when (line) {
                        is MateLine.Reply -> line.reply.shown
                        is MateLine.Words -> line.text.takeIf { !line.arriving }
                        else -> null
                    })
                }
            }
        }
    }
}

/** The first mate's line of a round. */
private sealed interface MateLine {
    data class Reply(val reply: PhoneConversationRound.Reply) : MateLine
    data class Words(val text: String, val arriving: Boolean) : MateLine
    data object Working : MateLine
    data object Sending : MateLine
}

private fun mateLine(shown: PhoneShownRound, busy: Boolean, sending: Boolean): MateLine? {
    shown.round?.reply?.takeIf { shown.sentAsMessage }?.let { return MateLine.Reply(it) }
    shown.live?.let { live ->
        return when (val line = PhoneCallTurns.line(live)) {
            is PhoneTurnLine.Answer -> MateLine.Words(line.text, arriving = false)
            is PhoneTurnLine.Said -> MateLine.Words(line.text, line.arriving)
            PhoneTurnLine.Working -> MateLine.Working
            null -> MateLine.Working.takeIf { live.captions && busy }
        }
    }
    return if (busy) MateLine.Working else MateLine.Sending.takeIf { sending && shown.round?.card == null }
}

/** What the newest message offers while it may be taken back: the revert icon's and the long press's Revert, and Edit. */
private class TakeBackMoves(val revert: () -> Unit, val edit: () -> Unit)

/**
 * One round: a message's bubble, or a card round's row, then the first mate's line 4dp under it. The line is 24dp tall;
 * a card round has none unless its words were also a message, and a message with no reply yet keeps the line's room
 * empty while the first mate is idle. A card answer given by voice stands under the bubble that asked for it. The older
 * round's tags carry `older`.
 */
@Composable
private fun Round(
    shown: PhoneShownRound,
    tag: String,
    modifier: Modifier,
    line: MateLine?,
    call: PhoneCall,
    busy: Boolean,
    /** The mark turns ember: beside the line for a message, in the logo column for a card round, which has no line. */
    working: Boolean,
    leaving: Boolean,
    open: (() -> Unit)?,
    moves: TakeBackMoves? = null,
    report: (() -> Unit)? = null,
    newest: Boolean = false,
) {
    val palette = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    var replyMenu by remember { mutableStateOf(false) }
    val press = if (open != null) Modifier.clickable(onClick = open) else Modifier
    // The context-menu key, and Shift+F10, open the newest message's Revert and Edit from a keyboard, with Report beside
    // them for its reply; a round with only a reply to report opens Report alone.
    val keys = if (moves == null && report == null) Modifier else Modifier.onPreviewKeyEvent { event ->
        if (event.type == KeyEventType.KeyDown && (event.key == Key.Menu || (event.key == Key.F10 && event.isShiftPressed))) {
            if (moves != null) menu = true else replyMenu = true
            true
        } else false
    }
    val round = shown.round
    val card = round?.card
    val words = shown.words
    val left by animateFloatAsState(if (leaving) 0f else 1f, tween(PhoneCall.DISSOLVE_MS.toInt()), label = "ended-turn")
    Column(modifier.fillMaxWidth().then(press).then(keys).testTag(tag), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (round != null && card != null) {
            CardRound(round, card, tag, working = busy && !round.sentAsMessage)
        } else if (words == null || words.text.isNotEmpty() || shown.live?.heard == true) {
            Row(Modifier.fillMaxWidth().alpha(left), horizontalArrangement = Arrangement.End) {
                // The bubble hugs its words up to three quarters of the column, at its right edge, with the revert icon or
                // the Reverted mark before it.
                Box(Modifier.fillMaxWidth(0.75f), contentAlignment = Alignment.CenterEnd) {
                    // The revert icon's 32 dp stand taller than a one-line bubble at a small font scale, so the newest row
                    // keeps that height when the icon leaves at the minute's end: a box at the top never moves for it.
                    Row(
                        if (newest) Modifier.heightIn(min = 32.dp) else Modifier,
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        // A revert icon, never a button reading Take back, as on the iPhone; its label names it.
                        moves?.let {
                            Box(
                                Modifier.size(44.dp, 32.dp).clickable(role = Role.Button, onClick = it.revert)
                                    .semantics { contentDescription = PhoneMessages.`shellLastTurnRevert`() }.testTag("$tag-revert"),
                                contentAlignment = Alignment.Center,
                            ) { Icon(PhoneIcons.undo, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(16.dp)) }
                        }
                        if (round?.takenBack == true) Text(PhoneMessages.`shellLastTurnReverted`(), style = PhoneFonts.caption, color = palette.muted,
                            maxLines = 1, softWrap = false, modifier = Modifier.testTag("$tag-reverted"))
                        Box(Modifier.weight(1f, fill = false)) {
                            if (words != null) TurnBubble(words, tag, call.takeIf { shown.live?.turn?.hearing == true }, open, moves?.let { { menu = true } })
                            else if (round != null) Bubble(round, tag, open, moves?.let { { menu = true } })
                            moves?.let { TakeBackMenu(menu, { menu = false }, it, report) }
                        }
                    }
                }
            }
        }
        shown.press?.let { pressed -> pressed.card?.let { CardRound(pressed, it, "$tag-press", working = false) } }
        if (line != null) {
            Row(Modifier.fillMaxWidth().heightIn(min = 24.dp).alpha(left), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).background(if (working) palette.hot else palette.accent, CircleShape))
                Spacer(Modifier.size(PhoneTheme.space2))
                Box {
                    val tap by rememberUpdatedState(open)
                    // A long press on words a model wrote offers Report; a tap still opens the Conversation.
                    val reports = if (report == null) Modifier else Modifier
                        .pointerInput(Unit) { detectTapGestures(onTap = { tap?.invoke() }, onLongPress = { replyMenu = true }) }
                        .semantics { onLongClick { replyMenu = true; true } }
                    val reply = (line as? MateLine.Reply)?.reply
                    val said = when (line) {
                        is MateLine.Reply -> line.reply.shown
                        is MateLine.Words -> line.text
                        MateLine.Sending -> PhoneMessages.`phoneCommonSendingEllipsis`()
                        MateLine.Working -> PhoneMessages.`phoneComposerWorking`()
                    }
                    val ink = when {
                        reply?.problem == true -> palette.danger
                        line is MateLine.Reply || line is MateLine.Words -> palette.secondary
                        else -> palette.muted
                    }
                    if (shown.isTurn && (line is MateLine.Reply || line is MateLine.Words)) Box(reports) {
                        PhoneTurnWordsLine(AnnotatedString(said), (line as? MateLine.Words)?.arriving == true, PhoneFonts.subheadline, ink, "$tag-reply")
                    } else Text(
                        said, style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.then(reports).testTag(if (line == MateLine.Sending) "last-turn-sending" else "$tag-reply"),
                    )
                    report?.let { ReplyMenu(replyMenu, { replyMenu = false }, it, tag) }
                }
            }
        } else if (card == null) {
            Spacer(Modifier.fillMaxWidth().height(24.dp))
        }
    }
}

/** A live turn's bubble: its words in their own inks, after a mark alone until the first of them comes. */
@Composable
private fun TurnBubble(words: PhoneTurnWords, tag: String, hearing: PhoneCall?, open: (() -> Unit)?, menu: (() -> Unit)?) {
    val palette = LocalPalette.current
    BubbleRow(Modifier.background(palette.raised, RoundedCornerShape(16.dp)), open, menu) {
        PhoneSpokenMark(hearing.takeIf { words.text.isEmpty() })
        if (words.text.isEmpty()) Text("", style = PhoneFonts.subheadline, modifier = Modifier.testTag("$tag-you"))
        else PhoneTurnWordsLine(words.parts.inked(palette.muted), words.arriving, PhoneFonts.subheadline, palette.text, "$tag-you")
    }
}

/**
 * A card round's one row, drawn as the iPhone's `cardRow`: the card mark and title beside the bubble at the row's end.
 * The row's first 24dp are the first mate's logo column, so the card mark never stands where the mark does; while the
 * newest card round is worked on, the ember mark stands there with no words, and leaving moves nothing.
 */
@Composable
private fun CardRound(round: PhoneConversationRound, card: PhoneConversationRound.Card, tag: String, working: Boolean) {
    val palette = LocalPalette.current
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        CardRoundRow(Modifier.fillMaxWidth()) {
            Row(Modifier.heightIn(min = 28.dp).testTag("$tag-card"), verticalAlignment = Alignment.CenterVertically) {
                Icon(PhoneIcons.card, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(14.dp))
                Spacer(Modifier.size(6.dp))
                Text(card.title, style = PhoneFonts.subheadline.ownDirectionFromLeading(), color = palette.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Bubble(round, tag)
        }
        if (working) {
            val words = PhoneMessages.`phoneComposerWorking`()
            Box(Modifier.size(10.dp).background(palette.hot, CircleShape).testTag("$tag-card-working").semantics { contentDescription = words })
        }
    }
}

/** The iPhone's `CardRoundRow` (INF-8555's plan): logo column, then the name and the answer at the end, 8dp apart. */
private val CARD_LOGO_COLUMN = 24.dp
private val CARD_GAP = 8.dp
/** The answer keeps up to this share of the row; the name takes the room left. */
private const val CARD_ANSWER_SHARE = 0.55f

/**
 * Lays out a card round's name and bubble at the row's end, clear of the logo column: the bubble first, up to its share
 * of the row, then the name in what is left after the logo column and the gap. Each cuts its own words. Placed relative,
 * so a right-to-left language draws the row mirrored.
 */
@Composable
private fun CardRoundRow(modifier: Modifier, content: @Composable () -> Unit) {
    Layout(content, modifier) { measurables, constraints ->
        val width = constraints.maxWidth
        val bubble = measurables[1].measure(Constraints(maxWidth = (width * CARD_ANSWER_SHARE).toInt()))
        val room = (width - CARD_LOGO_COLUMN.roundToPx() - CARD_GAP.roundToPx() - bubble.width).coerceAtLeast(0)
        val name = measurables[0].measure(Constraints(maxWidth = room))
        val height = maxOf(name.height, bubble.height)
        layout(width, height) {
            bubble.placeRelative(width - bubble.width, (height - bubble.height) / 2)
            name.placeRelative(width - bubble.width - CARD_GAP.roundToPx() - name.width, (height - name.height) / 2)
        }
    }
}

/**
 * The captain's words in their solid bubble: typed words, or Chose “…” for a press of a card's button. A message taken
 * back reads as on the Mac: its words struck in the muted colour, its bubble faint. While the message may be taken back,
 * a long press on it opens `menu`; a tap still opens the Conversation.
 */
@Composable
private fun Bubble(round: PhoneConversationRound, tag: String, open: (() -> Unit)? = null, menu: (() -> Unit)? = null) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(16.dp)
    val struck = round.takenBack
    val behind = Modifier.background(if (struck) palette.background else palette.raised, shape)
        .then(if (struck) Modifier.background(palette.text.copy(alpha = 0.04f), shape) else Modifier)
    BubbleRow(behind, open, menu) {
        if (round.spoken) PhoneSpokenMark()
        Text(
            if (round.kind == PhoneConversationRound.Kind.choice) PhoneMessages.`shellConversationChose`(`label` = round.cue) else round.cue,
            style = PhoneFonts.subheadline.copy(textDecoration = if (struck) TextDecoration.LineThrough else null).ownDirectionFromLeading(),
            color = if (struck) palette.muted else palette.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.testTag("$tag-you"),
        )
    }
}

@Composable
private fun BubbleRow(behind: Modifier, open: (() -> Unit)?, menu: (() -> Unit)?, content: @Composable RowScope.() -> Unit) {
    val tap by rememberUpdatedState(open)
    val hold by rememberUpdatedState(menu)
    val gestures = if (menu == null) Modifier else Modifier
        .pointerInput(Unit) { detectTapGestures(onTap = { tap?.invoke() }, onLongPress = { hold?.invoke() }) }
        .semantics { onLongClick { hold?.invoke(); true } }
    Row(
        behind.then(gestures).padding(horizontal = PhoneTheme.space3, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), content = content,
    )
}

/** The long press's menu on the newest message: Revert, then Edit, as the iPhone's, then Report for its reply when it has one. */
@Composable
private fun TakeBackMenu(open: Boolean, close: () -> Unit, moves: TakeBackMoves, report: (() -> Unit)?) {
    val palette = LocalPalette.current
    // A menu is a window of its own, so it says again that its tags are its views' names.
    DropdownMenu(open, onDismissRequest = close, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
        DropdownMenuItem(
            text = { Text(PhoneMessages.`shellLastTurnRevert`(), style = PhoneFonts.body, color = palette.text) },
            leadingIcon = { Icon(PhoneIcons.undo, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp)) },
            onClick = { close(); moves.revert() },
            modifier = Modifier.testTag("last-turn-menu-revert"),
        )
        DropdownMenuItem(
            text = { Text(PhoneMessages.`phoneComposerEditLast`(), style = PhoneFonts.body, color = palette.text) },
            leadingIcon = { Icon(PhoneIcons.pencil, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp)) },
            onClick = { close(); moves.edit() },
            modifier = Modifier.testTag("last-turn-menu-edit"),
        )
        report?.let { ReportItem(close, it, "last-turn-menu-report") }
    }
}

/** The long press's menu on the first mate's reply: Report, as the iPhone's. */
@Composable
private fun ReplyMenu(open: Boolean, close: () -> Unit, report: () -> Unit, tag: String) {
    val palette = LocalPalette.current
    // A menu is a window of its own, so it says again that its tags are its views' names.
    DropdownMenu(open, onDismissRequest = close, containerColor = palette.panel, modifier = Modifier.semantics { testTagsAsResourceId = true }) {
        ReportItem(close, report, "$tag-reply-report")
    }
}

@Composable
private fun ReportItem(close: () -> Unit, report: () -> Unit, tag: String) {
    val palette = LocalPalette.current
    DropdownMenuItem(
        text = { Text(PhoneMessages.`phoneReportReply`(), style = PhoneFonts.body, color = palette.text) },
        leadingIcon = { Icon(PhoneIcons.flag, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp)) },
        onClick = { close(); report() },
        modifier = Modifier.testTag(tag),
    )
}

/**
 * The message box's words and photos, kept by the workspace so a draft stays while Tasks or Activity is shown, and
 * across the activity being made again for a turn on its side, a new appearance or a new language. The words, and the
 * message they replace, go in the activity's saved state; a photo can pass the size Android lets that state hold, so the
 * photos are retained in memory instead and go with the process.
 */
class MessageDraft(val text: TextFieldState, val replacing: MutableState<String?>, val photos: SnapshotStateList<PhonePhoto>) {
    /** Counts the words put in from outside the box, each of which the box answers by taking the focus. */
    internal val puts = mutableIntStateOf(0)
    /** The last put the box took the focus for, so a box composed again later does not take it again. */
    internal var focusedFor = 0

    /** Words a starter or a panel points with go in front of what is typed, as the iPhone's composer puts a draft. */
    fun put(words: String) {
        text.setTextAndPlaceCursorAtEnd(if (text.text.isEmpty()) words else "$words ${text.text}")
        puts.intValue++
    }

    /** A quote goes after what is typed, a blank line between them, as the Mac's message box takes Use in my reply. */
    fun quote(words: String) {
        text.setTextAndPlaceCursorAtEnd(PhoneCardLinks.putInReply(text.text.toString(), words))
        puts.intValue++
    }

    /** An ask for the box to take focus, such as the widget's message box's tap, held until the box answers it. */
    val focusAsked = mutableStateOf(false)
}

@Composable
fun rememberMessageDraft(): MessageDraft {
    val text = rememberTextFieldState()
    // The message an Edit put back in the box, which the next send replaces.
    val replacing = rememberSaveable { mutableStateOf<String?>(null) }
    val photos = retain { mutableStateListOf<PhonePhoto>() }
    return remember(text, replacing, photos) { MessageDraft(text, replacing, photos) }
}
