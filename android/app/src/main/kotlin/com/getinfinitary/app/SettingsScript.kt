package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.javascriptengine.IsolateStartupParameters
import androidx.javascriptengine.IsolateTerminatedException
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneSettingsScript
import com.getinfinitary.kit.text
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayInputStream
import java.util.concurrent.ExecutionException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * The computer's own Settings script, `SettingsWords.generated.js`, run on this phone (docs/android.md, "Settings pages
 * in the computer's words"), the iPhone's `PhoneSettingsWords`: it builds each Settings page from the computer's raw
 * answers, so no rule or sentence is written a second time in Kotlin.
 *
 * It runs in Android's JavaScriptSandbox, a process of its own with no page, network or timer, where the system's
 * WebView offers it and runs a script past the binder's transaction limit, which the 1.5 MB script is. Where either is
 * missing it runs in a web view of its own that loads nothing and reaches no network. A sandbox or a renderer that died
 * is started again for the next page, and the page that met its death is built once more there. Every page speaks the
 * app's language. One runner serves the whole app, since a process holds one sandbox at a time.
 */
class SettingsScript private constructor(
    private val context: Context,
    /** The web view alone, for the journey that checks both ways give the same page. */
    private val webOnly: Boolean = false,
) : PhoneSettingsScript {
    private val lock = Mutex()
    private var engine: Engine? = null
    private var source: String? = null
    /** The language the running script speaks: Android starts the screens again in another after the person picks it. */
    private var spoken: String? = null

    /** The app's language, as the catalog names it (`catalog_language`), which the next page is worded in. */
    @Volatile var language: String = "en"

    /** Which way the last page was built, for the journey: "sandbox" or "web". */
    @Volatile var way: String? = null; private set
    /** How many times a dead engine was started again, for the journey. */
    @Volatile var restarts = 0; private set
    /** The last page asked for and the answers it was built from, for the journey that builds it again the other way. */
    @Volatile internal var lastAsked: Pair<String, String>? = null; private set

    override suspend fun page(name: String, input: String): String = lock.withLock {
        val call = "PhoneSettingsWords.page(${quote(name)}, ${quote(input)})"
        lastAsked = name to input
        try {
            run(call)
        } catch (_: Dead) {
            engine?.close()
            engine = null
            restarts += 1
            run(call)
        }
    }

    private suspend fun run(call: String): String {
        val engine = engine ?: start().also { engine = it }
        way = engine.way
        val language = language
        if (spoken != language) {
            engine.run("PhoneSettingsWords.language(${quote(language)});\"\"")
            spoken = language
        }
        return engine.run(call)
    }

    private suspend fun start(): Engine {
        val script = source ?: withContext(Dispatchers.IO) {
            context.assets.open(ASSET).bufferedReader().use { it.readText() }
        }.also { source = it }
        spoken = null
        val setup = "$script\n;\"\""
        if (!webOnly) SandboxEngine.start(context, setup)?.let { return it }
        return WebEngine.start(context, setup)
    }

    /**
     * Ends the sandbox's process the way running out of memory does, for the journey that checks a page still builds
     * after it: an isolate past its heap limit takes the whole sandbox down (`TerminationInfo.STATUS_MEMORY_LIMIT_EXCEEDED`).
     * False where the sandbox is not the way pages are built or cannot cap an isolate's heap.
     */
    internal suspend fun exhaustSandbox(): Boolean = lock.withLock {
        (engine as? SandboxEngine)?.exhaust() == true
    }

    /** Ends the engine with no page asked, so the next page starts another, for the journey that cancels that start. */
    internal suspend fun end() = lock.withLock {
        engine?.close()
        engine = null
    }

    /** The engine died while it ran: the runner starts another and builds the page once more there. */
    private class Dead : Exception()

    private interface Engine {
        val way: String
        suspend fun run(code: String): String
        fun close()
    }

    private class SandboxEngine(private val sandbox: JavaScriptSandbox, private val isolate: JavaScriptIsolate) : Engine {
        override val way = "sandbox"

        override suspend fun run(code: String): String = try {
            isolate.evaluateJavaScriptAsync(code).await()
        } catch (_: IsolateTerminatedException) {
            // The sandbox's own death (`SandboxDeadException`) is one of these too.
            throw Dead()
        }

        suspend fun exhaust(): Boolean {
            if (!sandbox.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_ISOLATE_MAX_HEAP_SIZE)) return false
            val greedy = sandbox.createIsolate(IsolateStartupParameters().apply { setMaxHeapSizeBytes(8L shl 20) })
            runCatching { greedy.evaluateJavaScriptAsync("const kept = []; for (;;) kept.push(new Array(1 << 16).fill(kept.length));").await() }
            greedy.close()
            return true
        }

        override fun close() {
            runCatching { isolate.close() }
            runCatching { sandbox.close() }
        }

        companion object {
            /**
             * A sandbox with the script loaded, or null where the system offers none, refuses to start one, or limits a
             * script to the binder's transaction size.
             */
            suspend fun start(context: Context, setup: String): SandboxEngine? {
                if (!JavaScriptSandbox.isSupported()) return null
                val sandbox = try {
                    // A cancelled connect unbinds without clearing the library's own bound flag, so every later connect
                    // in the process fails with "Binding to already bound service" and pages stay in the web view. A
                    // page closed while its sandbox connects waits for the connect instead; the load below, cancelled,
                    // closes the sandbox, which clears the flag.
                    withContext(NonCancellable) { JavaScriptSandbox.createConnectedInstanceAsync(context.applicationContext).await() }
                } catch (error: Exception) {
                    if (error is kotlinx.coroutines.CancellationException) throw error
                    Log.w(TAG, "No JavaScriptSandbox: ${error.message}")
                    return null
                }
                if (!sandbox.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_EVALUATE_WITHOUT_TRANSACTION_LIMIT)) {
                    sandbox.close()
                    return null
                }
                val isolate = sandbox.createIsolate()
                return try {
                    isolate.evaluateJavaScriptAsync(setup).await()
                    SandboxEngine(sandbox, isolate)
                } catch (error: Exception) {
                    isolate.close()
                    sandbox.close()
                    if (error is kotlinx.coroutines.CancellationException) throw error
                    Log.w(TAG, "The sandbox did not load the script: ${error.message}")
                    null
                }
            }
        }
    }

    /**
     * A web view drawn nowhere that loads an empty page from no address, asks for nothing over the network and keeps
     * nothing; the script runs in its page.
     */
    private class WebEngine(private val view: WebView, private val gone: CompletableDeferred<Unit>) : Engine {
        override val way = "web"

        override suspend fun run(code: String): String = withContext(Dispatchers.Main) {
            if (gone.isCompleted) throw Dead()
            val answer = CompletableDeferred<String?>()
            view.evaluateJavascript(code) { answer.complete(it) }
            // A renderer that dies while it runs never answers: its death ends the wait.
            val result = kotlinx.coroutines.selects.select {
                answer.onAwait { it }
                gone.onAwait { throw Dead() }
            }
            // The page answers its value as JSON: a page's text is a JSON string, and a thrown error answers null.
            result?.let { PhoneJson.parse(it).text } ?: throw IllegalStateException("The Settings script built no page")
        }

        override fun close() {
            view.post { view.destroy() }
        }

        companion object {
            @SuppressLint("SetJavaScriptEnabled")
            suspend fun start(context: Context, setup: String): WebEngine = withContext(Dispatchers.Main) {
                val view = WebView(context.applicationContext)
                val gone = CompletableDeferred<Unit>()
                val loaded = CompletableDeferred<Unit>()
                view.settings.javaScriptEnabled = true
                view.settings.blockNetworkLoads = true
                view.settings.allowFileAccess = false
                view.settings.allowContentAccess = false
                view.settings.domStorageEnabled = false
                view.settings.safeBrowsingEnabled = false
                view.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                        WebResourceResponse("text/plain", "utf-8", 403, "Refused", emptyMap(), ByteArrayInputStream(ByteArray(0)))

                    override fun onPageFinished(view: WebView, url: String?) { loaded.complete(Unit) }

                    // The renderer every web view of the app shares went: this view claims its loss so the app goes on,
                    // and the next page starts another view.
                    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                        gone.complete(Unit)
                        return true
                    }
                }
                view.loadDataWithBaseURL(null, "<!doctype html><meta charset=utf-8>", "text/html", "utf-8", null)
                loaded.await()
                val engine = WebEngine(view, gone)
                engine.run(setup)
                engine
            }
        }
    }

    companion object {
        private const val TAG = "SettingsScript"
        const val ASSET = "SettingsWords.generated.js"

        @Volatile private var shared: SettingsScript? = null

        /** The app's one runner once a window made it, for the journey, which reads it without setting its language. */
        internal val running: SettingsScript? get() = shared

        /** The app's one runner, set to speak the language `context`'s strings name. */
        fun shared(context: Context): SettingsScript =
            (shared ?: synchronized(this) { shared ?: SettingsScript(context.applicationContext).also { shared = it } })
                .also { it.language = context.getString(R.string.catalog_language) }

        /** A runner that builds pages in a web view alone, beside the shared one, for the journey that compares them. */
        internal fun webOnly(context: Context): SettingsScript =
            SettingsScript(context.applicationContext, webOnly = true).also { it.language = context.getString(R.string.catalog_language) }

        private fun quote(text: String): String = PhoneJson.write(JsonPrimitive(text))
    }
}

/** A future's value once it comes; a coroutine that stops waiting cancels it. */
private suspend fun <T> ListenableFuture<T>.await(): T = suspendCancellableCoroutine { waiting ->
    addListener({
        try {
            waiting.resume(get())
        } catch (error: ExecutionException) {
            waiting.resumeWithException(error.cause ?: error)
        } catch (error: java.util.concurrent.CancellationException) {
            waiting.cancel(error)
        }
    }, Runnable::run)
    waiting.invokeOnCancellation { cancel(false) }
}
