package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test

/**
 * The model menu on Critique, Advise and Review carefully (docs/delivery-rigor.md, "Choosing the model that reviews"), as
 * the iPhone's `PhoneReviewModelsTests` checks it. The ask: "i want these critique, advise and review carefully button to
 * all have a dropdown that can allow the user to specify what model to use", and on a pick, "display the selected one more
 * visibly directly in the button".
 */
class PhoneReviewModelsTest {
    @Before fun words() = EnglishWords.use()

    /** The four kinds of button a card carries, as the core sends them (`cardActionSchema`). */
    private val buttons = listOf(
        json(mapOf("id" to "critique", "label" to "Critique", "critique" to true)),
        json(mapOf("id" to "advise", "label" to "Advise", "advise" to true)),
        json(mapOf("id" to "review-carefully", "label" to "Review carefully", "care" to "reviewed")),
        json(mapOf("id" to "approve", "label" to "Approve and build", "default" to true)),
    )

    private class Kept(val id: String?, val pick: JsonElement?, val sent: JsonElement?)

    /**
     * Formal verification, bounded check (the ask above; docs/delivery-rigor.md, "Choosing the model that reviews"): a
     * press carries a picked model exactly when the pick is for that button, the button has a menu and the computer reads
     * picks, and then carries just what was picked beside its answers. Every button of a card, with no pick or a model's or
     * a level's pick for each of the card's buttons, on a computer that reads picks and one that does not.
     */
    @Test fun aPressCarriesAPickExactlyWhenItIsThatButtonsAndTheComputerReadsIt() {
        val menus = listOf("critique", "advise", "review-carefully")
        val kept = listOf(Kept(null, null, null)) + (menus + "approve").flatMap { id ->
            listOf(
                Kept(id, json(mapOf("actionId" to id, "pick" to mapOf("model" to "anthropic-claude/claude-opus-5-6"), "name" to "Opus 5.6", "level" to "high")),
                    json(mapOf("model" to "anthropic-claude/claude-opus-5-6"))),
                Kept(id, json(mapOf("actionId" to id, "pick" to mapOf("level" to "low"))), json(mapOf("level" to "low"))),
            )
        }
        val value = json(mapOf("answers" to emptyList<Any>()))
        var cases = 0
        for (button in buttons) for (each in kept) for (takes in listOf(true, false)) {
            cases += 1
            val own = button["id"].text.orEmpty()
            val carried = PhoneReviewModels.carry(value, PhoneReviewModels.pick(each.pick, button, takes))
            val want = if (takes && each.id == own && own in menus) json(mapOf("answers" to emptyList<Any>(), "reviewModel" to each.sent)) else value
            assertEquals("$own, kept for ${each.id}, read $takes", want, carried)
        }
        assertEquals(4 * 9 * 2, cases)
    }

    @Test fun aPickReadsInTheButtonsWords() {
        val sol = PhoneReviewPick.read(json(mapOf("actionId" to "critique", "pick" to mapOf("model" to "openai-codex/gpt-6.2-sol"), "name" to "GPT-6.2 Sol", "level" to "high")))
        assertEquals(Triple("Critique with ", "GPT-6.2 Sol", ""), sol?.words("Critique"))
        assertEquals(Triple("Critique at ", "Normal", ""), PhoneReviewPick("critique", level = "medium").words("Critique"))
    }

    /**
     * The answer `inf:cards:review-models` gives, as `reviewModelMenu.test.ts` reads it from the core: a level's Auto and
     * models, the planner's tagged, one whose allowance is spent, and a level nothing can take.
     */
    private val answer = json(mapOf("ok" to true, "levels" to listOf(
        mapOf("level" to "high", "auto" to mapOf("key" to "anthropic-claude/claude-opus-5-6", "name" to "Opus 5.6", "direction" to true), "models" to listOf(
            mapOf("key" to "anthropic-claude/claude-opus-5-6", "name" to "Opus 5.6", "provider" to "Claude"),
            mapOf("key" to "openai-codex/gpt-6.2-sol", "name" to "GPT-6.2 Sol", "provider" to "Codex", "tag" to "planned", "miss" to "spent"),
        )),
        mapOf("level" to "low", "models" to emptyList<Any>()),
    )))

    @Test fun theMenuListsEachLevelsAutoAndModelsWithWhatMarksThem() {
        val pick = PhoneReviewPick("critique", "anthropic-claude/claude-opus-5-6", "high", "Opus 5.6")
        val (hard, simple) = (PhoneReviewModels.listing(answer, "critique", pick) as PhoneReviewModels.Listing.Levels).levels
        assertEquals(listOf("Hard", "Simple"), listOf(hard.title, simple.title))
        assertEquals(listOf("Opus 5.6", null), listOf(hard.chosenTitle, simple.chosenTitle))
        assertEquals(listOf("The app's pick by your standing direction: Opus 5.6"), hard.auto.under)
        assertEquals(PhoneReviewPick("critique", level = "high"), hard.auto.pick)
        assertFalse(hard.auto.chosen)
        assertEquals(listOf("Opus 5.6", "GPT-6.2 Sol"), hard.models.map { it.title })
        assertEquals(listOf(listOf("Claude"), listOf("Planned this", "Its allowance is used up")), hard.models.map { it.under })
        assertEquals(listOf(true, false), hard.models.map { it.enabled })
        assertEquals(listOf(true, false), hard.models.map { it.chosen })
        assertEquals(pick, hard.models.first().pick)
        assertEquals(listOf("No model at this level can take this review now"), simple.auto.under)
        assertFalse(simple.auto.enabled)
    }

    @Test fun aMenuThatCannotBeListedSaysWhy() {
        fun why(reason: String) = PhoneReviewModels.listing(json(mapOf("ok" to false, "reason" to reason)), "critique", null)
        assertEquals(PhoneReviewModels.Listing.Unread("Nothing can read the models where this review would run"), why("no-routing"))
        assertEquals(PhoneReviewModels.Listing.Unread("This button offers no model menu now"), why("no-menu"))
    }
}
