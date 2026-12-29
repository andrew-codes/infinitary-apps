import Foundation
import Testing
@testable import InfinitaryKit

/// INF-16351, the captain: "allow the cards to be more full screen and those persistent elements become more floating
/// and can disappear when not needed". The approved plan's rule: 40 points of unbroken downward travel hides the top bar,
/// the bottom row and the card's foot; 24 points up, the top or the end shows them; nothing hides for an overflow under
/// 120 points or while an assistive setting, Undo, the reason pill, the swipe menu or a live call holds the chrome; and at the end
/// zone the foot rides in so its top edge meets the last line.
struct PhoneChromeTests {
    /// The plan's iPhone numbers: the top bar's room is 54 points, and the end zone is the foot, the row and the bottom
    /// safe area less the gap (171 points). Hiding grows the card's frame by the bar at its top and by the row and the
    /// foot at its foot, while the words gain the end zone under them, so hidden travel is the rest travel less the
    /// bar; and Home scrolls the words by the bar's room as it leaves or comes back, so they keep their place.
    private static let zone: Double = 171
    private static let bar: Double = 54
    private static let steps: [Double] = [3, 12, 24, 40, 64].flatMap { [$0, -$0] }

    /// Every trace of `length` steps drawn from `steps`.
    private static func traces(_ length: Int) -> [[Double]] {
        (0..<length).reduce([[]]) { found, _ in found.flatMap { trace in steps.map { trace + [$0] } } }
    }

    private static func travel(_ overflow: Double, hidden: Bool) -> Double { overflow - (hidden ? bar : 0) }

    /// The scroller as Home reads it, with the bar's room as the lift.
    private static func reading(offset: Double, overflow: Double, hidden: Bool) -> PhoneChrome.Reading {
        PhoneChrome.Reading(offset: offset, travel: travel(overflow, hidden: hidden), overflow: overflow, zone: zone, lift: bar)
    }

