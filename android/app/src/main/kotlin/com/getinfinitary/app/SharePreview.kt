package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneCardPage
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.get
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The Share sheet's finished page (docs/android.md, "Sharing a card as a link"): the card host's own trusted page, as a
 * card's body loads it, drawing the copy the computer built with `phoneCard.preview` instead of mounting a body. The page
 * reaches native code through the same one listener, answering only the app's origin and main frame, and native code
 * takes only the page's drawn height and the words the author selects (`preview-selection`). The stylesheet the
 * computer builds the copy with comes from this page too (`phoneCard.stylesheet`), so the copy matches what it draws.
 */
@SuppressLint("ViewConstructor")
internal class SharePreview(context: Context, private val assets: PhoneCardAssets) : PressWebView(context, scrollsInside = true) {
    /** The page's height as it last drew, in dp. */
    var onDrawn: (Int) -> Unit = {}
    /** The words selected in the page, or empty once the selection clears. */
    var onSelection: (String) -> Unit = {}

    private val pages = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context)).build()
    private val loading = SupervisorJob()
    @Volatile private var loaded = false
    private var closed = false
    private val ready = CompletableDeferred<Unit>()
    private var shown: JsonObject? = null
    private var revision = 0

    init {
        webViewClient = Client()
        WebViewCompat.addWebMessageListener(this, CardBody.BRIDGE, setOf(CardBody.ORIGIN)) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) receive(message, reply)
        }
        loadDataWithBaseURL("${CardBody.ORIGIN}/card/", CardBody.PAGE, "text/html", "utf-8", null)
    }

    /** The card stylesheet the page draws with, once the page has loaded; empty if the page could not say. */
    suspend fun stylesheet(): String {
        ready.await()
        val said = CompletableDeferred<String>()
        // evaluateJavascript answers the expression's value as JSON, here a quoted string.
        evaluateJavascript("window.phoneCard.stylesheet()") { result ->
            said.complete(runCatching { PhoneJson.parse(result ?: "null").text }.getOrNull().orEmpty())
        }
        return said.await()
    }

    /** Draws the finished page `{title, html, theme, colorTheme, language, textScale}`; the same page again draws nothing. */
    fun show(page: JsonObject) {
        if (closed || page == shown) return
        revision++
        shown = page
        if (loaded) draw()
    }

    private fun draw() {
        val page = shown ?: return
        val version = JsonObject(page + ("revision" to JsonPrimitive(revision)))
        evaluateJavascript("window.phoneCard.preview(${PhoneJson.write(version)})", null)
    }

    fun close() {
        closed = true
        loading.cancel()
        ready.cancel()
        stopLoading()
        destroy()
    }

    // The page scrolls inside its capped height; while it can, the sheet's own scroller leaves the finger to it.
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN && (canScrollVertically(1) || canScrollVertically(-1))) {
            parent?.requestDisallowInterceptTouchEvent(true)
        }
        return super.onTouchEvent(event)
    }

    private fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        if (closed) return
        val asked = runCatching { PhoneJson.parse(message.data ?: return) }.getOrNull() ?: return
        val id = asked["id"].numeric ?: return
        val payload = asked["message"]
        when (payload["type"].text) {
            "drawn" -> if (payload["revision"].numeric?.toInt() == revision) onDrawn((payload["height"].numeric ?: 48.0).coerceIn(48.0, 100_000.0).toInt())
            "preview-selection" -> onSelection(payload["text"].text.orEmpty())
        }
        // Every ask is answered, so none of the page's promises waits; the page asks nothing else that native code does.
        val fields = mapOf<String, JsonElement>("id" to JsonPrimitive(id), "ok" to JsonPrimitive(true), "value" to JsonArray(emptyList()))
        reply.postMessage(PhoneJson.write(JsonObject(fields)))
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val address = request.url.toString()
            val response = when (PhoneCardPage.answer(address, request.isForMainFrame, request.method, loaded)) {
                PhoneCardPage.Answer.Page -> return null
                PhoneCardPage.Answer.Runtime -> pages.shouldInterceptRequest(request.url)
                PhoneCardPage.Answer.Asset -> CardBody.served(address, assets, loading)
                PhoneCardPage.Answer.Nothing -> null
            }
            return response ?: CardBody.noContent()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

        override fun onPageFinished(view: WebView, url: String) {
            if (closed) return
            loaded = true
            ready.complete(Unit)
            draw()
        }

        // As a card's body does: every page on the renderer that went is made again, this one with the sheet's next draw.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            post { WebRenderer.gone() }
            return true
        }
    }
}
