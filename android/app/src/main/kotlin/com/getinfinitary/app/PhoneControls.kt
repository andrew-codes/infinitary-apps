package com.getinfinitary.app

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import android.net.Uri
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.app.scene.sceneFrost
import com.getinfinitary.kit.PhoneMessages
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

/**
 * The phone's button, the Mac's row: a rounded rectangle at the control radius drawn 37 dp tall inside a 48 dp touch
 * area, its own width; the default filled with the accent, a danger choice in a red outline, the rest in a hairline.
 * A muted button, the default while a required question waits, keeps only a faint hairline and muted words, as the
 * iPhone's muted choice does; it still takes its press. On a past card the choice that was made is `chosen`: an accent
 * edge at full contrast, though it takes no press, as on the Mac.
 */
@Composable
fun PhoneButton(
    label: String,
    primary: Boolean = false,
    danger: Boolean = false,
    muted: Boolean = false,
    enabled: Boolean = true,
    tag: String? = null,
    chosen: Boolean = false,
    /**
     * The button a call's voice got ready, lit while it waits for the captain's yes with a ring just outside the button,
     * as the Mac's window draws it, so it shows on the accent-filled default, where an accent edge would vanish.
     */
    armed: Boolean = false,
    /** What a screen reader names the button, where its word alone does not say what it acts on. */
    spoken: String? = null,
    onClick: () -> Unit,
) {
    val palette = LocalPalette.current
    val chosenWords = if (armed) PhoneMessages.`uiCallArmed`() else if (chosen) PhoneMessages.`phoneCardsChosen`() else null
    Box(
        Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .then(if (chosenWords != null) Modifier.semantics { stateDescription = chosenWords } else Modifier)
            .then(if (spoken != null) Modifier.semantics { contentDescription = spoken } else Modifier)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        // A label wider than the row wraps inside a taller button, as the iPhone's choice does, instead of being cut.
        Box(
            Modifier.choiceFace(palette, primary, danger, muted, chosen, armed, enabled).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space2),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, style = PhoneFonts.callout.ownDirection(), color = choiceWords(palette, primary, danger, muted), textAlign = TextAlign.Center)
        }
    }
}

/** A choice's drawn face, which [PhoneButton] and a review button with its model menu ([ReviewModelButton]) share. */
internal fun Modifier.choiceFace(
    palette: PhonePalette, primary: Boolean, danger: Boolean, muted: Boolean, chosen: Boolean, armed: Boolean, enabled: Boolean,
): Modifier {
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    return then(when {
        muted -> Modifier.border(1.dp, palette.line, shape)
        primary -> Modifier.background(palette.accent, shape)
        danger -> Modifier.border(1.dp, palette.danger, shape)
        else -> Modifier.border(1.dp, palette.lineStrong, shape)
    }).then(if (chosen) Modifier.border(1.5.dp, palette.accent, shape) else Modifier)
        .then(if (armed) Modifier.drawBehind {
            val gap = 3.dp.toPx()
            val width = 2.dp.toPx()
            val inset = gap - width / 2
            drawRoundRect(
                palette.accent,
                topLeft = Offset(-inset, -inset),
                size = Size(size.width + 2 * inset, size.height + 2 * inset),
                cornerRadius = CornerRadius(PhoneTheme.controlRadius.toPx() + inset),
                style = Stroke(width),
            )
        } else Modifier)
        .heightIn(min = 37.dp).alpha(if (enabled || chosen || armed) 1f else 0.45f)
}

/** The color of a choice's words. */
internal fun choiceWords(palette: PhonePalette, primary: Boolean, danger: Boolean, muted: Boolean): Color = when {
    muted -> palette.muted
    primary -> palette.onAccent
    danger -> palette.danger
    else -> palette.text
}

