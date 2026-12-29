package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Swipe to decide (INF-9611's approved plan, docs/ios.md "Cards on the phone"; docs/android.md "Swipe to decide"): a
 * switch of this phone's own, off by default, kept in the app's preferences and never sent to the computer.
 */
object PhoneSwipeToDecide {
    const val KEY = "phone-swipe-to-decide"

    fun saved(saved: PhoneSaved): Boolean = saved.read(KEY) == "true"

    fun save(on: Boolean, saved: PhoneSaved) = saved.write(KEY, if (on) "true" else null)
}

/** The motion and timing of INF-9611's submitted `swipe-settings`, in dp where the iPhone's are points. */
object PhoneSwipeDecideMotion {
    const val LEAN_DEG = 8.0
    const val DECIDE_SHARE = 0.40
    const val DECIDE_CAP_DP = 160.0
    const val FLICK_DP_PER_SECOND = 800.0
    const val FLICK_MIN_SHARE = 0.10
    const val UNDO_HOLD_MS = 4_000L
    const val HELD_MOVES_SHARE = 0.30
    const val FLY_MS = 300
    const val PEEK_DP = 8.0
    const val PEEK_SCALE = 0.97f
    /** The first 10 dp of a drag move nothing, as on the iPhone. */
    const val START_DP = 10.0
    const val FADE_MS = 160
    /** A menu's rows take no tap this soon after the throw that opened it, so the finger's lift never picks one. */
    const val MENU_WAKE_MS = 300L

    fun decideDistance(cardWidth: Double): Double = if (cardWidth <= 0) 0.0 else min(cardWidth * DECIDE_SHARE, DECIDE_CAP_DP)

    /** Whether letting go at `offset` with sideways `velocity` (dp a second, null for a cancelled drag) decides. */
    fun decides(offset: Double, velocity: Double?, cardWidth: Double): Boolean {
        val line = decideDistance(cardWidth)
        if (cardWidth <= 0 || line <= 0 || offset == 0.0) return false
        if (abs(offset) >= line) return true
        if (velocity == null) return false
        val sameWay = (velocity > 0 && offset > 0) || (velocity < 0 && offset < 0)
        return sameWay && abs(velocity) >= FLICK_DP_PER_SECOND && abs(offset) >= cardWidth * FLICK_MIN_SHARE
    }
}

/**
 * INF-10660's bookmark: the choice's label on a tab behind the card's edge the card moves away from, sliding out as the
 * card travels so the label stays on screen through the throw.
 */
object PhoneSwipeBookmark {
    const val TOP_DP = 40.0
    const val HEIGHT_DP = 50.0
    const val TUCK_DP = 14.0
    const val MARGIN_DP = 10.0
    const val TAIL_DP = 16.0
    const val NOTCH_DP = 13.0
    const val PADDING_DP = 28.0
    const val REASON_PILL_DP = 48.0
    /** The bookmark is whole once the card has gone this share of the way to the decide line. */
    const val FADE_IN_SHARE = 0.25

    /**
     * How far a bookmark `width` long shows past the card's edge: as far as the stage leaves room for, never more than
     * leaves `TUCK_DP` under the card, and never so far that either outer corner of its tail comes nearer than
     * `MARGIN_DP` to the stage's edge once the card is moved `offset` and leaned `leanDeg` about its unmoved foot.
     * `direction` is the card's travel on screen, +1 right and -1 left; the stage runs from 0 to `stageWidth`.
     */
    fun slide(width: Double, direction: Double, offset: Double, leanDeg: Double,
              cardMinX: Double, cardWidth: Double, cardHeight: Double, stageWidth: Double): Double {
        if (width <= TUCK_DP || direction == 0.0) return 0.0
        val angle = leanDeg * Math.PI / 180
        val cosine = cos(angle)
        val sine = sin(angle)
        if (cosine <= 0) return 0.0
        // A point dx along the card from its moved foot's centre and `rise` above the foot lands at
        // restFootX + (offset + dx)·cos + rise·sin on screen, a positive angle turning clockwise.
        val restFootX = cardMinX + cardWidth / 2
        val rises = listOf(cardHeight - TOP_DP, cardHeight - TOP_DP - HEIGHT_DP)
        val room = if (direction > 0) {
            val lowest = rises.minOf { it * sine }
            (restFootX + (offset - cardWidth / 2) * cosine + lowest - MARGIN_DP) / cosine
        } else {
            val highest = rises.maxOf { it * sine }
            (stageWidth - MARGIN_DP - restFootX - (offset + cardWidth / 2) * cosine - highest) / cosine
        }
        return max(0.0, min(width - TUCK_DP, room))
    }
}

/**
 * The side a throw heads toward. The main side is the one the card's main button sits on: the right in a left-to-right
 * layout and the left in a right-to-left one. A throw is read from the finger's own travel on screen, and the card moves
 * with the finger in both directions (the iPhone's INF-10796 is its own bug, not a rule).
 */
enum class PhoneSwipeSide {
    TowardMain, TowardOther;

    /** The card's travel on screen for this side: +1 right, -1 left. */
    fun physicalDirection(rightToLeft: Boolean): Int = if ((this == TowardMain) != rightToLeft) 1 else -1

    companion object {
        /** The side a sideways travel of `dx` (positive to the right, on screen) heads toward; null for none. */
        fun from(dx: Double, rightToLeft: Boolean): PhoneSwipeSide? {
            if (dx == 0.0) return null
            return if ((dx > 0) != rightToLeft) TowardMain else TowardOther
        }
    }
}

/** Which way a tapped button flies the card off the deck. */
enum class PhoneSwipeTapDirection { TowardMain, TowardOther, Downward }

/** Why a throw toward a side cannot act and resists instead. */
enum class PhoneSwipeBlockReason {
    /** A danger choice, a Secrets approval, save or bring, or no button to press. */
    TakesATap,
    /** A choice made on the computer. */
    OnComputer,
    /** The default, while a required question has no answer. */
    AnswerFirst,
    /** The card cannot take any press now. */
    Unavailable;

    /** The reason pill's words, naming `computer`, the one the phone shows; Unavailable's come from [PhoneSwipeWait], or none. */
    fun words(computer: String): String? = when (this) {
        TakesATap -> PhoneMessages.`phoneCardsSwipeTakesATap`()
        OnComputer -> PhoneMessages.`phoneCardsSwipeOnComputer`(`computer` = computer)
        AnswerFirst -> PhoneMessages.`phoneCardsSwipeAnswerFirst`()
        Unavailable -> null
    }
}

/** One row of the throw's menu: the exact footer action it presses and whether it is marked danger. */
data class PhoneSwipeMenuRow(val action: JsonElement, val isDanger: Boolean) {
    val id: String get() = action["id"].text.orEmpty()
}

/** What a throw toward one side does, from typed card facts only. */
sealed interface PhoneSwipeOutcome {
    data class PressAction(val action: JsonElement) : PhoneSwipeOutcome
    data class PressNote(val label: String) : PhoneSwipeOutcome
    data object PutAside : PhoneSwipeOutcome
    /** The card's other buttons: danger rows first, the others in footer order, the card's no last. */
    data class OpenMenu(val rows: List<PhoneSwipeMenuRow>) : PhoneSwipeOutcome
    /** The card moves 30% as far as the finger and comes back; nothing is sent. */
    data class Resist(val reason: PhoneSwipeBlockReason) : PhoneSwipeOutcome
}

/** The live state of the shown card a throw reads. */
data class PhoneSwipeCardState(
    /** The computer is in reach and lets this phone change things. */
    val canChange: Boolean = true,
    /** A press of this card is on its way. */
    val changing: Boolean = false,
    /** The body has drawn, so its answers can be read. */
    val revealed: Boolean = true,
    val showsBack: Boolean = false,
    val requiredUnanswered: Boolean = false,
    /** Photos or notes in the field that this computer would refuse with a choice. */
    val carryHolds: Boolean = false,
    /** The card is a Secrets approval this phone may answer. */
    val isSecretsApproval: Boolean = false,
)

/**
 * The pure resolver behind Swipe to decide, the iPhone's `PhoneSwipeDecision`: footer order, choices made on the
 * computer, danger, the card's no, a tap's fly-off and what each side of a throw does.
 */
object PhoneSwipeDecision {
    const val APP_DECLINE_ID = "app-decline"
    const val MERGE_NOT_NOW_ID = "not-now"

    /** The Mac's footer order (`footerGroups.ts`): ghost actions first, then the other non-defaults, then defaults. */
    fun footerOrder(card: PhoneCard): List<JsonElement> {
        val quiet = card.actions.filter { it["variant"].text == "ghost" }
        val choices = card.actions.filter { it["variant"].text != "ghost" }
        return quiet + choices.filter { !it["default"].flag } + choices.filter { it["default"].flag }
    }

    /** Whether a footer action happens only on the computer, as the iPhone's `PhoneCardFoot.onMac` reads it. */
    fun onMac(action: JsonElement, card: PhoneCard): Boolean {
        val effect = action["effect"]
        val kind = effect["kind"].text
        return (kind == "open" && !(effect["target"].text == "browser" && effect["savedSignIn"].flag)) ||
            (kind == "host" && effect["op"].text == "restore-account") ||
            PhoneSecrets.onComputer(action, card)
    }

    fun isDanger(action: JsonElement): Boolean = action["danger"].flag || action["variant"].text == "danger"

    fun isSecretAction(action: JsonElement, isSecretsApproval: Boolean): Boolean =
        isSecretsApproval || PhoneSecretAsk.isKeep(action) || PhoneSecretBring.isBring(action)

    fun isMergeCard(card: PhoneCard): Boolean = card.actions.any { it["effect"]["kind"].text == "merge" }

    /** The card's no among `others`: the first action marked `declines`, else `app-decline`, else a merge card's `not-now`. */
    fun noIndex(others: List<JsonElement>, card: PhoneCard): Int? =
        others.indexOfFirst { it["declines"].flag }.takeIf { it >= 0 }
            ?: others.indexOfFirst { it["id"].text == APP_DECLINE_ID }.takeIf { it >= 0 }
            ?: if (isMergeCard(card)) others.indexOfFirst { it["id"].text == MERGE_NOT_NOW_ID }.takeIf { it >= 0 } else null

    /** A plan's Critique (#426) or a finding card's Advise answers nothing, so no throw presses it; its tap sends the card away like any other. */
    fun asksSecondRead(action: JsonElement): Boolean = PhoneCard.asksSecondRead(action)

    /** Which way a tapped button flies the card off the deck. */
    fun tapDirection(action: JsonElement, card: PhoneCard): PhoneSwipeTapDirection {
        if (action["default"].flag) return PhoneSwipeTapDirection.TowardMain
        val others = footerOrder(card).filter { !it["default"].flag }
        val no = noIndex(others, card)
        if (no != null && others[no] == action && !isDanger(action)) return PhoneSwipeTapDirection.TowardOther
        return PhoneSwipeTapDirection.Downward
    }

    fun menuRows(others: List<JsonElement>, card: PhoneCard): List<PhoneSwipeMenuRow> {
        val no = noIndex(others, card)
        val danger = mutableListOf<PhoneSwipeMenuRow>()
        val middle = mutableListOf<PhoneSwipeMenuRow>()
        val last = mutableListOf<PhoneSwipeMenuRow>()
        others.forEachIndexed { index, action ->
            val red = isDanger(action)
            val row = PhoneSwipeMenuRow(action, red)
            when {
                red -> danger += row
                index == no -> last += row
                else -> middle += row
            }
        }
        return danger + middle + last
    }

    fun resolve(card: PhoneCard, side: PhoneSwipeSide, state: PhoneSwipeCardState): PhoneSwipeOutcome {
        if (card.isPast || card.panelEntryId != null || !state.canChange || state.changing) {
            return PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.Unavailable)
        }
        if (card.actions.isEmpty()) {
            return when (side) {
                PhoneSwipeSide.TowardMain -> {
                    val label = card.noteDoneLabel ?: return PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.TakesATap)
                    // The note's button takes no tap until the body draws (docs/android.md, "Home"), so neither does a throw.
                    if (!state.revealed || state.carryHolds) PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.Unavailable) else PhoneSwipeOutcome.PressNote(label)
                }
                PhoneSwipeSide.TowardOther -> PhoneSwipeOutcome.PutAside
            }
        }
        if (!state.revealed || state.carryHolds) return PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.Unavailable)
        // The thread's foot leaves out Save secret and Bring into Secrets, so a throw from it never sends either.
        val hidden = if (state.showsBack) setOfNotNull(PhoneSecretAsk.of(card)?.pass, PhoneSecretBring.of(card)?.pass) else emptySet()
        val ordered = footerOrder(card).filter { it["id"].text !in hidden && !asksSecondRead(it) }
        return when (side) {
            PhoneSwipeSide.TowardMain -> {
                val main = ordered.firstOrNull { it["default"].flag } ?: return PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.TakesATap)
                when {
                    isDanger(main) || isSecretAction(main, state.isSecretsApproval) -> PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.TakesATap)
                    onMac(main, card) -> PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.OnComputer)
                    state.requiredUnanswered -> PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.AnswerFirst)
                    else -> PhoneSwipeOutcome.PressAction(main)
                }
            }
            PhoneSwipeSide.TowardOther -> {
                val others = ordered.filter { !it["default"].flag }
                if (others.isEmpty()) return PhoneSwipeOutcome.Resist(PhoneSwipeBlockReason.TakesATap)
                val only = others.singleOrNull()
                if (only != null && !isDanger(only) && !onMac(only, card) && !isSecretAction(only, state.isSecretsApproval)) {
                    PhoneSwipeOutcome.PressAction(only)
                } else PhoneSwipeOutcome.OpenMenu(menuRows(others, card))
            }
        }
    }
}

