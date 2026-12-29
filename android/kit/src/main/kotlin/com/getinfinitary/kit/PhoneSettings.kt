package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * The computer's own Settings script (`SettingsWords.generated.js`), run somewhere that has no page, network or timer:
 * `page` hands it one page's raw answers as JSON text and returns the page it answered as JSON text. A page it cannot
 * build throws, and the page keeps what it last drew.
 */
fun interface PhoneSettingsScript {
    suspend fun page(name: String, input: String): String
}

/**
 * The pushes the computer's own Settings pages read again on, as the iPhone's `ReadOnlySession` lists them: an allowance
 * reading, a sign-in on a computer that runs work, and with `SETTINGS_EVENTS` an automation or a project.
 */
internal val SETTINGS_PUSHES = setOf("inf:quota", "inf:models:changed", "inf:devices:sign-ins")
internal val SETTINGS_EVENTS = setOf(
    "firstmate_note", "personalized", "repo_setup", "repo_configured", "repo_runs_on", "repo_batch", "repo_queue", "repo_unregistered",
)

/** What the Settings pages read and change through: the session, or a test's stand-in for it. */
interface SettingsHome {
    suspend fun ask(channel: PhoneRequest, args: List<JsonElement>): JsonElement
    /** Whether a change may go now: in reach, and the computer lets this phone change things. */
    val canChange: Boolean
    /** The computer's name, which the pages name where signing in and making things stay. */
    val name: String
    /** The computer previews a rule's dates from its own next run when its id comes beside the schedule. */
    val previewsRule: Boolean
}

val PhoneSession.settingsHome: SettingsHome
    get() = object : SettingsHome {
        override suspend fun ask(channel: PhoneRequest, args: List<JsonElement>) = this@settingsHome.ask(channel, args)
        override val canChange get() = this@settingsHome.canChange
        override val name get() = mac.value.name
        override val previewsRule get() = homePreviewsRule
    }

/**
 * The phone's Settings pages over the computer's own Settings (docs/android.md, "Settings pages in the computer's
 * words"), the iPhone kit's `PhoneSettings`: Intelligence, Automation, Usage, Projects and Runbooks. Each page reads what
 * the computer's page reads, hands it to the computer's own script and keeps the page it answers. A page the computer
 * does not answer stays null and its row stays off Settings; out of reach, the last reading stays. What a page changes
 * goes through the computer's existing actions, only while the computer lets this phone change things; signing in and
 * making things stay on the computer. Every member is used on one thread, as the session's are.
 */
