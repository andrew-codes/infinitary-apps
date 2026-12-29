package com.getinfinitary.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCommunity
import com.getinfinitary.kit.PhoneCommunityPage
import kotlinx.coroutines.launch

/**
 * Settings → Community on the phone, the iPhone's `PhoneCommunityView` (docs/android/community.md): the runbooks and
 * panels people share, each kind its own section with Add, then the project's pages. Add has the computer raise the item's
 * consent card, which `add`'s owner shows on Home; Update and Remove stay in a computer's window. `changes` is off while
 * this phone may only read or its computer is out of reach.
 */
@Composable
internal fun CommunityPage(page: PhoneCommunityPage, community: PhoneCommunity, changes: Boolean, add: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var words by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(words) { community.find(words) }
    Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4)) {
        page.shared?.let { shared ->
            PhoneField(
                words, { words = it }, shared.find, tag = "community-find", singleLine = true, label = shared.find,
                modifier = Modifier.onPreviewKeyEvent { event ->
                    if (event.key != Key.Escape || words.isEmpty()) return@onPreviewKeyEvent false
                    if (event.type == KeyEventType.KeyDown) words = ""
                    true
                },
            )
        }
        page.notice?.let { notice ->
            Column(verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                NoteLine(notice.text, tag = "community-notice")
                notice.retry?.let { label -> PhoneButton(label, tag = "community-retry") { scope.launch { community.read(fresh = true) } } }
            }
        }
        page.shared?.let { shared ->
            shared.none?.let { NoteLine(it, tag = "community-none") }
            for (section in shared.sections) SharedSection(section, changes, add) { scope.launch { community.showMore(section) } }
        }
        CommunityLinks(page.links)
    }
}

/** One kind of shared item: its heading, its rows and Show more. */
@Composable
private fun SharedSection(section: PhoneCommunityPage.Section, changes: Boolean, add: (String) -> Unit, more: () -> Unit) {
    val palette = LocalPalette.current
    Column(Modifier.testTag("community-section-${section.id}"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        SectionLabel(section.label)
        section.empty?.let { NoteLine(it, palette.muted, tag = "community-empty-${section.id}") }
        if (section.items.isNotEmpty()) Rows(section.items) { item ->
            CommunityRow(
                item.name, listOf(item.by, item.description), "community-item-${item.id}",
                below = {
                    item.error?.let {
                        Text(it, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.warning, modifier = Modifier.testTag("community-error-${item.id}"))
                    }
                },
            ) {
                val button = item.add
                if (button != null) PhoneButton(button.label, enabled = changes, tag = "community-add-${item.id}", spoken = button.name) { add(item.id) }
                else item.state?.let { Text(it, style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("community-state-${item.id}")) }
            }
        }
        section.more?.let { PhoneButton(it.label, tag = "community-more-${section.id}", onClick = more) }
    }
}

/** The project's own pages, each opened in the phone's browser. */
@Composable
private fun CommunityLinks(links: PhoneCommunityPage.Links) {
    // A phone with no app for https links makes openUri throw; the press then does nothing.
    val browser = LocalUriHandler.current
    Column(Modifier.testTag("community-links"), verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        SectionLabel(links.label)
        Rows(links.rows) { link ->
            CommunityRow(link.title, listOf(link.line), "community-row-${link.id}") {
                PhoneButton(links.open, tag = "community-${link.id}", spoken = link.name) { runCatching { browser.openUri(link.url) } }
            }
        }
    }
}

/** A name over its lines, read as one, with one control or word after them. */
@Composable
private fun CommunityRow(title: String, lines: List<String>, tag: String, below: @Composable () -> Unit = {}, trailing: @Composable () -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = PhoneTheme.space4, vertical = PhoneTheme.space3),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space3),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Column(Modifier.semantics(mergeDescendants = true) {}.testTag(tag), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = PhoneFonts.body.ownDirectionFromLeading(), color = palette.text)
                for (line in lines) Text(line, style = PhoneFonts.caption.ownDirectionFromLeading(), color = palette.secondary)
            }
            below()
        }
        trailing()
    }
}
