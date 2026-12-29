package com.getinfinitary.app.journeys

import android.graphics.Point
import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `cards-merge` part (scripts/android-test-plan.ts), what the iPhone's `testMergeCard` checks: a press on a task
 * whose card waits shows that card on Home; a crewmate's revised merge card opens with its summary since the version
 * the captain saw, above the story, shows its task key, its thread on its back, its status line above its Merge, keeps typed words through Put aside,
 * which minimizes it on the computer, and sends the words with a choice; it shows the steps only the person can take
 * before the crew's, why only the person can, its risk sheet, its revised line and the writer of another task's line;
 * putting an answer aside never answers it, while the record's Done and the note's own Done, shown at the tap, do; hiding a question's record never ends it and
 * Decline ends it as answered, shown at the tap; an asked line folds and opens, and names the card a reply or a choice
 * came from, opening it live or past; a held card is never a page until it is released, and a reply under it
 * keeps it on the stage; a card read elsewhere leaves this phone's place, and a card read here is marked seen on the
 * computer; the chevrons go round past either end; an ended card's thread says what ended it and its Close takes it off
 * the stack; a closed card gives way to the card after it; and a thread read a dropped connection failed leaves no
 * out-of-reach words once back in reach.
 *
 * Data: the disposable test home's merge card with its revision and thread, two answer notes, a first mate question,
 * the asked card and the cards a reply and a choice came from,
 * a held card with its ready witness, the shared-seen pair, three and four first mate cards, and an ended card.
 * Completion: the computer records each choice, ending and seen mark the phone made, and the phone is back in reach
 * with changes on.
 */