/**
 * What counts as a changed card, the iPhone's `PhoneSwipeCardVersion`: a held choice, an open swipe menu, the second
 * question before Discard or Review carefully and a card still flying off all end when this differs. It holds the card's
 * face, never its body: the computer rewrites the body's fact strip under the same offer about once a minute, and
 * comparing it dropped choices unsent.
 */
data class PhoneSwipeCardVersion(
    val cardId: String,
    val offerId: String? = null,
    val lifecycleId: String? = null,
    val currentUpdateId: String? = null,
    val face: String = "",
    val actions: List<JsonElement> = emptyList(),
) {
    companion object {
        fun of(card: PhoneCard) = PhoneSwipeCardVersion(card.id, card.offerId, card.lifecycleId, card.currentUpdateId, card.faceId, card.actions)
    }
}

/**
 * The 4-second Undo hold on a thrown choice or menu pick, the iPhone's `PhoneSwipeHold`. INF-9611's second rule: a held
 * choice is sent at most once, and never after Undo, after its card changed or closed, or after the phone lost its
 * computer.
 */
class PhoneSwipeHold<P> {
    data class Entry<P>(val token: Long, val version: PhoneSwipeCardVersion, val label: String, val payload: P)

    sealed interface Effect<out P> {
        data object None : Effect<Nothing>
        data class Send<P>(val entry: Entry<P>) : Effect<P>
        data class Undone<P>(val entry: Entry<P>) : Effect<P>
        data class Dropped<P>(val entry: Entry<P>) : Effect<P>
    }

