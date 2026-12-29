package com.getinfinitary.app

import android.os.Build
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.window.DialogWindowProvider
import kotlinx.coroutines.launch

/**
 * A sheet, the fourth floating surface: Material 3's bottom sheet. Frosted, its window blurs what lies behind it and its
 * panel lets the blur through its tint; otherwise, and whenever Android turns window blur off, it draws the solid panel.
 * Back goes to the content's own back first, such as a page's Back to Settings, and otherwise slides the sheet away.
 * Escape from a keyboard closes it. A sheet with one thing to do (`onEnter`) does it on
 * Enter or Space while the sheet itself holds focus, as the iPhone's keyboard owner does on Your computer in the sample.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PhoneSheet(
    frosted: Boolean,
    onClose: () -> Unit,
    tall: Boolean = false,
    onEnter: (() -> Unit)? = null,
    /** The sheet's own keys, heard first; `itself` while the sheet itself holds the focus, before any key moved it. */
    onKey: (event: KeyEvent, itself: Boolean) -> Boolean = { _, _ -> false },
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalPalette.current
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = tall)
    val focus = remember { FocusRequester() }
    // A key opening the sheet, such as Ctrl+I, leaves the phone in touch mode, where a button cannot take focus, so the
    // sheet itself holds it until the first key; Enter or Space then still reaches the sheet's one thing to do.
    val itself = remember { mutableStateOf(false) }
    val holds = remember { mutableStateOf(false) }
    // The sheet is a window of its own, so only its content reads the focus manager that moves among its stops.
    val inside = remember { mutableStateOf<FocusManager?>(null) }
    val closing = rememberCoroutineScope()
    fun close() { closing.launch { state.hide() }.invokeOnCompletion { onClose() } }
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = state,
        // On Android 13 and later the sheet's own Back runs ahead of the keyboard's and of every BackHandler in the sheet:
        // it hid the sheet while the keyboard stayed up, and left the sheet hidden when the content meant Back to go back
        // a page. Back goes through the content's handlers instead, the sheet's own one sliding it away.
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = false),
        containerColor = if (frosted) palette.panel.copy(alpha = 0.78f) else palette.panel,
        contentColor = palette.text,
        scrimColor = palette.background.copy(alpha = if (frosted) 0.2f else 0.45f),
        modifier = Modifier.semantics { testTagsAsResourceId = true }.onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown -> false
                onKey(event, itself.value) -> true
                event.key == Key.Escape -> { onClose(); true }
                // From the sheet itself an arrow has nothing beside it to move to, so either arrow enters the sheet at its first stop.
                itself.value && (event.key == Key.DirectionDown || event.key == Key.DirectionUp) ->
                    inside.value?.moveFocus(FocusDirection.Next) == true
                onEnter != null && itself.value && (event.key == Key.Enter || event.key == Key.Spacebar) -> { onEnter(); true }
                else -> false
            }
        }.onFocusChanged { itself.value = it.isFocused; holds.value = it.hasFocus }.focusRequester(focus).focusable(),
    ) {
        // The sheet's window takes the keys, but Compose hands a key only to a focused node: until something in the
        // sheet holds focus, Escape would reach no one, so the sheet itself takes focus when it opens. On a device its
        // window takes focus a moment after the sheet composes and a focus asked before then can be lost, so the ask
        // repeats once the window has focus; a control the content focused, such as Your computer's Leave the sample,
        // keeps it. A focused control that leaves, as a page's rows do when another page opens, hands the focus back to
        // the sheet, so the keys still reach it.
        PhoneMotion.Keyboard()
        PhoneMotion.Signal(state) { !state.isAnimationRunning }
        val window = LocalWindowInfo.current
        val focusManager = LocalFocusManager.current
        SideEffect { inside.value = focusManager }
        LaunchedEffect(focus, window.isWindowFocused, holds.value) { if (!holds.value) runCatching { focus.requestFocus() } }
        // A half-open sheet stays where it is as the keyboard rises over it, and Compose scrolls a focused field only
        // within the sheet, so a field there, such as Your computer's address, would sit under the keyboard. The sheet
        // opens whole instead, where its content ends at the keyboard. A keyboard still leaving as the sheet opens
        // belongs to no field of the sheet, so it raises nothing. The sheet's own scope runs the move to its end, since
        // one cut short by the keyboard leaving would stop the sheet between its two places.
        val scope = rememberCoroutineScope()
        val typing = WindowInsets.isImeVisible && holds.value && !itself.value
        LaunchedEffect(typing) { if (typing && state.hasPartiallyExpandedState) scope.launch { state.expand() } }
        BackHandler(onBack = ::close)
        SheetBlur(frosted)
        content()
    }
}

/** Blurs what lies behind the sheet's window, on Android 12 and later while the frost holds. */
@Composable
private fun SheetBlur(frosted: Boolean) {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window ?: return
    DisposableEffect(window, frosted) {
        if (frosted && Build.VERSION.SDK_INT >= 31) {
            window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
            window.attributes = window.attributes.apply { blurBehindRadius = BLUR_BEHIND }
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
        }
        onDispose {}
    }
}

/** The blur behind a sheet, in pixels, about the frost's 24 dp on a phone's screen. */
private const val BLUR_BEHIND = 64
