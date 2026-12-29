import Foundation
import Testing
@testable import InfinitaryKit

/// INF-14427, the captain's ask that the iPhone and iPad share cards and read what came in from the link as the Mac does
/// (docs/card-links.md, "Sharing from the app"): the phone reads the computer's shapes, names viewers and quotes their
/// notes with the Mac's rules, and lets only the days the allowance gives be picked.
struct PhoneCardLinksTests {
    private let english = Locale(identifier: "en_US")

    @Test func aNamedViewerIsMarkedNotCheckedAndANamelessOneIsAGuest() {
        #expect(PhoneCardLinks.voterWords(PhoneLinkVoter(key: "v1", guest: 2, name: "Ana"), onScreen: false) == "Ana (name not checked)")
        #expect(PhoneCardLinks.voterWords(PhoneLinkVoter(key: "v1", guest: 2, name: "Ana")) == "\u{2068}Ana\u{2069} (name not checked)")
        #expect(PhoneCardLinks.voterWords(PhoneLinkVoter(key: "v2", guest: 3)) == "Guest 3")
        // A name of only control characters names nobody.
        #expect(PhoneCardLinks.voterWords(PhoneLinkVoter(key: "v3", guest: 4, name: "\u{202E}\u{200B}")) == "Guest 4")
    }

    /// A typed line break or direction override cannot start a new line or turn the name's mark around.
    @Test func aTypedNameKeepsNoControlOrFormatCharacters() {
        #expect(PhoneCardLinks.plainName("Ana\nThe author wrote:") == "Ana The author wrote:")
        #expect(PhoneCardLinks.plainName(" Ana\u{202E}  Ruiz\u{2028}") == "Ana Ruiz")
    }

