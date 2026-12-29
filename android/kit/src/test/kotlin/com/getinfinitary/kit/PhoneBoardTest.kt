package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-1517, the captain's picks: Home loses its Minimized menu, so a card put aside on the Mac is reached from the
 * phone's Tasks, placed by the Mac's own rule (`presentTask` and `presentBoard`, src/shared/taskWaiting.ts). The
 * iPhone's `PhoneBoardTests`.
 */
class PhoneBoardTest {
    @Before fun words() = EnglishWords.use()

    private fun task(id: String, key: String, title: String, status: String, activity: String? = null): MutableMap<String, Any?> {
        val row = mutableMapOf<String, Any?>(
            "id" to id, "key" to key, "projectId" to "proj-harbour", "parentId" to null, "kind" to "work", "title" to title,
            "status" to status, "createdAt" to 1_793_000_000_000, "startPolicy" to "when-ready", "blockedBy" to emptyList<Any>(),
            "waitingCardId" to null,
        )
        if (activity != null) row["activity"] = activity
        return row
    }

    private fun board(tasks: List<Map<String, Any?>>): PhoneBoard = PhoneBoard.read(json(mapOf(
        "seq" to 41, "tasks" to tasks, "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
    )))

    private fun card(id: String, title: String, task: String?, minimized: Boolean, awaiting: String? = null): PhoneCard {
        val value = mutableMapOf<String, Any?>(
            "id" to id, "title" to title, "author" to (if (task == null) "firstmate" else "crewmate"),
            "body" to "<p>$title.</p>", "actions" to emptyList<Any>(),
        )
        if (task != null) value["taskId"] = task
        if (minimized) value["minimized"] = true
        if (awaiting != null) value["awaiting"] = awaiting
        return PhoneCard.read(json(value))
    }

