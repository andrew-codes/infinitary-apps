package com.getinfinitary.app

import android.app.Application
import android.os.Looper
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.JoinedMac
import com.getinfinitary.kit.PhoneCardFileOpening
import com.getinfinitary.kit.PhoneCardFileStore
import com.getinfinitary.kit.PhonePanel
import com.getinfinitary.kit.PhonePanelFiles
import com.getinfinitary.kit.PhonePanelLibrary
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow

/**
 * A panel offered Retry for one end in view (INF-18702): Android ended its page while the app was away, the app came back
 * before it heard so, and the page's last answer arrived between the app hearing of the end and acting on it. The end
 * then read as one in view and used up the panel's one redraw. "On my phone - why all these?" asked for the rule: an end
 * counts as one in view only when the page answered since the panel last showed, before the app heard of the end.
 *
 * Runs every order of the app leaving and returning, the page ending, its answer arriving and the main thread taking its
 * posted turn on the shipped `PanelPage`. Chromium cannot run on the JVM, so the shadows stand in for WebView's side
 * alone: they keep each question the page was asked and hand over the app's own listeners. `PhonePanelStopsTest` owns
 * what a stop leads to once judged.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    application = Application::class, sdk = [35], instrumentedPackages = ["androidx.webkit"],
    shadows = [PanelPageEndTest.Page::class, StandInMessages::class, StandInFeatures::class],
)
class PanelPageEndTest {
    @Implements(WebView::class)
    class Page : StandInWebView() {
        /** The questions the page was asked and has not answered; one the app wants no answer to is left out. */
        val asked = mutableListOf<ValueCallback<String>>()
        lateinit var ending: WebViewClient

        @Implementation override fun setWebViewClient(client: WebViewClient) { ending = client }

        @Implementation override fun evaluateJavascript(script: String, callback: ValueCallback<String>?) {
            callback?.let(asked::add)
        }
    }

    private object Killed : RenderProcessGoneDetail() {
        override fun didCrash() = false
        override fun rendererPriorityAtExit() = WebView.RENDERER_PRIORITY_WAIVED
    }

    private enum class Event { Leave, Return, End, Answer, Turn }

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(Dispatchers.Unconfined + Job())
    private val panel = PhonePanel(
        id = "mac-ci", source = "app", by = null, title = "Mac CI", placement = PhonePanel.Placement("left", "top"), order = 0,
        size = "content", present = true, ownPresence = false, moves = false, running = false, reads = emptyList(),
        sql = emptyList(), frameVersion = "0123456789abcdef", server = null, stopped = null, paused = null,
        integrationAsks = emptyList(), failing = emptyList(), cardViews = emptyList(), cards = emptyMap(), header = emptyList(),
        actions = emptyList(),
    )

    /** Opened by the first panel, since a session reads the app's words as it opens. */
    private val session by lazy {
        PhoneSession(JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio"), { StandInComputer() }, scope)
    }

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    @After fun end() = scope.cancel()

    /** A panel drawn in view, and what happened to it as a person and Android would tell it. */
    private inner class Column {
        private val page = PanelPage(
            panel, null, session, collapsed = false, focusedProjectId = null, scope = scope,
            files = PhoneCardFileOpening(PhoneCardFileStore(context.cacheDir.resolve("panel-ends")), scope),
            appFiles = { _, _ -> PhonePanelFiles("test", emptyMap()) }, library = { PhonePanelLibrary("test", emptyMap()) },
        )
        private lateinit var view: WebView
        private var generation = -1
        private var here = true
        private var living = true
        /** Whether the page has said since the panel last showed that it runs, a new page's own drawing included. */
        private var answered = true
        private var endsInView = 0
        private var ends = 0
        /** The app has yet to take the main thread's turn it asked for as it heard of an end. */
        private var turnDue = false

        val offersRetry get() = page.stand == PanelPage.Stand.Unresponsive
        val oneEndInView get() = endsInView == 1 && ends > 1

        init {
            page.setState(collapsed = false, shown = true, active = true)
            draw()
        }

        /** The column's own use of a page: a view for each new page, none for one that waits to be seen. */
        private fun draw() {
            if (page.generation == generation || page.waiting) return
            generation = page.generation
            view = page.makeView(context, dark = true, JsonNull, textScale = 1.0)
            view.posts("""{"type":"mounted"}""")
            living = true
            answered = true
        }

        /** What can happen next. */
        fun next(): List<Event> = listOfNotNull(
            if (here) Event.Leave else Event.Return,
            Event.End.takeIf { living },
            Event.Answer.takeIf { Shadow.extract<Page>(view).asked.isNotEmpty() },
            Event.Turn.takeIf { turnDue },
        )

        fun take(event: Event) {
            when (event) {
                Event.Leave, Event.Return -> {
                    here = event == Event.Return
                    val before = Shadow.extract<Page>(view).asked.toList()
                    page.setState(collapsed = false, shown = true, active = here)
                    if (here) answered = false
                    // An ended page never hears a question asked after its end.
                    if (!living) Shadow.extract<Page>(view).asked.retainAll(before)
                }
                Event.End -> {
                    living = false
                    ends += 1
                    if (here && answered) endsInView += 1
                    turnDue = true
                    Shadow.extract<Page>(view).ending.onRenderProcessGone(view, Killed)
                }
                Event.Answer -> {
                    answered = true
                    Shadow.extract<Page>(view).asked.run { toList().also { clear() } }.forEach { it.onReceiveValue("true") }
                }
                Event.Turn -> {
                    turnDue = false
                    shadowOf(Looper.getMainLooper()).idle()
                }
            }
            draw()
        }

        fun check(order: List<Event>) {
            if (turnDue) return
            assertEquals("$order: Retry after $endsInView ends in view", endsInView > 1, offersRetry)
            if (here && !offersRetry) assertTrue("$order: the panel shows no page", living)
        }
    }

    @Test fun everyOrderOfUpToEightEventsCountsOnlyTheEndsInView() {
        var orders = 0
        var spared = 0
        fun go(order: List<Event>, next: List<Event>) {
            for (event in next) {
                // A page's own state cannot be copied, so each order starts a panel of its own from the first event.
                shadowOf(Looper.getMainLooper()).idle()
                val column = Column()
                val now = order + event
                now.forEach(column::take)
                column.check(now)
                orders += 1
                if (column.oneEndInView) spared += 1
                if (!column.offersRetry && now.size < 8) go(now, column.next())
            }
        }
        go(emptyList(), Column().next())
        assertTrue("The walk stopped short, after $orders orders", orders > 1_000)
        assertTrue("No order held an end out of sight beside one in view", spared > 0)
    }
}
