package com.getinfinitary.app

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTheirs
import com.getinfinitary.kit.PhoneTyping
import com.getinfinitary.kit.flag
import com.getinfinitary.kit.get
import com.getinfinitary.kit.isNull
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlin.math.ceil
import kotlin.math.floor

// Parts of [CardPage] kept out of it so that R8 has fewer values to place in that one method: with them inside, R8 gave
// two live values one register, so Android refused the class and the release build closed at start
// (docs/android-build.md, "The release launch check"). A part that needs little of the page's state goes here.

/** The words over a card's body: whose it is, its model, its risk, its title, and when it was revised or asked. */
@Composable
internal fun CardHead(card: PhoneCard, keyboardNow: () -> Boolean, keyboardDown: () -> Unit) {
    val palette = LocalPalette.current
    Column(Modifier.fillMaxWidth().tapPutsKeyboardDown(keyboardNow, keyboardDown)
        .padding(start = PhoneTheme.space4, end = PhoneTheme.space4, bottom = PhoneTheme.space2)) {
        // Someone else's pull request, the model chip and, on a merge card, its risk dots share the head's first
        // line, as on the iPhone.
        val risk = card.value["risk"]["declared"]
        val theirs = PhoneTheirs.of(card.value)
        if (card.firstmateModelChip != null || !risk.isNull || theirs != null) {
            Row(Modifier.padding(bottom = PhoneTheme.space2), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
                verticalAlignment = Alignment.CenterVertically) {
                theirs?.let { CardTheirsChip(it, Modifier.weight(1f, fill = false)) }
                card.firstmateModelChip?.let { label ->
                    Text(label, style = PhoneFonts.micro, color = palette.secondary, modifier = Modifier
                        .border(1.dp, palette.line, RoundedCornerShape(50))
                        .padding(horizontal = 6.dp, vertical = 2.dp).testTag("card-model"))
                }
                if (risk != null && !risk.isNull) CardRiskDots(risk)
            }
        }
        Text(card.title, style = PhoneFonts.headline.ownDirectionFromLeading(), color = palette.text, modifier = Modifier.testTag("card-title"))
        revisedLine(card)?.let {
            Text(it, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.padding(top = PhoneTheme.space2).testTag("card-revised"))
        }
        card.asked?.let { CardAskedLine(card, it) }
        // A crewmate's card from an unsafe data reader: a link or request on it may be a stranger's.
        if (card.value["unsafeData"].flag) {
            Text(PhoneMessages.`cardReaderUnsafeData`(), style = PhoneFonts.caption, color = palette.secondary,
                modifier = Modifier.padding(top = PhoneTheme.space2).testTag("card-unsafe-data"))
        }
    }
}

/**
 * A window made again, as for a new language, drops the focus: a reply that held the keyboard as the window went takes
 * it back once the new window holds the focus. A turn, a fold or a resize keeps the window (the manifest's
 * configChanges). After the window is made again the system opens the reply's input more than once, and drops a show
 * asked while it does, at moments the app cannot see; so the keyboard is asked for again every 20 frames until it
 * shows, the reply loses the focus, or 120 frames have passed.
 */
@Composable
internal fun KeepsReplyKeyboard(shown: Boolean, replyFocused: () -> Boolean, keyboardUp: Boolean, reply: FocusRequester) {
    var replyHeld by rememberSaveable { mutableStateOf(false) }
    val replyResumes = remember { replyHeld }
    val holds = replyFocused() && keyboardUp
    SideEffect { replyHeld = holds }
    val window = LocalWindowInfo.current
    val softKeyboard = LocalSoftwareKeyboardController.current
    val front by rememberUpdatedState(shown)
    val keyboardShows by rememberUpdatedState(keyboardUp)
    val focusedNow by rememberUpdatedState(replyFocused)
    LaunchedEffect(Unit) {
        if (!replyResumes) return@LaunchedEffect
        snapshotFlow { front }.first { it }
        snapshotFlow { window.isWindowFocused }.first { it }
        if (runCatching { reply.requestFocus() }.isFailure) return@LaunchedEffect
        for (frame in 0 until 120 step 20) {
            if (frame > 0 && (keyboardShows || !focusedNow())) return@LaunchedEffect
            softKeyboard?.show()
            repeat(20) { withFrameNanos {} }
        }
    }
}

/** Scrolls the card so the box being [typed] in, in its content's own pixels, rests in view with [margin] under it. */
@Composable
internal fun RestsTypedBox(typed: Rect?, scroll: ScrollState, margin: Int) {
    val resting by rememberUpdatedState(typed)
    LaunchedEffect(typed != null) {
        if (resting == null) return@LaunchedEffect
        // Read again whenever the box moves or grows, or the room or the content's reach changes; a scroll alone changes
        // none of them, so the person's own scroll is never undone.
        snapshotFlow { resting?.let { Triple(it, scroll.viewportSize, scroll.maxValue) } }.filterNotNull().collect { (box, room, reach) ->
            if (room <= 0) return@collect
            val to = PhoneTyping.rest(floor(box.top).toInt(), ceil(box.bottom).toInt(), scroll.value, room, reach, margin)
            if (to != scroll.value) scroll.scrollTo(to)
        }
    }
}

/** Reads the shown card's thread, and tells the computer the card was read once it has [settled]: drawn while at rest. */
@Composable
internal fun ReadsCard(session: PhoneSession, card: PhoneCard, shown: Boolean, inReach: Boolean, settled: Boolean, onRead: () -> Unit) {
    // As on the iPhone, a card shown while out of reach reads its thread once the computer is back. A past card came
    // whole with its thread.
    LaunchedEffect(session, shown, card.id, card.isPast) {
        session.follow {
            if (!shown || card.isPast) return@follow
            runCatching { session.readThread(card.id) }
        }
    }
    // A card is read once its body drew while it was shown at rest in the app in front (INF-7399): a card a press or a
    // swipe passes before it draws was never read. A phone whose WebView cannot draw a body reads the card at rest.
    // Read out of reach, it is marked seen once the computer is back, if it is still shown.
    val resumed = LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.RESUMED)
    val read = settled && resumed && !card.isPast
    val reads by rememberUpdatedState(onRead)
    LaunchedEffect(read, card.currentUpdateId) { if (read) reads() }
    LaunchedEffect(read, inReach, card.currentUpdateId) { if (read && inReach) session.markSeen(card) }
}

/** Feeds Home's chrome the face's scroll while the face is [reading] on the bottom row, and keeps its words in place. */
@Composable
internal fun TellsChromeScroll(chrome: HomeChrome?, reading: Boolean, scroll: ScrollState, density: Float) {
    val readerMoves = rememberReaderMoves(scroll)
    LaunchedEffect(scroll, reading, chrome) {
        if (!reading || chrome == null) return@LaunchedEffect
        snapshotFlow { scroll.value to scroll.maxValue }.collect { (value, max) ->
            chrome.scrolled(value / density.toDouble(), max / density.toDouble(), chrome.span.toDouble(), readerMoves.value)
        }
    }
    // The top bar's leaving or return moves the stage's top; the face scrolls by as much, so the words being read keep
    // their place while the edges move.
    LaunchedEffect(scroll, reading, chrome) {
        if (!reading || chrome == null) return@LaunchedEffect
        chrome.holdWords(scroll, density)
    }
}
