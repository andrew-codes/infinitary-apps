package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import com.getinfinitary.kit.PhoneMessages
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `project-filter-cards` part (scripts/android-test-plan.ts), what the iPhone's `testProjectFilterCards` checks: while
 * the phone is focused on a project, Home holds back the cards about other projects' tasks; picking All projects brings
 * them back in their place, the one that arrived while held still new; the new-card notice's tap shows a held card
 * without moving the focus, until the focus changes.
 *
 * Data: the project-filter part's three projects (tests/helpers/phoneProjectFilter.ts), with the test home's note about no
 * task and south-pier's decision on Home, and two later south-pier decisions the home sends while the phone is focused on
 * north-pier.
 * Completion: focused on north-pier, Home shows the note alone and the focus row one task waiting elsewhere; a south-pier
 * card that arrives then adds nothing to Home; All projects counts every card, the late one as new; the notice of a card
 * that arrived while held shows it on Home, ready to answer, with the focus still on north-pier; after the × and
 * north-pier again, that card is held once more. Android's pager shows only for two cards or more, so the iPhone's
 * "1 of 1" is a lone card with no pager here.
 */
@RunWith(AndroidJUnit4::class)
class ProjectFilterCardsJourney : Journey() {
    // Facts no later step stands on are gathered and failed together at the end, as XCTest goes on past a failed
    // XCTAssert, so one run shows every fact the app misses.
    private val problems = mutableListOf<String>()

    @Test fun holdsOtherProjectsCardsBack() {
        try {
            checkHeldCards()
        } catch (stop: Throwable) {
            if (problems.isEmpty()) throw stop
            val said = if (stop is AssertionError) stop.message else stop.toString()
            throw AssertionError("$said\n\nFound before it:\n${problems.joinToString("\n\n")}", stop)
        }
        if (problems.isNotEmpty()) fail(problems.joinToString("\n\n"))
    }

    private fun checkHeldCards() {
        launchFresh()
        join()
        val fixture = home("project-filter-fixture")
        val projects = fixture.getJSONArray("projects")
        val north = projects.getJSONObject(0).getString("id")
        val northName = projects.getJSONObject(0).getString("name")
        requireVisible(By.res("project-filter"), "Two projects or more: Filter shows", 20_000)

        // At All projects Home holds the note and south-pier's decision; both are read, so the decision comes back seen.
        // Each is read only once it takes the stage, and the stack may open on either, so the part shows each in turn
        // and waits for the home's mark of it.
        pager(" of 2", "Home counts the note and the decision")
        val decision = showCardWhere("South-pier's decision takes the stage") { it.contains("south pier") }
        home("seen-wait", body = decision)
        val note = showCardWhere("The note takes the stage") { !it.contains("south pier") }
        home("seen-wait", body = note)
        expect(waitForGone(By.res("card-new")), "Both cards are read")
        showCardWhere("South-pier's decision takes the stage again") { it == decision }
        picture("1-home-all-projects")

        // Focused on north-pier, south-pier's decision leaves Home; the note about no task stays.
        pickInFilter(north)
        requireVisible(By.res("focus-row").hasDescendant(By.textStartsWith(northName)), "the focus row naming $northName", 20_000)
        lone(note, "Home shows the note alone: south-pier's decision is held back")
        picture("2-home-focused")
        val waiting = requireVisible(By.res("focus-elsewhere"), "what waits elsewhere").text
        expect(waiting == PhoneMessages.`phoneFilterWaitingElsewhere`(1), "The focus row counts the held decision's task, not \"$waiting\"")

        // A south-pier card that arrives while held adds nothing to Home. Its notice on Tasks says the phone has it.
        val post = home("project-filter-card-post").getString("title")
        tab("tasks")
        expect(notice(post), "The held card's notice shows on Tasks, naming \"$post\"")
        tab("home")
        lone(note, "The held arrival adds no card")
        expect(!exists(By.res("card-new")), "The held arrival adds no NEW count")

        // All projects brings both back in their place: the decision read before stays read, the arrival comes back new.
        pickInFilter("all")
        requireGone(By.res("focus-row"), "All projects lets the focus go")
        pager(" of 3", "All projects counts every card")
        val fresh = waitFor(By.res("card-new"))
        expect(fresh != null, "The card that arrived while held comes back new")
        if (fresh != null) expect(textOf(By.res("card-new")) == PhoneMessages.`uiCardStackNew`(1), "Only the arrival is new; the decision read before comes back read")
        picture("3-home-all-projects-again")

        // Focused again on Tasks, a new south-pier card's notice shows it on Home, and the focus stays on north-pier.
        pickInFilter(north)
        lone(note, "Focused on north-pier again, Home holds south-pier's cards back")
        tab("tasks")
        val hour = home("project-filter-card-hour").getString("title")
        if (notice(hour, 20_000)) {
            tap(By.res("phone-notice"))
            requireVisible(By.res("card-title").textContains(hour), "The notice's tap shows the held card")
            expect(exists(By.res("focus-row").hasDescendant(By.textStartsWith(northName))), "The focus stays on north-pier")
            pager(" of 2", "Only the card pointed at comes through")
            expect(waitFor(By.res("card-action-first").enabled(true)) != null, "The pointed card draws its body and takes a choice")
            picture("4-home-pointed")
        } else {
            expect(false, "The new card's notice shows on Tasks, naming \"$hour\", and its tap shows the held card on Home")
            tab("home")
        }

        // Show all projects, then north-pier again: the card pointed at is held once more.
        tap(By.res("focus-clear"))
        pager(" of 4", "All projects counts the four cards")
        pickInFilter(north)
        requireGone(By.res("card-title").textContains(hour), "A new focus holds the pointed card again")
        lone(note, "Focused on north-pier, Home shows the note alone")
        tap(By.res("focus-clear"))
        requireGone(By.res("focus-row"), "The × lets the focus go")
    }

