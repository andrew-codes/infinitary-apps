package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.text.NumberFormat
import java.time.ZoneId

/**
 * A card shared as a link, from the phone (docs/card-links.md, "Sharing from the app"; docs/android.md, "Sharing a card
 * as a link"): the computer's shapes as the Share sheet and From the link read them (src/shared/cardLinks.ts,
 * src/shared/cardLinkInput.ts), and the words the Mac's SharePanel.tsx and LinkInputPanel.tsx write, written the same
 * way. The phone never seals or sends a card: every step is one request to the first mate's computer.
 */
object PhoneCardLinks {
    /** The lengths a link may last, in days, as the sheet lists them. */
    val DAY_CHOICES = listOf(1, 3, 7, 14, 30)

    /** One length in the Share sheet's Link lasts list: open to pick now, or listed with the day it opens. */
    data class Length(val days: Int, val open: Boolean, val words: String)

    /** [unlimited]: the share service counts no open links for this first mate; an older computer never says so. */
    data class Allowance(val inUse: Int, val links: Int, val days: Int, val grows: Double?, val unlimited: Boolean = false) {
        companion object {
            fun read(value: JsonElement?): Allowance = Allowance(
                inUse = value["inUse"].whole ?: 0,
                links = value["links"].whole ?: PhoneContract.shareLinks,
                days = value["days"].whole ?: PhoneContract.shareDays,
                grows = value["grows"].numeric,
                unlimited = value["unlimited"].flag,
            )
        }
    }

    /** [preview]: the link's own preview, `kept` by the share service, `unsure` while it has not said, null for none. */
    data class Link(
        val id: String, val cardId: String, val url: String, val expiresAt: Double, val changed: Boolean, val showDecision: Boolean,
        val preview: String? = null,
    ) {
        companion object {
            fun read(value: JsonElement?): Link? {
                val id = value["id"].text ?: return null
                val url = value["url"].text ?: return null
                return Link(id, value["cardId"].text ?: "", url, value["expiresAt"].numeric ?: 0.0, value["changed"].flag, value["showDecision"].flag, value["preview"].text)
            }
        }
    }

    /** `inf:card-links:get` and its push: whether sharing is off for this computer, its open links and its allowance. */
    data class View(val disabled: Boolean, val links: List<Link>, val allowance: Allowance) {
        companion object {
            fun read(value: JsonElement?): View? {
                if (value !is JsonObject) return null
                return View(value["disabled"].flag, value["links"].list.mapNotNull(Link::read), Allowance.read(value["allowance"]))
            }
        }
    }

    /** `inf:card-links:card`: whether the card's menu offers Share now, and the card's open link. */
    data class ShareState(val shareable: Boolean, val closed: Boolean, val link: Link?) {
        companion object {
            fun read(value: JsonElement?): ShareState? {
                if (value !is JsonObject) return null
                return ShareState(value["shareable"].flag, value["closed"].flag, Link.read(value["link"]))
            }
        }
    }

    data class Detail(val id: String, val kind: String, val text: String?, val count: Int, val shown: Boolean)
    data class Picture(val file: String, val alt: String, val leftOut: Boolean)

    /** What the author chose: details shown, words hidden, pictures left out, their name and the link's days. */
    data class Choices(val show: List<String>, val hide: List<String>, val leaveOut: List<String>, val name: String?, val days: Int) {
        val json: JsonObject get() = PhoneJson.obj(
            "show" to JsonArray(show.map(::JsonPrimitive)),
            "hide" to JsonArray(hide.map(::JsonPrimitive)),
            "leaveOut" to JsonArray(leaveOut.map(::JsonPrimitive)),
            "name" to name?.takeIf { it.isNotEmpty() }?.let(::JsonPrimitive),
            "days" to JsonPrimitive(days),
        )

        companion object {
            fun read(value: JsonElement?): Choices = Choices(
                show = value["show"].list.mapNotNull { it.text },
                hide = value["hide"].list.mapNotNull { it.text },
                leaveOut = value["leaveOut"].list.mapNotNull { it.text },
                name = value["name"].text,
                days = value["days"].whole ?: PhoneContract.shareDays,
            )
        }
    }

