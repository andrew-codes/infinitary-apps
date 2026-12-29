package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The iPhone kit's `CardValuesTests` on a card's words, replayed on Android against the English catalog. */
class PhoneCardValuesTest {
    @Before fun words() = EnglishWords.use()

    /**
     * INF-14374's approved plan, its phone part, as the iPhone's `namesTheComputerInTheCardsItWroteItself`: a computer from
     * before it named itself on the phone sends the cards it wrote itself saying this computer, and the phone names that
     * computer there, as the Mac's window on another computer does (src/main/view/namedHere.test.ts). The cards are that
     * test's (tests/helpers/firstMatesOwnWords.ts): the device update card with its second paragraph marked new, and the
     * first mate's pause card.
     */
    @Test fun namesTheComputerInTheCardsItWroteItself() {
        val body = "<p>Mac Studio has alpha 0.7.0-alpha.503. This computer has alpha 0.7.1-alpha.557. It takes no new work until it is updated. Tasks for projects set to run there wait, and Automatic skips it. Work already running there goes on.</p>\n<p>Update it sends this computer's Infinitary to it over your network, and it starts again. Its running work stops for a moment and goes on after.</p>"
        fun sent(id: String, author: String, title: String, body: String, marks: List<Int> = emptyList()) = PhoneJson.obj(
            "id" to JsonPrimitive(id), "author" to JsonPrimitive(author), "title" to JsonPrimitive(title), "body" to JsonPrimitive(body),
            "actions" to JsonArray(emptyList()),
            "changes" to PhoneJson.obj("at" to JsonPrimitive(2), "marks" to JsonArray(marks.map(::JsonPrimitive))),
        )
        val update = PhoneCard.read(sent("card-device-update-old-studio", "host", "Update Infinitary on Mac Studio", body, listOf(230)), "R&D Mac mini")
        assertTrue(update.body.contains("Mac Studio has alpha 0.7.0-alpha.503. R&amp;D Mac mini has alpha 0.7.1-alpha.557."))
        assertTrue(update.body.contains("Update it sends R&amp;D Mac mini's Infinitary to it"))
        assertFalse(update.body.contains("this computer", ignoreCase = true))
        // The new paragraph's mark moves by the name's length less "This computer"'s: 16 - 13.
        assertEquals(233.0, update.value["changes"]["marks"].list.single().numeric)
        assertTrue(update.body.substring(233).startsWith("<p>Update it sends R&amp;D Mac mini"))
        val pause = PhoneCard.read(
            sent("card-fm-no-headroom", "host", "Your first mate cannot run on this computer right now", "<p>Claude Code stopped answering.</p>"),
            "R&D Mac mini",
        )
        assertEquals("Your first mate cannot run on R&D Mac mini right now", pause.title)
        // A crewmate's words stay as written, and a card read with no computer's name stays as sent.
        val soundings = sent("card-soundings", "crewmate", "Soundings", "<p>Checked the soundings on this computer.</p>")
        assertSame(soundings, PhoneCard.read(soundings, "R&D Mac mini").value)
        assertEquals(body, PhoneCard.read(sent("card-device-update-old-studio", "host", "Update Infinitary on Mac Studio", body)).body)
    }

    private fun escaped(text: String) =
        text.replace("&", "&amp;").replace("\"", "&quot;").replace("'", "&#39;").replace("<", "&lt;").replace(">", "&gt;")

    /** The Mac's move card (`MOVE_CARD_SAID`) saved before its English was reworded: "to" where the catalog now says "into". */
    private val facts = """[{"text":"Move shop-kit to shop-web?","said":{"m":"projectsMoveTitleInto","a":{"repositories":"shop-kit","project":"shop-web"}}},{"text":"Apply","said":{"m":"projectsMoveApply"}}]"""

    private fun card(mark: String, ending: JsonElement? = null) = PhoneCard.read(PhoneJson.obj(
        "id" to JsonPrimitive("card-project-change-project-move-p1"), "title" to JsonPrimitive("Move shop-kit to shop-web?"),
        "author" to JsonPrimitive("firstmate"),
        "body" to JsonPrimitive("<template ${PhoneContract.cardWordsMark}=\"$mark\"></template><p>shop-kit moves.</p>"),
        "actions" to JsonArray(listOf(
            PhoneJson.obj("id" to JsonPrimitive("apply"), "label" to JsonPrimitive("Apply")),
            PhoneJson.obj("id" to JsonPrimitive("keep"), "label" to JsonPrimitive("Keep it")),
        )),
        "ending" to ending,
    ))

    /**
     * INF-11882, as the iPhone's INF-5005 review: a card the Mac saved with the facts its title and buttons were worded
     * from (`cardWordsMark`) reads them in the app's words, as the Mac's `wordedCardText`. The words shown can only come
     * from the fact, since the saved English differs; a label with no fact, and a mark the phone cannot read, keep the
     * words as saved.
     */
    @Test fun aCardWithItsWordedFactsReadsItsTitleAndButtonsFromThem() {
        val worded = card(escaped(facts))
        assertEquals("Move shop-kit into shop-web?", worded.title)
        assertEquals(listOf("Apply move", "Keep it"), worded.actions.map(worded::label))
        // Answered, the line that names the chosen button reads it as the button does.
        val answered = card(escaped(facts), PhoneJson.obj(
            "how" to JsonPrimitive("chose"), "label" to JsonPrimitive("Apply"), "actionId" to JsonPrimitive("apply"),
        ))
        assertEquals("Apply move", answered.endingForWords["label"].text)
        assertEquals("Apply", answered.value["ending"]["label"].text)
        val unreadable = card(escaped("[{\"text\":"))
        assertEquals("Move shop-kit to shop-web?", unreadable.title)
        assertEquals(listOf("Apply", "Keep it"), unreadable.actions.map(unreadable::label))
    }

