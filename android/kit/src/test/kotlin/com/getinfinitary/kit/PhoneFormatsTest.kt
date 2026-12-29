package com.getinfinitary.kit

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneOffset
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/**
 * The phone writes a date without its year from the locale's own pattern for a skeleton, as the iPhone's templates do,
 * never by cutting the year out of a full pattern, which leaves the year's own word behind in Russian (`г.`) and
 * Portuguese (`de`). The skeletons here are the JDK's CLDR answers, which Android's ICU gives the app the same way.
 */
class PhoneFormatsTest {
    private val saved = Locale.getDefault()

    @After fun restore() { Locale.setDefault(saved); PhoneFormats.skeletons = null }

    // Java 19's template lookup, found by name since the kit compiles for Java 17.
    private val template = DateTimeFormatterBuilder::class.java.getMethod(
        "getLocalizedDateTimePattern", String::class.java, java.time.chrono.Chronology::class.java, Locale::class.java,
    )

    private fun cldr(skeleton: String, locale: Locale): String = template.invoke(null, skeleton, IsoChronology.INSTANCE, locale) as String

    // 5 October 2026, 15:12 UTC. The JDK resolves date skeletons such as `MMMd` but not one joined to a time, so the
    // month and day are the part read here; the time beside them is the locale's own short time either way.
    private val at = 1_791_213_120_000.0

    private fun monthDay(tag: String): String {
        Locale.setDefault(Locale.forLanguageTag(tag))
        PhoneFormats.skeletons = ::cldr
        return PhoneFormats.monthDay(at, ZoneOffset.UTC)
    }

    @Test fun aRussianDateWithoutItsYearKeepsNoWordOfTheYear() {
        assertEquals("5 окт.", monthDay("ru-RU"))
    }

    @Test fun aPortugueseDateWithoutItsYearKeepsNoWordOfTheYear() {
        assertEquals("5 de out.", monthDay("pt-BR"))
    }

    /** ICU answers `j` with a day period in some locales, which `java.time` on Android does not write; AM or PM stands in. */
    @Test fun aDayPeriodReadsAsAmOrPm() {
        assertEquals("h:mm a", PhoneFormats.periodsAsAmPm("h:mm B"))
        assertEquals("a h:mm", PhoneFormats.periodsAsAmPm("BBBB h:mm"))
        assertEquals("h:mm a", PhoneFormats.periodsAsAmPm("h:mm b"))
        assertEquals("h:mm 'Bb'", PhoneFormats.periodsAsAmPm("h:mm 'Bb'"))
    }

    /**
     * INF-17522: in Arabic every age and duration was in Latin digits whatever the region. They are in the digits the
     * phone's own region writes, as on the desktop: Egypt's Arabic ones and the Emirates' Latin ones. The kit's tests
     * word them in English, so only the digits differ.
     */
    @Test fun agesAndDurationsAreInTheRegionsDigits() {
        assertEquals(listOf("٥m", "٢h", "٣d", "١h ٣٥m", "٢d ٣h", "١h ٠٥m", "٤٢s", "٣m ٠٥s", "١h ٠٧m"), agesAndDurations("ar-EG"))
        assertEquals(listOf("5m", "2h", "3d", "1h 35m", "2d 3h", "1h 05m", "42s", "3m 05s", "1h 07m"), agesAndDurations("ar-AE"))
    }

    private fun agesAndDurations(tag: String): List<String> {
        Locale.setDefault(Locale.forLanguageTag(tag))
        EnglishWords.use()
        val minute = 60_000.0
        return listOf(5.0, 120.0, 4320.0).map { PhoneFormats.relativeAge(at, at + it * minute) } +
            listOf(95.0, 3060.0).map { PhoneFormats.durationShort(it * minute) } +
            PhoneFormats.checksDuration(65 * minute) +
            listOf(42_000.0, 185_000.0, 67 * minute).map { PhoneRecord.elapsed(it) }
    }

    /** INF-17522: a parent's closed and open parts, on the recorded parent with one of its three closed. */
    @Test fun aParentsPartsAreInTheRegionsDigits() {
        EnglishWords.use()
        val parent = PhoneTask.read(StandInComputer.recorded("PhoneTaskRecord.generated.json")["cases"].list
            .single { it["name"].text == "a parent whose part started" }["row"]!!)
        fun said(tag: String): String? {
            Locale.setDefault(Locale.forLanguageTag(tag))
            return PhoneRecord.attention(parent, at)?.guidance
        }
        assertEquals("١ closed, ٢ still open.", said("ar-EG"))
        assertEquals("1 closed, 2 still open.", said("ar-AE"))
    }
}