    /** The finished page the computer built, with what it found and what the author chose. */
    data class Preview(
        val cardId: String, val digest: String, val title: String, val html: String, val scripts: Boolean,
        val details: List<Detail>, val pictures: List<Picture>, val files: List<String>, val recordings: Boolean,
        val choices: Choices, val allowance: Allowance, val link: Link?,
    ) {
        companion object {
            fun read(value: JsonElement?): Preview? {
                if (value !is JsonObject) return null
                return Preview(
                    cardId = value["cardId"].text ?: return null,
                    digest = value["digest"].text ?: "",
                    title = value["title"].text ?: "",
                    html = value["html"].text ?: "",
                    scripts = value["scripts"].flag,
                    details = value["details"].list.mapNotNull { d ->
                        Detail(d["id"].text ?: return@mapNotNull null, d["kind"].text ?: "path", d["text"].text, d["count"].whole ?: 1, d["shown"].flag)
                    },
                    pictures = value["pictures"].list.mapNotNull { p -> Picture(p["file"].text ?: return@mapNotNull null, p["alt"].text ?: "", p["leftOut"].flag) },
                    files = value["files"].list.mapNotNull { it.text },
                    recordings = value["recordings"].flag,
                    choices = Choices.read(value["choices"]),
                    allowance = Allowance.read(value["allowance"]),
                    link = Link.read(value["link"]),
                )
            }
        }
    }

    /**
     * What a post or chat would show for the link now (`linkPostSchema`): the exact picture and words that leave on Create
     * link or Update link, or the picture every link shares and why ([sealed]). [id] names them for the press that sends
     * them, and is null when the shared picture stands in; [picture] is the JPEG, base64.
     */
    data class Post(val on: Boolean, val sealed: String?, val id: String?, val title: String, val description: String, val picture: String) {
        companion object {
            /** Null while the share service is closed to previews, when the sheet offers none. */
            fun read(value: JsonElement?): Post? {
                if (!value["offered"].flag) return null
                return Post(
                    value["on"].flag, value["sealed"].text, value["id"].text, value["title"].text ?: "",
                    value["description"].text ?: "", value["picture"].text ?: return null,
                )
            }
        }
    }

    /** What Update link would change about the link's preview. */
    enum class PostOwed { Add, Remove }

    /**
     * The sentence under the preview, as SharePosts.tsx: who sees it, or why the link shows the shared picture. It is about
     * the link as Update link would leave it, so there is none while the link holds a preview it would take away.
     */
    fun postWords(post: Post, on: Boolean, owed: PostOwed?): String? = when {
        owed == PostOwed.Remove -> null
        !on -> PhoneMessages.`cardSharePostsOff`()
        post.sealed == "scripts" -> PhoneMessages.`cardSharePostsScripts`()
        post.sealed == "failed" -> PhoneMessages.`cardSharePostsFailed`()
        else -> PhoneMessages.`cardSharePostsOn`()
    }

    /** Whether Update link would change what the link shows in posts: add the preview shown, or take one away. */
    fun postOwed(post: Post?, on: Boolean, link: Link): PostOwed? = when {
        post == null -> null
        on && post.id != null -> PostOwed.Add.takeIf { link.preview != "kept" }
        else -> PostOwed.Remove.takeIf { link.preview != null }
    }

    /** An answer of the computer's: what it made, or its refusal by the computer's word for it. */
    sealed interface Answer<out T> {
        data class Done<T>(val value: T) : Answer<T>
        data class Refused(val refusal: String) : Answer<Nothing>
    }

    /** Reads `{ok, …}` with `take` on success; an answer that is neither reads as `unavailable`. */
    fun <T> answer(value: JsonElement?, take: (JsonElement?) -> T?): Answer<T> {
        if (value["ok"].flag) take(value)?.let { return Answer.Done(it) }
        return Answer.Refused(value["refusal"].text ?: "unavailable")
    }

    data class Voter(val key: String, val guest: Int, val name: String?) {
        companion object {
            fun read(value: JsonElement?): Voter = Voter(value["key"].text ?: "", value["guest"].whole ?: 0, value["name"].text)
        }
    }

    /** One option, button or earlier vote with its count and who cast it. */
    data class Counted(val label: String, val count: Int, val voters: List<Voter>) {
        companion object {
            fun read(value: JsonElement?): Counted = Counted(value["label"].text ?: "", value["count"].whole ?: 0, value["voters"].list.map(Voter::read))
        }
    }

    data class Question(val name: String, val options: List<Counted>)

    /** Where a note sits on the card: words it quotes, a picture, or the whole card. */
    data class Note(val id: String, val voter: Voter, val text: String, val excerpt: String?, val picture: Boolean, val replies: List<Note>) {
        companion object {
            fun read(value: JsonElement?): Note? = Note(
                id = value["id"].text ?: return null,
                voter = Voter.read(value["voter"]),
                text = value["text"].text ?: "",
                excerpt = value["place"]["excerpt"].text,
                picture = value["place"]["picture"].flag,
                replies = value["replies"].list.mapNotNull(::read),
            )
        }
    }

