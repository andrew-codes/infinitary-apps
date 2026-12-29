package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-carried` part (scripts/android-test-plan.ts), what the iPhone's `testCardChoiceCarries` checks: a note
 * queued on a card's paragraph with a comment, and a library photo in the card's field, go with whichever choice is
 * pressed, which the footer names in the Mac's words; one tap on a choice takes the card away; the first mate's turn
 * reads the choice with the note's comment and the photo, carried as an image; the card's record keeps both; the card
 * opened again as a past card shows the note and the photo above its buttons; and a computer whose welcome leaves
 * `choice-attachments` out holds every choice while a photo waits, in the Mac's words.
 *
 * Data: a first mate card on the disposable test home with a paragraph and two choices, a note with a comment, and a
 * library photo. Completion: the home's record of the choice carries the note and the photo.
 */
@RunWith(AndroidJUnit4::class)
class CardsCarriedJourney : TalkJourney() {
    // One test: the join link works once, so every step reads the one home the first step joined.
    @Test fun choiceCarriesNoteAndPhoto() {
        launchJoined()
        val fixture = home("carried-card")
        val title = fixture.getString("title")
        val part = fixture.getString("part")
        showCard(title)
        requireWordsOnPage(part, "the card's paragraph", 20_000)
        val said = "Check the buoy against the survey first."
        fact("Point at queues a note on the paragraph with its comment") {
            reveal(By.res("point-at"), "the card's Point at").tapWhenStill()
            reveal(By.text(part), "the card's paragraph").tapWhenStill()
            requireVisible(By.res("note-editor"), "the note editor Point at opens")
            type(By.res("note-comment"), said)
            tap(By.res("note-queue"))
            requireThat(waitForGone(By.res("note-editor")), "The note editor stayed open")
            requireVisible(By.res("queued-notes-count"), "the count of queued notes")
        }
        fact("The card's field takes a library photo") { choosePhoto(By.res("reply-photos"), "reply-photo-chip") }
        fact("The footer names what goes with the choice, in the Mac's words") {
            reveal(By.res("carried-line"), "the carried line over the choices")
            requireWords(By.res("carried-line"), fixture.getString("line"), "The carried line")
            requireAbsent(By.res("carried-hold"), "A computer that takes attachments holds no choice")
        }
        // The queued note and the photo's chip push the choices below the card's view, where UiAutomator reads nothing.
        reveal(By.res("card-action-hold"), "the hold choice")
        waitUntilEnabled(By.res("card-action-hold"), "The hold choice")
        picture("0-photo-and-note-go-with-the-choice")
        reveal(By.res("card-action-hold"), "the hold choice").tapWhenStill()
        requireThat(waitForGone(By.res("card-title").text(title)), "One tap on a choice takes the card away")

        val heard = home("carried-heard")
        requireThat(heard.optString("chosen") == "hold", "The Mac heard the choice ${heard.optString("chosen")}")
        val turn = heard.optString("turn")
        requireThat(turn.isNotEmpty(), "No first mate turn read the choice: $heard")
        fact("The turn reads the note's comment") { requireThat(turn.contains(said), "The turn does not read the note's comment: ${turn.take(TURN_SHOWN)}") }
        fact("The turn names the photo and carries it as an image") {
            requireThat(turn.contains("[attached: 1 picture"), "The turn does not name the photo: ${turn.take(TURN_SHOWN)}")
            requireThat(heard.optBoolean("turnImage"), "The photo did not ride the turn as an image")
        }
        fact("The card's record keeps the note and the photo with the choice") {
            val carried = heard.optJSONObject("carried")
            requireThat(carried != null, "The card kept nothing with the choice; the Mac heard ${heard.keys().asSequence().toList()}")
            val notes = objects(carried!!.getJSONArray("notes"))
            requireThat(notes.size == 1 && notes[0].optString("comment") == said, "The card kept the notes $notes")
            requireThat(carried.optJSONArray("pictures")?.length() == 1, "The card kept the pictures ${carried.optJSONArray("pictures")}")
        }

        home("carried-past")
        fact("The card opened again as a past card names the note and shows the photo") {
            requireVisible(By.res("card-title").text(title), "the past card on the stage")
            requireVisible(By.res("past-ending"), "the past card's ending")
            requireWordsOnPage(part, "the past card's paragraph", 20_000)
            // What went with the choice sits above the past card's choices, below the card's view.
            reveal(By.res("past-sent-words"), "the past card's lead")
            requireWords(By.res("past-sent-words"), fixture.getString("sentLead"), "The past card's lead")
            reveal(By.res("past-sent-notes").hasDescendant(By.textContains(part)), "the past card's note naming its paragraph")
            requireVisible(By.res("past-sent-notes").hasDescendant(By.text(said)), "the note's comment on the past card")
            val photo = reveal(By.res("sent-picture-1"), "the sent photo")
            requireThat(photo.contentDescription == heard.optString("pictureName"), "The photo is named ${photo.contentDescription}, not ${heard.optString("pictureName")}")
            picture("1-past-card-names-what-went")
            tap(By.res("card-aside"))
            requireThat(waitForGone(By.res("card-title").text(title)), "The past card stayed")
        }

        // A computer without the change: a photo in the field holds the choices, with the Mac's words, so nothing is lost.
        home("carried-older-home")
        reach(30_000)
        val older = home("carried-card", body = """{"id":"phone-carried-older"}""")
        requireVisible(By.res("card-title"), "the card on the emptied stage", 20_000)
        showCard(title)
        requireWordsOnPage(part, "the card's paragraph", 20_000)
        fact("A photo waiting holds every choice on a computer without the change, in the Mac's words") {
            choosePhoto(By.res("reply-photos"), "reply-photo-chip")
            reveal(By.res("carried-hold"), "the held line over the choices")
            requireWords(By.res("carried-hold"), older.getString("held"), "The held line")
            requireAbsent(By.res("carried-line"), "The carried line beside the held one")
            requireThat(!control(reveal(By.res("card-action-hold"), "the hold choice")).isEnabled, "A choice on a computer without the change waits while a photo does")
            requireThat(!control(reveal(By.res("card-action-print"), "the print choice")).isEnabled, "Every choice waits while a photo does")
            picture("2-older-computer-holds-the-choices")
        }
        requireEveryFact()
    }

    private companion object {
        /** The turn is the whole model request; its first words are where the choice's line starts. */
        const val TURN_SHOWN = 240
    }
}