class PhoneSettings(
    private val home: SettingsHome,
    private val script: PhoneSettingsScript?,
    /** The period and unit Usage opens on, the computer's own defaults. */
    period: String = "30d",
    unit: String = "tokens",
    private val now: () -> Long = System::currentTimeMillis,
) {
    enum class Section { Intelligence, Automation, Usage, Projects, Runbooks }

    private val _intelligence = MutableStateFlow<PhoneIntelligencePage?>(null)
    val intelligence: StateFlow<PhoneIntelligencePage?> = _intelligence.asStateFlow()
    private val _automation = MutableStateFlow<PhoneAutomationPage?>(null)
    val automation: StateFlow<PhoneAutomationPage?> = _automation.asStateFlow()
    private val _usage = MutableStateFlow<PhoneUsagePage?>(null)
    val usage: StateFlow<PhoneUsagePage?> = _usage.asStateFlow()
    private val _projects = MutableStateFlow<PhoneProjectsPage?>(null)
    val projects: StateFlow<PhoneProjectsPage?> = _projects.asStateFlow()
    private val _runbooks = MutableStateFlow<PhoneRunbooksPage?>(null)
    val runbooks: StateFlow<PhoneRunbooksPage?> = _runbooks.asStateFlow()
    private val _rule = MutableStateFlow<PhoneRulePage?>(null)
    /** The automation whose page is open. */
    val rule: StateFlow<PhoneRulePage?> = _rule.asStateFlow()
    private val _read = MutableStateFlow(false)
    /** Whether every page has been asked for once, so Settings shows its rows together. */
    val read: StateFlow<Boolean> = _read.asStateFlow()
    private val _changing = MutableStateFlow<Set<String>>(emptySet())
    /** What is changing now, by its row's id: that row's control waits for the computer's answer. */
    val changing: StateFlow<Set<String>> = _changing.asStateFlow()
    private val _problem = MutableStateFlow<String?>(null)
    /** Why the last change did not go through, in the computer's words. */
    val problem: StateFlow<String?> = _problem.asStateFlow()

    val canChange: Boolean get() = home.canChange

    private enum class Reading {
        Accounts, Quota, Providers, Flagship, Devices, Automations, Names, Summary, Repos, Folder, Books, Integrations,
        /** This computer's accounts as Projects reads them, apart from Intelligence's, which a refusal here must not empty. */
        ProjectAccounts,
    }

    private sealed interface Answer {
        data class Value(val value: JsonElement) : Answer
        data object Away : Answer
        data object Refused : Answer
    }

    /** The computer's answers as they came, by what was asked: the script reads them, never this phone. */
    private val answers = mutableMapOf<Reading, JsonElement>()
    private var usagePeriod = period
    private var usageUnit = unit
    private var ruleId: String? = null
    private var ruleAnswers: Triple<String, JsonElement, JsonElement>? = null
    /** Whether the last `keep` stopped because the computer was out of reach, which keeps the page as last read. */
    private var away = false

    fun clearProblem() { _problem.value = null }

    /** Every page again, for the Settings list's one-line summaries. */
    suspend fun refresh() {
        coroutineScope { Section.entries.map { async { refresh(it) } }.forEach { it.await() } }
        _read.value = true
    }

    suspend fun refresh(section: Section) = when (section) {
        Section.Intelligence -> readIntelligence()
        Section.Automation -> readAutomation()
        Section.Usage -> readUsage()
        Section.Projects -> readProjects()
        Section.Runbooks -> readRunbooks()
    }

    // Intelligence

    private suspend fun readIntelligence() = coroutineScope {
        val accounts = async { ask(PhoneRequest.`accounts`) }
        val quota = async { ask(PhoneRequest.`quota`) }
        val providers = async { ask(PhoneRequest.`providers`) }
        val flagship = async { ask(PhoneRequest.`firstmateAccount`) }
        val devices = readDevices()
        val own = listOf(Reading.Accounts to accounts.await(), Reading.Quota to quota.await(), Reading.Providers to providers.await())
        val first = flagship.await()
        if (!keep(own)) {
            if (!away) _intelligence.value = null
            return@coroutineScope
        }
        take(Reading.Flagship, first, JsonNull)
        take(Reading.Devices, devices, JsonNull)
        buildIntelligence()
    }

    private suspend fun buildIntelligence() {
        val accounts = answers[Reading.Accounts] ?: return
        val quota = answers[Reading.Quota] ?: return
        val providers = answers[Reading.Providers] ?: return
        _intelligence.value = page("intelligence", PhoneJson.obj(
            "accounts" to accounts, "snapshot" to quota, "providers" to providers,
            "devices" to JsonArray(answers[Reading.Devices].list), "firstmateAccount" to (answers[Reading.Flagship] ?: JsonNull),
            "home" to JsonPrimitive(home.name), "now" to JsonPrimitive(now()),
        ), PhoneIntelligencePage.serializer(), _intelligence.value)
    }

    /** The other computers that run work and their sign-ins, or null where the computer offers no Devices. */
    private suspend fun readDevices(): Answer = when (val shown = ask(PhoneRequest.`devicesShown`)) {
        is Answer.Value -> if (shown.value["shown"].flag) ask(PhoneRequest.`deviceSignIns`) else Answer.Value(JsonNull)
        else -> shown
    }

    // Automation

    private suspend fun readAutomation() {
        // The projects a rule names come with the list, so a rule's page names its project as it opens.
        val (list, names) = coroutineScope {
            val list = async { ask(PhoneRequest.`automations`) }
            val names = async { ask(PhoneRequest.`automationProjects`) }
            list.await() to names.await()
        }
        if (!keep(listOf(Reading.Automations to list))) {
            if (!away) { _automation.value = null; _rule.value = null }
            return
        }
        take(Reading.Names, names, JsonArray(emptyList()))
        buildAutomation()
        ruleId?.let { readRule(it) }
    }

    private suspend fun buildAutomation() {
        val list = answers[Reading.Automations] ?: return
        _automation.value = page("automation", PhoneJson.obj("list" to list, "home" to JsonPrimitive(home.name)),
            PhoneAutomationPage.serializer(), _automation.value)
        buildRule()
    }

    /**
     * Opens one automation's page with what the list already says; reading Automation again adds what needs its next
     * dates and its runs, so the page fills in and never says something it then takes back.
     */
    suspend fun openRule(id: String) {
        ruleId = id
        _rule.value = null
        ruleAnswers = null
        buildRule()
    }

    fun closeRule() { ruleId = null; _rule.value = null; ruleAnswers = null }

    private suspend fun readRule(id: String) {
        val saved = savedRule(id) ?: return
        // The rule's id beside its schedule, so an hourly rule's dates start at its own next run, as its Next run says.
        val previewArgs = listOf(saved["spec"] ?: JsonObject(emptyMap())) +
            (if (home.previewsRule) listOf(PhoneJson.obj("rule" to JsonPrimitive(id))) else emptyList())
        val (dates, runs, integrations) = coroutineScope {
            val dates = async { ask(PhoneRequest.`automationPreview`, previewArgs) }
            val runs = async { ask(PhoneRequest.`automationHistory`, listOf(JsonPrimitive(id))) }
            // Only a rule that listens to an integration names one.
            val integrations = async {
                if (saved["spec"]["kind"].text == "event") ask(PhoneRequest.`integrations`) else Answer.Value(JsonNull)
            }
            Triple(dates.await(), runs.await(), integrations.await())
        }
        if (ruleId != id) return
        val held = ruleAnswers?.takeIf { it.first == id } ?: Triple(id, JsonNull, JsonNull)
        ruleAnswers = Triple(
            id,
            (dates as? Answer.Value)?.value?.get("dates") ?: held.second,
            (runs as? Answer.Value)?.value ?: held.third,
        )
        take(Reading.Integrations, integrations, JsonNull)
        buildRule()
    }

    private fun savedRule(id: String): JsonElement? = answers[Reading.Automations]["rules"].list.firstOrNull { it["id"].text == id }

    private suspend fun buildRule() {
        val id = ruleId ?: return
        // A rule deleted on the computer leaves its page.
        val saved = savedRule(id) ?: run { _rule.value = null; return }
        val held = ruleAnswers?.takeIf { it.first == id }
        _rule.value = page("automationRule", PhoneJson.obj(
            "rule" to saved, "dates" to (held?.second ?: JsonNull), "runs" to (held?.third ?: JsonNull),
            "projects" to (answers[Reading.Names] ?: JsonArray(emptyList())), "integrations" to (answers[Reading.Integrations] ?: JsonNull),
            "home" to JsonPrimitive(home.name), "now" to JsonPrimitive(now()),
        ), PhoneRulePage.serializer(), _rule.value?.takeIf { it.id == id })
    }

    /** Pause or Resume, as the computer's own button does. */
    suspend fun setRule(id: String, action: String): Boolean = change(id) {
        home.ask(PhoneRequest.`automationState`, listOf(JsonPrimitive(id), JsonPrimitive(action)))
        readAutomation()
    }

    /** Applies a project file's change to its rule at the commit the page showed (docs/project-files.md, "Apply"). */
    suspend fun applyRule(id: String, commit: String): Boolean = change(id) {
        home.ask(PhoneRequest.`automationApply`, listOf(JsonPrimitive(id), JsonPrimitive(commit)))
        readAutomation()
    }

    suspend fun pauseAll(): Boolean = change(PAUSE_ALL) {
        home.ask(PhoneRequest.`automationPauseAll`, emptyList())
        readAutomation()
    }

    /** Turns the open draft on with the save its review showed. */
    suspend fun turnOn(): Boolean {
        val rule = _rule.value ?: return false
        val save = rule.review?.save?.takeIf { it !is JsonNull } ?: return false
        return change(rule.id) {
            home.ask(PhoneRequest.`automationSave`, listOf(save))
            readAutomation()
        }
    }

    // Usage

    private suspend fun readUsage() {
        val period = usagePeriod
        val answer = ask(PhoneRequest.`usageSummary`, listOf(PhoneJson.obj("period" to JsonPrimitive(period), "scope" to JsonPrimitive("all"))))
        if (period != usagePeriod) return
        if (!keep(listOf(Reading.Summary to answer))) {
            if (!away) _usage.value = null
            return
        }
        buildUsage()
    }

    private suspend fun buildUsage() {
        val summary = answers[Reading.Summary] ?: return
        _usage.value = page("usage", PhoneJson.obj("summary" to summary, "unit" to JsonPrimitive(usageUnit), "home" to JsonPrimitive(home.name)),
            PhoneUsagePage.serializer(), _usage.value)
    }

    suspend fun setUsagePeriod(period: String) {
        if (period == usagePeriod) return
        usagePeriod = period
        readUsage()
    }

    /** The other unit is another reading of the same answer: nothing is asked again. */
    suspend fun setUsageUnit(unit: String) {
        if (unit == usageUnit) return
        usageUnit = unit
        buildUsage()
    }

    // Projects

    private suspend fun readProjects() {
        // The projects the repositories belong to come with them, so a project of several reads as one group.
        val read = coroutineScope {
            val repos = async { ask(PhoneRequest.`projects`) }
            val folder = async { ask(PhoneRequest.`projectsFolder`) }
            val names = async { ask(PhoneRequest.`automationProjects`) }
            val accounts = async { ask(PhoneRequest.`accounts`) }
            val devices = readDevices()
            listOf(repos.await(), folder.await(), names.await(), accounts.await(), devices)
        }
        if (!keep(listOf(Reading.Repos to read[0]))) {
            if (!away) _projects.value = null
            return
        }
        take(Reading.Folder, read[1], JsonNull)
        take(Reading.Names, read[2], JsonArray(emptyList()))
        take(Reading.ProjectAccounts, read[3], JsonArray(emptyList()))
        take(Reading.Devices, read[4], JsonNull)
        buildProjects()
    }

    private suspend fun buildProjects() {
        val repos = answers[Reading.Repos] ?: return
        _projects.value = page("projects", PhoneJson.obj(
            "repos" to repos, "projects" to (answers[Reading.Names] ?: JsonArray(emptyList())),
            "folder" to (answers[Reading.Folder]["path"] ?: JsonNull),
            "devices" to (answers[Reading.Devices] ?: JsonNull), "accounts" to (answers[Reading.ProjectAccounts] ?: JsonArray(emptyList())),
            "home" to JsonPrimitive(home.name),
        ), PhoneProjectsPage.serializer(), _projects.value)
    }

    /** One standing choice of a project, saved through the computer's own project settings. */
    suspend fun configure(id: String, patch: JsonObject): Boolean = change(id) {
        home.ask(PhoneRequest.`projectConfigure`, listOf(JsonPrimitive(id), patch))
        readProjects()
    }

    // Runbooks

    private suspend fun readRunbooks() {
        if (!keep(listOf(Reading.Books to ask(PhoneRequest.`runbooks`)))) {
            if (!away) _runbooks.value = null
            return
        }
        buildRunbooks()
    }

    private suspend fun buildRunbooks() {
        val books = answers[Reading.Books] ?: return
        _runbooks.value = page("runbooks", PhoneJson.obj("books" to books, "home" to JsonPrimitive(home.name)),
            PhoneRunbooksPage.serializer(), _runbooks.value)
    }

    suspend fun setRunbook(id: String, on: Boolean): Boolean = change(id) {
        answers[Reading.Books] = home.ask(PhoneRequest.`runbookSet`, listOf(JsonPrimitive(id), JsonPrimitive(on)))
        buildRunbooks()
    }

    /** Applies a project runbook's waiting change at the commit its row shows; the computer refuses one that moved since. */
    suspend fun applyRunbook(id: String, commit: String): Boolean = change(id) {
        answers[Reading.Books] = home.ask(PhoneRequest.`runbookApply`, listOf(JsonPrimitive(id), JsonPrimitive(commit)))
        buildRunbooks()
    }

    /** An added runbook's Update, Turn back on or Remove. An Update that changed nothing says so in the page's words. */
    suspend fun pressAdded(book: String, press: PhoneRunbooksPage.Press): Boolean = change(book) {
        val id = listOf(JsonPrimitive(press.id))
        when (press.kind) {
            "update" -> {
                val went = home.ask(PhoneRequest.`addedUpdate`, id).jsonObject["went"]?.jsonPrimitive?.content
                if (went == "refused") _problem.value = press.refused
            }
            "turn-on" -> home.ask(PhoneRequest.`addedTurnOn`, id)
            "remove" -> home.ask(PhoneRequest.`runbookRemove`, id)
        }
        readRunbooks()
    }

    // Reading and changing

    private suspend fun ask(channel: PhoneRequest, args: List<JsonElement> = emptyList()): Answer = try {
        Answer.Value(home.ask(channel, args))
    } catch (_: PhoneError.Unavailable) {
        Answer.Away
    } catch (_: CancellationException) {
        // A reading this page stopped waiting for ends here; one the connection dropped reads as out of reach.
        currentCoroutineContext().ensureActive()
        Answer.Away
    } catch (_: Exception) {
        Answer.Refused
    }

    /**
     * Keeps a page's own answers when every one came. One refused leaves the page unread; one out of reach leaves the
     * last reading as it was.
     */
    private fun keep(read: List<Pair<Reading, Answer>>): Boolean {
        away = false
        val values = mutableListOf<Pair<Reading, JsonElement>>()
        for ((reading, answer) in read) {
            when (answer) {
                is Answer.Value -> values += reading to answer.value
                Answer.Away -> away = true
                Answer.Refused -> {
                    read.forEach { answers.remove(it.first) }
                    return false
                }
            }
        }
        if (away) return false
        values.forEach { (reading, value) -> answers[reading] = value }
        return true
    }

    /** An answer a page can do without: refused, it reads as `otherwise`; out of reach, the last one stays. */
    private fun take(reading: Reading, answer: Answer, otherwise: JsonElement) {
        when (answer) {
            is Answer.Value -> answers[reading] = answer.value
            Answer.Refused -> answers[reading] = otherwise
            Answer.Away -> if (reading !in answers) answers[reading] = otherwise
        }
    }

    private suspend fun <Page> page(name: String, input: JsonObject, shape: DeserializationStrategy<Page>, last: Page?): Page? {
        val script = script ?: return null
        return try {
            PhoneJson.format.decodeFromString(shape, script.page(name, PhoneJson.write(input)))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            last
        }
    }

    /**
     * One change, only while the computer lets this phone change things and the same row is not already changing. A
     * refusal leaves the computer's words in `problem`.
     */
    private suspend fun change(id: String, work: suspend () -> Unit): Boolean {
        if (!home.canChange || id in _changing.value) return false
        _changing.update { it + id }
        _problem.value = null
        return try {
            work()
            true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            _problem.value = error.message
            false
        } finally {
            _changing.update { it - id }
        }
    }

    companion object {
        /** The id Pause all changes under, apart from any rule's. */
        const val PAUSE_ALL = "pause-all"
    }
}