    /** `inf:card-link-input:card`: every vote and note from the card's links; `value` is what the card's frame draws counts from. */
    data class Input(
        val cardId: String, val votes: Int, val notes: Int, val questions: List<Question>, val buttons: List<Counted>,
        val earlierVotes: List<Counted>, val now: List<Note>, val earlier: List<Note>, val value: JsonElement,
    ) {
        /** Nothing came in, as From the link says when empty. */
        val empty: Boolean get() = votes == 0 && notes == 0 && earlierVotes.isEmpty()

        companion object {
            fun read(value: JsonElement?): Input? {
                if (value !is JsonObject) return null
                return Input(
                    cardId = value["cardId"].text ?: return null,
                    votes = value["votes"].whole ?: 0,
                    notes = value["notes"].whole ?: 0,
                    questions = value["questions"].list.map { q -> Question(q["name"].text ?: "", q["options"].list.map(Counted::read)) },
                    buttons = value["buttons"].list.map(Counted::read),
                    earlierVotes = value["earlierVotes"].list.map(Counted::read),
                    now = value["now"].list.mapNotNull(Note::read),
                    earlier = value["earlier"].list.mapNotNull(Note::read),
                    value = value,
                )
            }
        }
    }

    /**
     * One shared card's count of what came in, and the revision that grows with each change to it. The computer seeds the
     * revision from its clock in milliseconds, past an `Int`, so it is read whole as a `Long`.
     */
    data class Counts(val votes: Int, val notes: Int, val revision: Long)

