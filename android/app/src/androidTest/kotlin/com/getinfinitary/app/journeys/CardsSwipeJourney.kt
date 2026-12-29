package com.getinfinitary.app.journeys

import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-swipe` part (scripts/android-test-plan.ts), what the iPhone's `testCardsSwipeToDecide` checks: Settings,
 * Appearance shows Swipe to decide off, where a sideways swipe still pages the row and answers nothing; turned on, it
 * stays on through a relaunch, and Home draws a deck where a throw toward the main choice presses it after a 4-second
 * hold that Undo takes back, a throw the other way presses one other choice that is not a danger or opens the menu for
 * two or more or a danger one, a tap outside the menu closes it without sending, a choice made on the computer and an
 * unanswered required question resist with their reason and send nothing, and a note thrown the other way is put aside.
 * The card that comes up after a throw is the card drawn under it, going round past the last; a diagram opened during
 * the hold stays open past its end; a card arriving while a throw's menu is open waits; a held card changed on the
 * computer comes back with a not-sent line and sends nothing; and a plan card's Critique reaches the computer as a
 * critique and takes the card off the deck until the critique ends, as a Review finding card's Advise does for its advice;
 * each of the two, and a merge card's Review carefully, reaches the computer with the model picked on its menu.
 *
 * Data: the disposable test home's swipe fixtures (tests/helpers/phoneSwipeFixture.ts).
 * Completion: the computer records each choice and each put-aside card the phone sent, and none it held back.
 */
@RunWith(AndroidJUnit4::class)
class CardsSwipeJourney : CardBodyJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun cardsSwipeToDecide() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val fixture = home("swipe-decide-fixture")
        val direct = fixture.getString("direct")
        val menu = fixture.getString("menu")
        val red = fixture.getString("red")
        val onMac = fixture.getString("onMac")
        val question = fixture.getString("question")
        val note = fixture.getString("note")

        // 1. The switch starts off: a sideways swipe still pages the row and answers nothing.
        showCard(direct)
        waitForShownBodyRevealed()
        swipeRow(cardTitle(direct))
        assertTrue("Switch off: a sideways swipe pages the row\n${dump()}", waitFor(By.res("card-title").text(menu)) != null)
        assertTrue("Switch off: a swipe answers no card: ${swipeState().past}", swipeState().past.isEmpty())

        // 2. Settings, Appearance: Swipe to decide starts off, a tap turns it on, and it stays on through a relaunch.
        val toggle = openTheSwitch()
        assertFalse("Swipe to decide starts off", toggle.isChecked)
        toggle.tapWhenStill()
        assertTrue("Swipe to decide turned on", CardNodes.waitUntil(WAIT_MS) { switch()?.isChecked == true })
        picture("swipe-settings-on")
        closeSettings()
        launch()
        reach()
        assertTrue("Swipe to decide stays on through a relaunch", openTheSwitch().isChecked)
        closeSettings()

        // 3. A throw toward the main choice holds it with Undo; Undo brings the card back and nothing goes, even after 4 seconds.
        showCard(direct)
        waitForShownBodyRevealed()
        picture("swipe-deck")
        throwCard(main = true, title = direct)
        tap(UNDO)
        requireVisible(By.res("card-title").text(direct), "the card Undo brought back")
        CardNodes.staysTrue(HOLD_PAST_MS, "swipe-direct did not stay open and unanswered past Undo") {
            val state = swipeState()
            "swipe-direct" in state.open && state.past["swipe-direct"] == null
        }
        val afterUndo = swipeState()
        assertTrue("The card Undo took back stays open: ${afterUndo.open}", "swipe-direct" in afterUndo.open)
        assertNull("Undo sends nothing", afterUndo.past["swipe-direct"])

        // 4. A throw the other way on a card with one other choice holds that choice.
        waitForShownBodyRevealed()
        throwCard(main = false, title = direct)
        requireVisible(UNDO, "the Undo capsule after a throw to the card's one other choice")

        // 5. Two other choices: the throw opens the menu, which sends the held choice and lists the card's no lowest; a
        //    tap outside closes it and sends nothing; a row picked holds its choice.
        showCard(menu)
        waitForShownBodyRevealed()
        throwCard(main = false, title = menu)
        // UiAutomator searches only the menu window until it closes.
        val deferRow = requireVisible(By.res("swipe-menu-row-defer"), "the menu after a throw toward two other choices")
        waitForAction("swipe-direct", "not-now")
        val abandonRow = requireVisible(By.res("swipe-menu-row-abandon"), "the card's no in the menu")
        assertTrue("The card's no sits lowest", deferRow.visibleBounds.top < abandonRow.visibleBounds.top)
        picture("swipe-menu-open")
        tapOutside()
        assertTrue("A tap outside closes the menu", waitForGone(By.res("swipe-menu-row-defer")))
        requireVisible(By.res("card-title").text(menu), "the card the closed menu leaves on Home")
        requireAbsent(UNDO, "A menu closed with no row holds no choice to undo")
        assertNull("Closing the menu sends nothing", swipeState().past["swipe-menu"])
        throwCard(main = false, title = menu)
        requireVisible(By.res("swipe-menu-row-defer"), "the menu again")
        tap(By.res("swipe-menu-row-defer"))
        requireVisible(UNDO, "the Undo capsule after a menu row")
        picture("swipe-undo-capsule")
        waitForAction("swipe-menu", "defer")

        // 6. A danger choice alone on the other side opens a one-row menu, never pressed by the throw.
        showCard(red)
        waitForShownBodyRevealed()
        throwCard(main = false, title = red)
        requireVisible(By.res("swipe-menu-row-discard"), "a one-row menu for the danger choice")
        picture("swipe-menu-red")
        tapOutside()
        assertTrue("A tap outside closes the danger menu", waitForGone(By.res("swipe-menu-row-discard")))
        requireVisible(By.res("card-title").text(red), "the card the closed danger menu leaves")
        assertNull("A throw toward a danger choice sends nothing", swipeState().past["swipe-red"])

        // 7. A main choice that happens on the computer resists, says why and sends nothing.
        showCard(onMac)
        waitForShownBodyRevealed()
        throwCard(main = true, title = onMac)
        requireVisible(By.res("swipe-reason"), "the reason the throw could not decide")
        requireAbsent(UNDO, "A choice made on the computer opens no Undo")
        requireVisible(By.res("card-title").text(onMac), "the card that resisted")
        assertNull("A resisted throw sends nothing", swipeState().past["swipe-onmac"])

        // 8. A required question left unanswered resists; once answered, the throw holds the main choice.
        showCard(question)
        waitForShownBodyRevealed()
        throwCard(main = true, title = question)
        requireVisible(By.res("swipe-reason"), "the reason an unanswered question resists")
        requireAbsent(UNDO, "An unanswered required question opens no Undo")
        picture("swipe-guard-resisted")
        assertNull("An unanswered required question sends nothing", swipeState().past["swipe-question"])
        reveal(By.text("Every 15 minutes"), "the question's first option").tapWhenStill()
        // The body's radio reports no checked state to UiAutomator, so the card's own count of answers shows the pick.
        waitFor("the question's option picked") { device.hasObject(By.res("card-answers").hasDescendant(By.textStartsWith("1 of 1 picked"))) }
        throwCard(main = true, title = question)
        requireVisible(UNDO, "the Undo capsule once the question is answered")
        waitForAction("swipe-question", "apply-interval")

        // 9. A note thrown the other way is put aside.
        showCard(note)
        waitForShownBodyRevealed()
        throwCard(main = false, title = note)
        requireVisible(UNDO, "the Undo capsule after a note is put aside")
        waitFor("the note put aside on the computer") { "swipe-note" in swipeState().minimized }

        deckOrder()
        heldDeck()
        stripRewrite()
        discardQuestion()
        planCritique()
        findingAdvice()
        reviewCarefullyPick()
    }

    /** #1316: neither the swipe menu nor a tap sends Discard without confirmation. */
    private fun discardQuestion() {
        val title = home("swipe-discard-fixture").getString("title")
        showCard(title)
        waitForShownBodyRevealed()
        picture("merge-choices")
        throwCard(main = false, title = title)
        requireVisible(By.res("swipe-menu-row-discard"), "the menu's Discard")
        tap(By.res("swipe-menu-row-discard"))
        requireVisible(By.res("card-discard-cancel"), "the safe choice")
        picture("merge-discard")
        tap(By.res("card-discard-cancel"))
        assertNull("Cancel sends no choice", swipeState().past["buoy-merge"])
        // The computer rewriting only the card's checks line leaves the question open.
        tap(By.res("card-action-discard"))
        requireVisible(By.res("card-discard-cancel"), "the question a tap opens")
        home("swipe-strip-rewrite")
        waitFor("the rewritten checks line reaching the phone") { device.findObject(By.res("card-pager-count"))?.text?.endsWith(" 2") == true }
        requireVisible(By.res("card-discard-cancel"), "the Discard question still open after the checks line changed", 1_000)
        tap(By.res("card-discard-cancel"))
        tap(By.res("card-action-discard"))
        tap(By.res("card-discard-confirm"))
        waitForAction("buoy-merge", "discard")
    }

    /**
     * INF-11143: the card that comes up after a throw is the card drawn under it, the next in stack order going round,
     * never an unread card elsewhere, and the hold's end changes nothing.
     */
    private fun deckOrder() {
        val fixture = home("swipe-deck-order-fixture")
        val first = fixture.getString("first")
        val diagram = fixture.getString("diagram")
        val third = fixture.getString("third")
        val fourth = fixture.getString("fourth")
        val last = fixture.getString("last")
        val diagramLabel = fixture.getString("diagramLabel")

        // 10. The diagram card is still unread: throwing the third brings up the fourth, and the hold's end changes nothing.
        showCard(third)
        waitForShownBodyRevealed()
        throwCard(main = true, title = third)
        requireVisible(By.res("card-title").text(fourth), "the card drawn under the third")
        requireAbsent(By.res("card-title").text(diagram), "An unread card elsewhere waits for N new")
        waitForAction("order-third", "book")
        requireVisible(By.res("card-title").text(fourth), "the same card after the hold's end", 1_000)

        // 11. With every card read, throwing the last brings up the first; a second throw within the hold brings up the
        //     diagram card, the card drawn under the first.
        for (title in listOf(first, diagram, last)) { showCard(title); waitForShownBodyRevealed() }
        throwCard(main = true, title = last)
        requireVisible(By.res("card-title").text(first), "the first card, going round past the last")
        waitForShownBodyRevealed()
        throwCard(main = true, title = first)
        requireVisible(By.res("card-title").text(diagram), "the card drawn under the first")
        requireAbsent(By.res("card-title").text(last), "The card sent first stays off the deck")

        // 12. A diagram tapped during the hold opens and stays open past the hold's end, over the same card.
        val box = { CardNodes.read(instrumentation).firstOrNull { it.label == diagramLabel }?.bounds }
        val shown = CardNodes.reveal(device, box) ?: run { fail("The card never shows its diagram\n${dump()}"); error("unreachable") }
        device.tapWhenStill(shown.centerX(), shown.centerY())
        requireVisible(By.res("card-picture-viewer"), "the diagram opened full screen")
        waitForAction("order-first", "log")
        requireVisible(By.res("card-picture-viewer"), "the diagram still open after the hold's end", 1_000)
        picture("swipe-diagram-after-hold")
        tap(By.res("viewer-done"))
        assertTrue("Done closes the diagram", waitForGone(By.res("card-picture-viewer")))
        requireVisible(By.res("card-title").text(diagram), "the same card after the diagram closes")
        waitForAction("order-last", "sign")
        assertNull("The diagram card stays unanswered", swipeState().past["order-diagram"])

        // 13. A tapped choice takes its card off the deck, brings up the card drawn under it, and goes once.
        reveal(By.res("card-action-confirm-plan"), "the diagram card's main choice").tapWhenStill()
        requireVisible(By.res("card-title").text(fourth), "the card drawn under the tapped card")
        requireAbsent(By.res("card-title").text(diagram), "A tapped choice takes its card off the deck")
        waitForAction("order-diagram", "confirm-plan")
        assertNull("The card that came up stays unanswered", swipeState().past["order-fourth"])
    }

    /**
     * INF-11143's two moments while the deck is held: a card arriving while a throw's menu is open leaves the card drawn
     * underneath to come up, and a card changed on the computer during the hold comes back saying why and sends nothing.
     */
    private fun heldDeck() {
        val fixture = home("swipe-held-deck-fixture")
        val first = fixture.getString("first")
        val middle = fixture.getString("middle")
        val menuCard = fixture.getString("menu")
        val arrival = fixture.getString("arrival")

        // 14. A throw toward the last card's menu draws the first card underneath; a card arriving meanwhile waits.
        showCard(first)
        waitForShownBodyRevealed()
        showCard(menuCard)
        waitForShownBodyRevealed()
        throwCard(main = false, title = menuCard)
        requireVisible(By.res("swipe-menu-row-defer"), "the menu of the last card")
        home("swipe-held-arrival")
        waitFor("the arrival on the computer") { "held-arrival" in swipeState().open }
        // The menu owns the accessible window. The activity's Compose tree still holds the pager behind it.
        waitFor("the phone counting the arrival while the menu stays open") {
            CardNodes.layout(instrumentation, "card-pager-count")?.text?.endsWith(" 4") == true
        }
        requireVisible(By.res("swipe-menu-row-defer"), "the menu still open after the arrival", 1_000)
        tap(By.res("swipe-menu-row-defer"))
        requireVisible(UNDO, "the Undo capsule after a menu row")
        // The fixture's three cards and the arrival, less the held card the count leaves out until its choice is sent.
        waitFor("the arrival counted on the phone") { device.findObject(By.res("card-pager-count"))?.text?.endsWith(" 3") == true }
        requireVisible(By.res("card-title").text(first), "the card drawn underneath before the arrival")
        requireAbsent(By.res("card-title").text(arrival), "The arrival waits for N new")
        waitForAction("held-menu", "defer")
        requireVisible(By.res("card-title").text(first), "the same card after the hold's end", 1_000)

        // 15. The first card thrown and changed on the computer within the hold comes back, says why and sends nothing.
        waitForShownBodyRevealed()
        throwCard(main = true, title = first)
        requireVisible(By.res("card-title").text(middle), "the card drawn under the first")
        home("swipe-held-change")
        val notSent = requireVisible(By.res("swipe-not-sent"), "the line saying the changed card was not sent")
        assertEquals("Not sent: the card changed", notSent.text)
        requireAbsent(UNDO, "A dropped hold takes its Undo away")
        requireVisible(By.res("card-title").text(first), "the changed card back on top")
        picture("swipe-not-sent-changed")
        CardNodes.staysTrue(HOLD_PAST_MS, "held-first did not stay open and unanswered past Undo") {
            val state = swipeState()
            "held-first" in state.open && state.past["held-first"] == null
        }
        requireVisible(By.res("card-title").text(first), "the changed card still shown", 1_000)
        val after = swipeState()
        assertNull("A held card that changed sends nothing", after.past["held-first"])
        assertTrue("A held card that changed stays open", "held-first" in after.open)
    }

    /**
     * The captain: "the first time i swiped it, it came back by itself after a few seconds. and i had to swipe again". The
     * computer rewrites only a merge card's checks line while its thrown choice is held, and the choice still goes.
     */
    private fun stripRewrite() {
        val fixture = home("swipe-strip-fixture")
        val title = fixture.getString("title")
        showCard(title)
        waitForShownBodyRevealed()
        throwCard(main = false, title = title)
        requireVisible(UNDO, "the Undo capsule after the throw")
        home("swipe-strip-rewrite")
        waitForAction("strip-merge", "not-now")
        // Undo hides the count that shows an arrival, so the computer's own times say the rewrite had time to reach the phone.
        val lead = home("swipe-decide-state", method = "GET").optLong("stripLeadMs", -1)
        assertTrue("The rewrite must reach the phone inside the hold; it was sent $lead ms before the choice came", lead >= STRIP_LEAD_MS)
        requireAbsent(By.res("swipe-not-sent"), "A rewritten checks line drops no choice")
        requireVisible(By.res("card-title").text(fixture.getString("behind")), "the card behind, still shown")
        requireAbsent(By.res("card-title").text(title), "The swiped card does not come back")
        picture("swipe-strip-rewritten")
    }

    /**
     * #426: a plan card's Critique reaches the computer and takes the card off the deck, so the card behind it comes up
     * (INF-16580: "dismiss the plan card and let it come back when critique is done"); once the critique ends the plan
     * is back, and a throw presses its default.
     */
    private fun planCritique() {
        val fixture = home("swipe-plan-fixture")
        val plan = fixture.getString("plan")
        val behind = fixture.getString("behind")

        // 16. Critique beside the default: a tap takes the card off the deck, answers nothing and brings up the card behind.
        showCard(plan)
        waitForShownBodyRevealed()
        reveal(By.res("card-action-approve"), "the plan's Approve and build")
        picture("swipe-plan-critique")
        pickReviewModel("critique", fixture, "Critique with Mock model", picturing = "swipe-plan-critique")
        picture("swipe-plan-critique-picked")
        reveal(By.res("card-action-critique"), "the plan's Critique").tapWhenStill()
        waitFor("the computer's record of the critique") { !home("swipe-plan-critique", method = "GET").isNull("critique") }
        requireVisible(By.res("card-title").text(behind), "the card behind the plan, once Critique took the plan off the deck")
        requireAbsent(UNDO, "A Critique tap answers nothing, so it has no Undo")
        val after = swipeState()
        assertNull("A Critique tap answers nothing", after.past["swipe-plan"])
        assertTrue("A Critique tap leaves the plan open", "swipe-plan" in after.open)
        picture("swipe-plan-critique-sent")
        waitForReviewPick("critique", fixture)

        // 17. Once the critique ends the plan is back, and a throw toward the main choice presses its default, never Critique.
        waitFor("the plan's critique ending on the computer") { home("swipe-plan-critique", method = "GET").optString("critique").let { it.isNotEmpty() && it != "running" && it != "null" } }
        showCard(plan)
        waitForShownBodyRevealed()
        throwCard(main = true, title = plan)
        waitFor("the throw holding Approve and build, or a reason it resisted") { device.hasObject(UNDO) || device.hasObject(By.res("swipe-reason")) }
        device.findObject(By.res("swipe-reason"))?.let { fail("The throw toward Approve and build resisted: ${it.text}\n${dump()}") }
        waitForAction("swipe-plan", "approve")
    }

    /**
     * The ask, an "advise" button on review finding cards "somewhat similar to critique": a tap reaches the computer as
     * advice, answers nothing and takes the card off the deck; once the advice ends the finding is back with its line.
     */
    private fun findingAdvice() {
        val fixture = home("swipe-finding-fixture")
        val finding = fixture.getString("finding")
        val behind = fixture.getString("behind")
        showCard(finding)
        waitForShownBodyRevealed()
        reveal(By.res("card-action-fix"), "the finding's Fix it now")
        picture("swipe-finding-advise")
        pickReviewModel("advise", fixture, "Advise with Mock model", holding = true)
        reveal(By.res("card-action-advise"), "the finding's Advise").tapWhenStill()
        waitFor("the computer's record of the advice") { !home("swipe-finding-advice", method = "GET").isNull("advice") }
        requireVisible(By.res("card-title").text(behind), "the card behind the finding, once Advise took it off the deck")
        requireAbsent(UNDO, "An Advise tap answers nothing, so it has no Undo")
        val after = swipeState()
        assertNull("An Advise tap answers nothing", after.past["swipe-finding"])
        assertTrue("An Advise tap leaves the finding open", "swipe-finding" in after.open)
        picture("swipe-finding-advise-sent")
        waitForReviewPick("advise", fixture)

        waitFor("the finding's advice ending on the computer") { home("swipe-finding-advice", method = "GET").optString("advice").let { it.isNotEmpty() && it != "running" && it != "null" } }
        showCard(finding)
        waitForShownBodyRevealed()
        picture("swipe-finding-advise-back")
    }

    /**
     * The ask, "i want these critique, advise and review carefully button to all have a dropdown that can allow the user to
     * specify what model to use", and their question how to remove a pick: Review carefully takes a pick, Auto clears it, and a press
     * carries the one picked last.
     */
    private fun reviewCarefullyPick() {
        val fixture = home("swipe-careful-fixture")
        showCard(fixture.getString("title"))
        waitForShownBodyRevealed()
        val careful = By.res("card-action-review-carefully")
        pickReviewModel("review-carefully", fixture, "Review carefully with Mock model")
        picture("swipe-careful-picked")

        tap(By.res("review-model-review-carefully"))
        requireVisible(By.res("review-model-auto"), "the menu's Auto").tapWhenStill()
        requireVisible(By.copy(careful).text("Review carefully"), "Review carefully with its pick cleared by Auto")

        pickReviewModel("review-carefully", fixture, "Review carefully with Mock model")
        reveal(careful, "the merge card's Review carefully").tapWhenStill()
        waitForReviewPick("review-carefully", fixture)
        waitForAction("swipe-careful", "review-carefully")
    }

    /**
     * Picks the computer's model on a review button's menu, opened from its chevron or by holding its words, and waits
     * until the button says `named`.
     */
    private fun pickReviewModel(action: String, fixture: JSONObject, named: String, holding: Boolean = false, picturing: String? = null) {
        val words = By.res("card-action-$action")
        val chevron = By.res("review-model-$action")
        val level = By.res(fixture.getString("levelRow"))
        reveal(chevron, "$action's model menu chevron")
        if (holding) longPressUntil(words, "$action's words", level, "the levels of $action's menu") else tap(chevron)
        requireVisible(level, "the levels of $action's menu")
        picturing?.let { picture("$it-menu") }
        tap(level)
        val model = By.res(fixture.getString("modelRow"))
        requireVisible(model, "the level's models")
        picturing?.let { picture("$it-level") }
        tap(model)
        requireVisible(By.copy(words).text(named), "$action naming the model picked on it")
    }

    /** The computer took the button's press with the model picked on it. */
    private fun waitForReviewPick(action: String, fixture: JSONObject) =
        waitFor("the computer taking $action with the picked model") {
            home("swipe-review-presses", method = "GET").optJSONObject(action)?.optString("model") == fixture.getString("modelKey")
        }

    private class SwipeState(val open: List<String>, val minimized: List<String>, val past: Map<String, String>)

    private fun swipeState(): SwipeState {
        val raw = home("swipe-decide-state", method = "GET")
        fun list(name: String) = raw.optJSONArray(name)?.let { array -> List(array.length()) { array.getString(it) } }.orEmpty()
        val past = raw.optJSONObject("pastActions") ?: JSONObject()
        val actions = past.keys().asSequence().mapNotNull { id -> past.optJSONObject(id)?.optString("actionId")?.takeIf { it.isNotEmpty() && it != "null" }?.let { id to it } }.toMap()
        return SwipeState(list("openIds"), list("minimizedIds"), actions)
    }

    private fun waitForAction(card: String, action: String) =
        waitFor("the computer recording $action on $card") { swipeState().past[card] == action }

    private fun waitFor(what: String, test: () -> Boolean) {
        if (!CardNodes.waitUntil(WAIT_MS, test)) fail("Never happened: $what\n${dump()}")
    }

    /**
     * Throws the shown card sideways by its title, from a third of the card's width in, so the drag starts clear of
     * the screen's Back-gesture edges, past the decide line, with a pause before the lift so the throw decides by its
     * distance rather than its speed. In a left-to-right language the main choice is to the right.
     */
    private fun throwCard(main: Boolean, title: String) {
        val deck = requireVisible(By.res("card-deck"), "the card deck").visibleBounds
        thrownFrom = deck
        val y = cardTitle(title).visibleBounds.centerY()
        val inset = deck.width() / 3
        val (from, to) = if (main) deck.left + inset to deck.right - dp(8) else deck.right - inset to deck.left + dp(8)
        device.swipe(from, y, to, y, THROW_STEPS)
        CardNodes.awaitSettled()
    }

    /** A sideways swipe across the row with the switch off, starting clear of the screen's edges. */
    private fun swipeRow(title: UiObject2) {
        val screen = device.displayWidth
        val y = title.visibleBounds.centerY()
        device.swipe(screen * 3 / 4, y, screen / 6, y, THROW_STEPS)
        CardNodes.awaitSettled()
    }

    /** The deck the last throw crossed. An open menu is its own window, and UiAutomator then reads that window alone. */
    private var thrownFrom: Rect? = null

    /** A tap high on the deck, outside the menu the last throw opened. */
    private fun tapOutside() {
        val deck = checkNotNull(thrownFrom) { "A menu opens only after a throw" }
        device.tapWhenStill(deck.centerX(), deck.top + dp(24))
        CardNodes.awaitSettled()
    }

    private fun openTheSwitch(): UiObject2 {
        tap(By.res("settings-button"))
        showThisPhoneSide()
        tapSettingsRow("settings-appearance")
        repeat(MOST_SCROLLS) {
            switch()?.let { return it }
            device.findObject(By.res("settings-sheet"))?.scroll(Direction.DOWN, 0.6f)
        }
        return requireVisible(SWITCH, "the Swipe to decide switch")
    }

    private fun switch(): UiObject2? = device.findObject(SWITCH)

    private fun closeSettings() {
        repeat(3) { if (exists(By.res("settings-sheet"))) back() }
        assertTrue("Settings closed", waitForGone(By.res("settings-sheet")))
    }

    /** Finds what matches on the shown card, scrolling the card down and then up until it shows. */
    private fun reveal(selector: BySelector, why: String): UiObject2 {
        waitFor(selector, 2_000)?.let { return it }
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            repeat(MOST_SCROLLS) {
                device.findObject(selector)?.let { return it }
                val deck = device.findObject(By.res("card-deck"))?.visibleBounds ?: return@repeat
                val x = deck.left + dp(20)
                val low = deck.top + deck.height() * 3 / 4
                val high = deck.top + deck.height() / 4
                if (direction == Direction.DOWN) device.swipe(x, low, x, high, 60) else device.swipe(x, high, x, low, 60)
                CardNodes.awaitSettled()
            }
        }
        return requireVisible(selector, why, 2_000)
    }

    private fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    private companion object {
        val UNDO: BySelector = By.res("swipe-undo")
        val SWITCH: BySelector = By.res("phone-swipe-to-decide")
        const val HOLD_PAST_MS = com.getinfinitary.kit.PhoneSwipeDecideMotion.UNDO_HOLD_MS + 500L
        const val STRIP_LEAD_MS = 1_000L
        /** 5 ms a step: a throw of about 300 ms, slow enough to decide by distance. */
        const val THROW_STEPS = 60
        const val MOST_SCROLLS = 8
    }
}
