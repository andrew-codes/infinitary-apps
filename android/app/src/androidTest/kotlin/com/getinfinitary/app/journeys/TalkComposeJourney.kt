package com.getinfinitary.app.journeys

import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Rect
import android.os.PersistableBundle
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import com.getinfinitary.app.PhoneTheme
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The `talk-compose` part (scripts/android-test-plan.ts), what the iPhone's `testComposeAndSend` checks: a library photo
 * and typed words stay in Home's message box across the tabs, a turn on its side and the computer's sheet, where
 * Ctrl+Enter sends nothing; a tap on the waiting photo opens it full screen and only its cross removes it; a copied picture pastes in as one more photo; the ask goes to the Mac with both photos and
 * the card in view; the reply line opens the Conversation at that round, which keeps the saved words and sends nothing;
 * a card's press and a line typed under a card show on the strip as card rounds, and the Conversation lists the cards
 * waiting and answered, each tile opening its card; and a long press on the newest message edits it, and the revert icon
 * takes it back, as the strip and the Conversation both read.
 *
 * Data: the disposable test home's harbour ask and hero card, its saved rounds and its first mate and crewmate cards.
 * Completion: the home's record of writes holds the ask with its photos and card, and each take-back the phone sent.
 */
@RunWith(AndroidJUnit4::class)
class TalkComposeJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun composeAndSend() {
        launchJoined()
        home("empty-cards")
        cardTitle(home("hero-card").getString("title"))
        relaunch()
        val fixture = home("talk-fixture")
        val words = fixture.getString("text")
        // Beside a card the box at rest draws no Photos button; focus draws it.
        focusMessageBox()
        choosePhoto(By.res("photos-button"), "photo-chip")
        type(By.res("message-input"), words)
        picture("message-and-photo")
        val beforeDraft = writes(talkState()).size
        composerDraft(words)
        fact("Ctrl+Enter behind the computer's sheet sends no hidden composer request") {
            requireThat(writes(talkState()).size == beforeDraft, "The draft's checks sent ${writes(talkState()).size - beforeDraft} writes")
        }
        val photos = count(By.res("photo-chip"))
        fact("A copied picture pastes into the message box as one more photo") { pasteScreenshot(words) }
        // A long press with nothing it can paste selects a word under an open menu; a tap in the box closes the menu.
        if (exists(By.text("Copy")) || exists(By.text("Select all"))) tap(By.res("message-input"))
        picture("draft-portrait-ready")
        requireSoon("Send never lit") { device.findObject(By.res("send-button"))?.isEnabled == true }
        tap(By.res("send-button"))
        val sent = home("talk-sent")
        val message = writes(sent).firstOrNull { it.optString("channel") == "inf:converse" }
        requireThat(message != null, "No message reached the Mac: $sent")
        fact("The message goes as the captain") { requireThat(message!!.optJSONObject("actor")?.optString("kind") == "captain", "Actor ${message.opt("actor")}") }
        val payload = message!!.getJSONArray("args").getJSONObject(0)
        fact("The message carries the typed words") { requireThat(payload.optString("text") == words, "It said ${payload.optString("text")}") }
        fact("The message names the card in view") {
            requireThat(!payload.isNull("visibleCardId") && payload.optString("visibleCardId") == fixture.optString("visibleCardId"),
                "It named ${payload.opt("visibleCardId")}, not ${fixture.opt("visibleCardId")}")
        }
        fact("The message names no past card") { requireThat(!payload.has("pastCardId"), "It named the past card ${payload.opt("pastCardId")}") }
        fact("The message carries the picked photo and the pasted picture, in the order the box took them") {
            val images = payload.optJSONArray("images")
            requireThat(images?.length() == photos + 1, "It carried ${images?.length() ?: 0} pictures, not ${photos + 1}")
            for (image in objects(images!!)) requireThat(image.optInt("bytes") > 0, "A picture went empty: $image")
        }
        requireThat(sent.getJSONObject("lastTurn").optString("you") == words, "The Mac keeps the ask as the last turn: ${sent.opt("lastTurn")}")
        requireVisible(By.res("last-turn-you"), "the ask as the last turn")
        requireThat(count(By.res("photo-chip")) == 0, "The box let go of its photos once sent")
        fact("The message box holds its rows once sent") { composerBounds("after the send") }
        picture("last-turn")
        replyReading(sent)
        longReplyReading()
        conversationCards()
        takeBack(fixture.getString("takeBackWords"))
        requireEveryFact()
    }

    private fun talkState() = home("talk-state", method = "GET")

    /**
     * The box holds each control it draws, the rounds stand above it inside the screen, and the card's pager stands above
     * both, never under them.
     */
    private fun composerBounds(where: String) {
        val screen = Rect(0, 0, device.displayWidth, device.displayHeight).apply { inset(-1, -1) }
        // message-box tags the box's content inside its own padding, and Compose reports a control under 48dp at its
        // centered 48dp touch target, so a 44dp control's node stands 2dp past the content while it is drawn in the box.
        val pad = Math.round(PhoneTheme.space2.value * instrumentation.targetContext.resources.displayMetrics.density)
        val box = Rect(requireVisible(By.res("message-box"), "the message box $where").visibleBounds).apply { inset(-pad, -pad) }
        requireThat(screen.contains(box), "The message box at $box runs past the screen $where")
        for (tag in listOf("message-input", "photos-button", "send-button", "photo-chip", "photo-chip-remove")) for (node in device.findObjects(By.res(tag))) {
            requireThat(Rect(box).apply { inset(-1, -1) }.contains(node.visibleBounds), "The message box at $box clips $tag at ${node.visibleBounds} $where")
        }
        var top = box.top
        for (tag in listOf("last-turn", "last-turn-older")) device.findObject(By.res(tag))?.visibleBounds?.let { round ->
            requireThat(screen.contains(round) && round.bottom <= box.top + 1, "The round $tag at $round is not above the box at $box inside the screen $where")
            top = minOf(top, round.top)
        }
        device.findObject(By.res("card-pager"))?.visibleBounds?.let { pager ->
            requireThat(screen.contains(pager), "The card's pager at $pager runs past the screen $where")
            requireThat(pager.bottom <= top + 1, "The card's pager at $pager lies under the message box and its rounds from $top $where")
        }
    }

    /** One composer keeps the typed words and the photo across tabs, a turn on its side and a sheet. */
    private fun composerDraft(words: String) {
        fact("The message box holds its rows with a draft") { composerBounds("with a draft") }
        requireWords(By.res("message-input"), words, "The box's words")
        requireThat(count(By.res("photo-chip")) == 1, "The box holds one photo")
        fact("A tap on the photo opens it full screen and closing keeps it") {
            tap(By.res("photo-chip"))
            requireWords(By.res("viewer-title"), "Pictures not sent yet", "The viewer's title")
            requireVisible(By.res("picture-remove"), "the viewer's Remove from message")
            picture("waiting-photo-opened")
            tap(By.res("viewer-done"))
            requireThat(waitForGone(By.res("card-picture-viewer")), "The viewer stayed open after Done")
            requireThat(count(By.res("photo-chip")) == 1, "The box's photo after looking at it")
        }
        tap(By.res("photo-chip-remove"))
        requireSoon("The photo's chip stayed after a tap on its cross") { count(By.res("photo-chip")) == 0 }
        fact("Removing the photo keeps the unsent words") { requireWords(By.res("message-input"), words, "The box's words after removing the photo") }
        // Photos beside a card needs the box's focus, which raises the keyboard; Back takes it down before the picker, as
        // a trip to the picker with the keyboard up leaves a later Back to a keyboard that is gone (INF-16557).
        focusMessageBox()
        keyboardDownIfUp()
        choosePhoto(By.res("photos-button"), "photo-chip")
        keyboardDownIfUp()
        // The tabs in their order, Activity last; the message box is Home's alone.
        for (name in listOf("tasks", "activity", "home")) {
            tab(name)
            val surface = mapOf("tasks" to "tasks-pane", "activity" to "activity-pane", "home" to "card-title").getValue(name)
            requireVisible(By.res(surface), "the $name tab's own view")
            if (name == "home") {
                fact("Changing tabs keeps the unsent words and photo") {
                    requireWords(By.res("message-input"), words, "The box's words after the tabs")
                    requireThat(count(By.res("photo-chip")) == 1, "The box's photo after the tabs")
                    requireThat(count(By.res("message-box")) == 1, "One message box on Home")
                    composerBounds("after the tabs")
                }
            } else if (!isWide()) {
                // Beside the sidebar the message box is Home's column, so a wide screen shows it on every tab.
                fact("$name runs to the foot with no message box over it") { requireAbsent(By.res("message-box"), "a message box on $name") }
            }
        }
        picture("draft-after-tabs")
        device.setOrientationLeft()
        try {
            requireVisible(By.res("message-input"), "the box on its side")
            fact("Turning keeps the unsent words and photo") {
                requireWords(By.res("message-input"), words, "The box's words on its side")
                requireThat(count(By.res("photo-chip")) == 1, "The box's photo on its side")
            }
            fact("The box stays at the stage's foot on its side") {
                val box = requireVisible(By.res("message-box"), "the box on its side").visibleBounds
                requireThat(box.top > device.displayHeight / 2, "The box at $box is not at the foot of ${device.displayHeight}")
            }
            fact("The message box holds its rows on its side") { composerBounds("on its side") }
            fact("On its side the card's whole heading can be read") {
                val title = requireVisible(By.res("card-title"), "the card's heading on its side").visibleBounds
                requireThat(inScreen(title) && title.height() > 0, "The heading at $title is clipped")
            }
            picture("draft-landscape")
            fact("On its side the card's choice can be read and pressed above the box") {
                // Scrolling the card to its choice is reading, which can step the box aside short of the card's end; the end
                // of the words brings it back, and the choice must still show above it there
                // (docs/android/reading-nearly-full-screen.md).
                reveal(By.res(Pattern.compile("card-action-.*")), "a choice of the card on its side")
                for (step in 0 until 3) {
                    if (waitFor(By.res("message-box"), 1_000) != null) break
                    cardScroller()?.fling(Direction.DOWN)
                    CardNodes.awaitSettled()
                }
                val action = reveal(By.res(Pattern.compile("card-action-.*")), "a choice of the card on its side")
                val box = requireVisible(By.res("message-box"), "the box on its side").visibleBounds
                requireThat(action.visibleBounds.bottom <= box.top + 1, "The choice at ${action.visibleBounds} lies under the box at $box")
                requireThat(control(action).isEnabled, "The choice on its side cannot be pressed")
                picture("draft-landscape-card-action")
                requireWords(By.res("message-input"), words, "Reading the card leaves the draft alone")
                requireThat(count(By.res("photo-chip")) == 1, "Reading the card leaves the photo alone")
            }
        } finally {
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
        requireVisible(By.res("message-input"), "the box upright again")
        fact("Turning back keeps the unsent words and photo") {
            requireWords(By.res("message-input"), words, "The box's words upright again")
            requireThat(count(By.res("photo-chip")) == 1, "The box's photo upright again")
            composerBounds("upright again")
        }
        picture("draft-returned-to-portrait")
        // One real press behind a sheet must not send the kept words and photo.
        pressCtrl(KeyEvent.KEYCODE_I)
        requireVisible(By.res("computer-row"), "the computer's sheet Ctrl+I opens")
        pressCtrl(KeyEvent.KEYCODE_ENTER)
        picture("sheet-after-command-return")
        back()
        requireThat(waitForGone(By.res("computer-row")), "The computer's sheet stayed open")
        picture("draft-after-sheet-command-return")
        fact("The sheet left the draft as it was") {
            requireWords(By.res("message-input"), words, "The box's words after the sheet")
            requireThat(count(By.res("photo-chip")) == 1, "The box's photo after the sheet")
        }
    }

    /** A screenshot copied as a person copies one, pasted from the message box's menu, joins its photos; the words stay. */
    private fun pasteScreenshot(words: String) {
        val held = count(By.res("photo-chip"))
        val photo = putPhotoInLibrary()
        instrumentation.runOnMainSync {
            val clipboard = instrumentation.targetContext.getSystemService(ClipboardManager::class.java)
            val clip = ClipData.newUri(instrumentation.targetContext.contentResolver, "Screenshot", photo)
            // SystemUI's copied-picture preview opens over the message box, where the long press below then lands and
            // opens the system's share sheet; on an emulator SystemUI leaves the preview out for this extra.
            clip.description.extras = PersistableBundle().apply { putBoolean(SUPPRESS_CLIPBOARD_PREVIEW, true) }
            clipboard.setPrimaryClip(clip)
        }
        // A long press with the keyboard down raises it, which moves the box and its open menu after the menu is read, so a
        // tap on Paste lands where the menu was. With the keyboard up first, the menu opens where it stays.
        tap(By.res("message-input"))
        requireVisible(By.res("hide-keyboard"), "the keyboard-down button the raised keyboard brings")
        requireVisible(By.res("message-input"), "the message box").holdWhenStill()
        tap(By.text("Paste"))
        requireSoon("The pasted picture never joined the box's photos", 30_000) { count(By.res("photo-chip")) == held + 1 }
        requireWords(By.res("message-input"), words, "Pasting a picture leaves the typed words alone")
    }

    /** The reply line opens the Conversation at its round, which keeps the saved words and sends nothing. */
    private fun replyReading(sent: JSONObject) {
        val round = sent.getJSONObject("lastTurn")
        val question = round.getString("you")
        val reply = round.getJSONObject("reply")
        val words = reply.optString("words").ifEmpty { reply.getString("text") }
        val before = talkState()
        tap(By.res("last-turn-reply"))
        requireVisible(By.res("conversation-sheet"), "the Conversation the reply line opens")
        fact("The Conversation keeps the saved reply's literal words") { requireVisible(By.res("conversation-words").text(words), "the saved reply") }
        fact("The bubble shows the saved question without added quotes") { requireVisible(By.res("conversation-you").text(question), "the saved question") }
        fact("The Conversation keeps its round through a change of appearance") {
            appearances("conversation-reply", By.res("conversation-you").text(question), "the saved question")
        }
        back()
        requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
        val after = talkState()
        fact("Reading and closing the Conversation sends nothing") { requireThat(writes(after).size == writes(before).size, "Reading sent ${writes(after).size - writes(before).size} writes") }
        requireThat(after.getJSONObject("lastTurn").optString("you") == question, "The saved question changed: ${after.opt("lastTurn")}")
    }

    /** Saved long and picture-only rounds: the Conversation keeps exact multiline words, shows the long question whole, scrolls, and sends nothing. */
    private fun longReplyReading() {
        home("empty-cards")
        val fixture = home("reply-reading-fixture")
        relaunch()
        // Until the saved rounds arrive the strip still shows the ask sent earlier, whose words are no picture's.
        requireWords(By.res("last-turn-reply"), fixture.getString("problemWords"), "The picture-only round's reply on the strip", 20_000)
        var pictureWords: String? = null
        fact("The picture-only message shows as the last turn") {
            pictureWords = wordsIn(requireVisible(By.res("last-turn-you"), "the picture-only message as the last turn"))
        }
        val before = talkState()
        tap(By.res("last-turn-reply"))
        val problem = By.res("conversation-words").text(fixture.getString("problemWords"))
        fact("The Conversation keeps the problem reply's words") { requireVisible(problem, "the problem reply") }
        fact("A picture-only message reads as its picture words") {
            requireVisible(By.res("conversation-you").text(requireNotNull(pictureWords) { "The strip named no picture words to read" }), "the picture-only message")
        }
        fact("The problem round keeps its words through a change of appearance") { appearances("conversation-picture-problem", problem, "the problem reply") }
        back()
        requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
        val long = fixture.getString("words")
        fact("The Conversation keeps the long reply's words") {
            tap(By.res("last-turn-older-reply"))
            requireVisible(By.res("conversation-words").text(long), "the long reply")
            requireVisible(By.res("conversation-you").text(fixture.getString("question")), "the long question, whole")
            appearances("conversation-long-reply", By.res("conversation-words").text(long), "the long reply")
            requireVisible(By.res("conversation-scroll"), "the Conversation's scroller")
            // The way back to light redraws the sheet after the reply first shows again, so a node found then goes stale;
            // each reading finds the reply and the scroller anew.
            fun roomBelowReply() = device.findObject(By.res("conversation-scroll")).visibleBounds.bottom - device.findObject(By.res("conversation-words").text(long)).visibleBounds.bottom
            var room = 0
            requireSoon("The long reply and the Conversation's scroller never read together") { room = roomBelowReply(); true }
            if (room <= 1) {
                requireSoon("The Conversation's scroller never took a scroll") { device.findObject(By.res("conversation-scroll")).scroll(Direction.DOWN, 1f); true }
                requireSoon("The long reply never scrolled into view") { roomBelowReply() > 0 }
                picture("conversation-long-reply-scrolled")
            }
        }
        if (exists(By.res("conversation-sheet"))) {
            back()
            requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
        }
        val after = talkState()
        fact("Reading either saved round sends no message") { requireThat(writes(after).size == writes(before).size, "Reading sent ${writes(after).size - writes(before).size} writes") }
        fact("Reading and scrolling do not change saved words") {
            requireThat(after.opt("lastTurn").toString() == before.opt("lastTurn").toString(), "The saved rounds changed: ${before.opt("lastTurn")} to ${after.opt("lastTurn")}")
        }
    }

    /**
     * The phone's own press of a card's button shows on the strip as a card round, which opens the Conversation; its Cards
     * view lists the card waiting and the one answered, and a tile opens its card on Home, after which the Conversation
     * comes back as it was.
     */
    private fun conversationCards() {
        home("empty-cards")
        val pressed = home("conversation-card")
        val title = pressed.getString("title")
        val chose = "Chose “${pressed.getString("label")}”"
        showCard(title)
        waitUntilEnabled(By.res("card-action-bars"), "The card's choice")
        reveal(By.res("card-action-bars"), "the card's choice").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(title)), "The pressed card leaves the stage")
        fact("The press shows on the strip as a card round that reads as a past choice") {
            val name = requireVisible(By.res("last-turn-card"), "the card round", 15_000)
            requireThat(wordsIn(name).contains(title), "The card round names ${wordsIn(name)}")
            requireWords(By.res("last-turn-you"), chose, "The card round's answer")
            requireVisible(By.res("last-turn-older-you"), "the message before it as the older round")
            cardRowPlaces()
            appearances("strip-card-round", By.res("last-turn-you"), "the card round's answer")
        }
        fact("The card's name opens the Conversation at the card round, never the card") {
            tap(By.res("last-turn-card"))
            requireVisible(By.res("conversation-you").text(chose), "the card round in the Conversation")
            requireAbsent(By.res("card-title").text(title), "the card the name opened")
            back()
            requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
            requireVisible(By.res("last-turn-card"), "the strip as it was once the Conversation closed")
        }
        if (exists(By.res("conversation-sheet"))) back()
        val waiting = home("conversation-waiting")
        val waitingTitle = waiting.getString("title")
        showCard(waitingTitle)
        var opened = false
        fact("With a card up the focused box shows the newest round, which opens the Conversation") {
            // With a card up the box rests on one line beside the pager; focused, its newest round shows above it.
            focusMessageBox()
            requireVisible(By.res("last-turn-you"), "the newest round over the focused box with a card up")
            tap(By.res("last-turn-you"))
            requireVisible(By.res("conversation-sheet"), "the Conversation the newest round opens")
            opened = true
        }
        // The steps below read the Conversation that round opens; when it is missing, the miss above says why they went unread.
        if (opened) conversationRoundsAndCards(title, chose, pressed, waiting)
        if (exists(By.res("conversation-sheet"))) back()
        requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed open")
        cardActsOnTheStrip(title, chose, waiting)
        home("empty-cards")
    }

    /**
     * The Conversation the newest round opened: it starts at the card round, its Cards view lists the card waiting before
     * the answered one, and the answered card's tile opens it on Home, after which the Conversation comes back as it was.
     */
    private fun conversationRoundsAndCards(title: String, chose: String, pressed: JSONObject, waiting: JSONObject) {
        fact("The Conversation opens at the card round") { requireVisible(By.res("conversation-you").text(chose), "the card round") }
        val pressedTile = By.res("conversation-tile-${pressed.getString("id")}")
        fact("The card's tile stands before the press") { requireVisible(pressedTile, "the pressed card's tile") }
        fact("The Conversation keeps its rounds through a change of appearance") {
            appearances("conversation-everything", By.res("conversation-scroll"), "the Conversation")
            requireVisible(By.res("conversation-you").text(chose), "the card round after the change of appearance")
        }
        tap(By.res("conversation-show-cards"))
        val waitingTile = By.res("conversation-tile-${waiting.getString("id")}")
        fact("Cards lists the card waiting on you first, then the answered card") {
            val first = requireVisible(waitingTile, "the waiting card's tile")
            requireVisible(By.res("conversation-section-answered"), "the answered cards")
            val second = requireVisible(pressedTile, "the answered card's tile")
            requireThat(first.visibleBounds.top < second.visibleBounds.top, "Waiting on you at ${first.visibleBounds} is not above ${second.visibleBounds}")
        }
        fact("The Cards view keeps its tiles through a change of appearance") { appearances("conversation-cards", pressedTile, "the answered card's tile") }
        fact("A tile opens its card on Home, and the Conversation comes back as it was once the card leaves") {
            tap(pressedTile)
            requireThat(waitForGone(By.res("conversation-sheet")), "The Conversation stayed over the card")
            requireVisible(By.res("card-title").text(title), "the card the tile opens")
            tap(By.res("card-aside"))
            requireVisible(By.res("conversation-sheet"), "the Conversation once the card leaves")
            requireVisible(waitingTile, "the Cards view it was left on")
        }
    }

    /**
     * Two card acts in a row keep both on the strip, newest first; a line typed under a crewmate's card is a card round with
     * no reply line, marked working while the first mate works; one typed under the first mate's own card is also a
     * message and keeps its reply line.
     */
    private fun cardActsOnTheStrip(chart: String, charted: String, waiting: JSONObject) {
        val title = waiting.getString("title")
        showCard(title)
        waitUntilEnabled(By.res("card-action-north"), "North")
        reveal(By.res("card-action-north"), "North").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(title)), "The answered card stayed")
        fact("Two card acts in a row keep both on the strip, newest first") {
            requireSoon("The newer press is not the newest round", 15_000) { wordsIn(device.findObject(By.res("last-turn-card"))).contains(title) }
            requireWords(By.res("last-turn-you"), "Chose “${waiting.getString("label")}”", "The newest round's answer")
            requireThat(wordsIn(requireVisible(By.res("last-turn-older-card"), "the older card round")).contains(chart), "The older round names another card")
            // A card round's answer answers to last-turn-older-you as a message's bubble does, so the message before both
            // presses has left the strip when the older round's answer is the first press.
            requireWords(By.res("last-turn-older-you"), charted, "The older round's answer")
            appearances("strip-two-card-rounds", By.res("last-turn-older-card"), "the older card round")
        }
        for ((command, words, message) in listOf(
            Triple("conversation-crew-card", "Chart the south channel next.", false),
            Triple("conversation-mate-card", "Move it to Monday.", true),
        )) {
            if (!message) {
                // A real first mate turn the home's model holds open, so the line below lands while the first mate works.
                home("empty-cards")
                sendMessage(home("character-fixture").getString("text"))
            }
            val card = home(command)
            val cardTitle = card.getString("title")
            showCard(cardTitle)
            reveal(By.res("card-reply"), "the card's reply")
            type(By.res("card-reply"), words)
            waitUntilEnabled(By.res("card-send"), "The reply's Send")
            reveal(By.res("card-send"), "the reply's Send").tapWhenStill()
            fact("The line typed under $cardTitle is the newest round") {
                // The card stays up and the reply's send drops all focus, so the box rests and draws no last turn until focused.
                focusMessageBox()
                requireSoon("The line typed under $cardTitle is not the newest round", 15_000) { wordsIn(device.findObject(By.res("last-turn-card"))).contains(cardTitle) }
                requireWords(By.res("last-turn-you"), words, "The round's typed words")
            }
            if (message) {
                fact("A line under the first mate's own card keeps its reply line") { requireVisible(By.res("last-turn-reply"), "the reply line") }
                fact("The typed round keeps its place through a change of appearance") { appearances("strip-typed-under-card", By.res("last-turn-card"), "the newest card round", focused = true) }
            } else {
                fact("A line under a crewmate's card is no message and has no reply line") { requireAbsent(By.res("last-turn-reply"), "a reply line") }
                fact("While the first mate works, the card round starts with its mark, in the logo column") {
                    val mark = requireVisible(By.res("last-turn-card-working"), "the working mark", 20_000).visibleBounds
                    picture("strip-card-working")
                    val row = cardRowPlaces()
                    requireThat(mark.right <= row.left + dp(24), "The working mark at $mark stands outside the logo column of $row")
                }
                val finished = home("character-finished")
                requireThat(!finished.optBoolean("busy", true), "The held turn never finished: $finished")
            }
            home("empty-cards")
        }
    }

    private fun dp(points: Int) = Math.round(points * instrumentation.targetContext.resources.displayMetrics.density)

    /**
     * A card round draws the card's name beside the answer at the row's end, as the Mac does, so the row's first 24 dp
     * stay the first mate's logo column; the answer keeps up to 55% of the row. The row spans the message box's column,
     * the box's frame, which stands `PhoneTheme.space2` outside the content message-box tags. The answer is its bubble,
     * whose words last-turn-you tags `PhoneTheme.space3` inside each side.
     */
    private fun cardRowPlaces(): Rect {
        val box = Rect(requireVisible(By.res("message-box"), "the message box").visibleBounds).apply { inset(-dp(PhoneTheme.space2.value.toInt()), 0) }
        val named = requireVisible(By.res("last-turn-card"), "the card round's name").visibleBounds
        val said = Rect(requireVisible(By.res("last-turn-you"), "the card round's answer").visibleBounds).apply { inset(-dp(PhoneTheme.space3.value.toInt()), 0) }
        val row = Rect(box.left, named.top, box.right, named.bottom)
        requireThat(named.left >= row.left + dp(24), "The card's name at $named stands in the logo column of $row")
        requireThat(Math.abs(said.right - row.right) <= dp(1) + 1, "The answer at $said does not end the row $row")
        requireThat(Math.abs(said.left - named.right - dp(8)) <= dp(1) + 1, "The card's name at $named does not stand 8 dp before the answer at $said")
        requireThat(said.width() <= row.width() * 0.55 + dp(1), "The answer at $said takes more than 55% of the row $row")
        return row
    }

    /** Waits on the test home until the message with these words is saved, taken back or not. */
    private fun ask(text: String, takenBack: Boolean, answered: Boolean = false) =
        home("talk-ask", body = JSONObject().put("text", text).put("takenBack", takenBack).apply { if (answered) put("answered", true) }.toString())

    /**
     * A long press on the newest message offers Edit, whose send replaces that message; the revert icon beside the
     * replacement takes it back; the strip and the Conversation read both marks. The words come from the test home:
     * its mock first mate answers them with nothing the captain sees, even on its retry, so this message's notice card
     * comes up, which the long press waits for.
     */
    private fun takeBack(words: String) {
        val added = ", then by depth"
        sendMessage(words)
        val first = ask(words, takenBack = false).getJSONObject("lastTurn")
        requireThat(first.optString("you") == words, "The Mac keeps ${first.optString("you")}")
        val firstAsk = first.getString("askId")
        fact("The revert icon stands beside the newest message, named for what it does") {
            // Beside a card the box at rest draws no last turn, and the send dropped the box's focus.
            focusMessageBox()
            val revert = requireVisible(By.res("last-turn-revert"), "the revert icon", 15_000)
            requireThat(revert.contentDescription == "Revert your last message", "The icon reads ${revert.contentDescription}")
        }
        // The long press waits for this message's own answer, whose notice card comes up, so the menu is not redrawn under the press.
        val notice = ask(words, takenBack = false, answered = true).getString("notice")
        showCard(notice)
        var latest = words
        fact("A long press offers Edit, whose send replaces the message") {
            // The notice card is up and the words went in by set-text, so the box rests and draws no last turn until focused.
            focusMessageBox()
            requireVisible(By.res("last-turn-you"), "the newest message").holdWhenStill()
            requireVisible(By.res("last-turn-menu-edit"), "Edit in the message's menu")
            requireVisible(By.res("last-turn-menu-revert"), "Revert in the message's menu")
            tap(By.res("last-turn-menu-edit"))
            requireVisible(By.res("replacing-mark"), "the replacing mark")
            requireWords(By.res("message-input"), words, "Edit puts the message's words back in the box")
            requireSoon("The box never took focus") { device.findObject(By.res("message-input")).isFocused }
            type(By.res("message-input"), words + added)
            picture("last-turn-replacing")
            tap(By.res("send-button"))
            ask(words, takenBack = true)
            latest = words + added
            val state = ask(latest, takenBack = false)
            val second = state.getJSONObject("lastTurn")
            requireThat(second.optJSONObject("previous")?.optBoolean("takenBack") == true, "The replacement takes the first message back: $second")
            val converse = writes(state).last { it.optString("channel") == "inf:converse" }
            requireThat(converse.getJSONArray("args").getJSONObject(0).optString("replaces") == firstAsk, "The send names the message it replaces: $converse")
        }
        fact("The revert icon takes the newest message back, once") {
            requireVisible(By.res("last-turn-revert"), "the replacement's revert icon", 15_000)
            appearances("last-turn-revert", By.res("last-turn-revert"), "the revert icon", focused = true)
            tap(By.res("last-turn-revert"))
            requireVisible(By.res("last-turn-reverted"), "Reverted at the tap")
            requireThat(waitForGone(By.res("last-turn-revert")), "Once taken back the icon leaves")
            val reverted = ask(latest, takenBack = true)
            requireThat(reverted.getJSONObject("lastTurn").optBoolean("takenBack"), "The Mac did not take it back: ${reverted.opt("lastTurn")}")
            val takes = writes(reverted).count { it.optString("channel") == "inf:conversation:take-back" }
            requireThat(takes == 1, "The icon sent $takes take backs")
            picture("last-turn-reverted")
        }
        fact("The Conversation reads both messages Reverted and the replacement Edited") {
            tap(By.res("last-turn-you"))
            requireSoon("The Conversation does not read both messages Reverted") { count(By.res("conversation-reverted")) == 2 }
            requireVisible(By.res("conversation-edited"), "the replacement's Edited mark")
            requireAbsent(By.res("conversation-replaced"), "The replaced words start folded under Edited")
            tap(By.res("conversation-edited"))
            requireVisible(By.res("conversation-replaced").text(words), "the replaced words Edited unfolds")
            picture("conversation-take-back")
        }
        if (exists(By.res("conversation-sheet"))) back()
    }

    private companion object {
        /** SystemUI's `ClipboardListener.EXTRA_SUPPRESS_OVERLAY`, which it honours only on an emulator or from the shell. */
        const val SUPPRESS_CLIPBOARD_PREVIEW = "com.android.systemui.SUPPRESS_CLIPBOARD_OVERLAY"
    }
}