    /// Formal verification, bounded check: every trace of 1 to 5 steps of 3 to 64 points up or down, from the top, the
    /// middle and near the end of bodies overflowing by 60, 119, 120, 300 and 2,600 points (four screens), run through
    /// the rule the app calls, with Home's move of the words as the bar leaves and returns. After each step: never
    /// hidden within 8 points of the top, within 1 of the end, or for an overflow under 120; hidden only once the
    /// unbroken downward travel reached 40; shown once the unbroken upward travel reaches 24; the words keep their place
    /// on screen across every hide and show, and the reading after that move changes nothing; and while hidden inside
    /// the end zone the foot's top edge meets the last line.
    @Test func hidesOnlyWhileReadingAndComesBack() {
        var cases = 0
        for overflow in [60.0, 119, 120, 300, 2_600] {
            for start in [0.0, overflow / 2, max(0, overflow - 30)] {
                for length in 1...5 {
                    for trace in Self.traces(length) {
                        cases += 1
                        var chrome = PhoneChrome()
                        var offset = start
                        chrome.scrolled(Self.reading(offset: offset, overflow: overflow, hidden: false))
                        var down = 0.0, up = 0.0
                        for step in trace {
                            let wasHidden = chrome.hidden
                            let next = min(max(offset + step, 0), Self.travel(overflow, hidden: wasHidden))
                            let moved = next - offset
                            if moved > 0 { down += moved; up = 0 } else if moved < 0 { up -= moved; down = 0 }
                            offset = next
                            chrome.scrolled(Self.reading(offset: offset, overflow: overflow, hidden: wasHidden))
                            let name = "overflow \(overflow) from \(start) trace \(trace) at \(offset)"
                            if overflow < 120 { #expect(!chrome.hidden, "\(name): a short body hid") }
                            if chrome.hidden && !wasHidden { #expect(down >= 40, "\(name): hid after \(down) down") }
                            if wasHidden && up >= 24 { #expect(!chrome.hidden, "\(name): stayed hidden after \(up) up") }
                            if chrome.hidden != wasHidden {
                                // Home's move: the bar's room leaves or returns, and the words scroll by as much.
                                let screen = (wasHidden ? 0 : Self.bar) - offset
                                offset = min(max(offset + (chrome.hidden ? -Self.bar : Self.bar), 0), Self.travel(overflow, hidden: chrome.hidden))
                                #expect(abs((chrome.hidden ? 0 : Self.bar) - offset - screen) < 0.001, "\(name): the words moved")
                                let settled = chrome.hidden
                                chrome.rebase()
                                chrome.scrolled(Self.reading(offset: offset, overflow: overflow, hidden: settled))
                                #expect(chrome.hidden == settled, "\(name): the move flipped the chrome back")
                                down = 0; up = 0
                            }
                            let distance = Self.travel(overflow, hidden: chrome.hidden) - offset
                            if offset <= 8 { #expect(!chrome.hidden, "\(name): hidden at the top") }
                            if distance <= 1 { #expect(!chrome.hidden, "\(name): hidden at the end") }
                            if chrome.hidden {
                                // The scroller keeps the zone under its words while hidden, so the last line stands
                                // `distance` below the zone's top, and the foot rides up `ride` of the zone.
                                let lastLine = -Self.zone + min(distance, Self.zone)
                                let footTop = -chrome.ride * Self.zone
                                #expect(abs(lastLine - footTop) < 0.001, "\(name): foot at \(footTop), last line at \(lastLine)")
                            }
                        }
                    }
                }
            }
        }
        #expect(cases == 5 * 3 * (10 + 100 + 1_000 + 10_000 + 100_000))
    }

    /// Formal verification, bounded check: while any pin holds (an assistive setting, Undo, the reason pill, the swipe
    /// menu, a live call), every trace of 1 to 4 steps from the top and the middle of a four-screen body leaves the
    /// chrome shown.
    @Test func aPinHoldsTheChromeShown() {
        for pin in [PhoneChrome.Pin.assistive, .undo, .reason, .menu, .call] {
            for start in [0.0, 1_300] {
                for length in 1...4 {
                    for trace in Self.traces(length) {
                        var chrome = PhoneChrome()
                        chrome.pin(pin, true)
                        var offset = start
                        for step in trace {
                            offset = min(max(offset + step, 0), 2_600)
                            chrome.scrolled(Self.reading(offset: offset, overflow: 2_600, hidden: false))
                            #expect(!chrome.hidden, "\(pin) from \(start) trace \(trace)")
                        }
                    }
                }
            }
        }
    }

    /// Formal verification, bounded check: Panels' column has no end zone, so there the least overflow alone keeps a short
    /// page's bar. Every trace of 1 to 5 steps from the top and the middle of pages overflowing by 60 and 119 points
    /// leaves the bar shown, while the same traces over 120 points hide it at least once.
    @Test func withoutAnEndZoneAShortPageKeepsItsBar() {
        for overflow in [60.0, 119, 120] {
            var hidOnce = false
            for start in [0.0, overflow / 2] {
                for length in 1...5 {
                    for trace in Self.traces(length) {
                        var chrome = PhoneChrome()
                        var offset = start
                        chrome.scrolled(PhoneChrome.Reading(offset: offset, travel: overflow, overflow: overflow, zone: 0))
                        for step in trace {
                            offset = min(max(offset + step, 0), overflow)
                            chrome.scrolled(PhoneChrome.Reading(offset: offset, travel: overflow, overflow: overflow, zone: 0))
                            if overflow < 120 { #expect(!chrome.hidden, "overflow \(overflow) from \(start) trace \(trace)") }
                            hidOnce = hidOnce || chrome.hidden
                        }
                    }
                }
            }
            if overflow >= 120 { #expect(hidOnce, "A 120-point page never hid") }
        }
    }

    /// The plan's 40 points are the reader's: a page pulled 34 points past its top bounces back without counting, so the
    /// next 11 points of reading keep the bar, as an iPhone 16 simulator's Panels page read it.
    @Test func aBouncePastTheTopIsNotReading() {
        var chrome = PhoneChrome()
        func read(_ offset: Double) { chrome.scrolled(PhoneChrome.Reading(offset: offset, travel: 1_266, overflow: 1_266, zone: 0)) }
        for offset in [0.0, -34, -20, 0, 11] { read(offset) }
        #expect(!chrome.hidden, "11 points of reading hid the bar")
        read(39)
        #expect(!chrome.hidden)
        read(40)
        #expect(chrome.hidden, "40 points of reading hide it")
    }

    /// A pin that comes while hidden shows the chrome at once, and once it goes, reading hides it again.
    @Test func aPinShowsHiddenChromeAndLetsItGo() {
        var chrome = PhoneChrome()
        chrome.scrolled(Self.reading(offset: 0, overflow: 2_600, hidden: false))
        chrome.scrolled(Self.reading(offset: 100, overflow: 2_600, hidden: false))
        #expect(chrome.hidden)
        chrome.pin(.undo, true)
        #expect(!chrome.hidden)
        chrome.pin(.undo, false)
        chrome.scrolled(Self.reading(offset: 141, overflow: 2_600, hidden: false))
        #expect(chrome.hidden)
    }

    /// Near the top, hiding waits until scrolling the words by the bar's room still leaves them past the top's slack, so
    /// the bar never leaves only for the top to bring it straight back.
    @Test func nearTheTopHidingWaitsForTheBarsRoom() {
        var chrome = PhoneChrome()
        chrome.scrolled(Self.reading(offset: 0, overflow: 2_600, hidden: false))
        chrome.scrolled(Self.reading(offset: 62, overflow: 2_600, hidden: false))
        #expect(!chrome.hidden)
        chrome.scrolled(Self.reading(offset: 63, overflow: 2_600, hidden: false))
        #expect(chrome.hidden)
    }

    /// The reach line keeps the top bar while the bottom row and the foot still step aside.
    @Test func theReachLineHoldsTheTopBarOnly() {
        var chrome = PhoneChrome()
        chrome.reach(lineShows: true)
        chrome.scrolled(Self.reading(offset: 0, overflow: 2_600, hidden: false))
        chrome.scrolled(Self.reading(offset: 100, overflow: 2_600, hidden: false))
        #expect(chrome.hidden)
        #expect(!chrome.barHidden)
        #expect(chrome.aside == 1)
    }

    /// A card change, a tap on the head and a fast upward flick each bring the chrome back.
    @Test func signalsBringTheChromeBack() {
        func hiddenChrome() -> PhoneChrome {
            var chrome = PhoneChrome()
            chrome.scrolled(Self.reading(offset: 0, overflow: 2_600, hidden: false))
            chrome.scrolled(Self.reading(offset: 100, overflow: 2_600, hidden: false))
            return chrome
        }
        var changed = hiddenChrome()
        changed.cardChanged()
        #expect(!changed.hidden)
        var tapped = hiddenChrome()
        tapped.show()
        #expect(!tapped.hidden)
        var flicked = hiddenChrome()
        flicked.scrolled(PhoneChrome.Reading(offset: 96, travel: 2_546, overflow: 2_600, zone: 171, speed: -700, lift: 54))
        #expect(!flicked.hidden)
    }

    /// Home scrolls the words 54 points up as the top bar leaves, without the finger; after `rebase` that move is not
    /// upward travel, so the chrome stays aside instead of coming straight back.
    @Test func aLayoutMoveIsNotTravel() {
        var chrome = PhoneChrome()
        chrome.scrolled(Self.reading(offset: 0, overflow: 2_600, hidden: false))
        chrome.scrolled(Self.reading(offset: 100, overflow: 2_600, hidden: false))
        chrome.rebase()
        chrome.scrolled(Self.reading(offset: 46, overflow: 2_600, hidden: true))
        #expect(chrome.hidden)
        chrome.scrolled(Self.reading(offset: 22, overflow: 2_600, hidden: true))
        #expect(!chrome.hidden)
    }
}
