package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Swipe to decide on Android (INF-10381's part android-swipe, built from docs/ios.md "Cards on the phone"): the
 * resolver, the hold and the two safety rules the iPhone's `PhoneSwipeToDecideTests` checks, run on the Android kit.
 */
class PhoneSwipeToDecideTest {
    private fun card(
        id: String = "card-1", author: String = "crewmate", actions: List<JsonElement> = emptyList(),
        noteDone: String? = null, past: Boolean = false,
    ): PhoneCard = PhoneCard.read(json(buildMap {
        put("id", id); put("title", "Harbour notice"); put("author", author); put("body", "<p>The notice is ready.</p>")
        put("actions", actions); put("offerId", "offer-1")
        if (noteDone != null) put("noteDone", mapOf("label" to noteDone, "restWords" to "", "closesTask" to false))
        if (past) put("ending", mapOf("how" to "acted", "actionId" to "ok"))
    }))

    private fun action(
        id: String, label: String, default: Boolean = false, declines: Boolean = false, danger: Boolean = false,
        variant: String? = null, effect: Map<String, Any>? = null, critique: Boolean = false, advise: Boolean = false, confirmDiscard: Boolean = false,
    ): JsonElement = json(buildMap {
        put("id", id); put("label", label)
        if (default) put("default", true)
        if (declines) put("declines", true)
        if (danger) put("danger", true)
        if (critique) put("critique", true)
        if (advise) put("advise", true)
        if (confirmDiscard) put("confirmDiscard", true)
        variant?.let { put("variant", it) }
        effect?.let { put("effect", it) }
    })

    private val main = PhoneSwipeSide.TowardMain
    private val other = PhoneSwipeSide.TowardOther

    @Test fun theSwitchStartsOffAndIsKeptOnThePhone() {
        val kept = mutableMapOf<String, String>()
        val saved = object : PhoneSaved {
            override fun read(key: String) = kept[key]
            override fun write(key: String, value: String?) { if (value == null) kept.remove(key) else kept[key] = value }
        }
        assertFalse(PhoneSwipeToDecide.saved(saved))
        PhoneSwipeToDecide.save(true, saved)
        assertTrue(PhoneSwipeToDecide.saved(saved))
        PhoneSwipeToDecide.save(false, saved)
        assertFalse(PhoneSwipeToDecide.saved(saved))
    }

    /** INF-9611's swipe-settings: 40% of the card, at most 160, or an 800-a-second flick with 10% travel the same way. */
    @Test fun aThrowDecidesPastTheLineOrOnAFlick() {
        assertEquals(128.0, PhoneSwipeDecideMotion.decideDistance(320.0), 0.0)
        assertEquals(160.0, PhoneSwipeDecideMotion.decideDistance(560.0), 0.0)
        assertTrue(PhoneSwipeDecideMotion.decides(128.0, 0.0, 320.0))
        assertFalse(PhoneSwipeDecideMotion.decides(127.0, 0.0, 320.0))
        assertTrue(PhoneSwipeDecideMotion.decides(32.0, 800.0, 320.0))
        assertFalse(PhoneSwipeDecideMotion.decides(31.0, 1200.0, 320.0))
        assertFalse(PhoneSwipeDecideMotion.decides(40.0, -1000.0, 320.0))
        assertFalse(PhoneSwipeDecideMotion.decides(100.0, null, 320.0))
    }

    /**
     * The task's words: "The card must follow the finger in right-to-left languages". The main side is the side the main
     * button sits on, the left in Arabic, and the card travels the way the finger went on screen.
     */
    @Test fun theMainSideIsTheMainButtonsSideAndTheCardFollowsTheFinger() {
        assertEquals(main, PhoneSwipeSide.from(20.0, rightToLeft = false))
        assertEquals(other, PhoneSwipeSide.from(-20.0, rightToLeft = false))
        assertEquals(main, PhoneSwipeSide.from(-20.0, rightToLeft = true))
        assertEquals(other, PhoneSwipeSide.from(20.0, rightToLeft = true))
        assertNull(PhoneSwipeSide.from(0.0, rightToLeft = false))
        for (rtl in listOf(false, true)) for (dx in listOf(-20.0, 20.0)) {
            val side = PhoneSwipeSide.from(dx, rtl)!!
            assertEquals("rtl $rtl dx $dx", if (dx > 0) 1 else -1, side.physicalDirection(rtl))
        }
    }

    /** The merge card as the computer sends it (crewmateCards.ts): Discard is marked danger and never `declines`. */
    @Test fun aMergeCardsDiscardOpensAOneRowRedMenu() {
        val discard = action(
            "discard", "Discard", danger = true, confirmDiscard = true, effect = mapOf("kind" to "settle", "mode" to "discard"),
        )
        val merge = action("merge", "Merge", default = true, effect = mapOf("kind" to "merge"))
        val merging = card(actions = listOf(discard, merge))
        assertEquals(PhoneSwipeOutcome.PressAction(merge), PhoneSwipeDecision.resolve(merging, main, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeOutcome.OpenMenu(listOf(PhoneSwipeMenuRow(discard, true))), PhoneSwipeDecision.resolve(merging, other, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeTapDirection.TowardMain, PhoneSwipeDecision.tapDirection(merge, merging))
        assertEquals(PhoneSwipeTapDirection.Downward, PhoneSwipeDecision.tapDirection(discard, merging))
    }

    @Test fun theMenuPutsDangerFirstAndTheCardsNoLast() {
        val no = action("not-now", "Not now", declines = true)
        val middle = action("review", "Review carefully")
        val danger = action("discard", "Discard", danger = true)
        val merge = action("merge", "Merge", default = true, effect = mapOf("kind" to "merge"))
        val merging = card(actions = listOf(no, middle, danger, merge))
        assertEquals(
            PhoneSwipeOutcome.OpenMenu(listOf(PhoneSwipeMenuRow(danger, true), PhoneSwipeMenuRow(middle, false), PhoneSwipeMenuRow(no, false))),
            PhoneSwipeDecision.resolve(merging, other, PhoneSwipeCardState()),
        )
    }

    /**
     * #426: a throw only decides, so the plan's Critique is in no menu; its tap sends the card away until its critique is
     * in (the captain's choice on the critiqued plan's card), so it flies the card down as any other button does.
     */
    @Test fun critiqueIsNeverThrownAndItsTapFliesTheCardDown() {
        val abandon = action("abandon", "Abandon", declines = true)
        val later = action("defer", "Save and defer")
        val critique = action("critique", "Critique", critique = true)
        val approve = action("approve", "Approve and build", default = true)
        val plan = card(actions = listOf(abandon, later, critique, approve))
        assertEquals(listOf("abandon", "defer", "critique", "approve"), PhoneSwipeDecision.footerOrder(plan).map { it["id"].text })
        assertEquals(
            PhoneSwipeOutcome.OpenMenu(listOf(PhoneSwipeMenuRow(later, false), PhoneSwipeMenuRow(abandon, false))),
            PhoneSwipeDecision.resolve(plan, other, PhoneSwipeCardState()),
        )
        assertEquals(PhoneSwipeTapDirection.Downward, PhoneSwipeDecision.tapDirection(critique, plan))
        val lone = card(actions = listOf(abandon, critique, approve))
        assertEquals(PhoneSwipeOutcome.PressAction(abandon), PhoneSwipeDecision.resolve(lone, other, PhoneSwipeCardState(showsBack = true)))
    }

    /**
     * The ask, an "advise" button on review finding cards "somewhat similar to critique": Advise sits just before the
     * finding's default, a tap flies the card down, and no throw presses or lists it.
     */
    @Test fun adviseIsNeverThrownAndItsTapFliesTheCardDown() {
        val leave = action("leave", "Leave it")
        val advise = action("advise", "Advise", advise = true)
        val fix = action("fix", "Fix it", default = true)
        val finding = card(actions = listOf(leave, advise, fix))
        assertEquals(listOf("leave", "advise", "fix"), PhoneSwipeDecision.footerOrder(finding).map { it["id"].text })
        assertEquals(PhoneSwipeTapDirection.Downward, PhoneSwipeDecision.tapDirection(advise, finding))
        assertEquals(PhoneSwipeOutcome.PressAction(fix), PhoneSwipeDecision.resolve(finding, main, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeOutcome.PressAction(leave), PhoneSwipeDecision.resolve(finding, other, PhoneSwipeCardState(showsBack = true)))
    }

    @Test fun aNotePressesItsButtonOneWayAndGoesAsideTheOther() {
        val note = card(noteDone = "Got it")
        assertEquals(PhoneSwipeOutcome.PressNote("Got it"), PhoneSwipeDecision.resolve(note, main, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeOutcome.PutAside, PhoneSwipeDecision.resolve(note, other, PhoneSwipeCardState()))
    }

    /** INF-14156: a note's button takes no press until its body draws, so a throw toward it waits too and says why. */
    @Test fun aNoteThrowWaitsForItsBody() {
        val note = card(noteDone = "Got it")
        val undrawn = PhoneSwipeCardState(revealed = PhoneCardDraw.of(supported = true, drawn = false, stopped = false).ready)
        assertEquals(PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.Unavailable), PhoneSwipeDecision.resolve(note, main, undrawn))
        assertEquals(PhoneSwipeWait.Loading, PhoneSwipeWait.of(note, undrawn, inReach = true))
        assertEquals(PhoneSwipeOutcome.PutAside, PhoneSwipeDecision.resolve(note, other, undrawn))
    }

    /** The thread's foot leaves out Save secret, so a throw from the back and its menu leave it out too. */
    @Test fun aThrowFromTheThreadLeavesOutSaveSecret() {
        val keep = action("keep-pass", "Save secret",
            effect = mapOf("kind" to "host", "op" to "secrets-keep", "arg" to """{"fields":[{"id":"f1","name":"API_TOKEN"}]}"""))
        val notNow = action("not-now", "Not now", declines = true)
        val chat = action("chat", "Answer in chat")
        val ask = card(author = "host", actions = listOf(keep, chat, notNow))
        assertEquals("keep-pass", PhoneSecretAsk.of(ask)?.pass)
        assertEquals(
            PhoneSwipeOutcome.OpenMenu(listOf(PhoneSwipeMenuRow(keep, false), PhoneSwipeMenuRow(chat, false), PhoneSwipeMenuRow(notNow, false))),
            PhoneSwipeDecision.resolve(ask, other, PhoneSwipeCardState()),
        )
        assertEquals(
            PhoneSwipeOutcome.OpenMenu(listOf(PhoneSwipeMenuRow(chat, false), PhoneSwipeMenuRow(notNow, false))),
            PhoneSwipeDecision.resolve(ask, other, PhoneSwipeCardState(showsBack = true)),
        )
    }

    @Test fun aChoiceMadeOnTheComputerResistsWhileTheOtherSidePressesNotNow() {
        val notNow = action("later", "Not now", declines = true)
        val open = action("open", "Open Settings", default = true, effect = mapOf("kind" to "open", "target" to "settings"))
        val opens = card(author = "host", actions = listOf(notNow, open))
        assertEquals(PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.OnComputer), PhoneSwipeDecision.resolve(opens, main, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeOutcome.PressAction(notNow), PhoneSwipeDecision.resolve(opens, other, PhoneSwipeCardState()))
    }

    /** The real `appDeclineOf` shape (cardDecline.ts): the app's Decline goes on a throw; the default waits for answers. */
    @Test fun aRequiredQuestionHoldsTheDefaultButNotTheDecline() {
        val decline = action("app-decline", "Decline", declines = true, variant = "ghost")
        val use = action("use", "Use this length", default = true)
        val consent = card(actions = listOf(decline, use))
        assertEquals(PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.AnswerFirst),
            PhoneSwipeDecision.resolve(consent, main, PhoneSwipeCardState(requiredUnanswered = true)))
        assertEquals(PhoneSwipeOutcome.PressAction(use), PhoneSwipeDecision.resolve(consent, main, PhoneSwipeCardState()))
        assertEquals(PhoneSwipeOutcome.PressAction(decline),
            PhoneSwipeDecision.resolve(consent, other, PhoneSwipeCardState(requiredUnanswered = true)))
    }

    @Test fun aResistOnACardThatCannotTakeAPressSaysWhy() {
        val send = card(actions = listOf(action("send", "Send", default = true)))
        val note = card()
        val cannot = PhoneSwipeCardState(canChange = false, changing = true, revealed = false)
        assertEquals(PhoneSwipeWait.OutOfReach, PhoneSwipeWait.of(send, cannot, inReach = false))
        // A phone in reach that may only read cannot change by waiting, so it says nothing.
        assertNull(PhoneSwipeWait.of(send, cannot, inReach = true))
        assertEquals(PhoneSwipeWait.Sending, PhoneSwipeWait.of(send, PhoneSwipeCardState(changing = true, revealed = false), inReach = true))
        assertEquals(PhoneSwipeWait.Loading, PhoneSwipeWait.of(send, PhoneSwipeCardState(revealed = false), inReach = true))
        assertNull(PhoneSwipeWait.of(note, PhoneSwipeCardState(revealed = false, carryHolds = true), inReach = true))
    }

    /** INF-10660's bookmark keeps 14 under the card and stays 10 inside the stage, whichever way the card travels. */
    @Test fun theBookmarkStaysTuckedAndOnScreen() {
        for (direction in listOf(-1.0, 1.0)) for (travel in 0..200 step 5) for (lean in listOf(0.0, 4.0, 8.0)) {
            val offset = direction * travel
            val leaned = direction * lean
            val shown = PhoneSwipeBookmark.slide(120.0, direction, offset, leaned, 16.0, 379.0, 600.0, 411.0)
            assertTrue("never past its tuck", shown <= 120.0 - PhoneSwipeBookmark.TUCK_DP)
            assertTrue("never negative", shown >= 0)
        }
        // At rest the card's left edge stands at 16, which leaves 6 past the 10 margin.
        assertEquals(6.0, PhoneSwipeBookmark.slide(120.0, 1.0, 0.0, 0.0, 16.0, 379.0, 600.0, 411.0), 1e-9)
        // Thrown 160 right with no lean, the card's left edge stands at 176, which leaves 166 inside the 10 margin.
        assertEquals(106.0, PhoneSwipeBookmark.slide(120.0, 1.0, 160.0, 0.0, 16.0, 379.0, 600.0, 411.0), 1e-9)
    }

    /**
     * Formal verification, bounded check of INF-9611's first rule as the task gives it: "a throw alone never presses a
     * danger choice, one that must happen on the computer, a Secrets approval, save or bring, or a default with a required
     * question unanswered", nor any choice while the card cannot take a press, and a menu row is exactly one of the
     * card's other buttons. Every ordered card of one to three distinct action kinds out of seven, and three notes, under
     * every one of the 128 card states, both sides: (3 + 7 + 42 + 210) x 128 x 2 = 67,072 cases. The expected facts come
     * from each kind's own tags, never from the resolver.
     */
    @Test fun aThrowAlonePressesNoGuardedChoice() {
        class Kind(val tag: String, val default: Boolean, val declines: Boolean, val dangerFlag: Boolean, val variant: String?,
                   val effect: Map<String, Any>?, val danger: Boolean, val onComputer: Boolean, val secret: Boolean)
        val kinds = listOf(
            Kind("def", true, false, false, null, null, false, false, false),
            Kind("def-mac", true, false, false, null, mapOf("kind" to "open", "target" to "settings"), false, true, false),
            Kind("other", false, false, false, null, null, false, false, false),
            Kind("no", false, true, false, "ghost", null, false, false, false),
            Kind("danger-flag", false, true, true, null, null, true, false, false),
            Kind("danger-variant", false, false, false, "danger", null, true, false, false),
            Kind("secret-keep", true, false, false, null, mapOf("kind" to "host", "op" to "secrets-keep"), false, false, true),
        )
        class Fixture(val card: PhoneCard, val kinds: Map<String, Kind>, val others: List<String>, val no: String?, val noteDone: Boolean)
        fun fixture(id: String, chosen: List<Kind>): Fixture {
            val ids = chosen.mapIndexed { at, kind -> "${kind.tag}-$at" }
            val made = card(id = id, actions = chosen.mapIndexed { at, kind ->
                action(ids[at], kind.tag, kind.default, kind.declines, kind.dangerFlag, kind.variant, kind.effect)
            })
            val entries = ids.zip(chosen)
            val ordered = entries.filter { it.second.variant == "ghost" } +
                entries.filter { it.second.variant != "ghost" && !it.second.default } +
                entries.filter { it.second.variant != "ghost" && it.second.default }
            val others = ordered.filter { !it.second.default }
            return Fixture(made, entries.toMap(), others.map { it.first }, others.firstOrNull { it.second.declines }?.first, false)
        }
        val fixtures = mutableListOf(
            Fixture(card(id = "note-live", noteDone = "Got it"), emptyMap(), emptyList(), null, true),
            Fixture(card(id = "note-past", noteDone = "Got it", past = true), emptyMap(), emptyList(), null, true),
            Fixture(card(id = "note-plain"), emptyMap(), emptyList(), null, false),
        )
        for (i in kinds.indices) {
            fixtures += fixture("c1-$i", listOf(kinds[i]))
            for (j in kinds.indices) if (j != i) {
                fixtures += fixture("c2-$i-$j", listOf(kinds[i], kinds[j]))
                for (k in kinds.indices) if (k != i && k != j) fixtures += fixture("c3-$i-$j-$k", listOf(kinds[i], kinds[j], kinds[k]))
            }
        }
        val states = (0 until 128).map { m ->
            PhoneSwipeCardState(m and 1 != 0, m and 2 != 0, m and 4 != 0, m and 8 != 0, m and 16 != 0, m and 32 != 0, m and 64 != 0)
        }
        var cases = 0
        for (f in fixtures) for (state in states) for (side in PhoneSwipeSide.entries) {
            cases++
            val name = "${f.card.id} $state $side"
            val past = f.card.isPast
            when (val outcome = PhoneSwipeDecision.resolve(f.card, side, state)) {
                is PhoneSwipeOutcome.PressAction -> {
                    val kind = f.kinds[outcome.action["id"].text] ?: error("$name pressed a button the card lacks")
                    assertTrue("$name: a card that cannot take a press", !past && state.canChange && !state.changing && state.revealed && !state.carryHolds)
                    assertFalse("$name: pressed a danger choice", kind.danger)
                    assertFalse("$name: pressed a choice made on the computer", kind.onComputer)
                    assertFalse("$name: pressed a Secrets choice", kind.secret || state.isSecretsApproval)
                    assertFalse("$name: pressed the default with a required question unanswered", kind.default && state.requiredUnanswered)
                }
                is PhoneSwipeOutcome.PressNote ->
                    assertTrue("$name: pressed a note's button it could not", !past && f.noteDone && f.kinds.isEmpty() && state.canChange && !state.changing && state.revealed && !state.carryHolds)
                PhoneSwipeOutcome.PutAside ->
                    assertTrue("$name: put aside a card it could not", !past && f.kinds.isEmpty() && state.canChange && !state.changing)
                is PhoneSwipeOutcome.OpenMenu -> {
                    assertEquals("$name: a menu on the main side", PhoneSwipeSide.TowardOther, side)
                    val ids = outcome.rows.map { it.id }
                    assertEquals("$name: the menu is every other button once", f.others.toSet(), ids.toSet())
                    assertEquals("$name: a button twice", ids.size, ids.toSet().size)
                    var plain = false
                    for (row in outcome.rows) {
                        val kind = f.kinds.getValue(row.id)
                        assertFalse("$name: the default in the menu", kind.default)
                        assertEquals("$name: ${row.id}'s red mark", kind.danger, row.isDanger)
                        if (!kind.danger) plain = true else assertFalse("$name: a red row under a plain one", plain)
                    }
                    if (f.no != null && !f.kinds.getValue(f.no).danger) assertEquals("$name: the card's no is not last", f.no, ids.last())
                }
                is PhoneSwipeOutcome.Resist -> Unit
            }
        }
        assertEquals(67_072, cases)
    }

    /**
     * Formal verification, bounded check of INF-9611's second rule: "a held choice is sent at most once, and never after
     * Undo, after its card changed or closed, or after the phone lost its computer". Every sequence of five events from
     * nine - a new hold, Undo, the hold's own timer, an older hold's timer, a flush (leaving the app, the next throw or a
     * button), only the checks line rewritten, the card changing, the card closing, reach lost: 9^5 = 59,049 sequences.
     */
    @Test fun aHeldChoiceGoesAtMostOnceAndNeverAfterItWasTakenBack() {
        class Tracker { var sent = 0; var undone = false; var changed = false; var lost = false }
        val events = listOf("hold", "undo", "timer", "stale-timer", "flush", "strip", "changed", "closed", "lost")
        val total = 59_049
        for (code in 0 until total) {
            val path = generateSequence(code) { it / 9 }.take(5).map { events[it % 9] }.toList()
            val hold = PhoneSwipeHold<String>()
            val trackers = mutableMapOf<Long, Tracker>()
            var current: Long? = null
            var stale: Long? = null
            var made = 0
            for ((at, event) in path.withIndex()) {
                val effect = when (event) {
                    "hold" -> {
                        made++
                        val (token, effect) = hold.hold(PhoneSwipeCardVersion("c-$made", "o-1", face = "o-1"), "Merge", "c-$made")
                        stale = current; current = token; trackers[token] = Tracker(); effect
                    }
                    "undo" -> { hold.current?.let { trackers.getValue(it.token).undone = true }; hold.undo() }
                    "timer" -> current?.let { hold.timerFired(it) } ?: PhoneSwipeHold.Effect.None
                    "stale-timer" -> stale?.let { hold.timerFired(it) } ?: PhoneSwipeHold.Effect.None
                    "flush" -> hold.flush()
                    // The same card read again, as after the computer rewrote only its fact strip.
                    "strip" -> {
                        val held = hold.current
                        hold.stackChanged(listOfNotNull(held?.version)).also { assertEquals("a strip rewrite leaves the choice held", held, hold.current) }
                    }
                    "changed" -> {
                        val held = hold.current
                        if (held == null) hold.stackChanged(emptyList()) else {
                            trackers.getValue(held.token).changed = true
                            hold.stackChanged(listOf(held.version.copy(offerId = "o-2", face = "o-2")))
                        }
                    }
                    "closed" -> { hold.current?.let { trackers.getValue(it.token).changed = true }; hold.stackChanged(emptyList()) }
                    else -> { hold.current?.let { trackers.getValue(it.token).lost = true }; hold.reachChanged(canChange = false) }
                }
                if (effect is PhoneSwipeHold.Effect.Send) {
                    val record = trackers.getValue(effect.entry.token)
                    record.sent++
                    val name = path.take(at + 1).joinToString()
                    assertEquals("$name: sent twice", 1, record.sent)
                    assertFalse("$name: sent after Undo", record.undone)
                    assertFalse("$name: sent after its card changed or closed", record.changed)
                    assertFalse("$name: sent after reach was lost", record.lost)
                }
            }
        }
    }

    /**
     * The iPhone kit's `PhoneCardStrip.json`: one merge card as the computer's own card service and strip code wrote it,
     * before and after a minute's strip rewrite and after its author's revision.
     */
    private fun stripCard(name: String) = iosFixture("PhoneCardStrip.json")[name] as JsonObject

    /** The captain: "the first time i swiped it, it came back by itself after a few seconds. and i had to swipe again". */
    @Test fun aHeldChoiceGoesWhenOnlyTheChecksLineWasRewritten() {
        val before = PhoneCard.read(stripCard("before"))
        val after = PhoneCard.read(stripCard("stripRewritten"))
        assertNotEquals(before.body, after.body)
        val hold = PhoneSwipeHold<String>()
        val (token, _) = hold.hold(PhoneSwipeCardVersion.of(before), "Merge", "merge")
        assertEquals(PhoneSwipeHold.Effect.None, hold.stackChanged(listOf(PhoneSwipeCardVersion.of(after))))
        assertEquals("merge", (hold.timerFired(token) as PhoneSwipeHold.Effect.Send).entry.payload)

        val revised = PhoneSwipeHold<String>()
        revised.hold(PhoneSwipeCardVersion.of(before), "Merge", "merge")
        assertTrue(revised.stackChanged(listOf(PhoneSwipeCardVersion.of(PhoneCard.read(stripCard("revised"))))) is PhoneSwipeHold.Effect.Dropped)
    }

    /**
     * Formal verification, bounded check: a held choice is kept exactly when nothing but the checks line changed. Every
     * combination of a rewritten strip, a new offer, the author's story joining, and a changed lifecycle, current update and
     * buttons, on the recorded card with and without an offer: 2^6 x 2 = 128 cases. Without an offer the offer cannot change
     * and the body is the face, so there a rewritten strip is a changed card.
     */
    @Test fun onlyTheChecksLineLeavesACardUnchanged() {
        val before = stripCard("before")
        var cases = 0
        for (hasOffer in listOf(true, false)) {
            fun card(changed: Int): PhoneCard {
                val fields = before.toMutableMap()
                if (changed and 1 != 0) fields["body"] = stripCard("stripRewritten").getValue("body")
                if (!hasOffer) fields.remove("offerId") else if (changed and 2 != 0) fields["offerId"] = json("another-offer")
                if (changed and 4 != 0) fields["theirs"] = json(mapOf("story" to "0f3c"))
                if (changed and 8 != 0) fields["lifecycleId"] = json("another-lifecycle")
                if (changed and 16 != 0) fields["currentUpdateId"] = json("another-update")
                if (changed and 32 != 0) fields["actions"] = json(before["actions"].list.drop(1))
                return PhoneCard.read(JsonObject(fields))
            }
            for (changed in 0 until 64) {
                cases++
                val hold = PhoneSwipeHold<String>()
                val (token, _) = hold.hold(PhoneSwipeCardVersion.of(card(0)), "Merge", "merge")
                hold.stackChanged(listOf(PhoneSwipeCardVersion.of(card(changed))))
                val kept = if (hasOffer) changed and 1.inv() == 0 else changed and 2.inv() == 0
                assertEquals("change $changed, offer $hasOffer", kept, hold.timerFired(token) is PhoneSwipeHold.Effect.Send)
            }
        }
        assertEquals(128, cases)
    }

    @Test fun aHoldDropsItsChoiceWhenTheComputerGoesOutOfReach() {
        val hold = PhoneSwipeHold<String>()
        hold.hold(PhoneSwipeCardVersion("card-1"), "Merge", "card-1")
        assertEquals(PhoneSwipeHold.Effect.None, hold.reachChanged(canChange = true))
        val dropped = hold.reachChanged(canChange = false)
        assertTrue(dropped is PhoneSwipeHold.Effect.Dropped)
        assertNull(hold.current)
        assertTrue(hold.hidden.isEmpty())
    }
}
