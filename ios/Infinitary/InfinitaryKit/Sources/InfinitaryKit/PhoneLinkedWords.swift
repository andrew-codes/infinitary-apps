import Foundation

/// INF-7045's plan, part 2: a card thread's reply split at the addresses it writes as words, as the computer splits it
/// (`splitCardBodyUrls` in src/shared/linkify.ts). The pattern, punctuation and hosts are the computer's own, generated
/// into `PhoneAddressRule`; the trimming and opener logic here are twins of `trimTrailingUrlPunctuation`,
/// `isSafeCardHref`, `listsPrivateSite` and `isWrittenOutHost`, and `openMax` is the computer's thread cap, held to the
/// computer's split of the same replies and its opener's answer on the same addresses by `PhoneLinkedWordsTests`.
/// `sites` is the captain's Private sites list as the phone heard it from the computer.
public enum PhoneLinkedWords {
    public enum Part: Equatable, Sendable {
        case text(String)
        case address(String)
    }

    private static let expression = try! NSRegularExpression(pattern: PhoneAddressRule.pattern, options: [.caseInsensitive])

    /// The reply's words in order, each address the opener takes a part of its own. Positions are counted in UTF-16, as
    /// the pattern's matches and the computer's are.
    public static func parts(_ text: String, sites: [String] = []) -> [Part] {
        let whole = text as NSString
        var parts: [Part] = []
        var cursor = 0
        for match in expression.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            let address = trimmed(whole.substring(with: match.range))
            guard !address.isEmpty, opens(address, sites: sites) else { continue }
            if match.range.location > cursor {
                parts.append(.text(whole.substring(with: NSRange(location: cursor, length: match.range.location - cursor))))
            }
            parts.append(.address(address))
            cursor = match.range.location + (address as NSString).length
        }
        if cursor < whole.length { parts.append(.text(whole.substring(from: cursor))) }
        return parts
    }

    /// The address without the sentence's punctuation after it, and without a closing bracket it never opened.
    static func trimmed(_ raw: String) -> String {
        var address = raw
        while let last = address.last {
            let opener = PhoneAddressRule.closers[last]
            guard PhoneAddressRule.trailing.contains(last) || opener.map({ unmatched(address, open: $0, close: last) }) == true
            else { break }
            address.removeLast()
        }
        return address
    }

    private static func unmatched(_ value: String, open: Character, close: Character) -> Bool {
        var depth = 0
        for character in value {
            if character == open { depth += 1 } else if character == close { depth -= 1 }
        }
        return depth < 0
    }

    /// The safe opener's rule, and the thread's length cap: any https address the opener can carry, and http only
    /// to this device's own loopback names or to a name the Private sites list covers, never a written-out address
    /// that way. The length is UTF-16, as the computer's string length is.
    public static func opens(_ address: String, sites: [String] = []) -> Bool {
        guard (address as NSString).length <= PhoneAddressRule.openMax else { return false }
        guard let url = URL(string: address), let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(),
              !host.isEmpty else { return false }
        // The computer's URL parser reads a host ending in a number as an IPv4 address and refuses one that is not.
        if endsInNumber(host), !isIPv4(host) { return false }
        if scheme == "https" { return true }
        guard scheme == "http" else { return false }
        if PhoneAddressRule.loopbackHosts.contains(host) || host.hasSuffix(PhoneAddressRule.localhostSuffix) { return true }
        return !writtenOut(host) && listed(sites, host)
    }

    /// Whether a private sites entry covers a host: its name, or a name under a suffix entry (`.corp.example`).
    static func listed(_ sites: [String], _ hostname: String) -> Bool {
        let host = withoutTrailingDot(hostname.lowercased())
        guard !host.isEmpty else { return false }
        return sites.contains { $0.hasPrefix(".") ? host.hasSuffix($0) : host == $0 }
    }

    /// Whether a host is a written-out address: an IPv6 address, or one whose last part is a number.
    static func writtenOut(_ hostname: String) -> Bool {
        let host = withoutTrailingDot(hostname.lowercased())
        if host.contains(":") || host.hasPrefix("[") { return true }
        return endsInNumber(host)
    }

    private static func withoutTrailingDot(_ host: String) -> String {
        host.hasSuffix(".") ? String(host.dropLast()) : host
    }

    private static func endsInNumber(_ hostname: String) -> Bool {
        let host = withoutTrailingDot(hostname)
        let last = host.split(separator: ".", omittingEmptySubsequences: false).last.map(String.init) ?? host
        return isDecimal(last) || isHex(last)
    }

    private static func isDecimal(_ part: String) -> Bool {
        !part.isEmpty && part.allSatisfy { $0.isASCII && $0.isNumber }
    }

    private static func isHex(_ part: String) -> Bool {
        part.hasPrefix("0x") && part.dropFirst(2).allSatisfy { $0.isHexDigit && $0.isASCII }
    }

    /// Every part a number, as the computer's parser reads an IPv4 address's parts.
    private static func isIPv4(_ hostname: String) -> Bool {
        let parts = withoutTrailingDot(hostname).split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        return (1...4).contains(parts.count) && parts.allSatisfy { isDecimal($0) || isHex($0) }
    }
}