    /**
     * Picks `id` (a project's id, or `all`) in the Filter sheet, which closes on the pick. A small screen shows the sheet's
     * first rows alone, so the row is scrolled to as a person scrolls down it.
     */
    private fun pickInFilter(id: String) {
        tap(By.res("project-filter"))
        requireVisible(By.res("filter-sheet"), "Filter opens")
        val row = By.res("filter-$id")
        sheetRow(row, "the Filter sheet's row for $id").tapWhenStill()
        requireGone(row, "A pick closes the sheet")
    }

    /** Waits for the pager to end with `count`, such as " of 3", and fails with the screen when it never does. */
    private fun pager(count: String, why: String) {
        requireVisible(By.res("card-pager").hasDescendant(By.textEndsWith(count)), "$why: the pager reads \"…$count\"")
    }

    /** One card on Home, titled `title`, with no pager: the iPhone's "1 of 1". */
    private fun lone(title: String, why: String) {
        if (!waitForGone(By.res("card-pager"))) fail("$why: the pager leaves\n${dump()}")
        requireVisible(By.res("card-title").text(title), why)
    }

    /** Pages to the card whose title passes `which`, the way a person pages, and returns that title. */
    private fun showCardWhere(why: String, which: (String) -> Boolean): String {
        repeat(MOST_CARDS) {
            val shown = shownTitle()
            if (shown != null && which(shown)) return shown
            val pager = waitFor(By.res("card-pager"), 2_000) ?: return@repeat
            pager.children.lastOrNull { it.isClickable }?.tapWhenStill()
            CardNodes.awaitSettled()
        }
        fail("$why\n${dump()}")
        error("unreachable")
    }

    /**
     * The title of the card on the stage. The row also draws its neighbours' edges, whose titles are in the tree too, so
     * the shown card is the one whose title shows widest.
     */
    private fun shownTitle(): String? = runCatching {
        waitFor(By.res("card-title"), 5_000)
        device.findObjects(By.res("card-title")).maxByOrNull { it.visibleBounds.width() }?.text
    }.getOrNull()

    /** True once the new-card notice, the iPhone's `phone-notice`, names `title`. */
    private fun notice(title: String, timeout: Long = WAIT_MS): Boolean {
        return CardNodes.waitUntil(timeout) {
            exists(By.res("phone-notice").hasDescendant(By.textContains(title))) || exists(By.res("phone-notice").textContains(title))
        }
    }

    /** The words a control says: the NEW count keeps its words as its description, read whole (HomeScreen.kt, `NewCards`). */
    private fun textOf(selector: BySelector): String? =
        waitFor(selector)?.let { node -> node.text?.takeIf { it.isNotEmpty() } ?: node.contentDescription }

    private fun requireGone(selector: BySelector, why: String) {
        if (!waitForGone(selector)) fail("$why\n${dump()}")
    }

    private fun expect(fact: Boolean, why: String) {
        if (!fact) problems += "$why\n${dump()}"
    }

    private companion object {
        const val MOST_CARDS = 12
    }
}
