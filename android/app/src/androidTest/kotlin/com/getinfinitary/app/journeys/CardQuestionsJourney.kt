package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `card-questions` part (scripts/android-test-plan.ts), what the iPhone's `testCardQuestionSteps` checks: the
 * desktop's question stepper at a decision card's foot (docs/keyboard.md, "Moving between a card's questions") counts
 * the questions still to answer between a previous and a next arrow, which bring each question into the card's view and
 * go round at the ends, a tap on the count brings the next unanswered question, and Ctrl+J and Ctrl+Shift+J step with the
 * keyboard, and the count on the card's back steps the same way, turning the card to its face; a playable card steps the
 * same way and a card of staged settings shows no stepper; a select the captain may skip counts as a default; Google's
 * four choices fit the screen as buttons that cover no other; a plan's approach question names no careful review, its
 * parts' ticks do, and its body runs opening, question, ticks, step and fold top to bottom; and a batch of project
 * setups adds only the ticked project with the setting picked on the phone.
 *
 * Data: the disposable test home's question, preview, default, Google, plan and batch setup cards. Completion: each card
 * reads as on the Mac and the batch's one ticked project is set up on the home.
 */
@RunWith(AndroidJUnit4::class)
class CardQuestionsJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun stepsThroughACardsQuestions() {
        launchJoined()
        questionSteps()
        playableAndSettingsCards()
        defaults()
        googleChoicesFit()
        planNamesCarefulReviewOnlyOnTicks()
        batchSetupAddsTheTickedProject()
        requireEveryFact()
    }

    private val count = By.res(COUNT)
    private val previous = By.res(PREVIOUS)
    private val next = By.res(NEXT)

    /**
     * A control at the card's foot, brought into the card's view first. On Android the foot scrolls with the card, under
     * a question card's body of eighteen readings, further than `reveal`'s steps from the card's top reach, and
     * UiAutomator finds no Compose node scrolled out of view; `CardNodes.reveal` reads the whole tree and drags the card's
     * margin as far as the foot takes.
     */
    private fun foot(id: String, why: String): UiObject2 {
        CardNodes.reveal(device) { CardNodes.bounds(instrumentation, id) }
        return requireVisible(By.res(id), why)
    }

    private fun countReads(words: String) {
        foot(COUNT, "the footer's count")
        requireSoon("The count never read $words: \"${runCatching { wordsIn(device.findObject(count)) }.getOrDefault("")}\"") {
            wordsIn(device.findObject(count)).let { it == words || it.startsWith("$words · ") }
        }
    }

    /** Wholly inside the card's scroller, which the pinned choices sit under. */
    private fun inCardView(words: String): Boolean {
        val shown = device.findObject(By.text(words)) ?: return false
        val view = cardScroller()?.visibleBounds ?: return false
        return Rect(view).apply { inset(-1, -1) }.contains(shown.visibleBounds) && shown.visibleBounds.height() > 0
    }

    private fun inView(words: String, step: String) = requireSoon("After $step, \"$words\" lay outside the card's view") { inCardView(words) }

    private var questions = emptyList<String>()

    private fun questionSteps() {
        val fixture = home("question-card")
        val title = fixture.getString("title")
        questions = strings(fixture.getJSONArray("questions"))
        showCard(title)
        requireWordsOnPage(questions[2], "the card's last question", 20_000)
        fact("The last question starts below the card's view") { requireThat(!inCardView(questions[2]), "The last question already showed, so no step could prove it moved") }
        fact("The footer counts the questions and steps through them") {
            foot(COUNT, "the footer's count of questions")
            countReads("3 to answer")
            requireVisible(previous, "the previous arrow")
            requireVisible(next, "the next arrow")
            picture("card-questions-footer")
            foot(PREVIOUS, "the previous arrow").tapWhenStill()
            inView(questions[2], "the previous arrow from no question")
            foot(NEXT, "the next arrow").tapWhenStill()
            inView(questions[0], "the next arrow from the last question")
            tap(By.clazz("android.widget.RadioButton").textStartsWith("Tuesday"))
            countReads("2 to answer")
            foot(COUNT, "the footer's count").tapWhenStill()
            inView(questions[1], "the count after the first question was answered")
            pressCtrl(KeyEvent.KEYCODE_J)
            inView(questions[2], "Ctrl+J from the second question")
            device.pressKeyCode(KeyEvent.KEYCODE_1)
            countReads("1 to answer")
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            inView(questions[0], "Ctrl+Shift+J twice from the third question")
        }
        // As the iPhone's `stepQuestion`: a reply turns the card to its thread on the back, whose foot keeps the count,
        // and a step from there turns the card to its face, where the question is.
        fact("The back keeps the count, and its step turns the card to the question on its face") {
            CardNodes.reveal(device) { CardNodes.bounds(instrumentation, "card-reply") }
            tap(By.res("card-reply"))
            // No shell reads this command, so quotes would be typed as words.
            device.executeShellCommand("input text Which%sboat%sis%sfree?")
            tap(By.res("card-send").enabled(true))
            requireVisible(By.res("card-back"), "the card's back, which a reply turns to")
            countReads("1 to answer")
            picture("card-questions-back")
            device.findObject(count).tapWhenStill()
            requireSoon("The step from the back left the card on its back") { !device.hasObject(By.res("card-back")) }
            inView(questions[1], "the back's count with the second question unanswered")
        }
    }

    private fun playableAndSettingsCards() {
        showCard(home("preview-question-card").getString("title"))
        requireWordsOnPage(questions[0], "the playable card's first question", 20_000)
        fact("A playable card counts and steps through its named questions") {
            foot(COUNT, "the playable card's count")
            countReads("3 to answer")
            requireVisible(previous, "the previous arrow")
            requireVisible(next, "the next arrow")
            picture("preview-card-questions-footer")
            foot(PREVIOUS, "the previous arrow").tapWhenStill()
            inView(questions[2], "the previous arrow on a playable card")
            pressCtrl(KeyEvent.KEYCODE_J)
            inView(questions[0], "Ctrl+J wraps to the playable card's first question")
            pressCtrl(KeyEvent.KEYCODE_J, shift = true)
            inView(questions[2], "Ctrl+Shift+J returns to the playable card's last question")
            picture("preview-card-questions-stepped")
        }

        showCard(home("preview-settings-card").getString("title"))
        fact("Staged settings count as picked") { reveal(By.text("2 of 2 picked · 1 changed"), "the settings card's count") }
        fact("Staged settings show no stepper") {
            requireAbsent(count, "a stepper count on a settings card")
            requireAbsent(previous, "a previous arrow on a settings card")
            requireAbsent(next, "a next arrow on a settings card")
        }
        // A shortcut with no question to step to leaves the reply's focus where it was.
        val reply = reveal(By.res("card-reply"), "the card's reply field")
        reply.tapWhenStill()
        requireSoon("The reply never took focus") { device.findObject(By.res("card-reply"))?.isFocused == true }
        for (shift in listOf(false, true)) {
            pressCtrl(KeyEvent.KEYCODE_J, shift)
            fact("A settings-only shortcut leaves focus in the reply (shift $shift)") {
                requireThat(device.findObject(By.res("card-reply"))?.isFocused == true, "Ctrl${if (shift) "+Shift" else ""}+J moved focus out of the reply")
            }
        }
        back()
    }

    private fun defaults() {
        for (command in listOf("default-card", "preview-default-card")) {
            val fixture = home(command)
            showCard(fixture.getString("title"))
            val line = fixture.getString("defaultLine")
            fact("The skipped select reads its default ($command)") { requireWordsOnPage(line, "the select's default line", 20_000) }
            fact("The count names one to answer and one default ($command)") {
                foot(COUNT, "the default card's count")
                countReads("1 to answer · 1 default")
            }
            picture(if (command == "default-card") "card-questions-default" else "preview-card-questions-default")
        }
    }

    private fun googleChoicesFit() {
        val google = home("google-question-card")
        val choices = strings(google.getJSONArray("actions"))
        requireThat(choices.size == 4, "Gmail's question offers four choices: $choices")
        showCard(google.getString("title"))
        requireWordsOnPage(google.getString("question"), "Google's question in the body", 20_000)
        val screen = Rect(0, 0, device.displayWidth, device.displayHeight)
        for (id in choices) {
            fact("$id can be tapped") {
                reveal(By.res("card-action-$id"), "the button for $id")
                waitUntilEnabled(By.res("card-action-$id"), "The button for $id")
            }
            fact("$id fits the screen") {
                val button = reveal(By.res("card-action-$id"), "the button for $id")
                requireThat(Rect(screen).apply { inset(-1, -1) }.contains(button.visibleBounds), "$id at ${button.visibleBounds} runs past the screen $screen")
            }
        }
        fact("No two choices cover each other") {
            val bounds = choices.map { id -> reveal(By.res("card-action-$id"), "the button for $id").visibleBounds }
            for (one in bounds.indices) for (other in one + 1 until bounds.size) {
                val inner = Rect(bounds[one]).apply { inset(1, 1) }
                requireThat(!Rect.intersects(inner, bounds[other]), "${choices[one]} at ${bounds[one]} covers ${choices[other]} at ${bounds[other]}")
            }
        }
        picture("card-questions-google-buttons")
    }

    private fun planNamesCarefulReviewOnlyOnTicks() {
        val plan = home("plan-careful-card")
        val approaches = strings(plan.getJSONArray("approaches"))
        val ticks = strings(plan.getJSONArray("ticks"))
        val step = plan.getString("step")
        val fold = plan.getString("fold")
        val opening = plan.getString("opening")
        showCard(plan.getString("title"))
        for (words in approaches + ticks) fact("The plan card shows \"$words\"") {
            requireThat(soon(20_000) { optionPlace(words) != null }, "The plan card's words: no \"$words\" among ${pageParts()}")
        }
        fact("Only the ticks name careful review") {
            // The iPhone counts the body's static texts; a group the chart names Careful review is no text of its own.
            val parts = pageParts().filter { it.kind == "TextView" && it.words.contains("careful review", ignoreCase = true) }
            requireThat(parts.map { it.words }.distinct().sorted() == ticks.sorted(), "Words naming careful review: $parts, not the ticks $ticks")
        }
        fact("The step shows once, in the body only") {
            requireWordsOnPage(step, "the plan's step")
            requireThat(allWords().count { it.first == step } == 1, "The step shows ${allWords().count { it.first == step }} times")
            requireAbsent(By.res("card-required-actions"), "The phone draws the plan's steps above its body too")
        }
        fact("Opening, question, ticks, step and fold run top to bottom") {
            requireWordsOnPage(fold, "the plan's folded section")
            val words = allWords()
            val order = listOf(opening, approaches[0], ticks[0], step, fold).map { want ->
                (words.firstOrNull { it.first == want }?.second ?: optionPlace(want))?.top ?: Int.MIN_VALUE
            }
            requireThat(order == order.sorted() && Int.MIN_VALUE !in order, "Opening, question, ticks, step and fold run out of order: $order")
        }
        picture("card-questions-plan-careful")
    }

    private fun batchSetupAddsTheTickedProject() {
        showCard(home("batch-setup-card").getString("title"))
        fact("The batch card lists both projects") {
            for (project in listOf("alpha-service", "beta-cli")) {
                requireThat(soon(20_000) { optionPlace(project) != null }, "The batch card's rows: no \"$project\" among ${pageParts()}")
            }
        }
        fact("The batch row carries its note") { requireWordsOnPage("Main service", "alpha-service's note") }
        picture("card-questions-batch-setup")
        var result: JSONObject? = null
        fact("Add projects with alpha-service at Quick and beta-cli unticked finishes the batch") {
            // Chrome names each row's tick by the row's whole label, and only on some draws also shows the label's own
            // words as a part, so the tick stands for the row's name the iPhone taps; a tap on either flips the tick.
            val alphaTick = tick("alpha-service")
            val betaTick = tick("beta-cli")
            reveal(alphaTick, "the alpha-service row")
            // Each row has its own Suggested line; alpha-service's is the one between its name and beta-cli's.
            fun alphaSuggested() = runCatching {
                val alpha = device.findObject(alphaTick).visibleBounds.top
                val beta = device.findObject(betaTick)?.visibleBounds?.top ?: Int.MAX_VALUE
                device.findObjects(By.textStartsWith("Suggested")).firstOrNull { it.visibleBounds.top in alpha..beta }
            }.getOrNull()
            requireThat(soon { alphaSuggested() != null }, "alpha-service's Suggested line never showed under its name: ${pageParts()}")
            alphaSuggested()!!.tapWhenStill()
            // With only alpha-service's settings open, the first Quick is its rigor.
            reveal(By.text("Quick"), "the Quick rigor in alpha-service's settings").tapWhenStill()
            reveal(betaTick, "the beta-cli row").tapWhenStill()
            requireSoon("Tapping beta-cli's row left its tick on") { runCatching { device.findObject(betaTick)?.isChecked == false }.getOrDefault(false) }
            foot(ADD, "Add projects")
            waitUntilEnabled(By.res(ADD), "Add projects")
            device.findObject(By.res(ADD)).tapWhenStill()
            requireSoon("Batch setup never finished", 20_000) {
                home("batch-setup-result", method = "GET").also { result = it }.optBoolean("done")
            }
        }
        fact("Only the ticked project is added, with the chosen setting") {
            val repos = objects(requireNotNull(result) { "The batch never answered" }.getJSONArray("repos"))
            requireThat(repos.size == 1, "Expected only the ticked project to be added: $repos")
            requireThat(repos[0].optString("name") == "alpha-service" && repos[0].optString("rigor") == "quick", "Added $repos")
        }
        fact("Both batch rows have their outcome") {
            val rows = objects(requireNotNull(result) { "The batch never answered" }.getJSONArray("rows"))
            requireThat(rows.map { it.optString("name") to it.optString("outcome") } == listOf("alpha-service" to "added", "beta-cli" to "not-ticked"), "Outcomes $rows")
        }
    }

    /**
     * Where an option's words are drawn. The iPhone reads them as the label's own text; Chrome names a choice by its whole
     * label, so a tag the card adds inside the label, such as Recommended, follows the words in the choice's name.
     */
    private fun optionPlace(words: String): Rect? =
        pageParts().firstOrNull { it.words == words || (it.kind in CONTROLS && it.words.startsWith("$words ")) }?.place

    /** A batch row's tick, named as `optionPlace` reads a choice: its project's name, then the tag its label adds. */
    private fun tick(project: String): BySelector = By.clazz("android.widget.CheckBox").textStartsWith(project)

    private companion object {
        const val COUNT = "card-answers"
        const val PREVIOUS = "card-question-previous"
        const val NEXT = "card-question-next"
        const val ADD = "card-action-add"
        val CONTROLS = setOf("CheckBox", "RadioButton", "Button", "ToggleButton", "Switch", "EditText", "Spinner")
    }
}
