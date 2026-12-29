package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17447: on a phone in German, the crew summary said where a task runs in the computer's English. As on the iPhone and
 * the desktop, the Project row, a program's running part and the status naming a computer out of reach read German.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryPlaceTest : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window.
    init {
        RuntimeEnvironment.setQualifiers("+de")
    }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    @Test fun aTaskOnAnotherComputer() {
        summary(row("backlog on a computer out of reach", "place" to ON_MAC_MINI), "crew-summary-project")
        assertEquals("auf Mac mini", words("crew-summary-project"))
    }

    @Test fun aTaskAsAnotherUserOutOfReach() {
        summary(row("backlog on a computer out of reach", "place" to AS_BUILDER), "crew-summary-project")
        assertEquals("als Builder", words("crew-summary-project"))
        assertEquals("Außer Reichweite: Läuft als Builder", words("crew-summary-status").substringAfter(" · "))
    }

    @Test fun aProgramsRunningPart() {
        val program = row("a program waiting on its parts")
        val part = row("waiting for its checks", "id" to JsonPrimitive("t-1888"), "key" to JsonPrimitive("INF-1888"), "parentId" to program["id"]!!, "place" to ON_MAC_MINI)
        summary(program, "crew-program-counts", PhoneTask.read(part))
        val beside = compose.onAllNodes(hasText("Mac mini", substring = true) and hasAnyAncestor(hasTestTag("crew-preview")), useUnmergedTree = true)
        assertEquals(listOf("auf Mac mini"), beside.fetchSemanticsNodes().map { words(it.config.getOrNull(SemanticsProperties.Text)!!) })
    }

    private fun row(name: String, vararg changes: Pair<String, JsonElement>) =
        JsonObject(recorded.single { it["name"].text == name }["row"]!!.jsonObject + changes)

    /** The summary of `task`, once the record's own read of it has answered and `tag` shows. */
    private fun summary(task: JsonObject, tag: String, vararg parts: PhoneTask) {
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, shown, listOf(shown, *parts), show = {}, open = {}) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing(tag) }
        repeat(5) { computer.answer(); compose.waitForIdle() }
    }

    private fun words(tag: String) =
        words(compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!)

    private fun words(text: List<CharSequence>) = text.joinToString("").trim()

    private companion object {
        /** The places as the Mac sends them (`TaskPlacement.taskPlace`): its English, and the same words as facts. */
        val ON_MAC_MINI = buildJsonObject {
            put("name", "Mac mini"); put("where", "on Mac mini"); put("reach", "out-of-reach")
            putJsonObject("said") {
                put("name", "Mac mini")
                putJsonObject("where") { put("m", "placeOn"); putJsonObject("a") { put("computer", "Mac mini") } }
            }
        }
        val AS_BUILDER = buildJsonObject {
            put("name", "Running as Builder"); put("where", "as Builder"); put("reach", "out-of-reach")
            putJsonObject("said") {
                putJsonObject("name") { put("m", "placeRunningAs"); putJsonObject("a") { put("user", "Builder") } }
                putJsonObject("where") { put("m", "placeAs"); putJsonObject("a") { put("user", "Builder") } }
            }
        }
    }
}
