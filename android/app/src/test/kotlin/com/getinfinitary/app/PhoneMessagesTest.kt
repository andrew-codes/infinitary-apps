package com.getinfinitary.app

import android.content.Context
import android.content.pm.ApplicationInfo
import android.icu.text.Bidi
import android.icu.text.NumberFormat
import android.icu.text.PluralRules
import android.text.TextDirectionHeuristics
import android.util.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSaid
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFacts
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.util.Locale

/**
 * The approved Android plan (INF-10335, part 3): the Android app says what the desktop says, in every language the
 * catalog has. scripts/generate-messages.ts writes each language's strings.xml; these read them through Android's own
 * resources, compiled by Android's resource compiler, and word them as the desktop and the catalog do.
 */
@RunWith(RobolectricTestRunner::class)
class PhoneMessagesTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val catalogDir = File(System.getProperty("infinitary.catalog") ?: error("The build names the catalog folder"))

    private fun speak(tag: String) {
        RuntimeEnvironment.setQualifiers(qualifier(tag))
        PhoneWords.source = ResourceWords(context.resources, context.packageName)
    }

    /** Android's resource qualifier for a catalog language: a bare language as is, one with a script or region in BCP 47. */
    private fun qualifier(tag: String) = if ('-' in tag) "b+${tag.replace('-', '+')}" else tag

    /**
     * Every saved fact the desktop words in scripts/generate-messages.ts's fixture, its fills plain words or counts,
     * worded from the English resources exactly as the desktop's own `wordSaid` words it, digits grouped included.
     */
    @Test
    fun wordsEverySavedFactAsTheDesktopDoes() {
        speak("en")
        val cases = JSONArray(javaClass.classLoader!!.getResource("fixtures/PhoneWords.generated.json")!!.readText())
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            val said = case.getJSONObject("said")
            val name = said.getString("m")
            val fills = PhoneWords.fills(name) ?: continue
            val given = said.optJSONObject("a") ?: JSONObject()
            if (fills.any { given.opt(it) !is String && given.opt(it) !is Number } || case.isNull("words")) continue
            val count = PhoneWords.count(name)
            val values = fills.map { blank -> if (blank == count) given.getInt(blank) else given.get(blank).toString() }
            assertEquals(name, case.getString("words"), PhoneWords.format(name, values, count?.let { given.getInt(it) }))
        }
    }

    /**
     * Every message in every catalog language, each blank filled apart and each plural at counts that pick each of the
     * language's forms, worded from that language's resources exactly as its catalog file writes it. A right-to-left
     * language sets the words in a blank between U+2068 and U+2069, as the iPhone does (INF-17452), and a count bare, and
     * leads its own sentence that opens with a Latin name with U+200F.
     */
    @Test
    fun wordsEveryMessageInEveryLanguageAsTheCatalogWritesIt() {
        val english = catalogMessages("en")
        for (tag in catalogTags()) {
            speak(tag)
            val locale = Locale.forLanguageTag(tag)
            val rules = PluralRules.forLocale(locale)
            val digits = NumberFormat.getIntegerInstance(locale)
            val messages = catalogMessages(tag)
            val (open, close) = if (tag == "ar") "\u2068" to "\u2069" else "" to ""
            for ((name, source) in english) {
                val message = messages[name] ?: source
                val fills = PhoneWords.fills(name)!!
                val count = PhoneWords.count(name)
                for (n in if (count == null) listOf(0) else listOf(0, 1, 2, 3, 11, 100)) {
                    val template = if (message is JSONObject) message.optString(rules.select(n.toDouble()), message.getString("other")) else message as String
                    val turns = tag == "ar" && Regex("^\\P{L}*\\p{IsLatin}.*\\p{IsArabic}", RegexOption.DOT_MATCHES_ALL).containsMatchIn(filled(template) { "" })
                    val expected = (if (turns) "\u200F" else "") + filled(template) { blank -> if (blank == count) digits.format(n) else "$open‹$blank›$close" }
                    val values = fills.map { blank -> if (blank == count) n else "‹$blank›" }
                    assertEquals("$tag $name $n", expected, PhoneWords.format(name, values, count?.let { n }))
                }
            }
        }
    }

    /**
     * INF-16315's goal: the checks tallies read on the phone as on a task's Activity, each count agreeing with its word,
     * with the phone's and the task record's words one wording. In every catalog language the phone words a reading's
     * counts with the task record's own counted messages, each at a count that picks a different Polish or Russian form,
     * and a reading of one check with that state's own message.
     */
    @Test
    fun wordsAChecksTallyWithTheTaskRecordsMessagesInEveryLanguage() {
        val tally = listOf(
            Triple("success", "taskChecksPassedCount", 21),
            Triple("pending", "taskChecksRunningCount", 1),
            Triple("startup_failure", "taskChecksDidNotStartCount", 5),
            Triple("action_required", "taskChecksNeedsDecisionCount", 22),
            Triple("failure", "taskChecksFailedCount", 2),
            Triple("skipped", "taskChecksSkippedCount", 12),
            Triple("manual", "taskChecksWaitingToStartCount", 3),
            Triple("failureAllowed", "taskChecksAllowedToFailCount", 1),
        )
        val items = tally.flatMap { (kind, _, count) ->
            List(count) { at ->
                when (kind) {
                    "manual" -> PhoneTask.Delivery.CheckSnapshot.Item("deploy preview ${at + 1}", "pending", true, null)
                    "failureAllowed" -> PhoneTask.Delivery.CheckSnapshot.Item("nightly ${at + 1}", "neutral", null, true)
                    else -> PhoneTask.Delivery.CheckSnapshot.Item("$kind ${at + 1}", kind, null, null)
                }
            }
        }
        val reading = PhoneTask.Delivery.CheckSnapshot("3e8b1f0", items, null, null, false)
        val alone = PhoneTask.Delivery.CheckSnapshot("0d6a2e5", listOf(PhoneTask.Delivery.CheckSnapshot.Item("unit", "success", null, null)), null, null, false)
        for (tag in catalogTags()) {
            speak(tag)
            val locale = Locale.forLanguageTag(tag)
            val rules = PluralRules.forLocale(locale)
            val digits = NumberFormat.getIntegerInstance(locale)
            val messages = catalogMessages(tag)
            val expected = tally.joinToString(" · ") { (_, name, count) ->
                val forms = messages.getValue(name) as JSONObject
                filled(forms.optString(rules.select(count.toDouble()), forms.getString("other"))) { digits.format(count) }
            }
            assertEquals(tag, expected, PhoneTaskFacts.checkSummary(reading).words)
            assertEquals(tag, messages.getValue("taskChecksPassed"), PhoneTaskFacts.checkSummary(alone).words)
        }
    }

    private val recordedTasks by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    /** A recorded task's delivery facts as the phones read them, by the desktop's name for its case. */
    private fun delivery(name: String): PhoneTaskFacts.Delivery {
        val row = recordedTasks.single { it["name"].text == name }["row"]!!.jsonObject
        // A risk rides after the verdict's word (`phoneReviewWithRisk`), so the rows leave it out to read the word alone.
        val facts = JsonObject(row.getValue("delivery").jsonObject - "reviewRisk")
        return PhoneTaskFacts.delivery(PhoneTask.read(JsonObject(row + ("delivery" to facts))))!!
    }

    /**
     * INF-16578's goal: on the phones the one-word state of a task's checks, of a run of them started by hand, which
     * shows under the same Checks label, and of a review's verdict agrees with what it describes in French and
     * Portuguese (Brazil): the checks in the feminine plural (les vérifications, as verificações) and a review in the
     * feminine singular (la revue, a revisão), as each language's glossary words them. The tasks are the desktop's own
     * recorded readings.
     */
    @Test
    fun wordsTheChecksAndAReviewsStateAgreeingWithEachInFrenchAndPortuguese() {
        data class Said(val case: String, val of: String, val french: String, val portuguese: String)
        val said = listOf(
            Said("waiting for your merge", "checks", "réussies", "aprovadas"),
            Said("green with no reading", "checks", "réussies", "aprovadas"),
            Said("waiting for its checks", "checks", "échouées", "com falha"),
            Said("working with its record, plan and checks", "checks", "en cours", "em execução"),
            Said("only skipped checks, declared", "checks", "ignorées", "puladas"),
            Said("a run started by hand", "checks", "en cours", "em execução"),
            Said("a run cancelled by hand", "checks", "annulées", "canceladas"),
            Said("done and answered", "review", "réussie", "aprovada"),
            Said("a review blocked", "review", "bloquée", "bloqueada"),
        )
        for ((tag, words) in listOf("fr" to Said::french, "pt-BR" to Said::portuguese)) {
            speak(tag)
            for (case in said) {
                val shown = delivery(case.case).let { if (case.of == "review") it.review!!.words else it.checks!!.state }
                assertEquals("$tag ${case.case}", words(case), shown)
            }
        }
    }

    /**
     * INF-17037's goal: on the phones the one-word state of a task's checks, and of a run of them started by hand under
     * the same Checks label, agrees with the word for the checks in Arabic and Russian, as each language's glossary
     * words them: الفحوصات, a plural of things, in the feminine singular, and проверки in the plural. The tasks are the
     * desktop's own recorded readings.
     */
    @Test
    fun wordsTheChecksStateAgreeingWithThemInArabicAndRussian() {
        data class Said(val case: String, val arabic: String, val russian: String)
        val said = listOf(
            Said("waiting for your merge", "نجحت", "пройдены"),
            Said("green with no reading", "نجحت", "пройдены"),
            Said("waiting for its checks", "فشلت", "не пройдены"),
            Said("working with its record, plan and checks", "قيد التشغيل", "выполняются"),
            Said("only skipped checks, declared", "متخطّاة", "пропущены"),
            Said("a check waiting to be started", "بانتظار بدء التشغيل", "ждут запуска"),
            Said("a run started by hand", "قيد التشغيل", "выполняются"),
            Said("a run cancelled by hand", "أُلغيت", "отменены"),
        )
        for ((tag, words) in listOf("ar" to Said::arabic, "ru" to Said::russian)) {
            speak(tag)
            for (case in said) assertEquals("$tag ${case.case}", words(case), delivery(case.case).checks!!.state)
        }
    }

    /**
     * INF-17306's goal: the counted labels at the ends of a long plan's line in a crew summary, such as 7 done and 7
     * more, read in the phone's language in every catalog language, as the desktop's own messages word them. The plan is
     * the desktop's own recorded one, whose line folds seven finished items and seven later ones.
     */
    @Test
    fun wordsALongPlansEndLabelsWithTheDesktopsMessagesInEveryLanguage() {
        val row = StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list
            .single { it["name"].text == "a long plan, folded and clipped" }["row"]!!.jsonObject
        val items = PhoneTask.read(row).plan!!.items
        for (tag in catalogTags()) {
            speak(tag)
            val rules = PluralRules.forLocale(Locale.forLanguageTag(tag))
            val messages = catalogMessages(tag)
            val expected = listOf("uiTaskFactsFoldedDone", "uiTaskFactsFoldedMore").map { name ->
                val forms = messages.getValue(name) as JSONObject
                filled(forms.optString(rules.select(7.0), forms.getString("other"))) { "7" }
            }
            val ends = PhoneTaskFacts.planNodes(items).filter { it.group != null }
            assertEquals(tag, expected, ends.map { it.short })
        }
    }

    /**
     * INF-11906: the debug build these tests read carries Android's pseudo-language en-XA, so the languages journey
     * finds a word that skipped the catalog by its missing brackets. Every catalog message, each blank filled apart and
     * a plural at each of English's forms, reads bracketed.
     */
    @Test
    fun bracketsEveryMessageInThePseudoLanguage() {
        speak("en-XA")
        for (name in catalogMessages("en").keys) {
            val fills = PhoneWords.fills(name)!!
            val count = PhoneWords.count(name)
            for (n in if (count == null) listOf(0) else listOf(1, 2)) {
                val values = fills.map { blank -> if (blank == count) n else "‹$blank›" }
                val words = PhoneWords.format(name, values, count?.let { n })
                assertTrue("en-XA $name $n reads \"$words\"", words.startsWith("[") && words.endsWith("]"))
            }
        }
    }

    /**
     * INF-17452: an Arabic line that takes its direction from its own letters, as a refusal does beside words the crew
     * wrote, still reads right to left when it opens with a computer's English name or Infinitary's own, and when its
     * message only joins other Arabic words, as a discarded task's record does.
     */
    @Test
    fun anArabicLineReadsRightToLeftWhateverItOpensWith() {
        speak("ar")
        for (line in listOf(
            PhoneMessages.`phoneSessionOutOfReach`(`computer` = "MacBook Pro (2)"),
            PhoneMessages.`phoneSshJoinNotOpen`(`host` = "studio.local"),
            PhoneMessages.`recordClosedLineAt`(`age` = PhoneTaskFacts.checksFinishedAgo(0.0, 120_000.0), `status` = PhoneMessages.`recordClosedWordDiscarded`()),
        )) assertTrue("\"$line\" reads left to right", TextDirectionHeuristics.FIRSTSTRONG_LTR.isRtl(line, 0, line.length))
    }

    /**
     * A file's row while it downloads, its English name and how much arrived joined, reads right to left in Arabic with
     * the name at the right, as the iPhone lays it out; read as the row's text reads it, from its first letter. The old
     * plain join, which laid the name at the left, shows the reading tells the two apart. At rest, and in English, the
     * row is the plain join.
     */
    @Test
    fun anArabicFileRowStandsTheNameFirstWhileItDownloads() {
        val name = "harbour-survey.pdf"
        speak("ar")
        val size = PhoneMessages.`phoneCardFileProgress`("1.0 MB", "2.4 MB")
        assertTrue("\"$name · $size\" already stood the name first", !nameStandsFirst("$name · $size", name))
        val line = PhoneWords.row(listOf(name, size)).joinToString("")
        assertTrue("\"$line\" stands the name after the size", nameStandsFirst(line, name))
        assertEquals("$name · 1.2 MB", PhoneWords.row(listOf(name, "1.2 MB")).joinToString(""))
        speak("en")
        val english = PhoneMessages.`phoneCardFileProgress`("1.0 MB", "2.4 MB")
        assertEquals(listOf(name, " · $english"), PhoneWords.row(listOf(name, english)))
    }

    /** Whether [line], its direction taken from its first letter, reads right to left with every letter of [name] right of every other letter. */
    private fun nameStandsFirst(line: String, name: String): Boolean {
        val bidi = Bidi(line, Bidi.DIRECTION_DEFAULT_LEFT_TO_RIGHT)
        val at = line.indexOf(name)
        val named = (at until at + name.length).map(bidi::getVisualIndex)
        val others = line.indices.filter { (it < at || it >= at + name.length) && line[it].isLetter() }.map(bidi::getVisualIndex)
        return bidi.paraLevel.toInt() == 1 && others.isNotEmpty() && named.min() > others.max()
    }

    /**
     * INF-17639: a note Activity opens with "Noted:" reads in the app's language, its reason a message of its own
     * included. The whole note is the app's own wording, so in Arabic no part of it is set apart as a name is.
     */
    @Test
    fun wordsANotedLineAndItsReasonInArabic() {
        speak("ar")
        val note = PhoneSaid("[noted]", mapOf(
            "0" to PhoneSaid.Fill.words("restartNotCarriedOn"),
            "0.reason" to PhoneSaid.Fill.part(PhoneSaid("recordNoteCrewWhySubscriptionGone")),
        ))
        assertEquals("ملاحظة: لم يتابع بعد إعادة فتح التطبيق. كانت تعمل باشتراك لم يعد Infinitary يقدّمه", PhoneWords.word(note))
    }

    /** The languages the app offers Android's own language setting, its `locales_config`, are the catalog's, and Arabic lays the app out right to left. */
    @Test
    fun offersEveryCatalogLanguageAndReadsArabicRightToLeft() {
        val offered = mutableListOf<String>()
        context.resources.getXml(R.xml.locales_config).use { xml ->
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType == XmlPullParser.START_TAG && xml.name == "locale") offered += xml.getAttributeValue(ANDROID, "name")
            }
        }
        assertEquals(catalogTags(), offered)
        assertTrue(context.applicationInfo.flags and ApplicationInfo.FLAG_SUPPORTS_RTL != 0)
        speak("ar")
        assertEquals(LayoutDirection.RTL, context.resources.configuration.layoutDirection)
    }

    private companion object {
        const val ANDROID = "http://schemas.android.com/apk/res/android"
    }

    /** The catalog's languages, English first and the rest in name order, as scripts/generate-messages.ts reads them. */
    private fun catalogTags(): List<String> =
        listOf("en") + catalogDir.list()!!.filter { it != "en" }.sortedWith(compareBy { it })

    /** One language's messages by name, across its area files: a string, or an object of plural forms. */
    private fun catalogMessages(tag: String): Map<String, Any> =
        File(catalogDir, tag).listFiles()!!.filter { it.name.endsWith(".json") }.flatMap { file ->
            val messages = JSONObject(file.readText())
            messages.keys().asSequence().map { it to messages.get(it) }.toList()
        }.toMap()

    /** A catalog template with each `{blank}` filled and `{{` and `}}` written as one brace. */
    private fun filled(template: String, value: (String) -> String): String {
        val out = StringBuilder()
        var at = 0
        while (at < template.length) {
            val char = template[at]
            val next = template.getOrNull(at + 1)
            when {
                (char == '{' && next == '{') || (char == '}' && next == '}') -> { out.append(char); at += 2 }
                char == '{' -> {
                    val end = template.indexOf('}', at)
                    out.append(value(template.substring(at + 1, end)))
                    at = end + 1
                }
                else -> { out.append(char); at += 1 }
            }
        }
        return out.toString()
    }
}
