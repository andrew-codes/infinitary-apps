package com.getinfinitary.app

import android.content.Context
import android.view.ViewGroup
import android.webkit.WebView

/**
 * A WebView the app draws. Every one on screen extends this class, because Android's GL renderer ends the app when it
 * draws a WebView inside an offscreen layer, such as the one the frost copies, where none of the WebView shows: it asks
 * for a scratch surface as large as the part that shows, gets none for an empty part, and draws into it anyway
 * (`GLFunctorDrawable::onDraw`). A WebView whose render node clips to its bounds is skipped there instead, whether or
 * not it has a layer of its own. A view's node takes that clip from its parent, and Compose's `AndroidView` holder turns
 * it off.
 */
open class ClippedWebView(context: Context) : WebView(context) {
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        (parent as? ViewGroup)?.clipChildren = true
    }
}