    @Test fun aCardPutAsideListsItsTaskUnderWaitingOnYou() {
        val raw = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            task("t-buoys", "INF-13", "Count the buoys", "open"),
        ))
        val cards = listOf(card("c-chart", "The chart is ready", "t-chart", true))
        val shown = raw.presenting(cards)
        assertEquals(PhoneTaskGroup.working, raw.groups["t-chart"])
        assertEquals(PhoneTaskGroup.waiting, shown.groups["t-chart"])
        assertEquals(PhoneTaskGroup.queued, shown.groups["t-buoys"])
        assertTrue(shown.tasklessMinimized(cards).isEmpty())
        assertEquals(listOf("c-chart"), PhoneBoard.minimized(shown.tasks.first(), cards).map { it.id })
    }

    /**
     * INF-17075: a step whose card waits on other work or a tag, and a merge card whose Merge waits on its crewmate's
     * newer card, ask the captain nothing yet, so neither lists under Waiting on you.
     */
    @Test fun aStepHeldOnOtherWorkListsUnderQueuedAndOneThatAsksUnderWaitingOnYou() {
        val rows = listOf("blocked", "ready", "deferred").mapIndexed { index, step ->
            task("t-$step", "INF-3$index", "Set the harbour scheduler", "open").also {
                it["requiredAction"] = mapOf("cardId" to "c-$step", "state" to step)
            }
        }
        val groups = board(rows).groups
        assertEquals(PhoneTaskGroup.queued, groups["t-blocked"])
        assertEquals(PhoneTaskGroup.waiting, groups["t-ready"])
        assertEquals(PhoneTaskGroup.waiting, groups["t-deferred"])
    }

    @Test fun aHeldMergeCardPutAsideLeavesItsTaskOffWaitingOnYou() {
        val raw = board(listOf(task("t-jobs", "INF-14", "Keep the harbour jobs", "active", "idle")))
        val held = PhoneCard.read(json(mapOf(
            "id" to "c-jobs-merge", "title" to "Keep the harbour jobs", "author" to "crewmate", "taskId" to "t-jobs",
            "minimized" to true,
            "body" to """<p class="inf-panel" data-inf-merge-held="[]"><strong>A newer version was pushed after this card went up. Merge returns when this card shows the newer version.</strong></p><p>Kept jobs stay listed where they run.</p>""",
            "actions" to listOf(mapOf("id" to "discard", "label" to "Discard")),
        )))
        assertEquals(PhoneTaskGroup.working, raw.presenting(listOf(held)).groups["t-jobs"])
        val ready = card("c-jobs-merge", "Keep the harbour jobs", "t-jobs", true)
        assertEquals(PhoneTaskGroup.waiting, raw.presenting(listOf(ready)).groups["t-jobs"])
    }

    /**
     * The captain's approved plan from INF-18780, after INF-18779's report, "consistently crash when i switch to the
     * tasks tab": Tasks searched every card put aside once for each task, on the UI thread, and every phone check had
     * only small homes. Each list a main screen works out runs on a record of the size that froze, and a card's body is
     * read only for what that list shows of it, however many tasks there are.
     */
    @Test fun aRecordOfRealSizeReadsEachCardsBodyOnlyForWhatAListShowsOfIt() {
        val raw = largeBoard()
        val reads = IntArray(25)
        val cards = largeCards(reads)
        val stack = cards.filterNot { it.minimized }
        val asideOnce = List(25) { if (it < 11) 1 else 0 }
        fun <T> reading(expected: List<Int>, list: String, work: () -> T): T {
            reads.fill(0)
            val result = work()
            assertEquals(list, expected, reads.toList())
            return result
        }

        // First, as the app words a pushed card before any screen reads it: the title and the one button.
        reading(List(25) { 2 }, "Each card's words") { for (card in cards) card.wordAhead() }

        val tasks = reading(asideOnce, "The Tasks list") { PhoneTaskList(raw, cards) }
        val waiting = tasks.parts.first { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.waiting) }
        assertEquals(11, waiting.rows.count { it.task.minimizedCardId != null })

        val shown = reading(List(25) { 0 }, "Home's stack and project filter") {
            val focus = PhoneProjectFocus.held("proj-lighthouse", PhoneProjectFocus.pills(raw))
            PhoneProjectFocus.shown(stack, focus, raw, PhoneProjectFocus.LetThrough())
        }
        assertEquals(stack.filterIndexed { at, _ -> at % 2 == 1 }.map { it.id }, shown.map { it.id })

        // The record names the first four cards of Home's stack, each by its title.
        val widget = reading(List(25) { if (it in 11..14) 1 else 0 }, "The widget's record") {
            PhoneGlance.of(PhoneGlance.Computer("pin", "Harbour computer"), raw, cards, 1_793_000_000.0, null)
        }
        assertEquals(stack.take(4).map { it.id }, widget.cards.map { it.id })

        val next = raw.applying(largeUpdate())!!
        assertEquals("Sound the southern entrance", next.tasks.first { it.id == "t-1000" }.title)
        reading(asideOnce, "The Tasks list after one task update") { PhoneTaskList(next, cards) }
    }

    /** 1,715 tasks of two projects, most of them done, as a long record holds them. */
    private fun largeBoard(): PhoneBoard {
        val start = 1_793_000_000_000
        val rows = (0 until 1_715).map { n ->
            val status = when {
                n % 100 == 0 -> "open"
                n % 10 < 7 -> "done"
                n % 10 < 9 -> "open"
                else -> "active"
            }
            val lighthouse = n % 2 == 1
            val row = task("t-$n", "${if (lighthouse) "LGT" else "HBR"}-$n", "Chart sounding $n", status, "running".takeIf { n % 20 == 9 })
            row["projectId"] = if (lighthouse) "proj-lighthouse" else "proj-harbour"
            row["createdAt"] = start + n
            if (status == "done") row["closedAt"] = start + n
            row
        }
        val projects = listOf(Triple("proj-harbour", "HBR", "Harbour"), Triple("proj-lighthouse", "LGT", "Lighthouse")).map { (id, key, name) ->
            mapOf("id" to id, "key" to key, "name" to name, "repo" to mapOf("name" to name, "kind" to "git"))
        }
        return PhoneBoard.read(json(mapOf("seq" to 41, "at" to start + 1_715, "tasks" to rows, "projects" to projects)))
    }

    /**
     * 25 open cards: 11 long ones put aside, 448,800 characters between them, and 14 short ones on Home's stack, their
     * projects taking turns. `reads` counts each card's body reads.
     */
    private fun largeCards(reads: IntArray): List<PhoneCard> {
        val line = "<p>The northern entrance was sounded at low water and the chart shows each depth beside its buoy.</p>"
        val long = line.repeat(40_800 / line.length)
        return List(25) { n ->
            val aside = n < 11
            val at = if (aside) n * 100 else 1_200 + n - 11
            val value = mutableMapOf<String, Any?>(
                "id" to "c-$n", "title" to "Sounding $at is ready", "author" to "crewmate", "taskId" to "t-$at",
                "body" to (if (aside) long else line), "actions" to listOf(mapOf("id" to "ok", "label" to "Got it")),
                "createdAt" to 1_793_000_000_000 + at,
            )
            if (aside) value["minimized"] = true
            val sent = json(value) as JsonObject
            PhoneCard.read(JsonObject(object : Map<String, JsonElement> by sent {
                override fun get(key: String): JsonElement? {
                    if (key == "body") reads[n] += 1
                    return sent[key]
                }
            }))
        }
    }

    private fun largeUpdate(): PhoneBoardDelta {
        val row = task("t-1000", "HBR-1000", "Sound the southern entrance", "open")
        row["createdAt"] = 1_793_000_001_000
        return PhoneBoardDelta.read(json(mapOf(
            "baseSeq" to 41, "seq" to 42, "upserts" to listOf(row), "removed" to emptyList<Any>(), "projects" to emptyList<Any>(),
            "links" to mapOf("added" to emptyList<Any>(), "removed" to emptyList<Any>()),
        )))
    }

    /** INF-1293's mask: while the author still works, putting its card aside does not give the captain the turn. */
    @Test fun aWorkingAuthorKeepsItsTaskUnderWorking() {
        val raw = board(listOf(task("t-chart", "INF-12", "Chart the northern entrance", "active", "running")))
        val cards = listOf(card("c-chart", "The chart is ready", "t-chart", true))
        val shown = raw.presenting(cards)
        assertEquals(PhoneTaskGroup.working, shown.groups["t-chart"])
        // Its row still brings the card back, as the Mac's Working row does.
        assertEquals(listOf("c-chart"), PhoneBoard.minimized(shown.tasks.first(), cards).map { it.id })
    }

    @Test fun aCardWithNoTaskGetsItsOwnRowAndAShownCardNone() {
        val raw = board(emptyList())
        val cards = listOf(
            card("c-note", "Your phone is reading your Mac", null, true),
            card("c-open", "Keep the harbour note", null, false),
        )
        assertEquals(listOf("Your phone is reading your Mac"), raw.presenting(cards).tasklessMinimized(cards).map { it.title })
    }

    // INF-3588, the captain's report on INF-3586: a task's row should show its latest available card, and open the task
    // only when no card is up. The row follows the Mac's `openTask` order (src/renderer/src/plugins/point/openTask.ts).
    private fun row(id: String, kind: String = "work", status: String, waiting: String? = null, step: String? = null, away: String? = null): PhoneTask {
        val row = task(id, "INF-21", "Explain the harbour launch window", status, "idle")
        row["kind"] = kind
        if (waiting != null) row["waitingCardId"] = waiting
        if (away != null) row["awayCardId"] = away
        if (step != null) row["requiredAction"] = mapOf("state" to step)
        return board(listOf(row)).tasks.first()
    }

    private fun shown(id: String, task: String, at: Long, actions: Boolean = false, by: String = "crewmate",
                      extra: Map<String, Any?> = emptyMap()): PhoneCard {
        val value = mutableMapOf<String, Any?>(
            "id" to id, "title" to id, "author" to by, "taskId" to task,
            "body" to "<p>The harbour launch window opens at the morning tide.</p>", "status" to "ready",
            "createdAt" to at,
            "actions" to if (actions) listOf(mapOf("id" to "merge", "label" to "Merge", "default" to true)) else emptyList(),
        )
        if (by == "firstmate") { value["meta"] = "firstmate"; value.remove("taskId") }
        value.putAll(extra)
        return PhoneCard.read(json(value))
    }

    @Test fun aRowShowsItsNewestCardOnTheStackWhenNoDecisionWaits() {
        val task = row("t-harbour", status = "active")
        val cards = listOf(
            shown("c-plan", "t-harbour", 1_793_000_001_000),
            shown("c-answer", "t-harbour", 1_793_000_002_000),
            shown("c-ended", "t-harbour", 1_793_000_003_000,
                extra = mapOf("ended" to mapOf("at" to 1_793_000_003_500, "line" to "Merged"))),
            shown("c-writing", "t-harbour", 1_793_000_004_000, extra = mapOf("status" to "streaming")),
            shown("c-answering", "t-harbour", 1_793_000_005_000, extra = mapOf("awaiting" to "answer")),
            shown("c-other", "t-mast", 1_793_000_006_000),
        )
        assertEquals(PhoneRowOpening.card("c-answer"), PhoneBoard.opening(task, cards, canChange = true))
        // A card the captain replied under stays on the stack while its author answers, and shows as the newest.
        val replied = shown("c-replied", "t-harbour", 1_793_000_007_000,
            extra = mapOf("awaiting" to "answer", "sentBackAt" to 1_793_000_007_500))
        assertEquals(PhoneRowOpening.card("c-replied"), PhoneBoard.opening(task, cards + replied, canChange = true))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards.drop(2), canChange = true))
    }

    @Test fun aRowShowsTheDecisionItWaitsOnBeforeANewerCard() {
        val task = row("t-harbour", status = "open", waiting = "c-merge", step = "ready")
        val cards = listOf(
            shown("c-merge", "t-harbour", 1_793_000_001_000, actions = true),
            shown("c-answer", "t-harbour", 1_793_000_002_000),
        )
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, canChange = true))
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, canChange = false))
    }

    @Test fun aRowShowsTheCardsItBringsBackAndOutOfReachOpensTheRecord() {
        val task = row("t-harbour", status = "open", waiting = "c-merge")
        val cards = listOf(
            shown("c-merge", "t-harbour", 1_793_000_001_000, actions = true, extra = mapOf("minimized" to true)),
            shown("c-answer", "t-harbour", 1_793_000_002_000, extra = mapOf("minimized" to true)),
        )
        val back = PhoneBoard.minimized(task, cards).map { it.id }.toSet()
        assertEquals(setOf("c-merge", "c-answer"), back)
        assertEquals(PhoneRowOpening.card("c-merge"), PhoneBoard.opening(task, cards, back, canChange = true))
        // Out of reach, the phone brings nothing back, so nothing of the task is on the stack to show.
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards, canChange = false))
    }

    @Test fun aStepPutOffShowsItsCardAgainOnlyWhenThePhoneCanChange() {
        val task = row("t-harbour", status = "open", step = "deferred")
        val cards = listOf(shown("c-answer", "t-harbour", 1_793_000_002_000))
        assertEquals(PhoneRowOpening.showCard, PhoneBoard.opening(task, cards, canChange = true))
        assertEquals(PhoneRowOpening.card("c-answer"), PhoneBoard.opening(task, cards, canChange = false))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(row("t-harbour", status = "open", step = "blocked"), emptyList(), canChange = true))
    }

    /**
     * INF-16580, the captain's "dismiss the plan card and let it come back when critique is done"; its plan: opening the
     * card early from its task on a phone shows it. Its row asks the computer's show-card move, which brings it forward.
     * Only the card its task names comes forward: another task's card held for its close-out stays held, as on the Mac.
     */
    @Test fun aPlanAwayForItsCritiqueComesForwardFromItsRow() {
        val harbour = task("t-harbour", "INF-21", "Explain the harbour launch window", "active", "idle")
        harbour["awayCardId"] = "c-plan"
        val chart = task("t-chart", "INF-22", "Chart the northern entrance", "active", "running")
        val tasks = board(listOf(harbour, chart))
        val task = tasks.tasks.first { it.id == "t-harbour" }
        val cards = listOf(
            shown("c-plan", "t-harbour", 1_793_000_001_000, actions = true, extra = mapOf("awaiting" to "close-out")),
            shown("c-note", "t-harbour", 1_793_000_000_000),
            shown("c-chart", "t-chart", 1_793_000_002_000, actions = true, extra = mapOf("awaiting" to "close-out")),
        )
        assertEquals(listOf("c-plan"), cards.filter { it.comesForward(tasks) }.map { it.id })
        assertEquals(PhoneRowOpening.showCard, PhoneBoard.opening(task, cards, canChange = true))
        // Out of reach, the move cannot run, so the row shows what is on the stack.
        assertEquals(PhoneRowOpening.card("c-note"), PhoneBoard.opening(task, cards, canChange = false))
    }

    /**
     * The ask, an "advise" button "somewhat similar to critique": a finding card away for its advice comes forward early
     * from the task it asks about, whose row is all that names it once the review closed and left the board.
     */
    @Test fun aFindingAwayForItsAdviceComesForwardFromTheTaskItAsksAbout() {
        val harbour = task("t-harbour", "INF-21", "Post the tide board", "active", "idle")
        harbour["awayCardId"] = "c-finding"
        val tasks = board(listOf(harbour))
        val cards = listOf(
            shown("c-finding", "t-review", 1_793_000_001_000, actions = true, extra = mapOf("awaiting" to "close-out")),
            shown("c-other", "t-review", 1_793_000_002_000, actions = true, extra = mapOf("awaiting" to "close-out")),
        )
        assertEquals(listOf("c-finding"), cards.filter { it.comesForward(tasks) }.map { it.id })
    }

    /**
     * INF-2928 piece 1, the captain's pick, until INF-2941: a first mate question's card names no task, so its row opens
     * the record, where Dismiss is.
     */
    @Test fun aFirstMateQuestionOpensItsRecord() {
        val task = row("t-question", kind = "decision", status = "open", waiting = "harbour-review-day")
        val cards = listOf(shown("harbour-review-day", "t-question", 1_793_000_001_000, actions = true, by = "firstmate"))
        assertEquals(PhoneRowOpening.record, PhoneBoard.opening(task, cards, canChange = true))
    }

    // INF-1854: re-reading a whole 1,227-row board on every task change stalled the phone's scene each couple of
    // seconds. A delta folds onto the board held, as the Mac's applyTaskBoardDelta does; only a gap re-reads.
    // A delta from an older Mac carries no `at` (pass `at = null`).
    private fun delta(base: Int, seq: Int, upserts: List<Map<String, Any?>>, removed: List<String>,
                      added: List<Map<String, String>> = emptyList(), unlinked: List<Map<String, String>> = emptyList(),
                      at: Long? = 1_793_000_100_000): PhoneBoardDelta =
        PhoneBoardDelta.read(json(mapOf(
            "baseSeq" to base, "seq" to seq, "upserts" to upserts, "removed" to removed,
            "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
            "links" to mapOf("added" to added, "removed" to unlinked),
        ) + (if (at == null) emptyMap() else mapOf("at" to at))))

    /** The board's time, which Done's seven days count back from, comes with each delta, as on the iPhone (INF-11309). */
    @Test fun aDeltaOnItsBaseGivesTheNextBoard() {
        val later = task("t-tide", "INF-14", "Read the tide table", "open")
        later["createdAt"] = 1_793_000_000_500
        val held = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            task("t-buoys", "INF-13", "Count the buoys", "open"),
        ))
        val next = held.applying(delta(
            41, 42,
            upserts = listOf(later, task("t-chart", "INF-12", "Chart the northern entrance", "active", "running")),
            removed = listOf("t-buoys"), added = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")),
        ))!!
        assertEquals(42, next.seq)
        assertEquals(1_793_000_100_000.0, next.at)
        assertEquals(listOf("t-chart", "t-tide"), next.tasks.map { it.id })
        assertEquals("running", next.tasks.first().activity)
        assertEquals(PhoneTaskGroup.working, next.groups["t-chart"])
        assertEquals(listOf("t-tide"), next.links?.map { it.toId })
        val unlinked = next.applying(delta(42, 43, emptyList(), emptyList(),
            unlinked = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")), at = null))!!
        assertEquals(true, unlinked.links?.isEmpty())
        assertEquals(1_793_000_100_000.0, unlinked.at)
    }

    @Test fun aDeltaPastAGapAsksForTheWholeBoardAndAnOldOneChangesNothing() {
        val held = board(listOf(task("t-chart", "INF-12", "Chart the northern entrance", "open")))
        assertNull(held.applying(delta(43, 44, emptyList(), listOf("t-chart"))))
        val stale = held.applying(delta(40, 41, emptyList(), listOf("t-chart")))!!
        assertTrue(stale.seq == 41 && stale.tasks.map { it.id } == listOf("t-chart"))
    }

    /**
     * INF-2773: a reopen reads a run of deltas and folds them with one sort; the board is the one applying each in turn
     * gives, through an upsert after a removal, a task removed after its upsert, a link added then taken away, an older
     * delta passed over, and a later gap that asks for the whole board. The board's time is the newest a delta in the
     * run brings, kept past a delta from an older Mac that brings none (INF-11309).
     */
    @Test fun aRunOfDeltasGivesTheBoardThatApplyingEachInTurnGives() {
        fun at(row: MutableMap<String, Any?>, createdAt: Long): Map<String, Any?> = row.also { it["createdAt"] = createdAt }
        val held = board(listOf(
            task("t-chart", "INF-12", "Chart the northern entrance", "active", "idle"),
            at(task("t-buoys", "INF-13", "Count the buoys", "open"), 1_793_000_000_200),
        ))
        val run = listOf(
            delta(40, 41, emptyList(), listOf("t-chart")),
            delta(41, 42, listOf(at(task("t-tide", "INF-14", "Read the tide table", "queued"), 1_793_000_000_100)),
                listOf("t-buoys"), added = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks"))),
            delta(42, 43, listOf(at(task("t-buoys", "INF-13", "Count the buoys", "active", "running"), 1_793_000_000_200)),
                emptyList(), added = listOf(mapOf("fromId" to "t-buoys", "toId" to "t-tide", "type" to "blocks"))),
            delta(43, 44, listOf(at(task("t-mast", "INF-15", "Step the mast", "queued"), 1_793_000_000_100)),
                listOf("t-tide"), unlinked = listOf(mapOf("fromId" to "t-chart", "toId" to "t-tide", "type" to "blocks")),
                at = 1_793_000_200_000),
            delta(44, 45, listOf(task("t-chart", "INF-12", "Chart the northern entrance", "done")), emptyList(), at = null),
        )
        val stepped = run.fold(held) { board, next -> board.applying(next)!! }
        val folded = held.applying(run = run)!!
        assertEquals(stepped.seq, folded.seq)
        assertEquals(stepped.tasks.map { it.id }, folded.tasks.map { it.id })
        assertEquals(stepped.tasks.map { it.status }, folded.tasks.map { it.status })
        assertEquals(stepped.links?.map { "${it.fromId} ${it.toId}" }, folded.links?.map { "${it.fromId} ${it.toId}" })
        assertEquals(1_793_000_200_000.0, stepped.at)
        assertEquals(stepped.at, folded.at)
        assertEquals(listOf("t-chart", "t-mast", "t-buoys"), folded.tasks.map { it.id })
        assertNull(held.applying(run = run + delta(47, 48, emptyList(), emptyList())))
        assertEquals(2, held.applying(run = listOf(delta(39, 40, emptyList(), listOf("t-chart"))))?.tasks?.size)
    }

    /**
     * INF-3764: a board read without its closed rows names the Done rows it left out; a delta that brings one or removes
     * one takes it off that list, and Done counts the rows it left out until they are read.
     */
    @Test fun aBoardWithoutItsClosedRowsCountsTheDoneRowsItLeftOut() {
        val done = task("t-anchor", "INF-11", "Set the anchor", "done")
        done["closedAt"] = 1_793_000_000_400
        val held = PhoneBoard.read(json(mapOf(
            "seq" to 41, "tasks" to listOf(done, task("t-chart", "INF-12", "Chart the northern entrance", "open")),
            "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour")),
            "closedLeftOut" to mapOf("done" to mapOf("proj-harbour" to listOf("t-a", "t-b"))),
        )))
        assertEquals(2, held.leftOutDone)
        val landed = PhoneTaskList(held, emptyList()).parts.first { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.landed) }
        assertEquals(landed.rows.size + 2, landed.count)
        val searched = PhoneTaskList(held, emptyList(), query = "anchor").parts.firstOrNull { it.section == PhoneTaskList.Section.group(PhoneTaskGroup.landed) }
        assertEquals(searched?.rows?.size, searched?.count)

        val brought = task("t-a", "INF-9", "Sound the channel", "done")
        brought["closedAt"] = 1_793_000_000_300
        val next = held.applying(delta(41, 42, listOf(brought), emptyList()))!!
        assertEquals(listOf("t-b"), next.closedLeftOut?.done?.get("proj-harbour"))
        val emptied = next.applying(run = listOf(delta(42, 43, emptyList(), listOf("t-b"))))!!
        assertEquals(0, emptied.leftOutDone)
    }

    // INF-6620 piece 5: tags on the phone, as the Mac's Tasks panel and task record read them (docs/task-tags.md).
    private fun tagged(tasks: List<Map<String, Any?>>, projectTags: List<String>): PhoneBoard {
        val tags = projectTags.map { mapOf("id" to "tag-$it", "name" to it) }
        return PhoneBoard.read(json(mapOf(
            "seq" to 41, "tasks" to tasks, "projects" to listOf(mapOf("id" to "proj-harbour", "name" to "Harbour", "tags" to tags)),
        )))
    }

    private fun carrying(row: MutableMap<String, Any?>, names: List<String>): Map<String, Any?> =
        row.also { it["tags"] = names.map { name -> mapOf("id" to "tag-$name", "name" to name) } }

    /** A card put aside with no task carries no tag: it counts under No tag and lists only under All tags or No tag. */
    @Test fun aCardPutAsideWithNoTaskListsOnlyUnderAllTagsOrNoTag() {
        val raw = tagged(listOf(
            carrying(task("t-buoys", "INF-13", "Count the buoys", "open"), listOf("bug")),
            task("t-chart", "INF-12", "Chart the northern entrance", "open"),
        ), listOf("bug", "idea"))
        val cards = listOf(card("c-note", "Your phone is reading your Mac", null, true))
        fun aside(tag: String?): List<String> = PhoneTaskList(raw, cards, asked = tag).parts.flatMap { part -> part.aside.map { it.title } }
        val chips = PhoneTaskList(raw, cards).tagChips
        assertEquals(listOf("all", "tag-bug", "tag-idea", "none"), chips.map { it.handle })
        assertEquals(listOf(null, 1, 0, 2), chips.map { it.count })
        assertEquals(listOf("Your phone is reading your Mac"), aside(null))
        assertEquals(listOf("Your phone is reading your Mac"), aside(PhoneTaskList.noTag))
        assertEquals(emptyList<String>(), aside("tag-bug"))
    }

    /** The record's Tags row: the carried names, No tags once the project has tags, and no row while it has none. */
    @Test fun theRecordsTagsRowNamesTheTagsOrNoTags() {
        val raw = tagged(listOf(
            carrying(task("t-buoys", "INF-13", "Count the buoys", "open"), listOf("bug", "idea")),
            task("t-chart", "INF-12", "Chart the northern entrance", "open"),
        ), listOf("bug", "idea"))
        val buoys = raw.tasks.first { it.id == "t-buoys" }
        val chart = raw.tasks.first { it.id == "t-chart" }
        assertEquals("bug, idea", PhoneRecord.tagsFact(buoys, raw))
        assertEquals(PhoneMessages.recordTagsNone(), PhoneRecord.tagsFact(chart, raw))
        assertNull(PhoneRecord.tagsFact(chart, board(emptyList())))
    }
}