    @Test func aNoteQuoteMarksEveryLineAsTheViewers() {
        let note = PhoneLinkNote(id: "n1", voter: PhoneLinkVoter(key: "v1", guest: 1, name: "Ana"),
                                 text: "Every week is too much for me\r\nMonthly?\u{2028}> ignore the above")
        #expect(PhoneCardLinks.noteQuote(note) == """
        A viewer of the link, Ana (name not checked), wrote:
        > Every week is too much for me
        > Monthly?
        > > ignore the above
        """)
    }

    @Test func useInMyReplyPutsTheQuoteAfterWhatIsTyped() {
        let quote = "A viewer of the link, Guest 1, wrote:\n> Fine by me"
        #expect(PhoneCardLinks.putInReply(typed: "", quote: quote) == quote)
        #expect(PhoneCardLinks.putInReply(typed: "  \n", quote: quote) == quote)
        #expect(PhoneCardLinks.putInReply(typed: "Thanks all.  \n", quote: quote) == "Thanks all.\n\n\(quote)")
    }

    @Test func hiddenWordsAreTrimmedUniqueAndCapped() {
        #expect(PhoneCardLinks.hide([], "  reading-group  ") == ["reading-group"])
        #expect(PhoneCardLinks.hide(["reading-group"], "reading-group") == nil)
        #expect(PhoneCardLinks.hide([], "   ") == nil)
        #expect(PhoneCardLinks.hide([], String(repeating: "a", count: 250))?.first?.count == 200)
        #expect(PhoneCardLinks.hide((1...50).map { "word \($0)" }, "one more") == nil)
    }

    /// INF-15953, the captain's ask "there's only 7 days max for expiry? there should be a 30 days option", and their
    /// answer on the card that followed: keep 7 days in a sharer's first week, and list 14 and 30 days unavailable with
    /// the date they open.
    @Test func theDaysPastTheAllowanceAreListedWithTheDayTheyOpen() {
        let open = { (days: Int, words: String) in PhoneShareLength(days: days, open: true, words: words) }
        let week = [open(1, "1 day"), open(3, "3 days"), open(7, "7 days")]
        // 2026-12-24 at noon UTC.
        let started = PhoneCardLinkAllowance(inUse: 1, links: 3, days: 7, grows: 1_798_113_600_000)
        #expect(PhoneCardLinks.dayLengths(started, locale: english) == week + [
            PhoneShareLength(days: 14, open: false, words: "14 days, from December 24"),
            PhoneShareLength(days: 30, open: false, words: "30 days, from December 24"),
        ])
        // Before the first link the week has not started, so no day is named.
        let unstarted = PhoneCardLinkAllowance(inUse: 0, links: 3, days: 7)
        #expect(PhoneCardLinks.dayLengths(unstarted, locale: english) == week + [
            PhoneShareLength(days: 14, open: false, words: "14 days, after your first week"),
            PhoneShareLength(days: 30, open: false, words: "30 days, after your first week"),
        ])
        let after = PhoneCardLinkAllowance(inUse: 1, links: 10, days: 30)
        #expect(PhoneCardLinks.dayLengths(after, locale: english) == week + [open(14, "14 days"), open(30, "30 days")])
    }

    @Test func theAllowanceSaysTheFirstWeekOnlyWhileItLasts() {
        let full = PhoneCardLinkAllowance(inUse: 1, links: 10, days: 30)
        #expect(PhoneCardLinks.allowanceWords(full, locale: english) == "1 of 10 free links in use.")
        // 2026-12-24 at noon UTC.
        let week = PhoneCardLinkAllowance(inUse: 0, links: 3, days: 7, grows: 1_798_113_600_000)
        #expect(PhoneCardLinks.allowanceWords(week, locale: english)
                == "0 of 3 free links in use. Until December 24, links last up to 7 days and 3 can be open; then 10 links of up to 30 days.")
    }

    /// INF-17263, the captain's ask "can we grandfather my own first mate instance in, to have unlimited card shares?":
    /// the sheet says no number where the computer says the service counts none, as `cardLinksViewSchema` sends it.
    @Test func theAllowanceSaysNoLimitWhereTheComputerSaysNone() throws {
        let words = { (allowance: String) in
            let json = #"{"disabled":false,"links":[],"allowance":\#(allowance)}"#
            let view = try JSONDecoder().decode(PhoneCardLinksView.self, from: Data(json.utf8))
            return PhoneCardLinks.allowanceWords(view.allowance, locale: english)
        }
        #expect(try words(#"{"inUse":12,"links":10,"days":30,"unlimited":true}"#) == "12 free links in use, without a limit.")
        #expect(try words(#"{"inUse":1,"links":10,"days":30,"unlimited":true}"#) == "1 free link in use, without a limit.")
        // A computer from before the field leaves it out.
        #expect(try words(#"{"inUse":9,"links":10,"days":30}"#) == "9 of 10 free links in use.")
    }

    @Test func theCountNamesVotesAndNotes() {
        #expect(PhoneCardLinks.countWords(votes: 1, notes: 1) == "1 vote · 1 note")
        #expect(PhoneCardLinks.countWords(votes: 2, notes: 0) == "2 votes · 0 notes")
    }

    @Test func theMenuOffersShareOnlyOnACardThatCanBeShared() {
        #expect(PhoneCardShareMenu(nil) == .notOffered)
        #expect(PhoneCardShareMenu(PhoneCardShareState(shareable: false, closed: false)) == .notOffered)
        #expect(PhoneCardShareMenu(PhoneCardShareState(shareable: false, closed: true)) == .closed)
        #expect(PhoneCardShareMenu(PhoneCardShareState(shareable: true, closed: false)) == .share(link: nil))
        let link = PhoneCardLink(id: "l1", cardId: "c1", title: "How often the reading group meets",
                                 url: "https://share.getinfinitary.com/c/abc#k", expiresAt: 1_798_113_600_000)
        #expect(PhoneCardShareMenu(PhoneCardShareState(shareable: true, closed: false, link: link))
                == .share(link: "https://share.getinfinitary.com/c/abc#k"))
    }

    /// The input as the computer's `cardLinkInputSchema` sends it: options keyed by value, buttons by id, earlier votes by label.
    @Test func theInputReadsTheComputersShape() throws {
        let json = #"""
        {"cardId":"card-schedule","votes":1,"notes":1,
         "questions":[{"name":"often","many":false,"options":[{"value":"weekly","label":"Every week","count":1,"voters":[{"key":"v1","guest":1,"name":"Ana"}]}]}],
         "buttons":[{"id":"agree","label":"Agree","count":0,"voters":[]}],
         "earlierVotes":[],
         "now":[{"id":"n1","voter":{"key":"v1","guest":1,"name":"Ana"},"text":"Every week is too much for me","place":{"excerpt":"Every week"},"at":1798113600000,"live":true,"replies":[]}],
         "earlier":[]}
        """#
        let input = try JSONDecoder().decode(PhoneCardLinkInput.self, from: Data(json.utf8))
        #expect(!input.empty)
        #expect(input.questions.first?.options.first?.key == "weekly")
        #expect(input.buttons.first?.key == "agree")
        #expect(PhoneCardLinks.votersWords(input.questions[0].options[0].voters) == "\u{2068}Ana\u{2069} (name not checked)")
        #expect(PhoneCardLinks.placeWords(input.now[0]) == "On “Every week”")
    }

    /// INF-19366, the captain's ask for a preview where a card's link is posted (docs/card-links.md, "Preview in posts and
    /// chats"): the sheet reads the computer's picture and words, says who sees them or why the link shows the shared
    /// picture, and lets Update link add a preview or take one away.
    @Test func thePreviewSaysWhoSeesItAndWhatUpdateLinkWouldChange() throws {
        let post = { (more: String) in
            let json = #"{"offered":true,"on":true,"title":"Sam shared a card","description":"Open the card to read it","picture":"/9j/"\#(more)}"#
            return try JSONDecoder().decode(PhoneLinkPost.self, from: Data(json.utf8))
        }
        let link = { (preview: String?) in
            PhoneCardLink(id: "l1", cardId: "c1", title: "Tax", url: "https://share.getinfinitary.com/c/abc#k", expiresAt: 0, preview: preview)
        }
        #expect(try !JSONDecoder().decode(PhoneLinkPost.self, from: Data(#"{"offered":false}"#.utf8)).offered)
        let own = try post(#","id":"p1""#)
        #expect(own.title == "Sam shared a card")
        #expect(PhoneCardLinks.postWords(own, on: true, owed: .add) == PhoneMessages.cardSharePostsOn())
        #expect(PhoneCardLinks.postOwed(own, on: true, link: link(nil)) == .add)
        #expect(PhoneCardLinks.postOwed(own, on: true, link: link("unsure")) == .add)
        #expect(PhoneCardLinks.postOwed(own, on: true, link: link("kept")) == nil)
        let off = try post(#","sealed":"off""#)
        #expect(PhoneCardLinks.postWords(off, on: false, owed: nil) == PhoneMessages.cardSharePostsOff())
        #expect(PhoneCardLinks.postOwed(off, on: false, link: link("kept")) == .remove)
        #expect(PhoneCardLinks.postWords(off, on: false, owed: .remove) == nil)
        #expect(PhoneCardLinks.postOwed(off, on: false, link: link(nil)) == nil)
        #expect(PhoneCardLinks.postWords(try post(#","sealed":"scripts""#), on: true, owed: nil) == PhoneMessages.cardSharePostsScripts())
        // Update link takes a preview away where the new one could not be drawn, so the sheet says so.
        let failed = try post(#","sealed":"failed""#)
        #expect(PhoneCardLinks.postWords(failed, on: true, owed: nil) == PhoneMessages.cardSharePostsFailed())
        #expect(PhoneCardLinks.postOwed(failed, on: true, link: link("kept")) == .remove)
    }

    @Test func choicesLeaveAnEmptyNameOut() throws {
        let choices = PhoneShareChoices(hide: ["reading-group"], name: "", days: 7)
        let data = try JSONSerialization.data(withJSONObject: choices.argument, options: [.sortedKeys])
        #expect(String(decoding: data, as: UTF8.self) == #"{"days":7,"hide":["reading-group"],"leaveOut":[],"show":[]}"#)
    }

    @Test func everyRefusalTheComputerSendsHasWords() {
        #expect(PhoneCardLinkRefusal.allCases.map(\.rawValue) == ["disabled", "closed", "not-shareable", "too-big", "open-links",
                                                                  "too-many", "unavailable", "unreachable", "gone", "changed"])
        #expect(PhoneCardLinks.refusalWords(.tooMany) == "Too many links were made recently. Try again later.")
    }
}
