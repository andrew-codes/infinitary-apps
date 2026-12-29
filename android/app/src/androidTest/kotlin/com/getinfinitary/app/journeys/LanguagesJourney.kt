package com.getinfinitary.app.journeys

import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale
import java.util.regex.Pattern

/**
 * The `languages` part (scripts/android-test-plan.ts), what the iPhone's `testLanguages` checks: the app speaks a catalog
 * language set as its own, right to left in Arabic, with Japanese for another script; a move card the home saved in
 * English reads its title, opening sentence and both buttons in the app's language, live and, once answered, opened
 * again as a past card; the Batches panel's title reads in the app's language on the Panels tab (INF-16922's goal), as do
 * its own words and those of the card its Show button puts up on Home, as card bodies do (INF-16933's goal), that
 * button's name and that card's title (INF-16928's goal); Settings → Appearance names that language and opens the
 * system's language page, by touch and by the keyboard; under a pseudo-language every word on Appearance comes from the
 * catalog and fits the screen; and in Arabic a plan's chart runs right to left.
 *
 * Data: the disposable home's join card, a move card its real projects wrote, a batched project whose change waits in
 * line, which opens the app's own Batches panel (`panel-batches-seed`), the catalog's title and words for that panel,
 * the app's own catalog words and Android's own language names. Completion: each language's views pictured with the
 * words the home words for it.
 */
