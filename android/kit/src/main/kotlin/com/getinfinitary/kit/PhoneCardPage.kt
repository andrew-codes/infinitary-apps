package com.getinfinitary.kit

/**
 * What a card body's page answers each request its WebView makes (`CardBody` in the app; `docs/android.md`, "Home"):
 * the trusted page itself, its runtime while it loads, a file in the card's namespace ([PhoneCardAssets]), and nothing
 * for every other address, so nothing a body names reaches the network or a file.
 *
 * The page's policy lets its frame navigate to a web address only so that the request lands here: Android's WebView
 * never asks the app about a frame's navigation to a web address, and one the policy refuses leaves Chromium's error
 * page where the body was. Chromium commits no page for [Answer.Nothing], an answer with no content, so the frame keeps
 * the body, as the iPhone's navigation delegate keeps it by cancelling the navigation.
 */
object PhoneCardPage {
    enum class Answer {
        /** The trusted page, which WebView asks for as the data address `loadDataWithBaseURL` makes of it. */
        Page,
        /** The page's catalog file or runtime, from the app's own copy. */
        Runtime,
        /** A file in the card's namespace, which [PhoneCardAssets] reads. */
        Asset,
        /** An answer with no content. */
        Nothing,
    }

    /** The app's own origin, where `WebViewAssetLoader` serves the app's assets. */
    const val ORIGIN = "https://appassets.androidplatform.net"
    /** The catalog file the page loads before its runtime: the catalog and the language the runtime sets. */
    const val WORDS = "$ORIGIN/assets/cards/CardCatalog.generated.js"
    const val RUNTIME = "$ORIGIN/assets/cards/CardHost.generated.js"

    /**
     * The answer to a request for `address`. `loaded` says the page has finished loading: the page asks for its words
     * file and runtime while it parses and asks the app's origin for nothing after, so a later request there is the
     * body's frame sent to one of their addresses, which gets nothing.
     */
    fun answer(address: String, mainFrame: Boolean, method: String, loaded: Boolean): Answer = when {
        mainFrame && address.startsWith("data:") -> Answer.Page
        method != "GET" -> Answer.Nothing
        !loaded && (address == WORDS || address == RUNTIME) -> Answer.Runtime
        PhoneCardAssets.served(address) != null -> Answer.Asset
        else -> Answer.Nothing
    }
}
