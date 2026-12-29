import Testing
@testable import InfinitaryKit

/// INF-16705's approved plan, part 1, from the captain: "I want to be able to very easily tell this is someone else's PR,
/// not mine", and on its card, that Review carefully on a pull request the author already reviewed carefully "should
/// display a confirmation". The Android kit's `PhoneTheirsTest` states the same facts.
struct PhoneTheirsTests {
    private func json(_ value: Any) -> PhoneJSON { try! PhoneJSON.read(value) }

    private func card(_ theirs: [String: Any]?) -> PhoneJSON {
        var card: [String: Any] = ["id": "merge-footer-fix", "title": "Merge the footer fix"]
        if let theirs { card["theirs"] = theirs }
        return json(card)
    }

    private let reviewCarefully = ["id": "review-carefully", "label": "Review carefully", "care": "reviewed"]

    @Test func namesWhosePullOrMergeRequestAndWhereTheyOpenedIt() {
        let pull = PhoneTheirs.of(card(["handle": "octo-crew", "host": "github.com", "request": "pull"]))
        #expect(pull?.label == "@octo-crew's pull request")
        #expect(pull?.rest == "@octo-crew opened it on github.com; none of your sign-ins there did.")
        let merge = PhoneTheirs.of(card(["handle": "octo-crew", "host": "gitlab.com", "request": "merge"]))
        #expect(merge?.label == "@octo-crew's merge request")
    }

    @Test func drawsNothingOnTheCaptainsOwnCard() {
        #expect(PhoneTheirs.of(card(nil)) == nil)
        #expect(PhoneTheirs.carefulQuestion(card(nil), action: json(reviewCarefully)) == nil)
    }

    @Test func asksFirstOnlyWhenTheAuthorsRecordCoversTheVersion() {
        let covered = card(["handle": "octo-crew", "host": "github.com", "request": "pull", "careful": true])
        #expect(PhoneTheirs.carefulQuestion(covered, action: json(reviewCarefully)) ==
            "@octo-crew's own Infinitary record says this version already passed a careful review. Review it carefully again anyway?")
        let merge = json(["id": "merge", "label": "Merge"])
        #expect(PhoneTheirs.carefulQuestion(covered, action: merge) == nil)
        let uncovered = card(["handle": "octo-crew", "host": "github.com", "request": "pull"])
        #expect(PhoneTheirs.carefulQuestion(uncovered, action: json(reviewCarefully)) == nil)
    }

    /// Part 2 of the same plan: "Desktop, iPhone, iPad and Android draw it alike". The app keeps a drawn body, with the
    /// answers picked in it, while its face stays the same: the author's own story joining or changing under one offer
    /// is another face, and the fact strip's changes are not.
    @Test func drawsTheBodyAgainWhenTheAuthorsStoryJoinsOrChanges() throws {
        func face(_ body: String, story: String?) throws -> String {
            var theirs: [String: Any] = ["handle": "octo-crew", "host": "github.com", "request": "pull"]
            if let story { theirs["story"] = story }
            return try PhoneCard(json([
                "id": "merge-footer-fix", "author": "crewmate", "title": "Merge the footer fix", "body": body,
                "actions": [[String: Any]](), "offerId": "offer-1", "theirs": theirs,
            ] as [String: Any])).faceID
        }
        let plain = try face("<p>The crew's story.</p>", story: nil)
        #expect(try face("<p>The crew's story.</p><div>checks passed</div>", story: nil) == plain)
        let told = try face("<p>The crew's story.</p><details></details>", story: "0f3c")
        #expect(told != plain)
        #expect(try face("<p>The crew's story.</p><details></details>", story: "9b1e") != told)
    }
}
