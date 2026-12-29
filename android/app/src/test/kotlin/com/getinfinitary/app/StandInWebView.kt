package com.getinfinitary.app

import android.graphics.Rect
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.webkit.JavaScriptExecutionException
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.WebViewOutcomeReceiver
import com.getinfinitary.kit.PhoneCardPage
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowWebView
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * WebView's own side for a test of the app's pages: Chromium cannot run on the JVM. A test names [StandInWebView],
 * [StandInMessages] and [StandInFeatures] as its shadows, with `androidx.webkit` among its instrumented packages.
 */
@Implements(WebView::class)
open class StandInWebView : ShadowWebView() {
    @RealObject private lateinit var view: WebView

    /** What the app gave to hear the page's messages. */
    lateinit var listener: WebViewCompat.WebMessageListener

    // WebView asks Chromium for its size, its place and focus, and Chromium hands each back to View. Without that the
    // page stays 0 by 0 and refuses focus.
    @Implementation(methodName = "onMeasure")
    fun measures(width: Int, height: Int) {
        Shadow.directlyOn<Unit, View>(view, View::class.java, "setMeasuredDimension", int(View.MeasureSpec.getSize(width)), int(View.MeasureSpec.getSize(height)))
    }

    @Implementation(methodName = "setFrame")
    fun placed(left: Int, top: Int, right: Int, bottom: Int): Boolean =
        Shadow.directlyOn<Boolean, View>(view, View::class.java, "setFrame", int(left), int(top), int(right), int(bottom))

    @Implementation(methodName = "requestFocus")
    fun takesFocus(direction: Int, from: Rect?): Boolean = Shadow.directlyOn<Boolean, View>(
        view, View::class.java, "requestFocus", int(direction), ClassParameter.from(Rect::class.java, from),
    )

    private fun int(value: Int) = ClassParameter.from(Int::class.javaPrimitiveType, value)
}

@Implements(WebViewCompat::class)
class StandInMessages {
    companion object {
        @Implementation @JvmStatic
        fun addWebMessageListener(view: WebView, name: String, origins: Set<String>, listener: WebViewCompat.WebMessageListener) {
            Shadow.extract<StandInWebView>(view).listener = listener
        }

        @Implementation @JvmStatic
        fun removeWebMessageListener(view: WebView, name: String) = Unit
    }
}

@Implements(WebViewFeature::class)
class StandInFeatures {
    companion object {
        @Implementation @JvmStatic
        fun isFeatureSupported(feature: String): Boolean = feature == WebViewFeature.WEB_MESSAGE_LISTENER
    }
}

/** Every card's page drawn in this window, a merge card's status line included. */
fun cardPages(view: View): List<CardBody> = when (view) {
    is CardBody -> listOf(view)
    is ViewGroup -> (0 until view.childCount).flatMap { cardPages(view.getChildAt(it)) }
    else -> emptyList()
}

/** Hands the app `message`, a page's own JSON, as the page in this view would post it. */
fun WebView.posts(message: String) = Shadow.extract<StandInWebView>(this).listener.onPostMessage(
    this, WebMessageCompat("""{"id":1,"message":$message}"""), Uri.parse(PhoneCardPage.ORIGIN), true, NoReply,
)

/** The page's end of a message, for a test that reads no answer. */
object NoReply : JavaScriptReplyProxy() {
    override fun postMessage(message: String) = Unit
    override fun postMessage(arrayBuffer: ByteArray) = Unit
    override fun executeJavaScript(script: String, answer: WebViewOutcomeReceiver<String, JavaScriptExecutionException>?) = Unit
}