/** The arrow at a row's end that opens another page, in a right-to-left language pointing left ([PhoneIcons.rowChevron]). */
@Composable
internal fun RowChevron(size: Dp = 16.dp) {
    Icon(PhoneIcons.rowChevron, contentDescription = null, tint = LocalPalette.current.muted, modifier = Modifier.size(size).testTag("row-chevron"))
}

/** The arrow before a way back's words, in a right-to-left language pointing right ([PhoneIcons.backChevron]). */
@Composable
internal fun BackChevron(size: Dp, tint: Color) {
    Icon(PhoneIcons.backChevron, contentDescription = null, tint = tint, modifier = Modifier.size(size).testTag("back-chevron"))
}

/** The app's plain field: the panel fill, a hairline and the control radius. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PhoneField(
    value: String,
    onValue: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    tag: String? = null,
    singleLine: Boolean = false,
    enabled: Boolean = true,
    shape: Shape = RoundedCornerShape(PhoneTheme.controlRadius),
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    /** A password: drawn as dots, and the keyboard learns nothing from it. */
    secret: Boolean = false,
    onDone: (() -> Unit)? = null,
    actions: KeyboardActions = KeyboardActions.Default,
    /** What a screen reader names the field by, where its placeholder alone does not say it. */
    label: String? = null,
    /** The room at the field's start that a control drawn over it takes, such as a card field's Add photos. */
    leading: Dp = 0.dp,
    /** The room at the field's end that controls drawn over it take, such as a reply's send, so the words stop before them. */
    trailing: Dp = 0.dp,
    /** The placeholder keeps one line, cut with an ellipsis where the field is narrower, as the message box's does. */
    hintOnOneLine: Boolean = false,
    /**
     * Where pictures pasted into the field go, for a field that takes them (`takePictures`), while `pastes` holds; the rest
     * of a paste goes in as words. Compose hands a paste's pictures only to a field that keeps its words in a
     * `TextFieldState`, so such a field keeps one, in step with `value` both ways (`rememberFieldState`).
     */
    onPastePictures: ((pictures: List<Uri>, grant: Any) -> Unit)? = null,
    pastes: Boolean = true,
    /** The lines the field keeps room for, such as a card's reply while a stylus put the message box at the top. */
    minLines: Int = 1,
) {
    val palette = LocalPalette.current
    val decoration: @Composable (@Composable () -> Unit) -> Unit = { inner ->
        Box(
            Modifier.fillMaxWidth().background(palette.panel, shape).border(1.dp, palette.line, shape)
                .padding(start = maxOf(PhoneTheme.space3, leading), end = maxOf(PhoneTheme.space3, trailing), top = 13.dp, bottom = 13.dp),
            contentAlignment = if (minLines > 1) Alignment.TopStart else Alignment.CenterStart,
        ) {
            if (value.isEmpty()) Text(
                placeholder, style = PhoneFonts.callout, color = palette.muted,
                maxLines = if (hintOnOneLine) 1 else Int.MAX_VALUE, overflow = if (hintOnOneLine) TextOverflow.Ellipsis else TextOverflow.Clip,
            )
            inner()
        }
    }
    val fieldModifier = modifier.then(if (singleLine) Modifier else Modifier.tabLeavesField()).fillMaxWidth().heightIn(min = 48.dp).then(if (tag != null) Modifier.testTag(tag) else Modifier)
        .stylusField(LocalStylus.current)
        .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
    if (onPastePictures != null && !secret) {
        val state = rememberFieldState(value, onValue)
        BasicTextField(
            state, enabled = enabled, keyboardOptions = keyboard,
            onKeyboardAction = onDone?.let { done -> KeyboardActionHandler { done() } },
            lineLimits = if (singleLine) TextFieldLineLimits.SingleLine else TextFieldLineLimits.MultiLine(minHeightInLines = minLines),
            textStyle = PhoneFonts.callout.copy(color = palette.text).ownDirectionFromLeading(), cursorBrush = SolidColor(palette.accent),
            modifier = Modifier.contentReceiver { if (pastes) takePictures(it, onPastePictures) else it }.then(fieldModifier),
            decorator = { inner -> decoration(inner) },
        )
        return
    }
    BasicTextField(
        value = value, onValueChange = onValue, enabled = enabled, singleLine = singleLine, minLines = if (singleLine) 1 else minLines,
        keyboardOptions = if (secret) keyboard.copy(keyboardType = KeyboardType.Password, autoCorrectEnabled = false) else keyboard,
        keyboardActions = if (onDone != null) KeyboardActions(onAny = { onDone() }) else actions,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        textStyle = PhoneFonts.callout.copy(color = palette.text).let { if (secret) it else it.ownDirectionFromLeading() }, cursorBrush = SolidColor(palette.accent),
        modifier = fieldModifier,
        decorationBox = { inner -> decoration(inner) },
    )
}

