package com.getinfinitary.kit

import com.getinfinitary.kit.PhoneCardPage.Answer
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * What a card body's page on Android answers each request it makes (`docs/android.md`, "Home"): a body runs with no
 * network, and a press in it that tries to leave the card goes nowhere and the body stays (INF-13181).
 */
class PhoneCardPageTest {
    /** How the rule reads an address, typed by hand for each one below rather than read by the code under test. */
    private enum class Kind { Data, Runtime, Minted, Other }

    // Formal verification, the containment rule (INF-13181): every request a card body's page makes is answered by the
    // app. The main frame's data address is the trusted page, which WebView loads; the catalog file's and the runtime's
    // exact addresses, asked for with GET before the page finished loading, are the runtime (INF-16784's part 2); a minted name in the card's namespace, asked for with GET,
    // is the card's file; every other request, a web address the body's frame is sent to among them, gets an answer with
    // no content, so none reaches the network. Bounded check: every combination of the addresses below, both frame kinds,
    // three methods and both load states.
    @Test fun everyRequestOfACardPageIsAnsweredByTheAppAndOnlyItsOwnFilesHaveContent() {
        var cases = 0
        for ((address, kind) in ADDRESSES) for (mainFrame in listOf(true, false)) for (method in listOf("GET", "POST", "HEAD"))
            for (loaded in listOf(false, true)) {
                cases += 1
                val expected = when {
                    kind == Kind.Data && mainFrame -> Answer.Page
                    method != "GET" -> Answer.Nothing
                    kind == Kind.Runtime && !loaded -> Answer.Runtime
                    kind == Kind.Minted -> Answer.Asset
                    else -> Answer.Nothing
                }
                val why = "$address, ${if (mainFrame) "main frame" else "a frame"}, $method, ${if (loaded) "after" else "while"} the page loads"
                assertEquals(why, expected, PhoneCardPage.answer(address, mainFrame, method, loaded))
            }
        assertEquals(ADDRESSES.size * 2 * 3 * 2, cases)
    }

    private companion object {
        val ADDRESSES = listOf(
            // The trusted page as loadDataWithBaseURL hands it to WebView, and a data address a frame names; only the app
            // loads the main frame, since the body's frame may not navigate it and the app refuses every navigation there.
            "data:text/html;charset=utf-8;base64,PCFkb2N0eXBlIGh0bWw+PGh0bWw+" to Kind.Data,
            "data:text/html,<p>Left the card</p>" to Kind.Data,
            "https://appassets.androidplatform.net/assets/cards/CardCatalog.generated.js" to Kind.Runtime,
            "https://appassets.androidplatform.net/assets/cards/CardHost.generated.js" to Kind.Runtime,
            // The app's origin at any other address, or the catalog file's or runtime's address changed in one part.
            "https://appassets.androidplatform.net/assets/cards/CardCatalog.generated.js?leave=1" to Kind.Other,
            "https://appassets.androidplatform.net.example.com/assets/cards/CardCatalog.generated.js" to Kind.Other,
            "https://appassets.androidplatform.net/assets/cards/PanelHost.generated.js" to Kind.Other,
            "https://appassets.androidplatform.net/assets/cards/spacegrotesk-latin.woff2" to Kind.Other,
            "https://appassets.androidplatform.net/card/" to Kind.Other,
            "https://appassets.androidplatform.net/assets/cards/CardHost.generated.js?leave=1" to Kind.Other,
            "http://appassets.androidplatform.net/assets/cards/CardHost.generated.js" to Kind.Other,
            "https://appassets.androidplatform.net.example.com/assets/cards/CardHost.generated.js" to Kind.Other,
            // Where a body's script sends its frame: the cards fixture's loopback address, and the web.
            "http://127.0.0.1:43817/3f9c2a7e5b1d4c08/leaked" to Kind.Other,
            "https://example.com/" to Kind.Other,
            "ws://127.0.0.1:43817/" to Kind.Other,
            // The card's namespace: a design-system font and a minted picture, then names its hosts never mint.
            "app-frame://fonts/spacegrotesk-latin.woff2" to Kind.Minted,
            "app-frame://images/harbour-chart-5f2c8e1a9b3d4c6e7f8091a2b3c4d5e6.png" to Kind.Minted,
            "app-frame://images/harbour-chart.png" to Kind.Other,
            "app-frame://images/../../files/session.json" to Kind.Other,
            // Addresses of other kinds a frame can name.
            "blob:null/6c1f0e2a-5d3b-4a7e-9f1c-2b8d4e6a0c3f" to Kind.Other,
            "file:///data/data/com.getinfinitary.app/files/computers.json" to Kind.Other,
            "content://com.getinfinitary.app.files/card-files/report.pdf" to Kind.Other,
        )
    }
}
