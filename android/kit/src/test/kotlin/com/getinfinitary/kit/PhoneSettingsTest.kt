package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test

/**
 * The Settings pages' limits (docs/android.md, "Settings pages in the computer's words"), held by the real session over
 * a stand-in computer: a phone the computer lets only read, or one out of reach, sends no change from any page, and out
 * of reach every page keeps its last reading. The computer answers its Settings reads as the test home's seeded
 * Settings does (tests/helpers/phoneSettings.ts). The script stand-in answers each page in its least shape and a draft's
 * page, so turning it on has a save to send; what the pages say is the script's, checked in the settings-pages journey.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneSettingsTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Test Mac mini")

    /** The test home's draft, as `inf:automation:list` lists it. */
    private val draft = StandInComputer.json(mapOf(
        "id" to "rule-friday", "name" to "Friday wrap-up", "enabled" to false, "draft" to true,
        "spec" to mapOf("kind" to "weekly", "days" to listOf(5), "hour" to 16, "minute" to 0, "timeZone" to "America/Los_Angeles"),
        "prompt" to "Write a short summary of this week's finished tasks.",
    ))
    private val served = mapOf(
        PhoneRequest.`automations`.raw to StandInComputer.json(mapOf("rules" to listOf(draft), "paused" to false)),
        PhoneRequest.`runbooks`.raw to StandInComputer.json(listOf(mapOf("id" to "delivery", "enabled" to true))),
    )
    private val draftPage = StandInComputer.json(mapOf(
        "id" to "rule-friday", "title" to "Friday wrap-up", "tone" to "idle", "state" to "Draft", "notes" to emptyList<String>(),
        "facts" to emptyList<String>(), "foot" to "Automations are made on Test Mac mini.",
        "review" to mapOf("title" to "Turn on Friday wrap-up?", "facts" to emptyList<String>(), "turnOn" to "Turn on", "back" to "Back",
            "canTurnOn" to true, "save" to mapOf("id" to "rule-friday", "name" to "Friday wrap-up", "enable" to true, "spec" to draft["spec"])),
        "history" to mapOf("title" to "History", "empty" to "No runs yet.", "ledTo" to "Led to", "read" to false, "runs" to emptyList<String>()),
    ))
    /** Each page in its least shape, its summary naming the page, so a reading kept or lost shows on every page. */
    private val pages = mapOf(
        "automationRule" to draftPage,
        "intelligence" to StandInComputer.json(mapOf("summary" to "Intelligence read", "groups" to emptyList<String>(), "marks" to emptyList<String>(), "foot" to "")),
        "automation" to StandInComputer.json(mapOf(
            "summary" to "Automation read", "lead" to "", "rules" to emptyList<String>(), "foot" to "",
            "pauseAll" to mapOf("label" to "Pause all", "ask" to "Pause all?", "enabled" to true),
        )),
        "usage" to StandInComputer.json(mapOf(
            "summary" to "Usage read", "periods" to emptyList<String>(), "units" to emptyList<String>(), "period" to "30d", "unit" to "tokens",
            "label" to "", "readouts" to emptyList<String>(), "foot" to "",
            "daily" to mapOf("title" to "", "note" to "", "first" to "", "last" to "", "peak" to "", "bars" to emptyList<String>()),
            "models" to mapOf("title" to "", "rows" to emptyList<String>()), "where" to mapOf("title" to "", "legend" to "", "rows" to emptyList<String>()),
            "milestone" to mapOf("title" to "", "note" to ""),
        )),
        "projects" to StandInComputer.json(mapOf("summary" to "Projects read", "projects" to emptyList<String>(), "foot" to "")),
        "runbooks" to StandInComputer.json(mapOf("summary" to "Runbooks read", "lead" to "", "groups" to emptyList<String>(), "foot" to "")),
    )
    private val script = PhoneSettingsScript { name, _ -> PhoneJson.write(pages[name] ?: error("No page $name")) }

    @Before fun words() = EnglishWords.use()

    private inner class Harness(val test: TestScope) {
        val computer = StandInComputer(served)
        private var dialed = false
        val session = PhoneSession(
            mac = mac,
            dialer = { if (dialed) throw PhoneSocketEnded(null) else { dialed = true; computer } },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )
        val settings = PhoneSettings(session.settingsHome, script, now = { test.testScheduler.currentTime })

        /** Joins with `access`, reads Automation and opens the draft, so every page action has what it needs. */
        fun reach(access: String) {
            session.start()
            test.runCurrent()
            computer.welcome(0, "reload", access = access, name = "Test Mac mini")
            test.runCurrent()
            computer.answer()
            test.runCurrent()
            assertEquals(PhoneReach.InReach, session.reach.value)
            answering {
                settings.refresh(PhoneSettings.Section.Automation)
                settings.openRule("rule-friday")
            }
            assertNotNull("The draft's page is open", settings.rule.value)
        }

        /** Runs `work` while the computer answers whatever it is asked. */
        fun answering(work: suspend () -> Unit) {
            val job = test.backgroundScope.launch { work() }
            repeat(20) { if (job.isActive) { test.runCurrent(); computer.answer(); test.runCurrent() } }
            assertEquals("The work ended once the computer answered", false, job.isActive)
        }

        /** The computer stops answering and the patience passes: the session reads it out of reach. */
        fun lose() {
            computer.cancel(1001)
            test.advanceTimeBy(PhoneSession.PATIENCE_MS * 2 + 1)
            test.runCurrent()
            assertEquals(PhoneReach.Lost, session.reach.value)
        }

        val changesSent: List<String>
            get() = computer.invokes.mapNotNull { it["channel"].text }.filter { channel -> PhoneRequest.entries.any { it.raw == channel && it.changes } }
    }

    /** Every change a Settings page offers, as its control asks it. */
    private val actions: List<Pair<String, suspend PhoneSettings.() -> Unit>> = listOf(
        "pause a rule" to { setRule("rule-friday", "pause") },
        "apply a rule's project file" to { applyRule("rule-friday", "4f1c2d9") },
        "pause all" to { pauseAll() },
        "turn a draft on" to { turnOn() },
        "set a project's rigor" to { configure("phone-website", PhoneJson.obj("rigor" to JsonPrimitive("reviewed"))) },
        "turn a runbook off" to { setRunbook("delivery", false) },
        "apply a project runbook's change" to { applyRunbook("release@phone-website", "4f1c2d9") },
        "update an added runbook" to { pressAdded("standup-notes", PhoneRunbooksPage.Press("update", "standup-notes", "Update")) },
        "turn a stopped runbook back on" to { pressAdded("standup-notes", PhoneRunbooksPage.Press("turn-on", "standup-notes", "Turn back on")) },
        "remove an added runbook" to { pressAdded("standup-notes", PhoneRunbooksPage.Press("remove", "standup-notes", "Remove")) },
    )

    /**
     * Formal verification, bounded check: every page action × each access the computer gives (full, read) × in reach or
     * out of reach, 40 cases, on the real session. The rule: a phone the computer lets only read, or one out of reach,
     * sends no change from the Settings pages, whichever page action is asked; a phone that may change things in reach
     * sends exactly the one it asked.
     */
    @Test fun aPhoneThatMayOnlyReadOrIsOutOfReachSendsNoChange() {
        for ((name, action) in actions) for (access in listOf("full", "read")) for (inReach in listOf(true, false)) runTest {
            val h = Harness(this)
            h.reach(access)
            if (!inReach) h.lose()
            h.answering { h.settings.action() }
            val expected = if (access == "full" && inReach) 1 else 0
            assertEquals("$name, access $access, ${if (inReach) "in reach" else "out of reach"}", expected, h.changesSent.size)
        }
    }

    /** The iPhone's rule (docs/ios.md, "Settings pages in the computer's words"): out of reach, the last reading stays. */
    @Test fun outOfReachEveryPageKeepsItsLastReading() = runTest {
        val h = Harness(this)
        h.reach("full")
        h.answering { h.settings.refresh() }
        val read = readings(h.settings)
        for ((page, reading) in read) assertNotNull("$page was read in reach", reading)
        h.lose()
        h.answering { h.settings.refresh() }
        assertEquals(read, readings(h.settings))
    }

    private fun readings(settings: PhoneSettings): Map<String, Any?> = mapOf(
        "Intelligence" to settings.intelligence.value, "Automation" to settings.automation.value, "Usage" to settings.usage.value,
        "Projects" to settings.projects.value, "Runbooks" to settings.runbooks.value, "the rule" to settings.rule.value,
    )
}
