package com.getinfinitary.kit

import com.getinfinitary.kit.StandInComputer.Companion.json
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneId
import java.util.Locale

/**
 * INF-14427, the captain's ask to share a card as a link from the phones too (docs/card-links.md, "Sharing from the
 * app"): the phone writes the count, viewer names, quotes, allowance and link lengths as the Mac's SharePanel.tsx and
 * LinkInputPanel.tsx write them, and asks its computer for card links only when the computer lists the change.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneCardLinksTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")
    private val ana = PhoneCardLinks.Voter("v-1", 1, "Ana")
    private val guest = PhoneCardLinks.Voter("v-2", 2, null)

    @Before fun words() = EnglishWords.use()

    private fun note(text: String, voter: PhoneCardLinks.Voter = ana, excerpt: String? = null, picture: Boolean = false) =
        PhoneCardLinks.Note("n-1", voter, text, excerpt, picture, emptyList())

    @Test fun theBarCountNamesVotesAndNotesInTheirOwnPlural() {
        assertEquals("1 vote · 1 note", PhoneCardLinks.countWords(1, 1))
        assertEquals("2 votes · 0 notes", PhoneCardLinks.countWords(2, 0))
    }

    @Test fun aTypedNameIsMarkedUncheckedAndCannotBreakALineOrTurnTheMarkAround() {
        assertEquals("⁨Ana⁩ (name not checked)", PhoneCardLinks.voterWords(ana))
        assertEquals("Ana (name not checked)", PhoneCardLinks.voterWords(ana, onScreen = false))
        assertEquals("Guest 2", PhoneCardLinks.voterWords(guest))
        assertEquals("Ana Lee", PhoneCardLinks.plainName("Ana\n‮Lee  "))
        assertEquals("Guest 3", PhoneCardLinks.voterWords(PhoneCardLinks.Voter("v-3", 3, "‮\n")))
        assertEquals("⁨Ana⁩ (name not checked), Guest 2", PhoneCardLinks.votersWords(listOf(ana, guest)))
    }

    @Test fun aQuoteMarksEveryLineOfTheNoteAndGoesAfterWhatIsTyped() {
        val quote = PhoneCardLinks.noteQuote(note("Every week\r\nis too much for me"))
        assertEquals("A viewer of the link, Ana (name not checked), wrote:\n> Every week\n> is too much\n> for me", quote)
        assertEquals(quote, PhoneCardLinks.putInReply("  \n", quote))
        assertEquals("Monthly works.\n\n$quote", PhoneCardLinks.putInReply("Monthly works.\n\n\n", quote))
    }

    // INF-17452: the quote goes into the person's own reply, so the marks that set a name apart on an Arabic screen stay out of it.
    @Test fun aQuoteFromAnArabicPhoneCarriesNoMarksAroundTheName() {
        PhoneWords.source = object : PhoneWords.Source by EnglishWords { override val rightToLeft = true }
        assertEquals("A viewer of the link, Ana (name not checked), wrote:\n> Every week", PhoneCardLinks.noteQuote(note("Every week")))
    }

    @Test fun aNoteIsPlacedOnItsWordsItsPictureOrTheWholeCard() {
        assertEquals("On “Every week”", PhoneCardLinks.placeWords(note("x", excerpt = "Every week")))
        assertEquals("On a picture", PhoneCardLinks.placeWords(note("x", picture = true)))
        assertEquals("On the whole card", PhoneCardLinks.placeWords(note("x")))
    }

    @Test fun hidingAddsTrimmedWordsOnceAndStopsAtTheMost() {
        assertEquals(listOf("Studio"), PhoneCardLinks.hide(emptyList(), "  Studio "))
        assertNull(PhoneCardLinks.hide(listOf("Studio"), "Studio"))
        assertNull(PhoneCardLinks.hide(emptyList(), "   "))
        assertNull(PhoneCardLinks.hide(List(50) { "w$it" }, "Studio"))
        assertEquals(200, PhoneCardLinks.hide(emptyList(), "x".repeat(250))!!.single().length)
    }

    /**
     * INF-15953, the captain's ask "there's only 7 days max for expiry? there should be a 30 days option", and their
     * answer on the card that followed: keep 7 days in a sharer's first week, and list 14 and 30 days unavailable with
     * the date they open.
     */
    @Test fun theDaysPastTheAllowanceAreListedWithTheDayTheyOpen() {
        val saved = Locale.getDefault()
        Locale.setDefault(Locale.US)
        try { daysPastTheAllowance() } finally { Locale.setDefault(saved) }
    }

    private fun daysPastTheAllowance() {
        val utc = ZoneId.of("UTC")
        val week = listOf(PhoneCardLinks.Length(1, true, "1 day"), PhoneCardLinks.Length(3, true, "3 days"), PhoneCardLinks.Length(7, true, "7 days"))
        // 2026-12-24 at noon UTC.
        assertEquals(
            week + listOf(PhoneCardLinks.Length(14, false, "14 days, from December 24"), PhoneCardLinks.Length(30, false, "30 days, from December 24")),
            PhoneCardLinks.dayLengths(PhoneCardLinks.Allowance(1, 3, 7, 1_798_113_600_000.0), utc),
        )
        // Before the first link the week has not started, so no day is named.
        assertEquals(
            week + listOf(PhoneCardLinks.Length(14, false, "14 days, after your first week"), PhoneCardLinks.Length(30, false, "30 days, after your first week")),
            PhoneCardLinks.dayLengths(PhoneCardLinks.Allowance(0, 3, 7, null), utc),
        )
        assertEquals(
            week + listOf(PhoneCardLinks.Length(14, true, "14 days"), PhoneCardLinks.Length(30, true, "30 days")),
            PhoneCardLinks.dayLengths(PhoneCardLinks.Allowance(1, 10, 30, null), utc),
        )
    }

    @Test fun theAllowanceNamesTheFirstWeekOnlyWhileItLasts() {
        assertEquals("2 of 10 free links in use.", PhoneCardLinks.allowanceWords(PhoneCardLinks.Allowance(2, 10, 30, null)))
        assertEquals(
            "1 of 3 free links in use. In your first week, links last up to 7 days and 3 can be open; after it, 10 links of up to 30 days.",
            PhoneCardLinks.allowanceWords(PhoneCardLinks.Allowance(1, 3, 7, null)),
        )
    }

    /**
     * INF-17263, the captain's ask "can we grandfather my own first mate instance in, to have unlimited card shares?":
     * the sheet says no number where the computer says the service counts none, as `cardLinksViewSchema` sends it.
     */
    @Test fun theAllowanceSaysNoLimitWhereTheComputerSaysNone() {
        fun words(allowance: Map<String, Any>): String {
            val view = PhoneCardLinks.View.read(json(mapOf("disabled" to false, "links" to emptyList<Any>(), "allowance" to allowance)))
            return PhoneCardLinks.allowanceWords(view!!.allowance)
        }
        assertEquals("12 free links in use, without a limit.", words(mapOf("inUse" to 12, "links" to 10, "days" to 30, "unlimited" to true)))
        assertEquals("1 free link in use, without a limit.", words(mapOf("inUse" to 1, "links" to 10, "days" to 30, "unlimited" to true)))
        // A computer from before the field leaves it out.
        assertEquals("9 of 10 free links in use.", words(mapOf("inUse" to 9, "links" to 10, "days" to 30)))
    }

    @Test fun theMenuSaysHowTheCardStandsBeforeOfferingShare() {
        val link = PhoneCardLinks.Link("l-1", "c-1", "https://share.example/c/abc", 0.0, false, false)
        assertEquals(listOf(PhoneCardLinks.MenuRow.Reading), PhoneCardLinks.menuRows(null, false))
        assertEquals(listOf(PhoneCardLinks.MenuRow.NotOffered), PhoneCardLinks.menuRows(null, true))
        assertEquals(listOf(PhoneCardLinks.MenuRow.NotOffered), PhoneCardLinks.menuRows(PhoneCardLinks.ShareState(false, false, null), false))
        assertEquals(listOf(PhoneCardLinks.MenuRow.Closed), PhoneCardLinks.menuRows(PhoneCardLinks.ShareState(true, true, null), false))
        assertEquals(listOf(PhoneCardLinks.MenuRow.Share), PhoneCardLinks.menuRows(PhoneCardLinks.ShareState(true, false, null), false))
        assertEquals(
            listOf(PhoneCardLinks.MenuRow.Share, PhoneCardLinks.MenuRow.CopyLink),
            PhoneCardLinks.menuRows(PhoneCardLinks.ShareState(true, false, link), false),
        )
    }

    @Test fun aRefusalReadsAsTheComputersWordAndAnythingElseAsUnavailable() {
        assertEquals(PhoneCardLinks.Answer.Refused("too-big"), PhoneCardLinks.answer(json(mapOf("ok" to false, "refusal" to "too-big"))) { it })
        assertEquals(PhoneCardLinks.Answer.Refused("unavailable"), PhoneCardLinks.answer<String>(json(mapOf("ok" to true))) { null })
        assertEquals("This card is too large to share. Leave out a picture and try again.", PhoneCardLinks.refusalWords("too-big"))
        assertEquals("The share service did not take it. Try again later.", PhoneCardLinks.refusalWords("something-new"))
    }

    private fun TestScope.session(computer: StandInComputer) = PhoneSession(
        mac = mac,
        dialer = { computer },
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
    )

    private fun StandInComputer.asked(channel: PhoneRequest) = invokes.filter { it["channel"].text == channel.raw }

    // The revisions are the computer's clock in milliseconds, as `CardLinkInput` seeds them, which an `Int` cannot hold.
    @Test fun aHomeListingTheChangesIsReadOnReachAndKeptByItsPushes() = runTest {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`cardLinks`.raw to json(mapOf("disabled" to false, "links" to emptyList<Any>(), "allowance" to mapOf("inUse" to 0, "links" to 10, "days" to 30))),
            PhoneRequest.`cardLinkCounts`.raw to json(mapOf("cards" to listOf(mapOf("cardId" to "c-1", "votes" to 1, "notes" to 0, "revision" to 1797616361012)))),
            PhoneRequest.`cardLinkInput`.raw to json(mapOf("cardId" to "c-1", "votes" to 1, "notes" to 0, "questions" to listOf(
                mapOf("name" to "often", "options" to listOf(mapOf("label" to "Every week", "count" to 1, "voters" to listOf(mapOf("key" to "v-1", "guest" to 1, "name" to "Ana"))))),
            ))),
        ))
        val session = session(computer)
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload", laterChanges = listOf(PhoneContract.cardLinks, PhoneContract.cardLinkInput)); runCurrent()
        repeat(3) { computer.answer(); runCurrent() }

        assertEquals(PhoneCardLinks.View(false, emptyList(), PhoneCardLinks.Allowance(0, 10, 30, null)), session.cardLinks.value)
        assertEquals(mapOf("c-1" to PhoneCardLinks.Counts(1, 0, 1797616361012)), session.cardLinkCounts.value)

        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:card-link-input", "payload" to mapOf("cards" to listOf(mapOf("cardId" to "c-1", "votes" to 1, "notes" to 1, "revision" to 1797616361013))))
        computer.frame("t" to "push", "seq" to 2, "channel" to "inf:card-links", "payload" to mapOf("disabled" to true, "links" to emptyList<Any>(), "allowance" to mapOf("inUse" to 0, "links" to 10, "days" to 30)))
        runCurrent()
        assertEquals(mapOf("c-1" to PhoneCardLinks.Counts(1, 1, 1797616361013)), session.cardLinkCounts.value)
        assertTrue(session.cardLinks.value!!.disabled)

        val input = async { session.cardLinkInput("c-1") }
        runCurrent(); computer.answer(); runCurrent()
        assertEquals(listOf(PhoneCardLinks.Counted("Every week", 1, listOf(ana))), input.await()!!.questions.single().options)
        assertEquals(PhoneJson.parse("""["c-1"]"""), computer.asked(PhoneRequest.`cardLinkInput`).single()["args"])
    }

    /**
     * INF-19366, the captain's ask for a preview where a card's link is posted (docs/card-links.md, "Preview in posts and
     * chats"): the sheet reads the computer's picture and words, says who sees them or why the link shows the shared
     * picture, and lets Update link add a preview or take one away.
     */
    @Test fun thePreviewSaysWhoSeesItAndWhatUpdateLinkWouldChange() {
        fun post(vararg more: Pair<String, Any>) =
            PhoneCardLinks.Post.read(json(mapOf("offered" to true, "on" to true, "title" to "Sam shared a card", "description" to "Open the card to read it", "picture" to "/9j/") + more))
        fun link(preview: String?) = PhoneCardLinks.Link.read(json(mapOf("id" to "l-1", "url" to "https://share.example/c/abc") + listOfNotNull(preview?.let { "preview" to it })))!!
        assertNull(PhoneCardLinks.Post.read(json(mapOf("offered" to false))))
        val own = post("id" to "p-1")!!
        assertEquals("Sam shared a card", own.title)
        assertEquals(PhoneMessages.`cardSharePostsOn`(), PhoneCardLinks.postWords(own, true, PhoneCardLinks.PostOwed.Add))
        assertEquals(PhoneCardLinks.PostOwed.Add, PhoneCardLinks.postOwed(own, true, link(null)))
        assertEquals(PhoneCardLinks.PostOwed.Add, PhoneCardLinks.postOwed(own, true, link("unsure")))
        assertNull(PhoneCardLinks.postOwed(own, true, link("kept")))
        val off = post("sealed" to "off")!!
        assertEquals(PhoneMessages.`cardSharePostsOff`(), PhoneCardLinks.postWords(off, false, null))
        assertEquals(PhoneCardLinks.PostOwed.Remove, PhoneCardLinks.postOwed(off, false, link("kept")))
        assertNull(PhoneCardLinks.postWords(off, false, PhoneCardLinks.PostOwed.Remove))
        assertNull(PhoneCardLinks.postOwed(off, false, link(null)))
        assertEquals(PhoneMessages.`cardSharePostsScripts`(), PhoneCardLinks.postWords(post("sealed" to "scripts")!!, true, null))
        // Update link takes a preview away where the new one could not be drawn, so the sheet says so.
        val failed = post("sealed" to "failed")!!
        assertEquals(PhoneMessages.`cardSharePostsFailed`(), PhoneCardLinks.postWords(failed, true, null))
        assertEquals(PhoneCardLinks.PostOwed.Remove, PhoneCardLinks.postOwed(failed, true, link("kept")))
    }

    @Test fun aHomeWithoutTheChangesIsAskedNothingAndOffersNoMenu() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload"); runCurrent()
        repeat(3) { computer.answer(); runCurrent() }
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:card-link-input", "payload" to mapOf("cards" to listOf(mapOf("cardId" to "c-1", "votes" to 1, "notes" to 1, "revision" to 1797616361013))))
        runCurrent()

        assertNull(session.cardLinks.value)
        assertEquals(emptyMap<String, PhoneCardLinks.Counts>(), session.cardLinkCounts.value)
        assertEquals(0, computer.asked(PhoneRequest.`cardLinks`).size + computer.asked(PhoneRequest.`cardLinkCounts`).size)
    }
}