    var current: Entry<P>? = null
        private set
    /**
     * INF-11143: the cards whose choice went to be sent and that the stack still holds, left out of the deck until the
     * stack drops them or their send settles, so a sent card never shows again for a frame.
     */
    var leaving: Set<String> = emptySet()
        private set
    private var nextToken = 1L

    /** The cards the deck leaves out: the one held for Undo and the ones leaving. */
    val hidden: Set<String> get() = current?.let { leaving + it.version.cardId } ?: leaving

    /** Holds a new choice; a choice still held is sent at once. */
    fun hold(version: PhoneSwipeCardVersion, label: String, payload: P): Pair<Long, Effect<P>> {
        val previous = current
        val token = nextToken++
        current = Entry(token, version, label, payload)
        return token to (previous?.let(::sending) ?: Effect.None)
    }

    fun undo(): Effect<P> {
        val held = current ?: return Effect.None
        current = null
        return Effect.Undone(held)
    }

    /** The hold's 4 seconds ended; it sends only while `token` is still the choice held. */
    fun timerFired(token: Long): Effect<P> {
        val held = current?.takeIf { it.token == token } ?: return Effect.None
        current = null
        return sending(held)
    }

    /** Sends the held choice now: the next throw, a button tap, opening the menu, leaving the app or the switch going off. */
    fun flush(): Effect<P> {
        val held = current ?: return Effect.None
        current = null
        return sending(held)
    }