@RunWith(AndroidJUnit4::class)
class CardsMergeJourney : Journey() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun mergeCard() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        mergeCardFromItsRow()
        answerPutAsideThenDone()
        questionHiddenThenDeclined()
        askedLine()
        onlyAReleasedCardIsAPage()
        seenElsewhereAndHere()
        chevronsGoRound()
        endedCardCloses("ended-card")
        endedCardCloses("task-ended-card")
        closedCardGivesWayToTheNext()
        threadReadAcrossDrop()
        theirPullRequest()
    }

    /**
     * INF-16705's approved plan, part 1, what the iPhone's `verifyTheirPullRequest` checks: the head of a merge card about
     * a contributor's pull request names its author, GitHub's longest handle at 39 characters, on its first line under
     * the bar, whose minus can still be pressed, its status line reads Review passed and Careful rigor, and Review carefully asks first since the author's own Careful record covers the version; Cancel
     * brings the choices back and sends nothing.
     * Part 2 of the plan: the story the author's own Infinitary wrote opens from its fold with the line saying the
     * words are unchecked and the author's pictures from the computer's own copies.
     */
    private fun theirPullRequest() {
        val fixture = home("their-card")
        val title = fixture.getString("title")
        val handle = fixture.getString("handle")
        showCard(title)
        cardTitle(title)
        val page = pageOf(title)
        val chip = requireVisible(inCard(page, "card-theirs"), "the chip naming whose pull request it is")
        assertTrue("The chip names the author\n${dump()}", chip.contentDescription.startsWith("@$handle's pull request"))
        val minus = requireVisible(inCard(page, "card-aside"), "the card's minus")
        assertTrue("The chip sits under the bar, clear of its controls\n${dump()}", chip.visibleBounds.top >= minus.visibleBounds.bottom)
        picture("their-pull-request-bar")
        // The author's own Careful record fills the status line as a careful review of the captain's own would.
        val line = statusLineAbove(page, "card-action-review-carefully")
        // The Review cell reads out its rest words, which say the author's record passed review, in place of its two words.
        val review = By.text(Pattern.compile("(?is).*\\breview passed\\b.*"))
        assertTrue("The status line reads Review passed\n${dump()}", line.findObject(review) != null)
        assertTrue("The status line reads Careful rigor\n${dump()}", line.findObject(By.textContains("Careful")) != null)
        picture("their-pull-request-status-line")
        val tall = requireVisible(By.res("card-action-review-carefully"), "Review carefully").visibleBounds.height()
        tap(By.res("card-action-review-carefully"))
        requireVisible(By.res("card-careful-cancel"), "the question's Cancel")
        requireVisible(
            By.text("@$handle's own Infinitary record says this version already passed a careful review. Review it carefully again anyway?"),
            "the question naming the author's record",
        )
        // Both buttons are one line in the same style as the choice they follow, so a shorter one is cut off by the card.
        val whole = CardNodes.waitUntil(WAIT_MS) {
            listOf("card-careful-cancel", "card-careful-confirm").all { placeOf(By.res(it))?.let { place -> place.height() >= tall } == true }
        }
        assertTrue("The question opens with both of its buttons whole\n${dump()}", whole)
        picture("their-pull-request-confirm")
        tap(By.res("card-careful-cancel"))
        requireVisible(By.res("card-action-review-carefully"), "the choices back after Cancel")
        requireAbsent(By.res("card-careful-cancel"), "Cancel sends nothing and the question goes")
        theirOwnStory(handle)
        questionShortOfTheEnd(tall)
    }

    private fun theirOwnStory(handle: String) {
        val story = By.textContains("@$handle's own story")
        val theirs = By.textContains("The footer cut its last word on narrow windows")
        reveal(story, "the fold holding the author's own story")
        requireAbsent(theirs, "The author's story starts closed")
        picture("their-own-story-closed")
        tap(story)
        reveal(theirs, "the author's Why")
        requireVisible(By.textContains("The app has not checked them."), "the line saying the words are unchecked")
        picture("their-own-story-open")
        // The pair is drawn as one picture only once both of the computer's copies load.
        val pair = {
            CardNodes.read(instrumentation).firstOrNull { it.description.endsWith("Before and After") || it.text.endsWith("Before and After") }?.bounds
        }
        assertTrue("The author's pictures draw as one\n${dump()}", CardNodes.waitUntil(20_000) { pair() != null })
        assertTrue("The author's pictures come into view\n${dump()}", CardNodes.reveal(device, pair) != null)
        picture("their-own-story-pictures")
    }

    /**
     * INF-16705's approved plan, part 1, Review carefully "should display a confirmation", which opens with its buttons
     * in view wherever the captain stopped reading. Data: the home's `their-long-card`, longer than a phone's room.
     * Reading it steps the top bar and the bottom row aside (docs/android/reading-nearly-full-screen.md); stopped just
     * short of its end, with the row part way back in and the card's edge risen with it, the question's buttons must
     * stand whole above the row.
     */
    private fun questionShortOfTheEnd(tall: Int) {
        val title = home("their-long-card").getString("title")
        showCard(title)
        cardTitle(title)
        waitForShownBodyRevealed(page = pageOf(title))
        val careful = By.res("card-action-review-carefully")
        val area = requireVisible(By.res("card-scroll"), "the long card's scroller").visibleBounds
        fun read(by: Int) {
            val from = area.centerY() + by / 2
            device.swipe(arrayOf(Point(area.centerX(), from), Point(area.centerX(), from - by), Point(area.centerX(), from - by)), 60)
            CardNodes.awaitSettled()
        }
        for (step in 0 until 40) {
            if (placeOf(careful)?.let { it.height() >= tall } == true) break
            read(dp(60))
        }
        // The row rides in over about 100 dp of the card's last scroll, so this stops it part way.
        read(dp(48))
        requireAbsent(By.res("settings-button"), "The top bar is still aside just short of the card's end")
        picture("their-pull-request-short-of-the-end")
        tap(careful)
        val clear = CardNodes.waitUntil(WAIT_MS) {
            val row = placeOf(By.res("message-box"))
            row != null && listOf("card-careful-cancel", "card-careful-confirm").all {
                placeOf(By.res(it))?.let { place -> place.height() >= tall && place.bottom <= row.top } == true
            }
        }
        assertTrue("The question's buttons open whole above the bottom row\n${dump()}", clear)
        picture("their-pull-request-short-of-the-end-confirm")
        tap(By.res("card-careful-cancel"))
        assertTrue("Cancel left the long card's question up\n${dump()}", waitForGone(By.res("card-careful-cancel")))
    }

    private fun mergeCardFromItsRow() {
        val fixture = home("merge-card")
        val title = fixture.getString("title")
        val words = fixture.getString("words")
        val taskId = fixture.getString("taskId")
        tab("tasks")
        val rowTop = requireVisible(By.res("task-$taskId"), "the merge card's task row").visibleBounds.top
        val waitingTop = requireVisible(By.res("group-waiting"), "the waiting group's heading").visibleBounds.top
        assertTrue("Its task waits on you\n${dump()}", waitingTop < rowTop)
        picture("tasks-ready-card")
        tap(By.res("task-$taskId"))
        cardTitle(title)
        requireVisible(By.res("tab-home").checked(true), "Home, where the ready card shows")
        requireAbsent(By.res("task-record-title"), "The row brings its card forward, not its record")
        val page = pageOf(title)
        requireVisible(inCard(page, "card-task-key").text(fixture.getString("key")), "the task's key in the card's bar")
        requireVisible(inCard(page, "card-aside"), "the card's minus")

        // The section's style sets the label in capitals, which the WebView may read out as drawn: match it in any case.
        val seenLabel = By.text(Pattern.compile(Pattern.quote(fixture.getString("sinceSeenLabel")), Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE))
        val summary = By.text(fixture.getString("sinceSeenSummary"))
        val story = By.text(fixture.getString("why"))
        reveal(summary, "the crewmate's summary since the version the captain saw", BODY_MS)
        reveal(story, "the story's Why")
        val labelTop = requireVisible(seenLabel, "the label naming the version the captain saw", 1_000).visibleBounds.top
        val summaryTop = requireVisible(summary, "the summary beside the story's Why", 1_000).visibleBounds.top
        val whyTop = requireVisible(story, "the story's Why beside the summary", 1_000).visibleBounds.top
        assertTrue("The label sits over the summary\n${dump()}", labelTop < summaryTop)
        assertTrue("The summary comes before the story's Why\n${dump()}", summaryTop < whyTop)
        picture("merge-card-since-seen")
        control(page, "card-action-merge", "Merge")
        statusLineAbove(page, "card-action-merge")
        picture("merge-card")

        // INF-3149, the person's steps before the crew's; INF-8391, both after the story, near the card's foot.
        // The reason ends the person's box and the crew's box follows it, so with the reason in view both boxes show, if
        // only in part on a small screen; each lead is then read on its own.
        reveal(By.text("Why only you: The crew cannot reach the noticeboard inside the harbour office.").hasAncestor(By.res(page)),
            "why only the person can take the step")
        val required = requireVisible(inCard(page, "card-required-actions"), "the steps only the person can take")
        val crew = requireVisible(inCard(page, "card-after-merge"), "the crew's steps")
        assertTrue("The person's steps come first\n${dump()}", required.visibleBounds.top < crew.visibleBounds.top)
        picture("merge-required-action-reason")
        reveal(By.text(fixture.getString("requiredLead")).hasAncestor(By.res(page)), "the lead of the steps only the person can take")
        reveal(By.text(fixture.getString("crewLead")).hasAncestor(By.res(page)), "the lead of the crew's steps")
        // The risk: seven dots at the card's head that open each dimension's words and the crewmate's why.
        CardNodes.toTop(device)
        control(page, "card-risk", "the card's risk dots").tapWhenStill()
        requireVisible(By.res("risk-blast").hasDescendant(By.textStartsWith(fixture.getString("blast"))), "the blast radius's words in the risk sheet")
        picture("merge-risk")
        tap(By.res("viewer-done"))
        assertTrue("Done left the risk sheet up\n${dump()}", waitForGone(By.res("risk-sheet")))
        reveal(inCard(page, "card-revised"), "the line saying when the card was revised")

        // The thread is on the card's back: the latest line at the face's foot turns the card over, and Card turns it
        // back to the face, which leaves the back undrawn.
        control(page, "thread-cue", "the thread's latest line on the card's face").tapWhenStill()
        requireVisible(By.res("card-back"), "the card's back")
        onTheBack(CREW_ANSWER, "the crewmate's answer on the thread")
        onTheBack(SURVEY_LINE, "the line another task's crewmate wrote on the thread")
        // INF-2225: a line another task's crewmate wrote names its true writer in the Mac's words.
        onTheBack(fixture.getString("threadContributor"), "the writer under the survey crewmate's line")
        picture("merge-thread")
        tap(By.res("thread-return"))
        assertTrue("Card left the card's back drawn\n${dump()}", waitForGone(By.res("card-back")))

        reveal(inCard(page, "card-reply"), "the reply field").text = words
        requireVisible(inCard(page, "card-reply").text(words), "the typed words in the reply")
        putAside(page, title)
        homeUntil("card-state", "Put aside minimizes the card on the computer", method = "GET") {
            it.optJSONObject("mergeCard")?.optBoolean("minimized") == true
        }
        seeText(READING_NOTE_WORDS, BODY_MS)
        home("show-titled", body = title)
        pageTo(title)
        reveal(inCard(page, "card-reply").text(words), "the typed words, kept through Put aside")

        val news = home("merge-news").getString("title")
        control(page, "card-action-later", "Not yet").tapWhenStill()
        assertTrue("Not yet left the card on Home\n${dump()}", leftHome(page))
        val past = homeUntil("card-state", "The computer recorded the choice", method = "GET") { !it.isNull("merge") }
            .getJSONObject("merge")
        assertEquals("The words in the reply went with the choice: $past", words,
            written(past.getJSONArray("answers"), fixture.getString("anythingElse")))
        pageTo(news)
        putAside(pageOf(news), news)
    }

    private fun answerPutAsideThenDone() {
        val fixture = home("answer-note-fixture")
        val title = fixture.getString("title")
        val taskId = fixture.getString("taskId")
        val cardId = fixture.getString("id")
        pageTo(title)
        val page = pageOf(title)
        assertEquals("The answer note's one button\n${dump()}", DONE, label(reveal(inCard(page, "note-done"), "the note's Done")))
        reveal(By.text(fixture.getString("answerText")), "the answer's words", BODY_MS)
        putAside(page, title)
        // The card leaves at the tap, before the computer answers, so its task is read once the computer has it aside.
        homeUntil("card-state", "Put aside minimizes the answer on the computer", method = "GET") { minimized(it, cardId) }
        val aside = answerState(taskId)
        assertEquals("Put aside never answers the task: $aside", "active", aside.getString("status"))
        assertTrue("The answer stays open: $aside", aside.getBoolean("cardOpen"))
        assertTrue("Its task still waits on you: $aside", aside.getBoolean("ready"))

        home("show-titled", body = title)
        pageTo(title)
        reveal(inCard(page, "note-done"), "the note's Done, back with its card")
        openRecord(taskId)
        requireVisible(By.res("record-answer-done").enabled(true), "the record's Done")
        closeRecord()
        val hidden = answerState(taskId)
        assertEquals("Hiding the record never answers its task: $hidden", "active", hidden.getString("status"))
        assertTrue("Its task still waits on you: $hidden", hidden.getBoolean("ready"))
        tab("home")
        pageTo(title)
        openRecord(taskId)
        tap(By.res("record-answer-done").enabled(true))
        assertTrue("The record's Done stayed after its press\n${dump()}", waitForGone(By.res("record-answer-done")))
        val completed = answerState(taskId, expected = "done")
        assertEquals("The record's Done answers the task: $completed", "done", completed.getString("status"))
        assertEquals("answered", completed.getString("reason"))
        assertFalse("The answered task waits on no one: $completed", completed.getBoolean("ready"))
        closeRecord()
        tab("home")

        val next = home("answer-note-fixture")
        val nextTitle = next.getString("title")
        val nextTaskId = next.getString("taskId")
        pageTo(nextTitle)
        val nextPage = pageOf(nextTitle)
        assertEquals("The answer note's one button\n${dump()}", DONE, label(reveal(inCard(nextPage, "note-done"), "the note's Done")))
        val dones = device.findObjects(By.clickable(true).hasAncestor(By.res(nextPage))).count { label(it) == DONE }
        assertEquals("The note draws one Done\n${dump()}", 1, dones)
        home("hold-card-action", body = """{"channel":"inf:cards:note-done"}""")
        control(nextPage, "note-done", "the note's Done").tapWhenStill()
        home("card-action-held")
        assertTrue("Done puts the answer away at the tap\n${dump()}", leftHome(nextPage))
        val pending = answerState(nextTaskId)
        assertEquals("The answer shown at the tap is not the computer's receipt: $pending", "active", pending.getString("status"))
        assertTrue("Its task still waits on you until the computer answers: $pending", pending.getBoolean("ready"))
        home("release-card-action")
        val answered = answerState(nextTaskId, expected = "done")
        assertEquals("The note's Done answers the task: $answered", "done", answered.getString("status"))
        assertEquals("answered", answered.getString("reason"))
        assertFalse("The answered task waits on no one: $answered", answered.getBoolean("ready"))
    }

    private fun questionHiddenThenDeclined() {
        val fixture = home("question-record-fixture")
        val taskId = fixture.getString("taskId")
        val cardId = fixture.getString("cardId")
        tab("tasks")
        tap(By.res("task-$taskId"))
        requireVisible(By.res("dismiss-question"), "the record's Decline, opened from the first mate question's row")
        closeRecord()
        val hidden = questionState(taskId, cardId)
        assertEquals("Hiding the record never ends its question: $hidden", "open", hidden.getString("status"))
        assertTrue("An open question has no ending: $hidden", hidden.isNull("reason"))
        assertTrue("The question's card stays on the stack: $hidden", hidden.getBoolean("cardOnStack"))
        assertEquals("Hiding the record runs no move: $hidden", 0, hidden.getJSONArray("runs").length())

        tap(By.res("task-$taskId"))
        requireVisible(By.res("dismiss-question").enabled(true), "the record's Decline")
        home("hold-card-action", body = """{"channel":"inf:task:run"}""")
        tap(By.res("dismiss-question"))
        home("card-action-held")
        assertTrue("Decline shows at the tap, before the computer answers\n${dump()}", waitForGone(By.res("dismiss-question")))
        val pending = questionState(taskId, cardId)
        assertEquals("A Decline shown at the tap is not the computer's recorded ending: $pending", "open", pending.getString("status"))
        picture("question-dismiss-at-tap")
        home("release-card-action")
        val ended = questionState(taskId, cardId, expected = "done")
        assertEquals("Decline ends the question: $ended", "done", ended.getString("status"))
        assertEquals("answered", ended.getString("reason"))
        assertFalse("The declined question's card leaves the stack: $ended", ended.getBoolean("cardOnStack"))
        val runs = ended.getJSONArray("runs")
        assertEquals("One move ended the question: $ended", 1, runs.length())
        assertEquals("dismiss-question", runs.getJSONObject(0).getString("move"))
        assertEquals("captain", runs.getJSONObject(0).getJSONObject("actor").getString("kind"))
        closeRecord()
        tab("home")
    }

    /**
     * INF-1610: a card about the person's message names it under its title, and INF-1963: the bubble opens and folds on
     * its own press. Issue #618: a card made from a reply or a choice names the card it came from, and a press on that
     * line opens it, as a live card on the row or, once closed, as a past card.
     */
    private fun askedLine() {
        val title = home("asked-card").getString("title")
        pageTo(title)
        val page = pageOf(title)
        val line = reveal(inCard(page, "card-asked"), "the asked line under the card's title")
        val label = requireVisible(inCard(page, "card-asked-label"), "who asked and when").text.orEmpty()
        assertTrue(label, label.startsWith("You asked · "))
        val folded = line.visibleBounds.height()
        picture("card-asked-folded")
        requireVisible(inCard(page, "card-asked-toggle"), "the folded bubble").tapWhenStill()
        eventually("The bubble opens the whole message\n${dump()}") {
            device.findObject(inCard(page, "card-asked"))?.takeIf { it.visibleBounds.height() > folded * 2 }
        }
        picture("card-asked-open")
        requireVisible(inCard(page, "card-asked-toggle"), "the open bubble").tapWhenStill()
        eventually("The bubble folds again\n${dump()}") {
            device.findObject(inCard(page, "card-asked"))?.takeIf { kotlin.math.abs(it.visibleBounds.height() - folded) <= 2 }
        }
        putAside(page, title)

        val origins = home("asked-origin-cards")
        val replyTitle = origins.getString("replyTitle")
        val openSource = origins.getString("openSourceTitle")
        val choseTitle = origins.getString("choseTitle")
        val closedSource = origins.getString("closedSourceTitle")
        pageTo(replyTitle)
        val replied = requireVisible(inCard(pageOf(replyTitle), "card-asked-label"), "the line naming the card replied on")
        assertTrue(replied.text, replied.text.orEmpty().startsWith("You replied on “$openSource” · "))
        picture("card-asked-replied")
        replied.tapWhenStill()
        cardTitle(openSource)
        picture("card-asked-replied-opened-live")
        putAside(pageOf(openSource), openSource)
        pageTo(replyTitle)
        putAside(pageOf(replyTitle), replyTitle)

        pageTo(choseTitle)
        val chose = requireVisible(inCard(pageOf(choseTitle), "card-asked-label"), "the line naming the card chosen on")
        assertTrue(chose.text, chose.text.orEmpty().startsWith("You chose on “$closedSource” · "))
        chose.tapWhenStill()
        cardTitle(closedSource)
        requireVisible(By.res("past-ending"), "the closed source card standing alone as a past card")
        picture("card-asked-chose-opened-past")
        tap(By.res("card-aside"))
        cardTitle(choseTitle)
        putAside(pageOf(choseTitle), choseTitle)
    }

    private fun onlyAReleasedCardIsAPage() {
        val fixture = home("held-card-fixture")
        val held = fixture.getString("held")
        val ready = fixture.getString("ready")
        pageTo(ready)
        picture("card-readiness-waiting-with-ready-sibling")
        // A stage of one card draws no pager, so a held card that became a page would draw one.
        requireAbsent(By.res("card-pager"), "A held card is not a page")
        requireAbsent(By.res("card-title").text(held), "A held card is not on the stage")
        putAside(pageOf(ready), ready)
        requireVisible(By.res("crew-scene"), "the crew on the empty stage")
        requireAbsent(By.res("card-pager"), "Only the held card remains, so the stage and pager are empty")
        requireAbsent(By.res("card-title"), "Only the held card remains, so the stage and pager are empty")
        picture("card-readiness-waiting")

        home("release-held-card")
        cardTitle(held)
        seeText(HELD_WORDS, BODY_MS)
        requireAbsent(By.res("card-pager"), "The released card is the stage's one page")
        picture("card-readiness-released")
        home("replied-under-card")
        seeText(ANSWERING_WORDS, BODY_MS)
        cardTitle(held)
        requireAbsent(By.res("card-pager"), "A reply leaves its card the stage's one page")
        picture("card-readiness-replied-under")
        home("release-held-card")
        seeText(HELD_WORDS, BODY_MS)
        val page = pageOf(held)
        control(page, "card-action-keep", "Keep").tapWhenStill()
        assertTrue("Keep left the card on Home\n${dump()}", leftHome(page))
        homeUntil("readiness-state", "The home accepted the released card's choice", method = "GET") {
            it.optJSONObject("card")?.optJSONObject("ending")?.optString("actionId") == "keep"
        }
        requireAbsent(By.res("change-notice"), "The released card's choice was not refused")
    }

    private fun seenElsewhereAndHere() {
        val fixture = home("shared-seen-fixture")
        val leader = fixture.getString("leader")
        val target = fixture.getString("target")
        pageTo(leader)
        home("shared-seen-mark")
        cardTitle(leader)
        picture("shared-seen-read-elsewhere")
        home("shared-seen-answer")
        pageTo(target)
        val read = home("shared-seen-wait")
        assertTrue("The phone's reading reached the computer: $read", read.getJSONObject("card").getBoolean("currentUpdateSeen"))
        waitForRow(target) { place() == "2 of 2" }
        picture("shared-seen-phone-read")
    }

    private fun chevronsGoRound() {
        val titles = strings(home("pager-ring-fixture").getJSONArray("titles"))
        assertEquals("The ring holds three cards: $titles", 3, titles.size)
        pageTo(titles[0])
        waitForRow(titles[0]) { place() == "1 of 3" }
        chevron(next = true)
        waitForRow(titles[1]) { place() == "2 of 3" }
        chevron(next = true)
        waitForRow(titles[2]) { place() == "3 of 3" }
        picture("pager-ring-last")
        chevron(next = true)
        waitForRow(titles[0]) { place() == "1 of 3" }
        chevron(next = false)
        waitForRow(titles[2]) { place() == "3 of 3" }
    }

    private fun endedCardCloses(ended: String) {
        val fixture = home("$ended-fixture")
        val id = fixture.getString("id")
        val title = fixture.getString("title")
        pageTo(title)
        val page = pageOf(title)
        assertEquals("The ended card's one button\n${dump()}", fixture.getString("close"),
            label(reveal(inCard(page, "note-done"), "the ended card's Close")))
        requireAbsent(inCard(page, "card-action-build"), "An ended card keeps none of its choices")
        control(page, "thread-cue", "the ended card's latest line on its face").tapWhenStill()
        requireVisible(By.res("card-back"), "the ended card's back")
        onTheBack(fixture.getString("line"), "the line saying what ended the card")
        picture("$ended-thread")
        tap(By.res("thread-return"))
        assertTrue("Card left the ended card's back drawn\n${dump()}", waitForGone(By.res("card-back")))
        picture(ended)
        control(page, "note-done", "the ended card's Close").tapWhenStill()
        assertTrue("Close left the ended card on Home\n${dump()}", leftHome(page))
        homeUntil("ended-card-state", "Close took the ended card off the stack", body = JSONObject().put("id", id).toString()) {
            !it.optBoolean("ended", true) && !it.optBoolean("open", true)
        }
    }

    private fun closedCardGivesWayToTheNext() {
        val titles = strings(home("next-card-fixture").getJSONArray("titles"))
        assertEquals("The fixture raises four cards: $titles", 4, titles.size)
        for (title in titles) {
            pageTo(title)
            home("seen-wait", body = title)
        }
        pageTo(titles[1])
        val closing = pageOf(titles[1])
        home("close-titled", body = titles[1])
        assertTrue("The closed card stayed on Home\n${dump()}", leftHome(closing))
        waitForRow(titles[2]) { place() == "2 of 3" }
        picture("next-after-middle-close")
    }

    private fun threadReadAcrossDrop() {
        val title = requireVisible(By.res("card-title"), "a card on the stage").text.orEmpty()
        val page = pageOf(title)
        toCardEnd()
        requireVisible(inCard(page, "card-reply"), "the reply row at the card's end")
        requireAbsent(By.res("changes-off"), "No out-of-reach words on the card before the connection drops")
        // The shown reach keeps In reach through its grace after the last word heard (PhoneSession.PATIENCE_MS), and
        // only a return from Out of reach reads the shown card's thread again, so each drop lasts until the reach line
        // says Out of reach.
        home("hold-card-action", body = THREAD_HOLD)
        home("offline")
        requireVisible(By.res("reach-line"), "the reach line saying out of reach", OUT_OF_REACH_WAIT_MS)
        home("online")
        backInReach()
        home("card-action-held")
        // The connection ends while that thread read is out, so the phone fails it.
        home("offline")
        home("release-card-action")
        home("hold-card-action", body = THREAD_HOLD)
        requireVisible(By.res("reach-line"), "the reach line saying out of reach", OUT_OF_REACH_WAIT_MS)
        reveal(inCard(page, "changes-off"), "the card's out-of-reach words while the computer is away")
        home("online")
        backInReach()
        home("card-action-held")
        home("release-card-action")
        toCardEnd()
        requireVisible(inCard(page, "card-reply"), "the reply row at the card's end, back in reach")
        assertTrue("The card kept its out-of-reach words once back in reach\n${dump()}", waitForGone(By.res("changes-off")))
        picture("card-thread-read-across-drop")
        requireAbsent(By.res("changes-off"), "A thread read the drop failed leaves no out-of-reach words once in reach")
    }

    /**
     * The id-named page of the shown card, `card-<id>`, read from the title it holds: it holds the card's bar and its
     * scroller, `card-scroll`, which every card shares as a name. The neighbours' edges sit beside the shown card, so
     * its controls are looked for inside this page, which keeps its name while the card scrolls.
     */
    private fun pageOf(title: String): String {
        var node: UiObject2? = requireVisible(By.res("card-title").text(title), "the card titled $title").parent
        repeat(MOST_LEVELS) {
            val name = node?.resourceName
            if (name != null && name.startsWith("card-") && name !in LAYOUT_TAGS) return name
            node = node?.parent
        }
        throw AssertionError("The card titled $title sits in no card's column\n${dump()}")
    }

    /**
     * The card titled so, reached through the pager's chevrons. The pager is read afresh for each press: cards arriving
     * from the computer redraw it between a read and a press, which the harness's showCard does not survive. A card put
     * aside and shown again keeps the place it was read at, so a shown card with no title in view is read at its top
     * first, as showCard does (`CardNodes.toTop`).
     */
    private fun pageTo(title: String) {
        val shown = By.res("card-title").text(title)
        repeat(MOST_PRESSES) {
            if (device.wait(Until.hasObject(shown), 1_500)) return
            if (!device.hasObject(By.res("card-title")) && CardNodes.toTop(device) && device.hasObject(shown)) return
            runCatching { device.findObject(By.res("card-pager"))?.children?.lastOrNull { it.isClickable }?.tapWhenStill() }
            CardNodes.awaitSettled()
        }
        if (!device.hasObject(shown)) throw AssertionError("The card titled $title never came to the stage\n${dump()}")
    }

    private fun inCard(page: String, tag: String): BySelector = By.res(tag).hasAncestor(By.res(page))

    /**
     * INF-1524 on Android, what the iPhone's `card-facts` check reads: the host's status line, which the body's page splits
     * off a merge card, draws its words in the card's foot, above the choice `choice`. Compose's `card-facts` tag never
     * reaches the WebView it holds, so the line is the card's lower WebView with words in it, below the body's.
     */
    private fun statusLineAbove(page: String, choice: String): UiObject2 {
        val below = control(page, choice, "the choice under the status line")
        val line = eventually("Never showed above the choices: the merge card's status line", WAIT_MS) {
            runCatching {
                device.findObjects(By.clazz("android.webkit.WebView").hasAncestor(By.res(page)))
                    .filter { it.findObject(By.text(Pattern.compile(".*\\S.*"))) != null }
                    .takeIf { it.size >= 2 }?.maxByOrNull { it.visibleBounds.top }
            }.getOrNull()
        }
        assertTrue("The status line sits above the choices\n${dump()}", line.visibleBounds.bottom <= below.visibleBounds.top)
        return line
    }

    /**
     * Finds the line on the card's back, scrolling its thread up from the foot it opens at and then down: UiAutomator
     * reads only what is on the screen.
     */
    private fun onTheBack(words: String, why: String): UiObject2 {
        val line = By.text(words).hasAncestor(By.res("card-back"))
        waitFor(line, 2_000)?.let { return it }
        for (direction in listOf(Direction.UP, Direction.DOWN)) {
            for (step in 0 until MOST_SCROLLS) {
                device.findObject(line)?.let { return it }
                val thread = device.findObject(By.res("card-thread")) ?: break
                if (!thread.scroll(direction, 0.5f)) break
            }
        }
        return requireVisible(line, why, 2_000)
    }

    /**
     * Finds what matches, scrolling the shown card down and then up until its middle, where a press lands, is on the card
     * (`onCard`): UiAutomator reads only what is on the screen. The swipe runs down the card's own edge, outside the body's
     * WebView, whose range input moves to wherever a touch lands, and a scroll counts only when the words on the card moved.
     */
    private fun reveal(selector: BySelector, why: String, timeout: Long = 2_000): UiObject2 {
        waitFor(selector, timeout)
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until MOST_SCROLLS) {
                onCard(selector)?.let { return it }
                if (!scrollCard(direction)) break
            }
        }
        return eventually("Never showed inside the shown card: $why", 2_000) { onCard(selector) }
    }

    /**
     * The match whose middle lies inside the shown card's scroller, or for a match outside the scroller, such as the
     * minus on the bar that stays above it, inside the card's page. Compose widens a control's bounds to its minimum
     * touch target past the scroller's clip, so a choice just under the card's foot reads as shown, a few pixels tall
     * and wholly below the scroller; UiAutomator then leaves those bounds untrimmed, and a press at their middle lands on
     * the pager under the card.
     */
    private fun onCard(selector: BySelector): UiObject2? = runCatching {
        val scroller = shownColumn() ?: return null
        val scrolled = scroller.findObjects(selector)
        scrolled.firstOrNull { middleIn(it, scroller) }
            ?: scroller.parent?.let { page -> page.findObjects(selector).firstOrNull { it !in scrolled && middleIn(it, page) } }
    }.getOrNull()

    private fun middleIn(node: UiObject2, area: UiObject2): Boolean {
        val bounds = node.visibleBounds
        return !bounds.isEmpty && area.visibleBounds.contains(bounds.centerX(), bounds.centerY())
    }

    private fun scrollCard(direction: Direction): Boolean {
        if (!CardNodes.canScroll(instrumentation, forward = direction == Direction.DOWN)) return false
        val column = shownColumn() ?: return false
        val bounds = column.visibleBounds
        val before = shownWords(column)
        val x = bounds.left + dp(6)
        val low = bounds.top + bounds.height() * 3 / 4
        val high = bounds.top + bounds.height() / 4
        if (direction == Direction.DOWN) device.swipe(x, low, x, high, 60) else device.swipe(x, high, x, low, 60)
        CardNodes.awaitSettled()
        return shownWords(shownColumn() ?: return false) != before
    }

    /**
     * The shown card's own column: the widest scroll view on the row. It is read by its class, since a column whose
     * content still fits, such as one whose body has not drawn, reads as not scrollable.
     */
    private fun shownColumn(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.clazz("android.widget.ScrollView"))
            ?.filter { it.resourceName != "card-row" }
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    private fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(ANY_WORDS)).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    /** The card scrolled to its end, so the reply row and the words under it are on the screen when they are drawn. */
    private fun toCardEnd() {
        repeat(MOST_SCROLLS) { if (!scrollCard(Direction.DOWN)) return }
    }

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    private fun control(page: String, tag: String, what: String): UiObject2 {
        waitForShownBodyRevealed(page = page)
        val selector = inCard(page, tag).enabled(true)
        return withLatest(what, find = { reveal(selector, what, WAIT_MS) }) { it.whenStill(pixels = true) }
    }

    private fun putAside(page: String, title: String) {
        reveal(inCard(page, "card-aside"), "the minus on $title").tapWhenStill()
        assertTrue("The minus left $title on Home\n${dump()}", leftHome(page))
    }

    /**
     * Whether the card's page, `card-<id>`, left the row. The title is no witness: it scrolls with the card, so a card
     * scrolled to its foot shows no title while it stays, and a press that missed would read as one that took.
     */
    private fun leftHome(page: String): Boolean = waitForGone(By.res(page))

    /** A control's words: Compose reports a button's words on the text drawn inside it, not on the button. */
    private fun label(control: UiObject2): String? =
        control.text?.takeIf { it.isNotEmpty() } ?: control.findObject(By.text(ANY_WORDS))?.text

    /** The record from the task's row, through the long press's Open record, as the row's press shows its card. */
    private fun openRecord(taskId: String) {
        tab("tasks")
        requireVisible(By.res("task-$taskId"), "the task's row").holdWhenStill()
        tap(By.text(OPEN_RECORD))
        requireVisible(By.res("task-record-title"), "the task's record")
    }

    /**
     * Hides the record with its back chevron. A card that reached the stage while Home showed another raises the new-card
     * notice, which floats over Tasks in the chevron's band until it is read, opened or swiped away (INF-13587); one over
     * the chevron is swiped away first, since a tap there opens that card on Home.
     */
    private fun closeRecord() {
        val back = requireVisible(By.res("record-back"), "the record's back chevron").visibleBounds
        device.findObject(By.res("phone-notice"))?.visibleBounds?.takeIf { Rect.intersects(it, back) }?.let { notice ->
            device.swipe(notice.centerX(), notice.centerY(), notice.centerX(), notice.centerY() - dp(80), 20)
            assertTrue("The new-card notice stayed after a swipe up\n${dump()}", waitForGone(By.res("phone-notice")))
        }
        tap(By.res("record-back"))
        assertTrue("The record stayed open\n${dump()}", waitForGone(By.res("task-record-title")))
    }

    private fun answerState(taskId: String, expected: String? = null): JSONObject =
        home("answer-note-state", body = JSONObject().put("taskId", taskId).apply { if (expected != null) put("expectedStatus", expected) }.toString())

    private fun questionState(taskId: String, cardId: String, expected: String? = null): JSONObject =
        home("question-record-state", body = JSONObject().put("taskId", taskId).put("cardId", cardId)
            .apply { if (expected != null) put("expectedStatus", expected) }.toString())

    private fun minimized(state: JSONObject, cardId: String): Boolean {
        val cards = state.getJSONArray("cards")
        return (0 until cards.length()).map { cards.getJSONObject(it) }.any { it.optString("id") == cardId && it.optBoolean("minimized") }
    }

    private fun written(answers: JSONArray, name: String): String? {
        for (index in 0 until answers.length()) {
            val answer = answers.getJSONObject(index)
            if (answer.optString("name") == name) return answer.optString("written")
        }
        return null
    }

    private fun strings(values: JSONArray): List<String> = (0 until values.length()).map { values.getString(it) }

    /** The computer is in reach once the reach line goes: it shows while out of reach, reaching or catching up. */
    private fun backInReach() {
        assertTrue("The computer never came back in reach\n${dump()}", waitForGone(By.res("reach-line"), BACK_IN_REACH_MS))
    }

    /** The pager's "N of M", read fresh. */
    private fun place(): String? =
        runCatching { device.findObject(By.res("card-pager"))?.findObject(By.text(Pattern.compile("\\d+ of \\d+")))?.text }.getOrNull()

    private fun chevron(next: Boolean) {
        // The count between them opens the stack's menu, a press of its own.
        val chevrons = requireVisible(By.res("card-pager"), "the pager").children.filter { it.isClickable && it.resourceName != "card-pager-count" }
        assertEquals("The pager has its two chevrons\n${dump()}", 2, chevrons.size)
        (if (next) chevrons.last() else chevrons.first()).tapWhenStill()
    }

    /** Asks the home until its answer passes `check`, failing with the last answer. */
    private fun homeUntil(command: String, why: String, method: String = "POST", body: String? = null, check: (JSONObject) -> Boolean): JSONObject {
        val said = CardNodes.observe(WAIT_MS, { home(command, method, body) }, until = check)
        if (!check(said)) throw AssertionError("$why: $said")
        return said
    }

    private companion object {
        /** The merge card's thread lines (tests/helpers/phoneHome.ts, "merge-card"). */
        const val CREW_ANSWER = "Yes: the chart keeps it clear at every tide."
        const val SURVEY_LINE = "The survey boat checked the evening tide marks; they match the chart."
        /** The join note's body (tests/helpers/phoneHome.ts). */
        const val READING_NOTE_WORDS = "This card belongs to the disposable test home."
        /** The held card's body, and its body while its author answers (tests/helpers/phoneHome.ts, "held-card-fixture"). */
        const val HELD_WORDS = "The harbour survey is ready for your choice."
        const val ANSWERING_WORDS = "The surveyor is answering your harbour question."
        /** English words from strings.xml: `phoneRowMoveOpenRecord` and an answer note's `noteDone` label. */
        const val OPEN_RECORD = "Open record"
        const val DONE = "Done"
        const val THREAD_HOLD = """{"channel":"inf:cards:thread"}"""
        /** A card's body loads its WebView page first, as the iPhone's 20-second wait allows. */
        const val BODY_MS = 20_000L
        const val OUT_OF_REACH_WAIT_MS = 40_000L
        /** The redial's longest wait, 14 seconds, its 10-second dial and the catch-up after it. */
        const val BACK_IN_REACH_MS = 40_000L
        const val MOST_SCROLLS = 12
        const val MOST_LEVELS = 4
        /** Tags that start like a card's id but name the pager and the scroller every card holds (HomeScreen.kt). */
        val LAYOUT_TAGS = setOf("card-row", "card-scroll")
        const val MOST_PRESSES = 16
        val ANY_WORDS: Pattern = Pattern.compile(".+", Pattern.DOTALL)
    }
}
