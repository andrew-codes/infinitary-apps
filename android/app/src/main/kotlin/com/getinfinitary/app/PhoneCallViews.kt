package com.getinfinitary.app

import android.Manifest
import android.animation.ValueAnimator
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.withInfiniteAnimationFrameMillis
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.getinfinitary.kit.PhoneCall
import com.getinfinitary.kit.PhoneCallAudio
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

// A call with the first mate as the phone draws it (docs/live-voice.md, "From a phone"; the iPhone's
// PhoneCallViews.swift): the Call button at the message box's end, the row the box grows by, the chip over every other
// place, and the line that says why a call ended. The accent means the call, ember only that the first mate works, and
// red only End.

/** The sound a call opens; a journey puts its own in, since an emulator's microphone hears nothing a test says. */
internal var phoneCallSound: (Context, suspend () -> Boolean) -> PhoneCallAudio = ::PhoneCallSound

/** Calls the first mate on the card in front, asking for the microphone the first time. */
@Composable
internal fun rememberPhoneCallDial(session: PhoneSession, card: () -> String?): () -> Unit {
    val context = LocalContext.current
    val inFront by rememberUpdatedState(card)
    var asked by remember { mutableStateOf<CompletableDeferred<Boolean>?>(null) }
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> asked?.complete(granted) }
    // A window made again under the question would leave the call waiting on an answer that has nowhere to go.
    DisposableEffect(Unit) { onDispose { asked?.complete(microphoneOn(context)) } }
    return {
        if (!session.call.on) {
            session.call.audio = phoneCallSound(context.applicationContext) {
                microphoneOn(context) || CompletableDeferred<Boolean>().also { asked = it; microphone.launch(Manifest.permission.RECORD_AUDIO) }.await()
            }
            session.call.start(inFront())
        }
    }
}

private fun microphoneOn(context: Context) =
    ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

/** Whether the message box offers a call now. */
@Composable
internal fun offersCall(session: PhoneSession): Boolean {
    val offered by session.homeOffersCalls.collectAsState()
    val off by session.changesOff.collectAsState()
    return offered && off == null
}

@Composable
private fun CallControl(icon: ImageVector, words: String, tag: String, tint: Color, modifier: Modifier = Modifier, press: () -> Unit) {
    Box(
        modifier.size(44.dp).clickable(role = Role.Button, onClick = press).testTag(tag).semantics { contentDescription = words },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp)) }
}

/** Calls the first mate, where Send stands once there is something to send. */
@Composable
internal fun PhoneCallButton(press: () -> Unit) =
    CallControl(PhoneIcons.handset, PhoneMessages.`phoneCallStart`(), "call-start", LocalPalette.current.secondary, press = press)

@Composable
private fun PhoneCallEnd(call: PhoneCall) =
    CallControl(PhoneIcons.handsetOff, PhoneMessages.`phoneCallEnd`(), "call-end", LocalPalette.current.danger, press = call::hangUp)

/** Filled while muted, and read as on, so its name stays Mute. */
@Composable
private fun PhoneCallMute(call: PhoneCall, muted: Boolean) {
    val palette = LocalPalette.current
    Box(
        Modifier.size(44.dp).toggleable(muted, role = Role.Switch) { call.toggleMute() }.testTag("call-mute")
            .semantics { contentDescription = PhoneMessages.`phoneCallMute`() },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(32.dp).then(if (muted) Modifier.background(palette.raised, CircleShape).border(1.dp, palette.lineStrong, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (muted) PhoneIcons.microphoneOff else PhoneIcons.microphone, contentDescription = null,
                tint = if (muted) palette.text else palette.secondary, modifier = Modifier.size(20.dp))
        }
    }
}

/** How long the call has been on: 0:07, 12:40, 1:02:09. */
@Composable
private fun PhoneCallTimer(call: PhoneCall, liveAt: Long?, modifier: Modifier = Modifier) {
    if (liveAt == null) return
    var lasted by remember(liveAt) { mutableLongStateOf(call.lasted) }
    LaunchedEffect(liveAt) {
        while (true) {
            lasted = call.lasted
            delay(1_000 - lasted % 1_000)
        }
    }
    Text(PhoneCall.length(lasted), style = PhoneFonts.mono, color = LocalPalette.current.secondary, maxLines = 1, softWrap = false,
        modifier = modifier.testTag("call-time"))
}