    /** `inf:card-link-input:counts` and its push, by card id. */
    fun counts(value: JsonElement?): Map<String, Counts>? {
        if (value !is JsonObject) return null
        return value["cards"].list.mapNotNull { c ->
            val id = c["cardId"].text ?: return@mapNotNull null
            id to Counts(c["votes"].whole ?: 0, c["notes"].whole ?: 0, (c["revision"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull ?: 0L)
        }.toMap()
    }

    /** A number as the Mac's `formatNumber` writes it, in the phone's locale. */
    fun number(value: Int): String = NumberFormat.getIntegerInstance(PhoneFormats.locale).format(value)

    /** The count in a shared card's bar: `2 votes · 1 note`. */
    fun countWords(votes: Int, notes: Int): String = "${PhoneMessages.`cardLinkVoteCount`(`count` = votes)} · ${PhoneMessages.`cardLinkNoteCount`(`count` = notes)}"

    private val CONTROLS = Regex("[\\p{Cc}\\p{Cf}\\u2028\\u2029]+")
    private val SPACES = Regex(" {2,}")

    /** The marks that order a right-to-left language's line on the screen (`PhoneWords`), which a typed name never holds (`plainName`). */
    private const val MARKS = "\u200F\u2068\u2069"

    /**
     * A typed name with its control and format characters - line breaks, direction overrides and isolates - made spaces,
     * so a name cannot start a line of its own or turn "(name not checked)" around.
     */
    fun plainName(name: String): String = name.replace(CONTROLS, " ").replace(SPACES, " ").trim()

    /**
     * How a person on the link is named: the name they typed, marked as not checked, or their guest number. On screen the
     * name sits in a direction isolate, so a right-to-left name keeps its mark beside it; a quote carries no isolate.
     */
    fun voterWords(voter: Voter, onScreen: Boolean = true): String {
        val name = voter.name?.let(::plainName).orEmpty()
        return if (name.isNotEmpty()) PhoneMessages.`shareNameUnchecked`(`name` = if (onScreen) "\u2068$name\u2069" else name)
        else PhoneMessages.`shareGuest`(`guest` = number(voter.guest))
    }

    fun votersWords(voters: List<Voter>): String = voters.joinToString(", ") { voterWords(it) }

    /** The Mac's line breaks: `\v` is spelled out, since Java's regex reads `\v` as every vertical space. */
    private val LINES = Regex("\r\n|[\n\r\u000B\u000C\u0085\u2028\u2029]")

    /**
     * The quote Use in my reply puts in the person's unsent words: a line naming the viewer, then every line of the note
     * behind "> ", so no line break in the note can end the marking.
     */
    fun noteQuote(note: Note): String =
        (listOf(PhoneMessages.`cardLinkNoteQuote`(`who` = voterWords(note.voter, onScreen = false)).filterNot { it in MARKS }) + note.text.split(LINES).map { "> $it" })
            .joinToString("\n")

    /** The quote after what is already typed, a blank line between them. */
    fun putInReply(typed: String, quote: String): String = if (typed.trim().isEmpty()) quote else "${typed.trimEnd()}\n\n$quote"

    /** Where a note sits, as From the link names it. */
    fun placeWords(note: Note): String = when {
        !note.excerpt.isNullOrEmpty() -> PhoneMessages.`cardLinkNoteOnWords`(`excerpt` = note.excerpt)
        note.picture -> PhoneMessages.`cardLinkNoteOnPicture`()
        else -> PhoneMessages.`cardLinkNoteOnCard`()
    }

    /** The words to hide with `text` added, or null when it adds nothing: empty, already hidden, or past the most. */
    fun hide(hidden: List<String>, text: String): List<String>? {
        val words = text.trim().take(PhoneContract.shareHiddenWord)
        if (words.isEmpty() || words in hidden || hidden.size >= PhoneContract.shareHiddenWords) return null
        return hidden + words
    }

    /**
     * The Link lasts list as the Mac's ShareDaysSelect draws it. A length past the allowance stays listed, unavailable and
     * naming when it opens, rather than left out: a sharer in the first week otherwise sees 7 days as the most a link can
     * last and never learns that 30 days comes after it.
     */
    fun dayLengths(allowance: Allowance, zone: ZoneId = ZoneId.systemDefault()): List<Length> = DAY_CHOICES.map { days ->
        val grows = allowance.grows
        when {
            days <= allowance.days -> Length(days, true, PhoneMessages.`cardShareDayCount`(`count` = days))
            // Before the first link the week has not started, so there is no date to name yet.
            grows == null -> Length(days, false, PhoneMessages.`cardShareDayCountAfterFirstWeek`(`count` = days))
            else -> Length(days, false, PhoneMessages.`cardShareDayCountFrom`(`count` = days, `date` = PhoneFormats.monthLongDay(grows, zone)))
        }
    }

    /** The allowance line: links in use, without a limit when the service counts none, and in the first week how it grows. */
    fun allowanceWords(allowance: Allowance): String {
        if (allowance.unlimited) return PhoneMessages.`cardShareAllowanceUnlimited`(`count` = allowance.inUse)
        val inUse = PhoneMessages.`cardShareAllowance`(`inUse` = number(allowance.inUse), `links` = number(allowance.links))
        if (allowance.links >= PhoneContract.shareLinks) return inUse
        val links = number(allowance.links)
        val days = number(allowance.days)
        val fullLinks = number(PhoneContract.shareLinks)
        val fullDays = number(PhoneContract.shareDays)
        val week = allowance.grows?.let { grows ->
            PhoneMessages.`cardShareFirstWeekGrows`(`date` = PhoneFormats.monthLongDay(grows), `days` = days, `fullDays` = fullDays, `fullLinks` = fullLinks, `links` = links)
        } ?: PhoneMessages.`cardShareFirstWeek`(`days` = days, `fullDays` = fullDays, `fullLinks` = fullLinks, `links` = links)
        return "$inUse $week"
    }

    /** When a link stops opening, and that Update link sends a card that changed since. */
    fun linkWords(link: Link): String =
        PhoneMessages.`cardShareLinkUntil`(`date` = PhoneFormats.monthLongDay(link.expiresAt)) + if (link.changed) " ${PhoneMessages.`cardShareChanged`()}" else ""

    fun refusalWords(refusal: String): String = when (refusal) {
        "disabled" -> PhoneMessages.`cardShareRefusedDisabled`()
        "closed" -> PhoneMessages.`cardShareRefusedClosed`()
        "not-shareable" -> PhoneMessages.`cardShareRefusedNotShareable`()
        "too-big" -> PhoneMessages.`cardShareRefusedTooBig`()
        "open-links" -> PhoneMessages.`cardShareRefusedOpenLinks`()
        "too-many" -> PhoneMessages.`cardShareRefusedTooMany`()
        "unreachable" -> PhoneMessages.`cardShareRefusedUnreachable`()
        "gone" -> PhoneMessages.`cardShareRefusedGone`()
        "changed" -> PhoneMessages.`cardShareRefusedChanged`()
        else -> PhoneMessages.`cardShareRefusedUnavailable`()
    }

    /** A key with its words was found by the name before it, such as `API_KEY=`, and may be ordinary text. */
    fun kindWords(detail: Detail): String = when (detail.kind) {
        "computer" -> PhoneMessages.`cardShareKindComputer`()
        "email" -> PhoneMessages.`cardShareKindEmail`()
        "address" -> PhoneMessages.`cardShareKindAddress`()
        "key" -> if (detail.text == null) PhoneMessages.`cardShareKindKey`() else PhoneMessages.`cardShareKindNamed`()
        else -> PhoneMessages.`cardShareKindPath`()
    }

    /** The card menu's rows once the computer says how the card stands, as the Mac's CardShareMenu draws them. */
    enum class MenuRow { Reading, NotOffered, Closed, Share, CopyLink }

    fun menuRows(state: ShareState?, failed: Boolean): List<MenuRow> = when {
        state == null && !failed -> listOf(MenuRow.Reading)
        state == null || (!state.shareable && !state.closed) -> listOf(MenuRow.NotOffered)
        state.closed -> listOf(MenuRow.Closed)
        else -> listOfNotNull(MenuRow.Share, MenuRow.CopyLink.takeIf { state.link != null })
    }
}
