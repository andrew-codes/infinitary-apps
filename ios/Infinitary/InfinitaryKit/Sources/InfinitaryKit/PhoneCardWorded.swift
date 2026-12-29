import Foundation
import os

/// One card's words in the phone's language, each worked out once (docs/ios.md, "What may run on the main thread"):
/// finding the facts they were saved from searches the card's whole body. Every copy of a card shares one, and so does the
/// same card in the next push (`PhoneFrame`). The body never changes under it, since a card with another body is another
/// value.
final class PhoneCardWorded: Sendable {
    private struct Word { let text: String, said: PhoneJSON, inBody: Bool, words: String }
    private struct Kept {
        var facts: [PhoneWords.CardWord]?
        /// The language and region `words` are in: another one words them again.
        var locale = ""
        var words: [Word] = []
        var worked = 0
        var workedOnMain = 0
        var heldSearches = 0
    }
    private let kept = OSAllocatedUnfairLock(initialState: Kept())

    /// How many times words were worked out rather than read back, and how many of those on the main thread.
    var worked: Int { kept.withLock { $0.worked } }
    var workedOnMain: Int { kept.withLock { $0.workedOnMain } }
    /// How many times the card's whole body was searched for a held Merge (`PhoneCard.mergeHeld`).
    var heldSearches: Int { kept.withLock { $0.heldSearches } }

    func searchingForHeld() { kept.withLock { $0.heldSearches += 1 } }

    /// `text` from the fact the card's `body` carries for it, when one is given, then from the fact `said` sent beside it;
    /// as saved when there is neither or the phone's catalog cannot word it.
    func text(_ text: String, body: String? = nil, said: PhoneJSON = .null, locale: Locale = PhoneFormats.locale) -> String {
        kept.withLock { kept in
            if kept.locale != locale.identifier { kept.locale = locale.identifier; kept.words = [] }
            if let word = kept.words.first(where: { $0.inBody == (body != nil) && $0.text == text && $0.said == said }) { return word.words }
            kept.worked += 1
            if Thread.isMainThread { kept.workedOnMain += 1 }
            var words = text
            if let body {
                let facts = kept.facts ?? PhoneWords.cardWords(in: body)
                kept.facts = facts
                words = PhoneWords.cardText(text, words: facts, locale: locale)
            }
            if said != .null, let data = try? JSONEncoder().encode(said), let fact = try? JSONDecoder().decode(PhoneSaid.self, from: data) {
                words = PhoneWords.word(fact, locale: locale) ?? words
            }
            kept.words.append(Word(text: text, said: said, inBody: body != nil, words: words))
            return words
        }
    }
}
