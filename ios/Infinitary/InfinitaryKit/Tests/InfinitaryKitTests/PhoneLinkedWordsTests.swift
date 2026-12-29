import Foundation
import InfinitaryKit
import Testing

/// INF-7045's plan, part 2 (the captain's pick "Card bodies and the card's thread replies"): the phone links a thread
/// reply's addresses exactly where the computer does. Each reading is a reply and the computer's own split of it
/// (`splitCardBodyUrls`, written by scripts/generate-phone-scene.ts).
struct PhoneLinkedWordsTests {
    private struct Reading: Decodable {
        let text: String
        let sites: [String]?
        let parts: [Piece]
    }
    private struct Opening: Decodable {
        let address: String
        let sites: [String]
        let opens: Bool
    }
    private struct Piece: Decodable {
        let type: String
        let value: String
    }

    private func readings() throws -> [Reading] {
        let url = try #require(Bundle.module.url(forResource: "PhoneLinkedWords.generated", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode([Reading].self, from: Data(contentsOf: url))
    }

    @Test func splitsEachReplyAsTheComputerDoes() throws {
        let readings = try readings()
        #expect(!readings.isEmpty)
        for reading in readings {
            let expected = reading.parts.map { $0.type == "url" ? PhoneLinkedWords.Part.address($0.value) : .text($0.value) }
            #expect(PhoneLinkedWords.parts(reading.text, sites: reading.sites ?? []) == expected, "\(reading.text)")
        }
    }

    /// #660: the phone's opener gives each sampled address and Private sites list the answer of the typed case table the
    /// computer's own check covers (src/shared/linkify.privateSitesCases.ts, written by scripts/generate-phone-scene.ts).
    @Test func opensEachAddressAsTheComputerDoes() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneCardOpens.generated", withExtension: "json", subdirectory: "Fixtures"))
        let openings = try JSONDecoder().decode([Opening].self, from: Data(contentsOf: url))
        #expect(!openings.isEmpty)
        for opening in openings {
            #expect(PhoneLinkedWords.opens(opening.address, sites: opening.sites) == opening.opens, "\(opening.address) \(opening.sites)")
        }
    }
}
