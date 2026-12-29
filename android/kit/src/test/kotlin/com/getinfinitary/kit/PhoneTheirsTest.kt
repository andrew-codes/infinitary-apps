package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * INF-16705's approved plan, part 1, from the captain: "I want to be able to very easily tell this is someone else's PR,
 * not mine", and on its card, that Review carefully on a pull request the author already reviewed carefully "should
 * display a confirmation". The iPhone kit's `PhoneTheirsTests` states the same facts.
 */
class PhoneTheirsTest {
    @Before fun words() = EnglishWords.use()

    private fun card(theirs: Map<String, Any>?) = json(
        mapOf("id" to "merge-footer-fix", "title" to "Merge the footer fix") + (theirs?.let { mapOf("theirs" to it) } ?: emptyMap()),
    )

    private val reviewCarefully = json(mapOf("id" to "review-carefully", "label" to "Review carefully", "care" to "reviewed"))

    @Test fun namesWhosePullOrMergeRequestAndWhereTheyOpenedIt() {
        val pull = PhoneTheirs.of(card(mapOf("handle" to "octo-crew", "host" to "github.com", "request" to "pull")))
        assertEquals("@octo-crew's pull request", pull?.label)
        assertEquals("@octo-crew opened it on github.com; none of your sign-ins there did.", pull?.rest)
        val merge = PhoneTheirs.of(card(mapOf("handle" to "octo-crew", "host" to "gitlab.com", "request" to "merge")))
        assertEquals("@octo-crew's merge request", merge?.label)
    }

    @Test fun drawsNothingOnTheCaptainsOwnCard() {
        assertNull(PhoneTheirs.of(card(null)))
        assertNull(PhoneTheirs.carefulQuestion(card(null), reviewCarefully))
    }

    @Test fun asksFirstOnlyWhenTheAuthorsRecordCoversTheVersion() {
        val covered = card(mapOf("handle" to "octo-crew", "host" to "github.com", "request" to "pull", "careful" to true))
        assertEquals(
            "@octo-crew's own Infinitary record says this version already passed a careful review. Review it carefully again anyway?",
            PhoneTheirs.carefulQuestion(covered, reviewCarefully),
        )
        assertNull(PhoneTheirs.carefulQuestion(covered, json(mapOf("id" to "merge", "label" to "Merge"))))
        val uncovered = card(mapOf("handle" to "octo-crew", "host" to "github.com", "request" to "pull"))
        assertNull(PhoneTheirs.carefulQuestion(uncovered, reviewCarefully))
    }
}
