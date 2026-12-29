package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/**
 * Your asks as the computer reads it (`taskAsksSchema`, src/shared/taskAsks.ts; docs/task-board.md, "Your asks"): each
 * followed message of the captain's whose own work holds a task the board lists, newest first.
 */
data class PhoneTaskAsks(
    val seq: Double,
    val asks: List<Ask>,
    /** The rows of kept work the board no longer lists. */
    val tasks: List<PhoneTask>,
    val releases: Map<String, Release>,
) {
    /** `words` are cut at a length by the computer, which then marks them `cut`. */
    data class Ask(val id: String, val at: Double, val words: String, val cut: Boolean, val taskIds: List<String>)

    /** Where a merged task stands in a release: `build` where the project holds the app the computer runs, `tag` elsewhere. */
    data class Release(val kind: String, val holds: Boolean?, val version: String?, val lacking: List<String>, val tag: String?) {
        /** Whether the change is not in the captain's app yet (the Mac's `awaitingEffect`). */
        internal val awaited: Boolean get() = kind == "build" && holds == false

        /** The Mac's `releaseWordsOf`; a kind only a newer computer knows says nothing. */
        internal val words: String
            get() = when (kind) {
                "tag" -> tag?.let { PhoneMessages.nowPanelBoardReleaseTag(tag = it) } ?: PhoneMessages.nowPanelBoardReleaseNone()
                "build" -> when {
                    awaited -> PhoneMessages.nowPanelBoardReleaseNotInApp(version = version ?: "")
                    lacking.isEmpty() -> PhoneMessages.nowPanelBoardReleaseInApp()
                    else -> PhoneMessages.nowPanelBoardReleaseNotOn(names = lacking.joinToString(", "))
                }
                else -> ""
            }
    }

    companion object {
        fun read(value: JsonElement, home: String? = null): PhoneTaskAsks {
            val f = PhoneFields.of(value)
            return PhoneTaskAsks(
                f.double("seq"),
                f.list("asks") {
                    val a = PhoneFields.of(it)
                    Ask(a.string("id"), a.double("at"), a.string("words"), a.boolOr("cut") == true, a.list("taskIds", PhoneFields::readString))
                },
                f.list("tasks") { PhoneTask.read(it, home) },
                f.map("releases") {
                    val r = PhoneFields.of(it)
                    Release(r.string("kind"), r.boolOr("holds"), r.stringOr("version"), r.listOr("lacking", PhoneFields::readString).orEmpty(), r.stringOr("tag"))
                },
            )
        }
    }
}

/**
 * The Tasks tab's Your asks, the Mac board's own rows (`boardAsksOf`, src/panels/now/boardAsks.ts): open work keeps a
 * line of its own, done work folds into one line, and a merged task not yet in the captain's app keeps its line.
 * `PhoneAskListTest` replays the Mac's own reading of the same rows.
 *
 * `tag` is the pressed tag as the Tasks list holds it (`PhoneTaskList.tag`), and `open` the asks whose fold is open.
 */
class PhoneAskList(
    read: PhoneTaskAsks,
    board: PhoneBoard,
    query: String = "",
    tag: String? = null,
    focus: String? = null,
    open: Set<String> = emptySet(),
    now: Double = System.currentTimeMillis().toDouble(),
) {
    data class TaskLine(
        /** The line's handle: its ask's id and its task's, since one task may sit under two asks. */
        val id: String,
        val task: PhoneTask,
        val status: PhoneTaskFacts.Status,
        /** Under the title: the task's state, what it waits for and where that stops, then its release. */
        val note: String,
        /** A done task the open fold shows. */
        val folded: Boolean,
    )

    /** `keys` is what the closed fold names: the one task's key and title, or every key. */
    data class Fold(val count: Int, val open: Boolean, val keys: String)

    data class Row(
        val id: String,
        val at: Double,
        val words: String,
        val done: Int,
        val total: Int,
        val own: List<TaskLine>,
        val fold: Fold?,
        /** The fold's tasks while it is open, the newest closed first. */
        val folded: List<TaskLine>,
    )

    val rows: List<Row>
    val isEmpty: Boolean get() = rows.isEmpty()

    init {
        val wanted = read.asks.flatMapTo(HashSet()) { it.taskIds }
        val byId = HashMap<String, PhoneTask>()
        for (task in read.tasks) byId[task.id] = task
        for (task in board.tasks) if (task.id in wanted) byId[task.id] = task
        val words = PhoneTaskList.fold(query.trim())
        fun says(text: String): Boolean = PhoneTaskList.fold(text).contains(words)
        fun line(ask: PhoneTaskAsks.Ask, task: PhoneTask, folded: Boolean): TaskLine {
            val status = PhoneTaskFacts.status(task, now = now, namesWaitEnd = true)
            val note = listOf(status.label, read.releases[task.id]?.words.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · ")
            return TaskLine("${ask.id}:${task.id}", task, status, note, folded)
        }
        // What waits on the captain first, then work moving, queued and the backlog.
        fun order(task: PhoneTask): Int = when (task.group) {
            PhoneTaskGroup.waiting -> 0
            PhoneTaskGroup.working -> 1
            PhoneTaskGroup.queued -> 2
            PhoneTaskGroup.backlog -> 3
            else -> 4
        }
        rows = read.asks.sortedByDescending { it.at }.mapNotNull { ask ->
            val tasks = ask.taskIds.mapNotNull { byId[it] }.filter { it.status != "dropped" }
            val passing = tasks.filter { (focus == null || it.projectId == focus) && PhoneTaskList.carries(it, tag) }
            if (passing.isEmpty()) return@mapNotNull null
            if (words.isNotEmpty() && !says(ask.words) && passing.none { says(it.title) || says(it.shortTitle.orEmpty()) || says(it.key) }) return@mapNotNull null
            val (finished, live) = tasks.partition { it.group == PhoneTaskGroup.landed && read.releases[it.id]?.awaited != true }
            val own = live.sortedWith(compareBy(::order).thenBy { it.createdAt })
            val closed = finished.sortedByDescending { it.closedAt ?: 0.0 }
            val opened = ask.id in open
            val keys = closed.singleOrNull()?.let { "${it.key} ${it.title}" } ?: closed.joinToString(", ") { it.key }
            Row(
                ask.id, ask.at, if (ask.cut) "${ask.words}…" else ask.words,
                done = tasks.count { it.status == "done" }, total = tasks.size,
                own = own.map { line(ask, it, folded = false) },
                fold = if (closed.isEmpty()) null else Fold(closed.size, opened, keys),
                folded = if (opened) closed.map { line(ask, it, folded = true) } else emptyList(),
            )
        }
    }
}