/** The levels as drawn: up fast, down slowly, kept across frames. */
internal class PhoneCallLevels {
    var captain = 0.0; private set
    var mate = 0.0; private set
    fun step(call: PhoneCall) { captain = ease(captain, call.captainLevel); mate = ease(mate, call.mateLevel) }
    private fun ease(from: Double, to: Double) = from + (to - from) * (if (to > from) 0.35 else 0.1)
}

/** The clock each drawn frame reads, 0 and standing while the phone's animations are off. */
@Composable
internal fun callFrames(step: () -> Unit): () -> Long {
    val moves = remember { ValueAnimator.areAnimatorsEnabled() }
    var now by remember { mutableLongStateOf(0L) }
    if (moves) LaunchedEffect(Unit) { while (true) withInfiniteAnimationFrameMillis { step(); now = it } }
    return { now }
}

/** Quieter than this, a voice counts as silent. */
private const val HEARD = 0.05

/**
 * Who speaks now: the first mate's smooth line, the captain's bars, or the flat ember line of work under way. With the
 * phone's animations off nothing moves: level bars, and the work line's dot rests at its middle.
 */
@Composable
private fun PhoneCallWave(call: PhoneCall, working: Boolean, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val levels = remember { PhoneCallLevels() }
    val still = remember { !ValueAnimator.areAnimatorsEnabled() }
    val clock = callFrames { levels.step(call) }
    Canvas(
        modifier.fillMaxWidth().height(24.dp).testTag("call-level").semantics {
            contentDescription = PhoneMessages.`phoneCallLevel`()
            if (working) stateDescription = PhoneMessages.`phoneComposerWorking`()
        },
    ) {
        val now = clock().toDouble()
        when {
            call.speaking && !still -> voiceLine(palette.accent, now, levels.mate)
            working && (still || levels.captain < HEARD) -> workLine(palette.hot, now, still)
            else -> captainBars(palette.accent, now, levels.captain)
        }
    }
}

private fun DrawScope.captainBars(color: Color, now: Double, level: Double) {
    val count = (size.width / 5.dp.toPx()).toInt()
    val middle = count / 2.0
    val least = 2.dp.toPx()
    for (index in 0 until count) {
        val taper = exp(-((index - middle) / (count / 2.6)).pow(2))
        val swing = sin(now / 180 + index * 0.9) * 0.5 + 0.5
        val height = maxOf(least, (swing * (0.1 + 0.9 * level) * size.height * taper).toFloat())
        drawRect(color.copy(alpha = (0.4 + 0.6 * taper).toFloat()), Offset(index * 5.dp.toPx(), (size.height - height) / 2), Size(2.5.dp.toPx(), height))
    }
}

private fun DrawScope.voiceLine(color: Color, now: Double, level: Double) {
    val line = Path()
    val width = size.width.toDp().value.toInt()
    for (x in 0..width step 2) {
        val swing = sin(x / 9.0 + now / 130) * sin(x / 23.0 - now / 310) * sin(PI * x / width) * (3 + 7 * level)
        val at = Offset(x.dp.toPx(), size.height / 2 + swing.dp.toPx())
        if (x == 0) line.moveTo(at.x, at.y) else line.lineTo(at.x, at.y)
    }
    drawPath(line, color, style = Stroke(1.5.dp.toPx()))
}

private fun DrawScope.workLine(color: Color, now: Double, still: Boolean) {
    val middle = size.height / 2
    drawLine(color.copy(alpha = 0.45f), Offset(0f, middle), Offset(size.width, middle), 1.5.dp.toPx())
    drawCircle(color, 2.5.dp.toPx(), Offset(size.width * (if (still) 0.5 else now / 2600 % 1).toFloat(), middle))
}

/** The row the message box grows by during a call: End, who speaks, the time and Mute. */
@Composable
internal fun PhoneCallRow(call: PhoneCall, modifier: Modifier = Modifier) {
    val shown by call.shown.collectAsState()
    Row(
        modifier.height(44.dp).testTag("call-row").semantics { contentDescription = PhoneMessages.`phoneCallControls`() },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PhoneCallEnd(call)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            when {
                shown.stage == PhoneCall.Stage.Connecting -> RowWords(PhoneMessages.`phoneCallConnecting`())
                shown.muted -> RowWords(PhoneMessages.`phoneCallMuted`())
                else -> PhoneCallWave(call, shown.working)
            }
        }
        PhoneCallTimer(call, shown.liveAt, Modifier.padding(start = 4.dp))
        PhoneCallMute(call, shown.muted)
    }
}

