import Foundation

/// Every date, time, age, duration and number the phone writes for a person (docs/i18n.md, "On the phone"), in the
/// phone's own locale, as the Mac's `src/shared/i18n/format.ts` writes the desktop's. The short unit forms (`5m`, `2h`,
/// `under 1m`) are the catalog's `phoneFormat…` messages, filled with numbers written here.
public enum PhoneFormats {
    /// The phone's own locale: its language and region from iOS Settings.
    public static var locale: Locale { .current }

    /// The phone's language named in itself, as iOS Settings lists it: `English`, `日本語`, `العربية`.
    public static var languageName: String {
        let tag = PhoneWords.language
        let own = Locale(identifier: tag)
        return own.localizedString(forIdentifier: tag).map { $0.capitalized(with: own) } ?? tag
    }

    /// A whole number with no grouping, as the Mac writes one inside an age or a duration, padded with zeros to `digits`.
    static func whole(_ number: Int, digits: Int = 1, locale: Locale) -> String {
        number.formatted(.number.locale(locale).grouping(.never).precision(.integerLength(digits...)))
    }

    /// A short age beside a fact, as the feed writes it: `now`, `5m`, `2h`, `3d` (`feedRelativeAge`, src/shared/relativeAge.ts).
    public static func relativeAge(_ at: Double, now: Double, locale: Locale = locale) -> String {
        let seconds = Int((max(0, now - at) / 1000).rounded(.down))
        if seconds < 60 { return PhoneMessages.phoneFormatNow() }
        let minutes = seconds / 60
        if minutes < 60 { return PhoneMessages.phoneFormatMinutes(minutes: whole(minutes, locale: locale)) }
        let hours = minutes / 60
        return hours < 24 ? PhoneMessages.phoneFormatHours(hours: whole(hours, locale: locale)) : PhoneMessages.phoneFormatDays(days: whole(hours / 24, locale: locale))
    }

    /// Whole minutes as 2d 3h, 1h 35m or 4m (`formatDurationShort`, src/shared/quotaSignals.ts).
    public static func durationShort(_ ms: Double, locale: Locale = locale) -> String {
        let total = max(0, Int((ms / 60_000).rounded(.toNearestOrAwayFromZero)))
        let days = total / (60 * 24), hours = (total % (60 * 24)) / 60, minutes = total % 60
        let d = whole(days, locale: locale), h = whole(hours, locale: locale), m = whole(minutes, locale: locale)
        if days > 0 { return hours > 0 ? PhoneMessages.phoneFormatDaysHours(days: d, hours: h) : PhoneMessages.phoneFormatDays(days: d) }
        if hours > 0 { return minutes > 0 ? PhoneMessages.phoneFormatHoursMinutes(hours: h, minutes: m) : PhoneMessages.phoneFormatHours(hours: h) }
        return PhoneMessages.phoneFormatMinutes(minutes: m)
    }

    /// A checks run's length: `under 1m`, `15m`, `1h 05m`.
    public static func checksDuration(_ ms: Double, locale: Locale = locale) -> String {
        let minutes = Int((max(0, ms) / 60_000).rounded(.down))
        if minutes < 1 { return PhoneMessages.phoneFormatUnderMinute() }
        if minutes < 60 { return PhoneMessages.phoneFormatMinutes(minutes: whole(minutes, locale: locale)) }
        return PhoneMessages.phoneFormatHoursMinutes(hours: whole(minutes / 60, locale: locale), minutes: whole(minutes % 60, digits: 2, locale: locale))
    }

    /// Items joined as one list (`formatList`, src/shared/i18n/format.ts): `a, b and c` in English, as the Mac has
    /// always written them, and the phone language's own form otherwise; `or` joins choices: `a, b or c`.
    public static func list(_ items: [String], or: Bool = false, locale: Locale = locale) -> String {
        guard PhoneWords.language != "en" else {
            guard let last = items.last, items.count > 1 else { return items.joined() }
            return "\(items.dropLast().joined(separator: ", ")) \(or ? "or" : "and") \(last)" // i18n-exempt: English's own list form, as formatList writes it
        }
        return items.formatted(.list(type: or ? .or : .and, width: .standard).locale(locale))
    }

    public static func time(_ date: Date, locale: Locale = locale) -> String {
        date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
    }

    /// The date and the time of day: `Oct 5, 2026 at 3:12 PM`.
    public static func dateTime(_ date: Date, locale: Locale = locale) -> String {
        date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale))
    }

    /// INF-4207 piece 2: the time of day, with the month and day in front when it is not today: `3:12 PM`, `Oct 5, 3:12 PM`.
    public static func since(_ date: Date, now: Date = Date(), locale: Locale = locale) -> String {
        Calendar.current.isDate(date, inSameDayAs: now)
            ? time(date, locale: locale)
            : monthDayTime(date, locale: locale)
    }

    /// The month, the day and the time of day: `Oct 5, 3:12 PM`.
    public static func monthDayTime(_ date: Date, locale: Locale = locale) -> String {
        dayAndTime(date, Date.FormatStyle(locale: locale).hour().minute())
    }

    /// The month and day beside `time`, joined as the desktop joins them. Apple's own form of the two joins them with a
    /// word in English, French and Polish (`Oct 5 at 3:12 PM`), where the desktop's Intl writes a comma, and puts a
    /// narrow no-break space before AM and PM, where Intl writes a plain one.
    private static func dayAndTime(_ date: Date, _ time: Date.FormatStyle) -> String {
        let day = date.formatted(Date.FormatStyle(locale: time.locale, timeZone: time.timeZone).month(.abbreviated).day())
        let clock = date.formatted(time), whole = date.formatted(time.month(.abbreviated).day())
        let joinedByWord = whole.hasPrefix(day) && whole.hasSuffix(clock)
            && whole.dropFirst(day.count).dropLast(clock.count).contains(where: \.isLetter)
        return (joinedByWord ? "\(day), \(clock)" : whole).replacing("\u{202F}", with: " ")
    }

    public static func monthDay(_ date: Date, locale: Locale = locale) -> String {
        date.formatted(Date.FormatStyle(locale: locale).month(.abbreviated).day())
    }

    /// The time of day with its zone, and the date in front when it is not today, as the Mac's clock writes it.
    public static func clock(_ at: Double, now: Double, zone: TimeZone, locale: Locale = locale) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let date = Date(timeIntervalSince1970: at / 1000)
        let time = Date.FormatStyle(locale: locale, timeZone: zone).hour().minute().timeZone()
        return calendar.isDate(date, inSameDayAs: Date(timeIntervalSince1970: now / 1000)) ? date.formatted(time) : dayAndTime(date, time)
    }
}