/**
 * A `TextFieldState` kept in step with words held elsewhere, both ways: `value` changed from outside, such as a draft
 * another screen typed or a send that emptied it, replaces the field's words, and words typed here reach `onValue`.
 * Compose hands a paste's pictures (`contentReceiver`) only to a field that keeps its words in such a state.
 *
 * `value` comes back a frame or more after the field produced it, by when a fast typist has typed on: a `value` the field
 * sent itself is its own echo, never words from outside, so it replaces nothing, or it would undo those keystrokes and
 * move the caret to the end. The echoes come back in the order they were sent.
 */
@Composable
fun rememberFieldState(value: String, onValue: (String) -> Unit): TextFieldState {
    val state = remember { TextFieldState(value) }
    val sent = remember { ArrayDeque<String>() }
    val shown by rememberUpdatedState(value)
    val typed by rememberUpdatedState(onValue)
    LaunchedEffect(value) {
        val echo = sent.indexOf(value)
        if (echo >= 0) {
            repeat(echo + 1) { sent.removeFirst() }
            return@LaunchedEffect
        }
        sent.clear()
        if (state.text.toString() != value) state.setTextAndPlaceCursorAtEnd(value)
    }
    LaunchedEffect(state) {
        snapshotFlow { state.text.toString() }.collect { words ->
            if (words != shown || sent.isNotEmpty()) { sent.addLast(words); typed(words) }
        }
    }
    return state
}

/** A floating surface over the crew scene, which the scene frosts itself: its key among the scene's and its corner radius. */
class OverScene(val host: com.getinfinitary.app.scene.CrewSceneHost, val key: String, val radius: androidx.compose.ui.unit.Dp)

/**
 * A floating surface: frosted on Android 12 and later, where the content under it is blurred behind the panel's tint;
 * the solid panel elsewhere, as the iPhone draws before iOS 26. Both keep the same size, radius and words. Over the crew
 * scene the scene draws the same blur and tint under it, since a view cannot blur a SurfaceView's pixels.
 */
fun Modifier.floating(haze: HazeState, shape: Shape, palette: PhonePalette, frosted: Boolean, over: OverScene? = null): Modifier {
    val base = if (frosted && Build.VERSION.SDK_INT >= 31 && over != null) {
        this.clip(shape).sceneFrost(over.host, over.key, over.radius, palette.panel.copy(alpha = 0.72f), palette.background, FROST_BLUR)
    } else if (frosted && Build.VERSION.SDK_INT >= 31) {
        this.clip(shape).hazeBlur(
            input = HazeInput.Backdrop(haze),
            style = HazeBlurStyle {
                blurRadius(FROST_BLUR)
                backgroundColor(palette.background)
                colorEffects(listOf(HazeColorEffect.tint(palette.panel.copy(alpha = 0.72f))))
                fallbackColorEffect(HazeColorEffect.tint(palette.panel))
            },
        )
    } else {
        this.background(palette.panel, shape)
    }
    return base.border(1.dp, palette.line, shape)
}

private val FROST_BLUR = 24.dp