    fun leave(cardId: String) { leaving = leaving + cardId }

    /** A send that finished, was refused or never went: the stack, not the deck, now says whether its card shows. */
    fun settled(cardId: String) { leaving = leaving - cardId }

    /** The stack changed: a held choice whose card closed or changed is dropped unsent. */
    fun stackChanged(versions: List<PhoneSwipeCardVersion>): Effect<P> {
        val ids = versions.map { it.cardId }.toSet()
        leaving = leaving.filter { it in ids }.toSet()
        val held = current ?: return Effect.None
        if (versions.firstOrNull { it.cardId == held.version.cardId } == held.version) return Effect.None
        current = null
        return Effect.Dropped(held)
    }

    /** A held choice is dropped unsent once the phone can no longer change its computer. */
    fun reachChanged(canChange: Boolean): Effect<P> {
        if (canChange) return Effect.None
        val held = current ?: return Effect.None
        current = null
        return Effect.Dropped(held)
    }

    private fun sending(entry: Entry<P>): Effect<P> {
        leaving = leaving + entry.version.cardId
        return Effect.Send(entry)
    }
}

/**
 * INF-11143: Swipe to decide's one deck order. The cards drawn under the shown one are those after it in stack order,
 * going round, less the hidden ones, and the card that comes up when the shown one leaves is the one drawn under it;
 * an unread card elsewhere waits for "N new" (the captain's answer to the plan's next-card question).
 */
