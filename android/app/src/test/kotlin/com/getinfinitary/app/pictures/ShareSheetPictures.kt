package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import com.getinfinitary.app.LinkInputSheetBody
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneFonts
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.app.PostSection
import com.getinfinitary.app.ShareDays
import com.getinfinitary.app.ShareSheetActions
import com.getinfinitary.app.ShareSheetBody
import com.getinfinitary.app.ShareSheetState
import com.getinfinitary.kit.PhoneCardLinks
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.Base64

/** The card the phone test home's `share-card` puts up, as the computer's Share preview finds it. */
private const val TITLE = "How often the reading group meets"
private const val PATH = "/Users/sam/reading-group/schedule.txt"

private val PREVIEW = PhoneCardLinks.Preview(
    cardId = "phone-share-card", digest = "sha256-preview", title = TITLE,
    html = "<p>The group reads one book at a time. The schedule is in [file path].</p>", scripts = false,
    details = listOf(
        PhoneCardLinks.Detail("d-1", "path", PATH, 1, false),
        PhoneCardLinks.Detail("d-2", "key", "maple staircase 19", 1, false),
        PhoneCardLinks.Detail("d-3", "key", null, 1, false),
    ),
    pictures = emptyList(), files = emptyList(), recordings = false,
    choices = PhoneCardLinks.Choices(show = emptyList(), hide = listOf("one book"), leaveOut = emptyList(), name = "Sam", days = 7),
    allowance = PhoneCardLinks.Allowance(0, 3, 7, null), link = null,
)

private val NO_ACTIONS = ShareSheetActions(
    change = {}, name = {}, nameDone = {}, hideSelection = {}, showDecision = {}, switchPosts = {}, create = {}, update = {}, end = {}, copy = {}, close = {},
)

/**
 * Share on a card not shared yet, in a person's first week: the finished page, a hidden word, the file path found, a
 * value found by its name and a key in a known format, the name, what never leaves, the days and the allowance, then Close and Create link. The finished page is a web view in the
 * app; here its place holds the page's words, since the pictures run without a web view.
 */
@Composable
fun ShareSheetPicture() = PhoneLook {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.panel)) {
        ShareSheetBody(ShareSheetState(PREVIEW, PREVIEW.choices, link = null, refusal = null), word = "", onWord = {}, actions = NO_ACTIONS) {
            Column(Modifier.fillMaxWidth().padding(PhoneTheme.space3), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                Text(TITLE, style = PhoneFonts.headline, color = LocalPalette.current.text)
                Text("The group reads one book at a time. The schedule is in [file path].", style = PhoneFonts.body, color = LocalPalette.current.text)
            }
        }
    }
}

/** 2026-12-26 at noon UTC, so the day reads December 26 in every time zone the pictures may run in. */
private const val WEEK_ENDS = 1_798_286_400_000.0

/**
 * Link lasts as a sharer sees it before their first link, in their first week once a link started it, and after the
 * week (INF-15953): the lengths past 7 days held off with the day they open, then every length open.
 */
@Composable
fun ShareDaysPicture() = PhoneLook {
    Column(
        Modifier.fillMaxSize().background(LocalPalette.current.panel).padding(PhoneTheme.space4),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space5),
    ) {
        ShareDays(PhoneCardLinks.Allowance(0, 3, 7, null), days = 7) {}
        ShareDays(PhoneCardLinks.Allowance(1, 3, 7, WEEK_ENDS), days = 7) {}
        ShareDays(PhoneCardLinks.Allowance(1, 10, 30, null), days = 30) {}
    }
}

private fun post(title: String, description: String, picture: String) = PhoneCardLinks.Post(
    on = true, sealed = null, id = "post-1", title = title, description = description,
    picture = Base64.getEncoder().encodeToString(File("../../tests/fixtures/pictures/$picture").readBytes()),
)

/** The phone asks for a preview in its own language, so Arabic shows the computer's words for Sam, led by its right-to-left mark. */
@Composable
private fun samplePost() =
    if (LocalLayoutDirection.current == LayoutDirection.Rtl) post("\u200FSam بانتظار رأيك", "خياران · مفتوح حتى 14 يناير", "link-preview-ar.jpg")
    else post("Someone wants your input", "2 choices · Open until January 14", "link-preview.jpg")

/** Preview in posts and chats on a link made before previews: the switch, the picture and title, who sees them, and what Update link adds. */
@Composable
fun SharePostsPicture() = PhoneLook {
    Column(Modifier.fillMaxSize().background(LocalPalette.current.panel).padding(PhoneTheme.space4)) {
        PostSection(samplePost(), on = true, owed = PhoneCardLinks.PostOwed.Add) {}
    }
}

private val ANA = PhoneCardLinks.Voter("v-1", 1, "Ana")

/** What came in from the shared card's link: one vote on its question and one note on its words, with Use and Remove. */
private val INPUT = PhoneCardLinks.Input(
    cardId = "phone-share-card", votes = 1, notes = 1,
    questions = listOf(PhoneCardLinks.Question("pace", listOf(
        PhoneCardLinks.Counted("Once a month", 0, emptyList()),
        PhoneCardLinks.Counted("Every week", 1, listOf(ANA)),
    ))),
    buttons = listOf(PhoneCardLinks.Counted("Start monthly", 0, emptyList()), PhoneCardLinks.Counted("Ask again later", 0, emptyList())),
    earlierVotes = emptyList(),
    now = listOf(PhoneCardLinks.Note("n-1", ANA, "Every week is too much for me", "one book at a time", false, emptyList())),
    earlier = emptyList(),
    value = JsonObject(emptyMap()),
)

/** From the link on a shared card, with one vote and one note from a person who typed their name. */
@Composable
fun LinkInputSheetPicture() = PhoneLook {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.panel)) {
        LinkInputSheetBody(INPUT, failed = false, removing = null, onUse = {}, onRemove = {}, onClose = {})
    }
}
