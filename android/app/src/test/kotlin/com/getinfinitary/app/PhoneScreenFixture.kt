package com.getinfinitary.app

import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.graphics.Bitmap
import android.provider.MediaStore
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.app.scene.CrewSceneHost
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonElement
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.robolectric.shadows.ShadowLooper

abstract class PhoneScreenFixture {
    @get:Rule val compose = createComposeRule()

    protected val context: Application = ApplicationProvider.getApplicationContext()
    protected val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val pictures = File("build/outputs/roborazzi")
    protected val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    @After fun end() = scope.cancel()

    /**
     * Waits for `condition` while moving the main looper's clock: the session's waits run on Robolectric's paused main
     * looper, whose clock stands still unless a test moves it.
     */
    protected fun until(condition: () -> Boolean) = compose.waitUntil(5_000) {
        ShadowLooper.idleMainLooper(50, TimeUnit.MILLISECONDS)
        condition()
    }

    /**
     * Moves the main looper and Compose's clock a frame at a time until `done`, for at most `count` frames: with the
     * clock's auto advance off, a screen's own waits, such as a poll's second, move only as far as the test says.
     */
    protected fun frames(count: Int, done: () -> Boolean): Boolean {
        repeat(count) {
            if (done()) return true
            ShadowLooper.idleMainLooper(FRAME_MS.toLong(), TimeUnit.MILLISECONDS)
            compose.mainClock.advanceTimeByFrame()
        }
        return done()
    }

    protected fun picture(name: String) = compose.onRoot().captureRoboImage(File(pictures, "$name.png").path)

    protected val conversation by lazy { StandInComputer.recorded("PhoneConversation.generated.json") }

    protected fun asked(computer: StandInComputer, request: PhoneRequest, from: Int = 0) =
        computer.invokes.drop(from).filter { it["channel"].text == request.raw }

    /**
     * With a card up the last turn shows only while the message box is focused (`docs/android.md`, "The message box and
     * the Conversation"), so a test of the last turn on Home's fixture focuses the box first.
     */
    protected fun focusTheBox() { compose.onNode(hasTestTag("message-input")).requestFocus() }

    protected fun showing(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /**
     * Whether the drawn `words` lose letters to an ellipsis or the side of their box. Height is not read: a 22 sp line in a
     * box rounded to whole pixels reads as overflowing by a fraction of a pixel with every letter drawn.
     */
    protected fun wordsCut(words: String): Boolean {
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        val layout = layouts.single()
        return (0 until layout.lineCount).any { layout.isLineEllipsized(it) || layout.getLineRight(it) > layout.size.width }
    }

    /**
     * A session joined to the stand-in, in reach with the fixture's cards once every first read is answered. With
     * `measures`, the window measures Home only while it holds (`MeasuredWhile`).
     */
    protected fun inReach(
        computer: StandInComputer,
        dark: Boolean = false,
        cards: JsonElement = StandInComputer.home,
        appearance: PhoneAppearance? = null,
        now: () -> Long = { System.nanoTime() / 1_000_000 },
        scene: ((PhoneSession) -> CrewSceneHost)? = null,
        changes: List<String> = emptyList(),
        decoding: CoroutineDispatcher = Dispatchers.Default,
        restoration: StateRestorationTester? = null,
        measures: (() -> Boolean)? = null,
        windows: () -> Int = { 0 },
        access: String = "full",
        /** The window's folds, in its pixels, as Jetpack WindowManager would report them, and this device's layout choices. */
        folds: List<WindowFold> = emptyList(),
        foldPrefs: PhoneFoldPrefs? = null,
        /** The computer's end each dial opens: `computer` until a test hands the phone another after cutting it. */
        dial: () -> StandInComputer = { computer },
        secrets: com.getinfinitary.kit.PhoneSecrets? = null,
        /** Hears each draw of the workspace and of a card's page (`LocalDrawn`). */
        drawn: (String) -> Unit = {},
    ): PhoneSession {
        val session = PhoneSession(mac, { dial() }, scope, "1.0.0", now = now, decoding = decoding)
        val host = scene?.invoke(session)
        val workspace = @Composable {
            CompositionLocalProvider(LocalFolds provides folds, LocalFoldPrefs provides foldPrefs, LocalSecrets provides secrets, LocalDrawn provides drawn) {
                PhoneLook(dark = dark, appearance = appearance) {
                    val home = PhoneHome(context, scope, "1.0.0")
                    if (host == null) PhoneWorkspace(home, session, appearance) else PhoneWorkspace(home, session, appearance, host)
                }
            }
        }
        // Another number is another window over the same session, with nothing the last one saved.
        val content = @Composable { key(windows()) { if (measures == null) workspace() else MeasuredWhile(measures, workspace) } }
        // Home is on screen first: the test's main looper runs the session only while Compose has content to idle.
        if (restoration == null) compose.setContent(content) else restoration.setContent(content)
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload", access = access, changes = changes)
        // The stand-in answers each first read as it arrives; the reach waits on all of them.
        until { computer.answer(cards); session.reach.value == PhoneReach.InReach }
        return session
    }

    /**
     * A hardware key takes a phone out of touch mode, which lets buttons take focus; a window Robolectric builds never
     * leaves it on a dispatched key, so a test leaves it as the system would.
     */
    protected fun leaveTouchMode(window: android.view.View) = touchMode(window, false)

    /** A finger puts a phone in touch mode; a window Robolectric builds starts out of it and stays so. */
    protected fun enterTouchMode(window: android.view.View) = touchMode(window, true)

    private fun touchMode(window: android.view.View, on: Boolean) {
        val attachInfo = android.view.View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(window)
        attachInfo.javaClass.getDeclaredField("mInTouchMode").apply { isAccessible = true }.setBoolean(attachInfo, on)
        android.view.ViewTreeObserver::class.java.getDeclaredMethod("dispatchOnTouchModeChanged", Boolean::class.javaPrimitiveType)
            .apply { isAccessible = true }.invoke(window.viewTreeObserver, on)
        compose.waitForIdle()
    }

    /**
     * One hardware key pressed and let go in `window`, the way the system hands it to the focused window, with the
     * modifiers `meta` holds down, such as `KeyEvent.META_SHIFT_ON`.
     */
    protected fun press(window: android.view.View, code: Int, meta: Int = 0) {
        for (action in listOf(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP))
            window.dispatchKeyEvent(android.view.KeyEvent(0, 0, action, code, 0, meta))
        compose.waitForIdle()
    }

    /** A screenshot of this screen in the phone's photos, copied as a gallery copies one: by its address in the library. */
    protected fun copyAScreenshot() {
        val resolver = context.contentResolver
        val screenshot = requireNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "Screenshot_20261213_101800.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Screenshots")
        }))
        resolver.openOutputStream(screenshot)!!.use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newUri(resolver, "Screenshot", screenshot))
    }
}

// A tablet held sideways, as the pictures' own Wide look (pictures/PictureVariant.kt) draws it.
internal const val WIDE = "w1280dp-h800dp-xhdpi"

/** The test clock's frame in milliseconds, `MainTestClock`'s default. */
internal const val FRAME_MS = 16
