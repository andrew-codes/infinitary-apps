package com.getinfinitary.kit

/**
 * A card thread's reply split at the addresses it writes as words, as the computer splits it (`splitCardBodyUrls` in
 * src/shared/linkify.ts) and the iPhone kit's `PhoneLinkedWords` does. The pattern, punctuation and hosts are the
 * computer's own, generated into [PhoneAddressRule]; the trimming and opener logic are twins of
 * `trimTrailingUrlPunctuation`, `isSafeCardHref`, `listsPrivateSite` and `isWrittenOutHost`, held to the computer's
 * split of the same replies and its opener's answer on the same addresses by `PhoneLinkedWordsTest`. `sites` is the
 * captain's Private sites list as the phone heard it from the computer.
 */
object PhoneLinkedWords {
    sealed interface Part {
        data class Text(val value: String) : Part
        data class Address(val value: String) : Part
    }

    /** The reply's words in order, each address the opener takes a part of its own; positions count UTF-16 units. */
    fun parts(text: String, sites: List<String> = emptyList()): List<Part> {
        val parts = mutableListOf<Part>()
        var cursor = 0
        val matcher = pattern.matcher(text)
        while (matcher.find()) {
            val start = matcher.start()
            val raw = matcher.group()
            val address = trimmed(raw)
            if (address.isEmpty() || !opens(address, sites)) continue
            if (start > cursor) parts += Part.Text(text.substring(cursor, start))
            parts += Part.Address(address)
            cursor = start + address.length
        }
        if (cursor < text.length) parts += Part.Text(text.substring(cursor))
        return parts
    }

    // JavaScript's `\s` is Unicode whitespace and Java's is ASCII. Android refuses Java's UNICODE_CHARACTER_CLASS flag,
    // so the rule's `\s`, which stands only inside a bracketed class, becomes JavaScript's own whitespace spelled out.
    private val pattern = java.util.regex.Pattern.compile(
        PhoneAddressRule.pattern.replace("\\s", JS_SPACE), java.util.regex.Pattern.CASE_INSENSITIVE,
    )

    private const val JS_SPACE = "\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"

    /** The address without the sentence's punctuation after it, and without a closing bracket it never opened. */
    internal fun trimmed(raw: String): String {
        var address = raw
        while (address.isNotEmpty()) {
            val last = address.last()
            val opener = PhoneAddressRule.closers[last]
            if (!(PhoneAddressRule.trailing.contains(last) || (opener != null && unmatched(address, opener, last)))) break
            address = address.dropLast(1)
        }
        return address
    }

    private fun unmatched(value: String, open: Char, close: Char): Boolean {
        var depth = 0
        for (character in value) if (character == open) depth++ else if (character == close) depth--
        return depth < 0
    }

    /**
     * The safe opener's rule and the thread's length cap: any https address, and http only to this device's own loopback
     * names or to a name the Private sites list covers, never a written-out address that way. The length counts UTF-16
     * units, as the computer's string length does.
     */
    fun opens(address: String, sites: List<String> = emptyList()): Boolean {
        if (address.length > PhoneAddressRule.openMax) return false
        val schemeEnd = address.indexOf("://").takeIf { it > 0 } ?: return false
        val scheme = address.substring(0, schemeEnd).lowercase()
        // A web address's authority ends where its path starts, and the computer's URL parser starts a path at a backslash
        // too, so `http://evil.example\@localhost` reaches evil.example, never localhost.
        val authority = address.substring(schemeEnd + 3).takeWhile { it != '/' && it != '\\' && it != '?' && it != '#' }.substringAfterLast('@')
        // A bracket that never closes is no address at all, which the computer refuses to open.
        if (authority.startsWith("[") && !authority.contains(']')) return false
        val host = (if (authority.startsWith("[")) authority.substringBefore(']') + "]" else authority.substringBefore(':')).lowercase()
        if (host.isEmpty() || host == "[]") return false
        // The computer's URL parser reads a host ending in a number as an IPv4 address and refuses one that is not.
        if (!host.startsWith("[") && endsInNumber(host) && !isIPv4(host)) return false
        if (scheme == "https") return true
        if (scheme != "http") return false
        if (host in PhoneAddressRule.loopbackHosts || host.endsWith(PhoneAddressRule.localhostSuffix)) return true
        return !writtenOut(host) && listed(sites, host)
    }

    /** Whether a private sites entry covers a host: its name, or a name under a suffix entry (`.corp.example`). */
    internal fun listed(sites: List<String>, hostname: String): Boolean {
        val host = hostname.lowercase().removeSuffix(".")
        if (host.isEmpty()) return false
        return sites.any { if (it.startsWith(".")) host.endsWith(it) else host == it }
    }

    /** Whether a host is a written-out address: an IPv6 address, or one whose last part is a number. */
    internal fun writtenOut(hostname: String): Boolean {
        val host = hostname.lowercase().removeSuffix(".")
        if (host.contains(':') || host.startsWith("[")) return true
        return endsInNumber(host)
    }

    private fun endsInNumber(hostname: String): Boolean = number(hostname.removeSuffix(".").substringAfterLast('.'))

    private fun number(part: String): Boolean =
        (part.isNotEmpty() && part.all { it in '0'..'9' }) || (part.startsWith("0x") && part.drop(2).all { it in '0'..'9' || it in 'a'..'f' })

    /** Every part a number, as the computer's parser reads an IPv4 address's parts. */
    private fun isIPv4(hostname: String): Boolean {
        val parts = hostname.removeSuffix(".").split('.')
        return parts.size in 1..4 && parts.all(::number)
    }
}