    /** The iPhone's INF-499 #2: a choice the card's own page made names the card's author, and the saved ending keeps "frame". */
    @Test fun aFrameChoiceNamesItsAuthorWithoutRewritingTheEnding() {
        val card = PhoneCard.read(PhoneJson.obj(
            "id" to JsonPrimitive("card-fm-phone-conversation"), "title" to JsonPrimitive("Read the harbour chart"),
            "author" to JsonPrimitive("firstmate"), "body" to JsonPrimitive("<p>The survey is ready for your reply.</p>"),
            "actions" to JsonArray(emptyList()), "ending" to PhoneJson.obj(
                "how" to JsonPrimitive("chose"), "actionId" to JsonPrimitive("body"), "label" to JsonPrimitive("Keep this chart"),
                "by" to JsonPrimitive("frame"),
            ),
        ))
        assertEquals("firstmate", card.endingForWords["by"].text)
        assertEquals("frame", card.value["ending"]["by"].text)
    }

    /**
     * INF-15161, as the iPhone's: a decision its crewmate or its first mate marked settled by the captain's reply reads
     * "Settled by your reply", as the Mac's pastEndingWords says it, never as its author's choice. The ending is as
     * `CardThreads.settle` saves it: a choice under the settled action, credited to the author, with the settled words as
     * its label.
     */
    @Test fun aCardSettledByTheCaptainsReplyReadsAsSettled() {
        fun settled(author: String) = PhoneCard.read(PhoneJson.obj(
            "id" to JsonPrimitive("card-meter-units"), "title" to JsonPrimitive("Should the meter read kWh or MWh?"),
            "author" to JsonPrimitive(author), "body" to JsonPrimitive("<p>The meter page reads kWh.</p>"),
            "actions" to JsonArray(emptyList()), "ending" to PhoneJson.obj(
                "how" to JsonPrimitive("chose"), "at" to JsonPrimitive(1_797_199_000_000), "actionId" to JsonPrimitive("settled-by-reply"),
                "label" to JsonPrimitive("Settled by your reply"), "by" to JsonPrimitive(author),
            ),
        )).endingWords
        assertEquals("Settled by your reply", settled("crewmate"))
        assertEquals("Settled by your reply", settled("firstmate"))
    }

    /** A card list as the computer pushes it, each card under its id with a title and one button its body has the fact of. */
    private fun pushed(titles: Map<String, String>): String {
        val mark = escaped("""[{"text":"Apply","said":{"m":"projectsMoveApply"}}]""")
        val cards = titles.map { (id, title) ->
            PhoneJson.obj(
                "id" to JsonPrimitive(id), "title" to JsonPrimitive(title), "author" to JsonPrimitive("firstmate"),
                "body" to JsonPrimitive("<template ${PhoneContract.cardWordsMark}=\"$mark\"></template>" + "<p>shop-kit moves.</p>".repeat(400)),
                "actions" to JsonArray(listOf(PhoneJson.obj("id" to JsonPrimitive("apply"), "label" to JsonPrimitive("Apply")))),
            )
        }
        return PhoneJson.write(PhoneJson.obj("t" to JsonPrimitive("push"), "seq" to JsonPrimitive(4), "channel" to JsonPrimitive("inf:cards"), "payload" to JsonArray(cards)))
    }

    /**
     * INF-17652's approved plan, as the iPhone's `aPushedCardsWordsAreWorkedOutOnceAndOffTheMainThread`: "work out card
     * titles, buttons and endings once per card value and language". Finding them searches the card's whole body, so the
     * frame's own decoding, off the UI thread, does it, and a page only reads them back.
     */
    @Test fun aPushedCardsWordsAreWorkedOutOnceWhereItIsRead() {
        val cards = PhoneFrame.read(pushed(mapOf("a" to "Move shop-kit?", "b" to "Move the pier?")), emptyMap()).cards()
        assertEquals("the title and the one button", listOf(2, 2), cards.map { it.worded.worked })
        repeat(5) {
            assertEquals(listOf("Move shop-kit?", "Move the pier?"), cards.map { it.title })
            assertEquals(listOf("Apply move", "Apply move"), cards.map { it.label(it.actions[0]) })
        }
        assertEquals(listOf(2, 2), cards.map { it.worded.worked })
    }

    /** The plan: a card on screen is redrawn only when it changes, so one a push carries again unchanged stays the card held. */
    @Test fun aCardSentAgainUnchangedStaysTheOneHeld() {
        val held = PhoneFrame.read(pushed(mapOf("a" to "Move shop-kit?", "b" to "Move the pier?")), emptyMap()).cards()
        val next = PhoneFrame.read(pushed(mapOf("a" to "Move shop-kit?", "b" to "Move the pier now?", "c" to "New")), emptyMap(), held = held).cards()
        assertEquals(listOf("Move shop-kit?", "Move the pier now?", "New"), next.map { it.title })
        assertSame(held[0], next[0])
        assertFalse(held[1] === next[1])
    }

    /** The plan's same words: a card put aside and brought back is the card as it was, so its page searches no body. */
    @Test fun aCardBroughtBackKeepsItsWords() {
        val card = PhoneFrame.read(pushed(mapOf("a" to "Move shop-kit?")), emptyMap()).cards().single()
        val back = card.minimizing(true).minimizing(false)
        assertFalse(back.minimized)
        assertEquals("Move shop-kit?", back.title)
        assertSame("the words worked out for the card", card.worded, back.worded)
    }
}
