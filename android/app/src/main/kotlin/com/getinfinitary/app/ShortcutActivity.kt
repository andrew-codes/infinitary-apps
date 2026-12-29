package com.getinfinitary.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceLink
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneShortcut
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The three app shortcuts (docs/android.md, "App shortcuts"; the iPhone's Shortcuts actions). An Android shortcut opens
 * an activity, so Message your first mate and Check what's waiting draw a small panel over the app in use and close it
 * when done, and Open a waiting card opens the app on the card through the widget's link. None answers a card or changes
 * work, and none shows over the lock screen: the launcher starts a shortcut only once the phone is unlocked, and this
 * activity never asks to show when locked.
 */
class ShortcutActivity : ComponentActivity() {
    private val app get() = application as PhoneApp

    /** The session this panel uses (`PhoneHome.shortcutSession`). */
    private var session: PhoneSession? = null

    /**
     * Whether this panel holds `session` now: from its start until it stops showing, as when Home, another app or the
     * screen turning off leaves it, and again once it shows; each hold is handed back once with `shortcutDone`.
     */
    private var held = false

    /** Message's panel, which its send moves from asking to sending to its answer. */
    private var messagePanel by mutableStateOf<ShortcutPanel>(ShortcutPanel.Asking)

    /** The panel's own wait: for the send's answer, the computer's facts or the record. */
    private var work: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        start()
    }

    private fun start() {
        when (intent?.action) {
            MESSAGE -> message()
            CHECK -> check()
            OPEN -> open()
            else -> finish()
        }
    }

    override fun onStart() {
        super.onStart()
        val kept = session ?: return
        if (held) return
        val again = app.home.shortcutSession()
        if (again === kept) held = true else again?.let(app.home::shortcutDone)
    }

    override fun onStop() {
        release()
        super.onStop()
    }

    override fun onDestroy() {
        release()
        session = null
        super.onDestroy()
    }

    private fun hold(): PhoneSession? = app.home.shortcutSession().also { session = it; held = it != null }

    private fun release() {
        if (held) session?.let(app.home::shortcutDone)
        held = false
    }

    /** Message your first mate: one text, sent once through the message box's send, answered within the send limit. */
    private fun message() {
        val shown = hold()
        messagePanel = if (shown == null) ShortcutPanel.Answered(PhoneMessages.`phoneWidgetJoin`()) else ShortcutPanel.Asking
        var words by mutableStateOf("")
        val send = send@{
            val on = shown ?: return@send
            if (messagePanel != ShortcutPanel.Asking) return@send
            val typed = words
            messagePanel = ShortcutPanel.Sending
            work = lifecycleScope.launch {
                val sent = PhoneShortcut.send(typed, app.home.shortcutSender(on))
                // Words the computer could never take stay in the field, as the message box keeps them.
                if (sent == PhoneShortcut.Sent.NoWords || sent == PhoneShortcut.Sent.TooLong) {
                    messagePanel = ShortcutPanel.Asking
                    problem = PhoneShortcut.said(sent, on.mac.value.name)
                    return@launch
                }
                messagePanel = ShortcutPanel.Answered(PhoneShortcut.said(sent, on.mac.value.name))
                if (sent == PhoneShortcut.Sent.Accepted) {
                    delay(SENT_SHOWN_MS)
                    finish()
                }
            }
        }
        setContent {
            PhoneLook(appearance = app.appearance) {
                ShortcutPanel(
                    title = PhoneMessages.`phoneShortcutMessageTitle`(),
                    state = messagePanel,
                    words = words,
                    problem = problem,
                    onWords = { words = it; problem = null },
                    onSend = send,
                    onClose = ::finish,
                )
            }
        }
    }

    private var problem by mutableStateOf<String?>(null)

    /** Check what's waiting: the computer's facts now when it answers in time, else the widget's record with its time. */
    private fun check() {
        val shown = hold()
        var state by mutableStateOf<ShortcutPanel>(ShortcutPanel.Checking(shown?.mac?.value?.name ?: PhoneMessages.`phoneJoinYourComputer`()))
        work = lifecycleScope.launch {
            val fresh = shown?.let { app.home.shortcutGlance(it) }
            val glance = fresh ?: if (shown == null) null else withContext(Dispatchers.IO) { record(this@ShortcutActivity) }
            state = ShortcutPanel.Answered(PhoneShortcut.said(glance, live = fresh != null))
        }
        setContent {
            PhoneLook(appearance = app.appearance) {
                ShortcutPanel(title = PhoneMessages.`phoneShortcutCheckTitle`(), state = state, onClose = ::finish)
            }
        }
    }

    /**
     * Open a waiting card: the record's first waiting card, through the widget's card link; Home, with a panel over it
     * saying no card waits, when none does; the join line in a panel when the phone shows no computer.
     */
    private fun open() {
        work = lifecycleScope.launch {
            val glance = withContext(Dispatchers.IO) { record(this@ShortcutActivity) }
            when (val opening = PhoneShortcut.opening(glance)) {
                PhoneShortcut.Opening.Join -> setContent {
                    PhoneLook(appearance = app.appearance) {
                        ShortcutPanel(
                            title = PhoneMessages.`phoneShortcutOpenTitle`(),
                            state = ShortcutPanel.Answered(PhoneMessages.`phoneWidgetJoin`()),
                            onClose = ::finish,
                        )
                    }
                }
                PhoneShortcut.Opening.NoneWaiting -> {
                    setContent {
                        PhoneLook(appearance = app.appearance) {
                            ShortcutPanel(
                                title = PhoneMessages.`phoneShortcutOpenTitle`(),
                                state = ShortcutPanel.Answered(PhoneMessages.`cardOverlayNothing`()),
                                onClose = ::finish,
                            )
                        }
                    }
                    startActivity(link(this@ShortcutActivity, PhoneGlanceLink.Home))
                    // Home opens in the app's own task, in front of this one. Starting this panel again without the
                    // shortcut's cleared task brings its task back in front with the panel as it is, so it says no card
                    // waits over Home, as the iPhone's dialog does.
                    startActivity(
                        Intent(this@ShortcutActivity, ShortcutActivity::class.java).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    )
                }
                is PhoneShortcut.Opening.Card -> {
                    startActivity(link(this@ShortcutActivity, opening.link))
                    finish()
                }
            }
        }
    }

    companion object {
        // i18n-exempt: the shortcuts' intent actions, never shown
        const val MESSAGE = "com.getinfinitary.app.shortcut.MESSAGE"
        // i18n-exempt: the shortcuts' intent actions, never shown
        const val CHECK = "com.getinfinitary.app.shortcut.CHECK"
        // i18n-exempt: the shortcuts' intent actions, never shown
        const val OPEN = "com.getinfinitary.app.shortcut.OPEN"

        /** How long Sent shows before the panel closes by itself; any other answer waits for Close. */
        const val SENT_SHOWN_MS = 1_500L

        /** What the widget draws, which Check and Open read when the computer is not asked or did not answer. */
        fun record(context: Context): PhoneGlance? = runCatching { PhoneGlanceStore(context.noBackupFilesDir).shown() }.getOrNull()

        /** The explicit intent a widget tap sends (`InfinitaryWidget`), so the app opens the place the link names. */
        fun link(context: Context, link: PhoneGlanceLink): Intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(link.url)).setClass(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/** What a shortcut's panel shows. */
sealed interface ShortcutPanel {
    /** Message your first mate waits for words. */
    data object Asking : ShortcutPanel

    data object Sending : ShortcutPanel

    /** Check what's waiting tries `computer`, the one the phone shows. */
    data class Checking(val computer: String) : ShortcutPanel

    /** The shortcut's answer, which stays until Close unless the message was sent. */
    data class Answered(val words: String) : ShortcutPanel
}

/**
 * A shortcut's panel: a card in the app's look over a dimmed screen, its title, Message's field with Cancel and Send, and
 * the answer with Close. A tap outside it, Back or Escape closes it; Ctrl or Meta with Enter sends, as in the message box.
 */
@Composable
fun ShortcutPanel(
    title: String,
    state: ShortcutPanel,
    words: String = "",
    problem: String? = null,
    onWords: (String) -> Unit = {},
    onSend: () -> Unit = {},
    onClose: () -> Unit,
) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.space5)
    val field = remember { FocusRequester() }
    Box(
        Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.background(palette.background.copy(alpha = SCRIM))
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClose)
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when {
                    event.key == Key.Escape -> { onClose(); true }
                    event.key == Key.Enter && (event.isCtrlPressed || event.isMetaPressed) && state == ShortcutPanel.Asking -> { onSend(); true }
                    else -> false
                }
            }
            .safeDrawingPadding().imePadding().padding(PhoneTheme.space4),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxWidth()
                .background(palette.panel, shape).border(1.dp, palette.line, shape)
                // A press on the panel itself is not a press outside it.
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
                // A long answer at large text on a short or sideways screen scrolls rather than push out its buttons.
                .verticalScroll(rememberScrollState())
                .padding(PhoneTheme.space4)
                .testTag("shortcut-panel"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
        ) {
            Text(title, style = PhoneFonts.headline, color = palette.text, modifier = Modifier.testTag("shortcut-title"))
            when (state) {
                ShortcutPanel.Asking, ShortcutPanel.Sending -> {
                    Text(PhoneMessages.`phoneShortcutMessageAsk`(), style = PhoneFonts.subheadline, color = palette.secondary)
                    PhoneField(
                        value = words, onValue = onWords, placeholder = PhoneMessages.`phoneShortcutMessageWords`(),
                        modifier = Modifier.focusRequester(field).heightIn(max = 200.dp), tag = "shortcut-words",
                        enabled = state == ShortcutPanel.Asking, label = PhoneMessages.`phoneShortcutMessageWords`(),
                    )
                    problem?.let {
                        Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.danger, modifier = Modifier.testTag("shortcut-problem"))
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
                        if (state == ShortcutPanel.Sending) {
                            Text(
                                PhoneMessages.`phoneCommonSendingEllipsis`(), style = PhoneFonts.subheadline, color = palette.secondary,
                                modifier = Modifier.testTag("shortcut-sending"),
                            )
                        }
                        Spacer(Modifier.weight(1f))
                        PhoneButton(PhoneMessages.`phoneCommonCancel`(), tag = "shortcut-cancel", onClick = onClose)
                        PhoneButton(
                            PhoneMessages.`phoneCommonSend`(), primary = true, tag = "shortcut-send",
                            enabled = state == ShortcutPanel.Asking && words.isNotBlank(), onClick = onSend,
                        )
                    }
                    LaunchedEffect(Unit) { runCatching { field.requestFocus() } }
                }
                is ShortcutPanel.Checking -> Text(
                    PhoneMessages.`phoneReachReaching`(`computer` = state.computer), style = PhoneFonts.body, color = palette.secondary,
                    modifier = Modifier.testTag("shortcut-checking"),
                )
                is ShortcutPanel.Answered -> {
                    Text(
                        state.words, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text,
                        modifier = Modifier.testTag("shortcut-answer"),
                    )
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        PhoneButton(PhoneMessages.`phoneCommonClose`(), tag = "shortcut-close", onClick = onClose)
                    }
                }
            }
        }
    }
}

/** How much of the app's background veils the screen under a shortcut's panel, as a sheet's scrim does unfrosted. */
private const val SCRIM = 0.45f
