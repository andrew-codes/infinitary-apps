package com.getinfinitary.app

import android.animation.ValueAnimator
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCall
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneTurnPart
import com.getinfinitary.kit.PhoneTurnReadOut
import kotlin.math.min
import kotlin.math.sin

// The words of a call's turn as the strip and the Conversation draw them (docs/live-voice/the-words.md; the iPhone's
// PhoneCallTurnViews.swift, the Mac's TurnWords.tsx): dim while they may still change or no request took them.

private val MARK_BARS = floatArrayOf(3f, 11f, 18f, 7f, 13f, 3f)

/**
 * The voice mark before words the captain said on a call. While they are heard and no word is written yet (`hearing`), its
 * bars follow the microphone.
 */
@Composable
internal fun PhoneSpokenMark(hearing: PhoneCall? = null) {
    val words = PhoneMessages.`phoneCallSpoken`()
    val color = LocalPalette.current.muted
    if (hearing == null) {
        Icon(PhoneIcons.spoken, contentDescription = words, tint = color, modifier = Modifier.size(12.dp).testTag("spoken-mark"))
        return
    }
    val levels = remember { PhoneCallLevels() }
    val still = remember { !ValueAnimator.areAnimatorsEnabled() }
    val clock = callFrames { levels.step(hearing) }
    Canvas(Modifier.size(12.dp).testTag("spoken-mark").semantics { contentDescription = words }) {
        val now = clock()
        // The mark's own drawing: six bars on a 24-unit square.
        val unit = size.width / 24
        MARK_BARS.forEachIndexed { index, bar ->
            val swing = sin(now / 140.0 + index * 1.7) * 0.5 + 0.5
            val tall = if (still) 1.0 else 0.3 + 0.7 * min(1.0, levels.captain * 1.6) * (0.4 + 0.6 * swing)
            val height = ((bar * tall).toFloat() + 2) * unit
            drawRoundRect(color, Offset((1 + index * 4) * unit, (size.height - height) / 2), Size(2 * unit, height), CornerRadius(unit))
        }
    }
}

/** The runs as one text, each dim one in `muted` and the rest in the ink around it. */
internal fun List<PhoneTurnPart>.inked(muted: Color): AnnotatedString = buildAnnotatedString {
    for (part in this@inked) if (part.dim) withStyle(SpanStyle(color = muted)) { append(part.text) } else append(part.text)
}

/**
 * One line of a turn, its words under `tag`. While words arrive it keeps its newest in sight and fades at a start it cuts;
 * once settled it shows its start with the usual ellipsis. Settling is one cross-fade; words that arrive on a settled line
 * draw at once, since a fade would hold them back.
 */
@Composable
internal fun PhoneTurnWordsLine(words: AnnotatedString, arriving: Boolean, style: TextStyle, color: Color, tag: String, modifier: Modifier = Modifier) {
    // Both texts stand during the cross-fade, so the line alone says its words.
    Box(modifier.clearAndSetSemantics { text = words; testTag = tag }) {
        Crossfade(arriving, animationSpec = if (arriving) snap() else tween(360), label = "turn-words") {
            if (it) ArrivingWords(words, style, color)
            else Text(words, style = style.ownDirectionFromLeading(), color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** More letters than any screen's line holds, so a long reply measures its end alone. */
private const val LINE_LETTERS = 600

/** The words whole while they fit, else their end, over a start that fades across 24 dp. */
@Composable
private fun ArrivingWords(words: AnnotatedString, style: TextStyle, color: Color) {
    val rightToLeft = remember(words.text) { readsRightToLeft(words.text) }
    var cut by remember { mutableStateOf(false) }
    val newest = if (words.length <= LINE_LETTERS) words else {
        val from = words.length - LINE_LETTERS
        words.subSequence(if (words[from].isLowSurrogate()) from + 1 else from, words.length)
    }
    Text(
        newest, style = style.ownDirectionFromLeading(), color = color, maxLines = 1, softWrap = false,
        modifier = Modifier
            // The fade takes the words away and leaves what is behind them.
            .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
            .drawWithContent {
                drawContent()
                if (!cut) return@drawWithContent
                val fade = 24.dp.toPx()
                val inks = listOf(Color.Transparent, Color.Black)
                drawRect(
                    if (rightToLeft) Brush.horizontalGradient(inks.asReversed(), startX = size.width - fade, endX = size.width)
                    else Brush.horizontalGradient(inks, startX = 0f, endX = fade),
                    blendMode = BlendMode.DstIn,
                )
            }
            .clipToBounds()
            .layout { measurable, room ->
                val whole = measurable.measure(Constraints())
                val width = min(whole.width, room.maxWidth)
                cut = whole.width > width
                layout(width, whole.height) { whole.place(if (rightToLeft) 0 else width - whole.width, 0) }
            },
    )
}

/** Whether the words read right to left, by their first letter, as the text itself decides it. */
internal fun readsRightToLeft(words: String): Boolean {
    for (letter in words) when (Character.getDirectionality(letter)) {
        Character.DIRECTIONALITY_LEFT_TO_RIGHT -> return false
        Character.DIRECTIONALITY_RIGHT_TO_LEFT, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC -> return true
    }
    return false
}

/** Reads `text` out to a screen reader once it settled, null until then: a line is heard once, and one that grew says only what is new. */
@Composable
internal fun PhoneTurnReadOut.ReadsOut(line: String, text: String?) {
    val view = LocalView.current
    LaunchedEffect(line, text) {
        // A live region would read a line that grew whole again.
        @Suppress("DEPRECATION") text?.let { unread(line, it) }?.let(view::announceForAccessibility)
    }
}