@Composable
private fun RowWords(words: String) =
    Text(words, style = PhoneFonts.caption, color = LocalPalette.current.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("call-words"))

/** The call wherever the message box is out of sight: another tab, a maximized card, or a card being typed in. */
@Composable
internal fun PhoneCallChip(call: PhoneCall, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val shown by call.shown.collectAsState()
    val connecting = shown.stage == PhoneCall.Stage.Connecting
    val word = when {
        connecting -> PhoneMessages.`phoneCallConnecting`()
        shown.working -> PhoneMessages.`phoneComposerWorking`()
        shown.muted -> PhoneMessages.`phoneCallMuted`()
        else -> null
    }
    Row(
        modifier.background(palette.surface, CircleShape).border(1.dp, palette.accent.copy(alpha = 0.5f), CircleShape)
            .padding(start = PhoneTheme.space4).testTag("call-chip").semantics { contentDescription = PhoneMessages.`phoneCallControls`() },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier.size(8.dp).then(
                if (connecting) Modifier.border(1.5.dp, palette.idle, CircleShape)
                else Modifier.background(if (shown.working) palette.hot else palette.accent, CircleShape),
            ),
        )
        PhoneCallTimer(call, shown.liveAt)
        if (word != null) Text(word, style = PhoneFonts.caption, color = palette.secondary, maxLines = 1, softWrap = false) else ChipBars(call)
        PhoneCallMute(call, shown.muted)
        PhoneCallEnd(call)
    }
}

private val CHIP_BARS = listOf(0.55, 1.0, 0.8, 0.45)

@Composable
private fun ChipBars(call: PhoneCall) {
    val color = LocalPalette.current.accent
    val levels = remember { PhoneCallLevels() }
    val still = remember { !ValueAnimator.areAnimatorsEnabled() }
    val clock = callFrames { levels.step(call) }
    Canvas(Modifier.size(width = 14.dp, height = 14.dp)) {
        clock()
        val level = if (still) 0.0 else maxOf(levels.captain, levels.mate)
        CHIP_BARS.forEachIndexed { index, weight ->
            val height = (3 + 10 * min(1.0, level * weight * 1.6)).dp.toPx()
            drawRoundRect(color, Offset((index * 4).dp.toPx(), (size.height - height) / 2), Size(2.dp.toPx(), height), CornerRadius(1.dp.toPx()))
        }
    }
}

/**
 * The line under the message box after a call that ended without the captain, or could not start, with the one thing to
 * do about it. It stays until they dismiss it, call again or send a message.
 */
@Composable
internal fun PhoneCallNotice(problem: PhoneCall.Problem, computer: String, again: () -> Unit, dismiss: () -> Unit) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Text(
            when (problem) {
                PhoneCall.Problem.Dropped -> PhoneMessages.`phoneCallDropped`()
                PhoneCall.Problem.NotStarted -> PhoneMessages.`phoneCallNotStarted`()
                PhoneCall.Problem.Unavailable -> PhoneMessages.`phoneCallUnavailable`(`computer` = computer)
                PhoneCall.Problem.NoModel -> PhoneMessages.`phoneCallNoModel`(`computer` = computer)
                PhoneCall.Problem.Busy -> PhoneMessages.`phoneCallBusy`()
                PhoneCall.Problem.Microphone -> PhoneMessages.`phoneCallMicrophoneOff`()
                PhoneCall.Problem.Left -> PhoneMessages.`phoneCallLeft`()
            },
            style = PhoneFonts.caption, color = LocalPalette.current.secondary, modifier = Modifier.weight(1f).testTag("call-problem"),
        )
        PhoneButton(
            when (problem) {
                PhoneCall.Problem.Dropped, PhoneCall.Problem.Left -> PhoneMessages.`phoneCallAgain`()
                PhoneCall.Problem.Microphone -> PhoneMessages.`phoneCallOpenSettings`()
                else -> PhoneMessages.`phoneCommonTryAgain`()
            },
            tag = "call-problem-action",
        ) {
            // Once refused, Android may not ask again, so the app's own page in Settings is the way back.
            if (problem == PhoneCall.Problem.Microphone) context.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)),
            ) else again()
        }
        CallControl(PhoneIcons.close, PhoneMessages.`phoneNoticeDismiss`(), "call-problem-dismiss", LocalPalette.current.muted, press = dismiss)
    }
}