object PhoneCardDeckOrder {
    fun underneath(shown: String, ids: List<String>, hidden: Set<String> = emptySet(), depth: Int = 2): List<String> =
        round(shown, ids).filter { it !in hidden }.take(depth)

    /**
     * The card that comes up when `left` leaves: `drawn`, the card drawn under it while a finger or a throw held the deck,
     * while it is still on the deck; else the next card after `left` in `previous`, the stack as it stood, still shown;
     * null when none is left.
     */
    fun comesUp(left: String?, drawn: String? = null, previous: List<String>, ids: List<String>, hidden: Set<String>): String? {
        val showable = ids.filter { it !in hidden }
        if (drawn != null && drawn in showable) return drawn
        if (left != null) round(left, previous).firstOrNull { it in showable }?.let { return it }
        return showable.firstOrNull()
    }

    /** The shown card after the stack changed: `selected` while still on the deck, which nothing re-picks, else what comes up. */
    fun keeps(selected: String?, drawn: String? = null, previous: List<String>, ids: List<String>, hidden: Set<String>): String? {
        if (selected != null && selected in ids && selected !in hidden) return selected
        return comesUp(selected, drawn, previous, ids, hidden)
    }

    private fun round(id: String, ids: List<String>): List<String> {
        val at = ids.indexOf(id)
        if (at < 0) return emptyList()
        return ids.drop(at + 1) + ids.take(at)
    }
}

/**
 * INF-11143: the deck's throws and tapped fly-offs in flight, each by its token. Undo, a chevron, the count's menu,
 * the switch going off and the shown card closing cancel it, and a flight that lands cancelled does nothing.
 */
class PhoneSwipeFlights {
    var current: Long? = null
        private set
    private var next = 1L

    val flying: Boolean get() = current != null

    fun begin(): Long = next++.also { current = it }

    fun cancel() { current = null }

    fun isCurrent(token: Long): Boolean = current == token

    /** Ends the flight `token`; false for one cancelled or replaced, which must do nothing more. */
    fun land(token: Long): Boolean {
        if (current != token) return false
        current = null
        return true
    }
}

/** INF-11143: why a throw resists on a card that cannot take a press now, for the reason pill. */
enum class PhoneSwipeWait {
    OutOfReach, Sending, Loading;

    val words: String
        get() = when (this) {
            OutOfReach -> PhoneMessages.`phoneCardsSwipeOutOfReach`()
            Sending -> PhoneMessages.`phoneCardsSwipeSending`()
            Loading -> PhoneMessages.`phoneCardsSwipeStillLoading`()
        }

    companion object {
        /**
         * In the order `PhoneSwipeDecision.resolve` checks; null for a card that cannot change by waiting, such as a past
         * card, a panel's card, one held by photos, or a phone in reach that may only read. A note with no button has
         * nothing to wait for.
         */
        fun of(card: PhoneCard, state: PhoneSwipeCardState, inReach: Boolean): PhoneSwipeWait? {
            if (card.isPast || card.panelEntryId != null) return null
            if (!state.canChange) return if (inReach) null else OutOfReach
            if (state.changing) return Sending
            if (!state.revealed && (card.actions.isNotEmpty() || card.value["noteDone"]["label"].text != null)) return Loading
            return null
        }
    }
}