@RunWith(AndroidJUnit4::class)
class LanguagesJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun speaksEachLanguage() {
        // The app's own language is the app's alone, and the runner's uninstall before the next journey clears it.
        launchJoined()
        val moveCard = home("move-card")
        val english = moveCard.getJSONObject("en").getString("title")
        home("panel-batches-seed")
        val batchesWords = home("panel-batches-words", method = "GET")
        for (tag in listOf("ar", "ja")) speaks(tag, moveCard.getJSONObject(tag), english, batchesWords.getJSONObject(tag))
        home("panel-batches-remove")
        pseudoLanguage()
        planChartRightToLeft()
        requireEveryFact()
    }

    /** The move card's title as the app may set each name it fills in apart, in its own direction (U+2068 and U+2069). */
    private fun titles(move: JSONObject): Set<String> {
        val title = move.getString("title")
        val names = strings(move.getJSONArray("names"))
        return setOf(title, names.fold(title) { words, name -> words.replace(name, "⁨$name⁩") })
    }

    /** The move card's own scroller, found by the card's id rather than by its title, whose words are what a step checks. */
    private val moveCard = By.res(Pattern.compile("card-card-project-change-project-move-.+"))

    private fun moveCardShown(): Boolean =
        runCatching { device.findObject(moveCard)?.visibleBounds?.let { it.width() > device.displayWidth / 2 } == true }.getOrDefault(false)

    private fun moveCardTitle(): String =
        runCatching { wordsIn(device.findObject(moveCard)?.findObject(By.res("card-title"))) }.getOrDefault("")

    /** Pages the stage's row to the move card; the pager's last arrow steps on and wraps round, in either direction of text. */
    private fun showMoveCard() {
        repeat(12) {
            if (moveCardShown()) return
            val pager = waitFor(By.res("card-pager"), 2_000) ?: return@repeat
            pager.children.filter { it.isClickable }.lastOrNull()?.tapWhenStill()
            CardNodes.awaitSettled()
        }
        requireSoon("The move card never came to the stage") { moveCardShown() }
    }

    private fun speaks(tag: String, move: JSONObject, english: String, batches: JSONObject) {
        speak(tag)
        requireVisible(By.res("card-title"), "a card in $tag", 20_000)
        picture("language-$tag-cards")
        val titles = titles(move)
        requireThat(move.getString("title") != english, "The home words the move card's title in $tag")
        showMoveCard()
        fact("The move card's title in $tag") {
            requireSoon("The move card's title read \"${moveCardTitle()}\", not one of $titles") { moveCardTitle() in titles }
        }
        val actions = move.getJSONObject("actions")
        requireThat(actions.length() == 2, "The move card offers Apply move and Not now: $actions")
        for (id in actions.keys()) {
            fact("The move card's $id button in $tag") {
                reveal(By.res("card-action-$id"), "the move card's $id button")
                requireWords(By.res("card-action-$id"), actions.getString(id), "The $id button")
            }
        }
        val asks = move.getString("asks")
        fact("The move card's body in $tag") { requireSoon("No \"$asks\" in the move card's body", 20_000) { allWords().any { it.first.contains(asks) } } }
        picture("language-$tag-move-card")
        if (tag == "ja") {
            val notNow = actions.keys().asSequence().first { it.startsWith("not-now") }
            reveal(By.res("card-action-$notNow"), "the move card's Not now button")
            waitUntilEnabled(By.res("card-action-$notNow"), "Not now")
            tap(By.res("card-action-$notNow"))
            requireSoon("The answered move card stayed") { !moveCardShown() }
            home("move-card-past")
            fact("The past move card keeps its title, buttons and ending in $tag") {
                requireSoon("The past move card never showed") { moveCardShown() }
                requireSoon("The past move card's title read \"${moveCardTitle()}\", not one of $titles") { moveCardTitle() in titles }
                // Read before the buttons below scroll it away: the ending sits under the title at the card's top.
                val chose = actions.getString(notNow)
                val ending = wordsIn(requireVisible(By.res("past-ending"), "the past move card's ending"))
                requireThat(chose in ending && "Not now" !in ending, "The past move card's ending reads \"$ending\", not the choice \"$chose\" in $tag")
                for (id in actions.keys()) {
                    // The past card's body draws whole above its buttons, which a small phone shows only scrolled to its foot.
                    reveal(By.res("card-action-$id"), "the past move card's $id button")
                    requireWords(By.res("card-action-$id"), actions.getString(id), "The past move card's $id button")
                    requireThat(!control(requireVisible(By.res("card-action-$id"))).isEnabled, "A past card's $id button is pressable")
                }
                requireSoon("No \"$asks\" in the past move card's body", 20_000) { allWords().any { it.first.contains(asks) } }
                picture("language-$tag-move-card-past")
            }
            // Outside the fact: a past card left standing in front would hide the plan card from the last step.
            tap(By.res("card-aside"))
            requireSoon("The past move card stayed after Hide") { !moveCardShown() }
        }
        tab("tasks"); picture("language-$tag-tasks")
        tab("activity"); picture("language-$tag-activity")
        batchesPanel(tag, batches)
        openAppearance()
        if (tag == "ar") {
            fact("Right to left, Back sits at the right") {
                val shown = requireVisible(By.res("settings-back"), "Appearance's Back").visibleBounds
                requireThat(shown.centerX() > device.displayWidth / 2, "Back sits at ${shown.centerX()} of ${device.displayWidth}")
            }
            fact("Arabic's Appearance keeps its page through a change of appearance") {
                appearances("language-ar-appearance", By.res("phone-theme"), "Appearance's Theme")
            }
        }
        val name = Locale.forLanguageTag(tag).let { it.getDisplayName(it) }
        fact("Appearance's Language names $name") {
            revealLanguage()
            requireVisible(By.textContains(name), "the language's own name on Appearance")
        }
        if (tag != "ar") picture("language-$tag-appearance")
    }

    /**
     * The Batches panel on the Panels tab and the card its Show button puts up on Home, each pictured once drawn, then
     * its words held to the catalog's for [tag].
     */
    private fun batchesPanel(tag: String, words: JSONObject) {
        tab("panels")
        requireVisible(By.res("panel-header-batches-panel"), "the Batches panel's title", 30_000)
        // Its controls, in whatever words it draws them, so a panel still in English is pictured too. The page's nodes sit
        // in the panel's section under its title row, where the title row's own buttons are not.
        requireSoon("The Batches panel draws its controls", 60_000) {
            runCatching {
                val section = device.findObject(By.res("panel-batches-panel"))?.visibleBounds
                val title = device.findObject(By.res("panel-header-batches-panel"))?.visibleBounds
                section != null && title != null &&
                    pageParts().count { it.kind == "Button" && section.contains(it.place) && it.place.top >= title.bottom } >= 2
            }.getOrDefault(false)
        }
        picture("language-$tag-panels")
        fact("The Batches panel's title in $tag") {
            requireWords(By.res("panel-header-batches-panel"), words.getString("title").uppercase(), "The Batches panel's title")
        }
        fact("The Batches panel's Start now and Pause in $tag") {
            requireWordsOnPage(words.getString("startNow"), "The Batches panel's Start now", 10_000)
            requireWordsOnPage(words.getString("pause"), "The Batches panel's Pause", 10_000)
        }
        val show = By.res("panel-button-batches-panel-open")
        fact("The Batches panel's Show button's name in $tag") {
            val name = requireVisible(show, "the Batches panel's Show button").contentDescription
            requireThat(name == words.getString("show"), "The Show button is named \"$name\", not \"${words.getString("show")}\"")
        }
        tap(show)
        val card = By.res("panel-card-batches-panel-details")
        requireVisible(card, "the Batches card on Home", 20_000)
        fact("The title of the card the Show button puts up in $tag") {
            requireWords(By.res("panel-card-title"), words.getString("title"), "The Batches card's title")
        }
        // As in the panel: the card's page draws under its title row, which holds Hide.
        requireSoon("The Batches card draws", 30_000) {
            runCatching {
                val shown = device.findObject(card)?.visibleBounds
                val hide = device.findObject(By.res("panel-card-hide"))?.visibleBounds
                shown != null && hide != null && pageParts().count { shown.contains(it.place) && it.place.top >= hide.bottom } >= 2
            }.getOrDefault(false)
        }
        picture("language-$tag-batches-card")
        fact("The Batches card's Change column in $tag") {
            requireWordsOnPage(words.getString("change"), "The Batches card's Change column", 20_000)
        }
        tap(By.res("panel-card-hide"))
        requireThat(waitForGone(card), "The Batches card stayed after Hide")
    }

    /** The Language row shows the language's own name, which no catalog language translates, so the catalog fact skips it. */
    private fun isLanguageRow(place: android.graphics.Rect): Boolean =
        runCatching { device.findObject(By.res("settings-language"))?.visibleBounds?.contains(place) == true }.getOrDefault(false)

    /** Appearance, opened at its top, where Theme and Back are. */
    private fun openAppearance() {
        tap(By.res("settings-button"))
        showThisPhoneSide()
        tapSettingsRow("settings-appearance")
        requireVisible(By.res("phone-theme"), "Appearance's Theme")
    }

    /** Appearance's Language sits below its themes, so the sheet scrolls down to it as a person's thumb does. */
    private fun revealLanguage(): UiObject2 = reveal(By.res("settings-language"), "Appearance's Language") { device.findObject(By.res("settings-sheet")) }

    /**
     * Android's pseudo-language en-XA brackets every word it takes from the app's string files, as Apple's surrounding
     * pseudo-language marks them, and lengthens them, as Apple's doubling does.
     */
    private fun pseudoLanguage() {
        speak("en-XA")
        tap(By.res("settings-button"))
        // The computer's row carries its own name, so the switch's two sides and This phone's rows are the catalog words read.
        fun catalogWords(row: String) = fact("$row is a catalog word") {
            val words = wordsIn(requireVisible(By.res(row), row))
            requireThat(words.startsWith("["), "$row reads \"$words\"")
        }
        catalogWords("settings-side-computer")
        catalogWords("settings-side-phone")
        showThisPhoneSide()
        catalogWords("settings-appearance")
        catalogWords("settings-about")
        tapSettingsRow("settings-appearance")
        revealLanguage()
        fact("Words on Appearance come from the catalog and fit the screen") {
            // The iPhone reads Appearance's headings and lines; the theme tiles carry the themes' own names, which no
            // language words.
            val tiles = runCatching { device.findObjects(By.res(Pattern.compile("phone-theme-(?!yours$).+"))).map { it.visibleBounds } }
                .getOrDefault(emptyList())
            val shown = device.findObjects(By.res("settings-sheet")).flatMap { it.findObjects(By.textStartsWith("")) }
                .mapNotNull { node -> runCatching { node.text to node.visibleBounds }.getOrNull() }
                .filter { (words, place) -> !words.isNullOrBlank() && tiles.none { it.contains(place) } && !isLanguageRow(place) }
            requireThat(shown.isNotEmpty(), "Appearance shows no words")
            for ((words, place) in shown) {
                requireThat(words.startsWith("["), "Words on Appearance come from the catalog: $words")
                requireThat(place.left >= -1 && place.right <= device.displayWidth + 1, "$words at $place runs past the screen")
            }
        }
        picture("language-pseudo-appearance")
        // The row by keys: Tab moves from Theme towards Language, and Enter on it opens the system's page.
        fun focused(): List<String> {
            val found = mutableListOf<String>()
            eachNode { node ->
                if (node.isFocused) found += "${node.viewIdResourceName} \"${node.text ?: node.contentDescription ?: ""}\" ${node.className}"
                true
            }
            return found
        }
        // Focus is read from every node, not only those on the screen: the sheet scrolls a focused row in over a few frames,
        // and a visible-only lookup missed Language while it was still scrolling in on a busy 320x640 emulator.
        // While that scroll runs, a walk of the tree can also read no focused node at all, and on the 320x640 emulator one
        // read found Language and the next, with no key between, did not, so Tab went past it. Each step is decided from one
        // read, taken once it finds the focused node.
        fun onLanguage(focus: List<String>) = focus.any { it.startsWith("settings-language ") }
        fact("The keyboard reaches Language and opens the system's language page") {
            requireVisible(By.res("settings-language"))
            // Each theme tile is a stop of its own before Text size and Language.
            val stops = mutableListOf<String>()
            var focus = focused()
            requireSoon("The sheet never held focus", 5_000) { focus = focused(); focus.isNotEmpty() }
            repeat(30) {
                if (!onLanguage(focus)) {
                    device.pressKeyCode(KeyEvent.KEYCODE_TAB)
                    CardNodes.awaitSettled()
                    requireSoon("Tab left the sheet without focus", 5_000) { focus = focused(); focus.isNotEmpty() }
                    stops += focus.joinToString(" + ").ifEmpty { "nothing" }
                }
            }
            requireThat(onLanguage(focus), "The keyboard never reached Language; Tab by Tab the focus went ${stops.joinToString(" → ")}")
            device.pressEnter()
            requireThat(device.wait(Until.hasObject(By.pkg("com.android.settings")), 20_000), "Enter on Language opened no system Settings")
        }
        if (!device.hasObject(By.pkg(PACKAGE).depth(0))) bringBack()
        // Appearance stays open over Home, whether or not the system's page opened, and Back leaves it a page at a time.
        repeat(3) { if (exists(By.res("settings-sheet"))) { back(); CardNodes.awaitSettled() } }
        reach()
    }

    /** In Arabic a part's title leads its row of the plan's chart from the right, its bar running toward the left. */
    private fun planChartRightToLeft() {
        speak("ar")
        val plan = home("plan-careful-card")
        showCard(plan.getString("title"))
        val part = plan.getString("part")
        requireWordsOnPage(part, "a part's title in the plan's chart", 20_000)
        // The screen's reading names no card-body, so the body is found as the card's WebView.
        val web = cardScroller()?.findObject(By.clazz("android.webkit.WebView"))
        requireThat(web != null, "No plan body on the stage")
        val body = web!!.visibleBounds
        val shown = allWords().first { it.first == part }.second
        fact("Right to left, a part's title sits at the right of its row") {
            requireThat(shown.centerX() > body.centerX(), "The part's title at $shown sits left of the body's middle in $body")
        }
        picture("language-ar-plan-chart")
    }
}
