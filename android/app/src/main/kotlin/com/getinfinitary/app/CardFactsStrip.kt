package com.getinfinitary.app

import android.content.Intent
import android.view.View
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneCardPlace
import com.getinfinitary.kit.PhoneSession
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement

/**
 * A merge card's status line - its checks, review, pull request, lines, rigor and what merging closes - which the body's
 * page splits off as the Mac and the iPhone do, drawn by a second, read-only host of its own above the card's reply and
 * choices (the iPhone's `PhoneCardFoot`, INF-1524). Its links open as the body's do; it takes no answers, reads nothing
 * live and shows nothing until it has drawn, so a strip that fails leaves the card as it was without it.
 */
/**
 * The status line the card's body split off, kept by the card's page for its foot. The page keeps it in this holder and
 * leaves the strip's state and view to [CardFactsStrip], because R8 compiled `CardPage` into a method Android's verifier
 * rejected once the page held them itself, and the release app crashed at start.
 */
class CardFactsSlot(val place: CardFactsPlace) {
    var html by mutableStateOf<String?>(null)
        private set

    /** The body split its page: its status line, or null for a card with none, whose place then goes. */
    fun split(facts: String?) {
        html = facts
        if (facts == null) place.height = 0
    }

    /** The line shows, or its place waits for the body to split it off again. */
    val stands: Boolean get() = html != null || place.height > 0

    /** The height the line last drew at, in dp, or 0. */
    var height: Int
        get() = place.height
        set(value) { place.height = value }
}

/**
 * The status line's height as it last drew, kept with the card's page while its slot is made again with the body. Without
 * it, a rewritten checks line shortened the card until the new line drew, so the scroller fell back to the card's top and
 * left the open question before a choice below the screen.
 */
class CardFactsPlace {
    var height by mutableIntStateOf(0)

    /** The height its place is laid out at now, in pixels. */
    var laid by mutableIntStateOf(0)
}

/** Draws the slot's status line while the card's page draws its body (`draws`), or holds its place until the body splits it off again. */
@Composable
fun CardFactsStrip(card: PhoneCard, slot: CardFactsSlot, draws: Boolean, session: PhoneSession, front: Boolean, faceUp: Boolean) {
    val facts = slot.html
    if (!draws) return
    if (facts != null) CardFactsStrip(card, facts, slot, session, front, faceUp)
    else Spacer(Modifier.fillMaxWidth().onSizeChanged { slot.place.laid = it.height }.padding(bottom = PhoneTheme.space2).height(pageHeight(slot.height, LocalDensity.current.density)))
}

@Composable
private fun CardFactsStrip(card: PhoneCard, facts: String, slot: CardFactsSlot, session: PhoneSession, front: Boolean, faceUp: Boolean) {
    val dark = LocalDark.current
    val colorTheme = LocalColorTheme.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current.density
    val stripCard = remember(card, facts) { card.factsStrip(facts) }
    var height by remember(stripCard, dark, colorTheme) { mutableIntStateOf(0) }
    var stopped by remember(stripCard, dark, colorTheme) { mutableStateOf(false) }
    if (stopped) return
    key(stripCard, dark, colorTheme, WebRenderer.generation) {
        AndroidView(
            // Until it draws, the strip holds the iPhone's 48 dp, the least a drawn body reports, so the WebView lays its page out.
            // The gap under it is the iPhone foot's spacing; the reply field below sets no margin of its own.
            // Its place stands at the height the line last drew meanwhile, so the card never shortens under the scroller.
            modifier = Modifier.fillMaxWidth().onSizeChanged { slot.place.laid = it.height }.padding(bottom = PhoneTheme.space2)
                .heightIn(min = if (height > 0) 0.dp else pageHeight(slot.height, density)).wrapContentHeight(Alignment.Top)
                .height(if (height > 0) pageHeight(height, density) else 48.dp).padding(horizontal = PhoneTheme.space4).testTag("card-facts"),
            factory = { viewContext ->
                val drew: (Int) -> Unit = { height = it; slot.height = it }
                val events = object : CardBody.Events {
                    override fun drawn(height: Int) { drew(height) }
                    override fun answers(reading: JsonElement) {}
                    override fun draft(text: String) {}
                    override fun link(uri: android.net.Uri) { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } }
                    override fun notice(words: String) { session.say(words, card.id) }
                    override fun present(presentation: JsonElement) {}
                    override fun sound(clip: JsonElement) {}
                    override fun expand(place: PhoneCardPlace) {}
                    override suspend fun action(id: String, value: JsonElement): JsonElement = throw IllegalStateException()
                    override fun stopped() { stopped = true; slot.height = 0 }
                }
                CardBody(viewContext, stripCard, dark, colorTheme, JsonArray(emptyList()), events, scope, CardBody.assets(viewContext, session), session, strip = true)
            },
            update = { it.front = front; it.visibility = if (faceUp) View.VISIBLE else View.INVISIBLE },
            onRelease = { it.close() },
        )
    }
}
