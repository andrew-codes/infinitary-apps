package com.getinfinitary.kit

import com.getinfinitary.kit.StandInComputer.Companion.json
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-14415, the captain's choice "Privately to Infinitary Labs, typed facts only, no words" (docs/sharing.md, "A report
 * of a model's words"): the phone asks its computer for a report's preview and sends one report of typed facts, only to
 * a computer that lists `output-report` and lets it change things; Send waits, saying why, while the computer is out of
 * reach, needs an update or cannot send, and works again after a send that did not go through.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneOutputReportTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")
    private val buoys = PhoneOutputReport.Target.Card("c-buoys", "crewmate")

    @Before fun words() = EnglishWords.use()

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

    private fun TestScope.reach(computer: StandInComputer, session: PhoneSession, access: String, laterChanges: List<String>) {
        session.start(); runCurrent()
        computer.welcome(seq = 0, catchUp = "reload", access = access, laterChanges = laterChanges); runCurrent()
        computer.answer(); runCurrent()
    }

    private fun StandInComputer.asked(channel: PhoneRequest) = invokes.filter { it["channel"].text == channel.raw }

    @Test fun aHomeThatTakesReportsAnswersThePreviewAndTakesOneSendOfTheTargetReasonAndDeviceAlone() = runTest {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`reportPreview`.raw to json(mapOf("place" to "card", "writer" to "crewmate", "model" to mapOf("kind" to "named", "name" to "Claude"), "sends" to "yes")),
            PhoneRequest.`report`.raw to json(mapOf("outcome" to "sent")),
        ))
        val session = session(computer)
        reach(computer, session, "full", listOf(PhoneContract.outputReport))
        assertNull(session.reportWaits)

        val preview = async { session.reportPreview(buoys) }
        runCurrent(); computer.answer(); runCurrent()
        assertEquals(PhoneOutputReport.Preview("crewmate", PhoneOutputReport.Model.Named("Claude"), "yes"), preview.await())
        assertEquals(PhoneJson.parse("""[{"place":"card","cardId":"c-buoys"}]"""), computer.asked(PhoneRequest.`reportPreview`).single()["args"])

        val sent = async { session.report(buoys, PhoneOutputReport.Reason.Violent, PhoneDiagnosticDevice.`android_tablet`) }
        runCurrent(); computer.answer(); runCurrent()
        assertEquals(PhoneOutputReport.Line.Sent, sent.await())
        assertEquals(
            PhoneJson.parse("""[{"target":{"place":"card","cardId":"c-buoys"},"reason":"violent","device":"android_tablet"}]"""),
            computer.asked(PhoneRequest.`report`).single()["args"],
        )
    }

    @Test fun theFirstMatesReplyIsReportedByItsPlaceAlone() = runTest {
        val computer = StandInComputer(mapOf(PhoneRequest.`report`.raw to json(mapOf("outcome" to "nowhere"))))
        val session = session(computer)
        reach(computer, session, "full", listOf(PhoneContract.outputReport))

        val sent = async { session.report(PhoneOutputReport.Target.Reply, PhoneOutputReport.Reason.Other, PhoneDiagnosticDevice.`android_phone`) }
        runCurrent(); computer.answer(); runCurrent()
        assertEquals(PhoneOutputReport.Line.Nowhere, sent.await())
        assertEquals(
            PhoneJson.parse("""[{"target":{"place":"reply"},"reason":"other","device":"android_phone"}]"""),
            computer.asked(PhoneRequest.`report`).single()["args"],
        )
    }

    @Test fun aHomeWithoutTheChangeOrWithReadAccessIsAskedNothingAndSendWaitsForAnUpdate() = runTest {
        val older = StandInComputer()
        val first = session(older)
        reach(older, first, "full", emptyList())
        assertEquals(PhoneOutputReport.Line.Update, first.reportWaits)
        assertNull(first.reportPreview(buoys))
        assertEquals(PhoneOutputReport.Line.Update, first.report(buoys, PhoneOutputReport.Reason.Offensive, PhoneDiagnosticDevice.`android_phone`))
        assertEquals(0, older.asked(PhoneRequest.`reportPreview`).size + older.asked(PhoneRequest.`report`).size)

        val reading = StandInComputer()
        val second = session(reading)
        reach(reading, second, "read", listOf(PhoneContract.outputReport))
        assertEquals(PhoneOutputReport.Line.Update, second.reportWaits)
        assertNull(second.reportPreview(buoys))
        assertEquals(PhoneOutputReport.Line.Update, second.report(buoys, PhoneOutputReport.Reason.Offensive, PhoneDiagnosticDevice.`android_phone`))
        assertEquals(0, reading.asked(PhoneRequest.`reportPreview`).size + reading.asked(PhoneRequest.`report`).size)
    }

    @Test fun aComputerOutOfReachIsAskedNothingAndSendWaitsForIt() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        assertEquals(PhoneOutputReport.Line.OutOfReach, session.reportWaits)
        assertEquals(PhoneOutputReport.Line.OutOfReach, session.report(buoys, PhoneOutputReport.Reason.Sexual, PhoneDiagnosticDevice.`android_phone`))
        assertEquals(0, computer.invokes.size)
    }

    @Test fun theSampleSendsNothingAndSaysSo() = runTest {
        val home = PhoneSampleHome()
        val session = PhoneSession(
            home.mac, { throw PhoneError.Unavailable }, backgroundScope,
            now = { testScheduler.currentTime }, decoding = StandardTestDispatcher(testScheduler), sampleHome = home,
        )
        // Out of reach a request fails before it is sent, so only a sample in reach could send one.
        session.start(); runCurrent()
        assertEquals(PhoneReach.InReach, session.reach.value)
        assertNull(session.reportWaits)

        // A request waits for its answer, which arrives only as the scheduler runs on: done at once, neither sent one.
        val preview = async(start = CoroutineStart.UNDISPATCHED) { session.reportPreview(PhoneOutputReport.Target.Card("sample-swap", "crewmate")) }
        assertTrue("the preview asked the sample", preview.isCompleted)
        assertEquals(PhoneOutputReport.Preview("crewmate", PhoneOutputReport.Model.Unknown, "yes"), preview.await())
        val report = async(start = CoroutineStart.UNDISPATCHED) {
            session.report(PhoneOutputReport.Target.Reply, PhoneOutputReport.Reason.Other, PhoneDiagnosticDevice.`android_phone`)
        }
        assertTrue("the report was sent", report.isCompleted)
        assertEquals(PhoneOutputReport.Line.Sample, report.await())
    }

    @Test fun sendWaitsWithItsReasonAndWorksAgainOnlyAfterAFailedSend() {
        val yes = PhoneOutputReport.Preview("firstmate", PhoneOutputReport.Model.Custom, "yes")
        val off = yes.copy(sends = "off")
        val reason = PhoneOutputReport.Reason.Offensive

        assertFalse("no reason picked", PhoneOutputReport.canSend(null, false, PhoneOutputReport.line(null, yes, null)))
        assertTrue(PhoneOutputReport.canSend(reason, false, PhoneOutputReport.line(null, yes, null)))
        assertFalse("sending", PhoneOutputReport.canSend(reason, true, PhoneOutputReport.line(null, yes, null)))
        // A preview the computer could not answer leaves the model unknown, and Send still tries.
        assertNull(PhoneOutputReport.line(null, null, null))
        assertTrue(PhoneOutputReport.canSend(reason, false, PhoneOutputReport.line(null, null, null)))

        assertEquals(PhoneOutputReport.Line.Off, PhoneOutputReport.line(null, off, null))
        assertFalse(PhoneOutputReport.canSend(reason, false, PhoneOutputReport.Line.Off))
        assertEquals(PhoneOutputReport.Line.Nowhere, PhoneOutputReport.line(null, yes.copy(sends = "nowhere"), null))
        assertEquals(PhoneOutputReport.Line.Update, PhoneOutputReport.line(PhoneOutputReport.Line.Update, yes, null))

        assertEquals(PhoneOutputReport.Line.Failed, PhoneOutputReport.line(null, yes, PhoneOutputReport.Line.Failed))
        assertTrue("Send works again after a failed send", PhoneOutputReport.canSend(reason, false, PhoneOutputReport.Line.Failed))
        assertEquals(PhoneOutputReport.Line.OutOfReach, PhoneOutputReport.line(PhoneOutputReport.Line.OutOfReach, yes, PhoneOutputReport.Line.Failed))

        assertEquals(PhoneOutputReport.Line.Sent, PhoneOutputReport.line(PhoneOutputReport.Line.OutOfReach, yes, PhoneOutputReport.Line.Sent))
        assertFalse(PhoneOutputReport.canSend(reason, false, PhoneOutputReport.Line.Sent))
        assertFalse(PhoneOutputReport.canSend(reason, false, PhoneOutputReport.Line.Sample))
        assertEquals(PhoneOutputReport.Line.Failed, PhoneOutputReport.outcome(json(mapOf("outcome" to "failed"))))
    }

    @Test fun whatIsSentNamesThePlaceTheWriterTheModelAndThePhoneButNeverTheWords() {
        assertEquals(
            listOf(
                PhoneMessages.`phoneReportFactReason`(),
                PhoneMessages.`phoneReportFactReply`(),
                PhoneMessages.`phoneReportFactFirstmate`(),
                PhoneMessages.`phoneReportFactModelUnknown`(),
                PhoneMessages.`phoneReportFactDevice`(`computer` = "Studio"),
            ),
            PhoneOutputReport.facts(PhoneOutputReport.Target.Reply, null, "Studio"),
        )
        assertEquals(
            listOf(
                PhoneMessages.`phoneReportFactReason`(),
                PhoneMessages.`phoneReportFactCard`(),
                PhoneMessages.`phoneReportFactCrewmate`(),
                PhoneMessages.`phoneReportFactModel`(`model` = "Claude"),
                PhoneMessages.`phoneReportFactDevice`(`computer` = "Studio"),
            ),
            PhoneOutputReport.facts(buoys, PhoneOutputReport.Preview("crewmate", PhoneOutputReport.Model.Named("Claude"), "yes"), "Studio"),
        )
    }

    @Test fun onlyWordsAModelWroteCanBeReported() {
        fun card(author: String) = PhoneCard.read(json(mapOf(
            "id" to "c-tide", "title" to "Tide tables for next week", "author" to author, "taskId" to "t-tide",
            "body" to "<p>The tables are in.</p>", "actions" to emptyList<Any>(),
        )))
        assertTrue(PhoneOutputReport.reportable(card("firstmate")))
        assertTrue(PhoneOutputReport.reportable(card("crewmate")))
        assertFalse("the app's own card", PhoneOutputReport.reportable(card("host")))

        val reply = PhoneConversationRound.Reply("The buoy count is in.", problem = null, eligibility = null, words = null, withdrawn = null)
        assertTrue(PhoneOutputReport.reportable(reply))
        assertFalse("a problem line the app wrote", PhoneOutputReport.reportable(reply.copy(text = "Claude is out of reach.", problem = true)))
        assertFalse("a withdrawn message", PhoneOutputReport.reportable(reply.copy(withdrawn = true)))
        assertFalse("no reply yet", PhoneOutputReport.reportable(null))
    }
}
