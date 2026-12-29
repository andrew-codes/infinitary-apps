import Testing
@testable import InfinitaryKit

/// "On my phone - why all these?": every panel offered Retry after iOS ended their pages while the app was away. A page
/// that ends out of sight is no failure of its panel's; one that stops in view draws afresh once, then offers Retry
/// (docs/ios.md, "Panels"). Android's `PhonePanelStopsTest` runs the same cases.
struct PhonePanelStopsTests {
    private enum Event: String, CaseIterable { case hide, decide, fold, show, end, stop, answer, steady, retry }

    /// One event, the panel's sight after it, what the panel did about a stop, and whether it drew a new page.
    private struct Step { let event: Event; let sight: PhonePanelStops.Sight; let next: PhonePanelStops.Next?; let drew: Bool }

    /// What happened since the panel was last hidden, the step that showed it included.
    private func sinceHidden(_ past: ArraySlice<Step>) -> ArraySlice<Step> {
        past.lastIndex { $0.sight == .hidden }.map { past[($0 + 1)...] } ?? past
    }

    /// Whether an end now is of a page made before the panel left hidden that has said nothing since.
    private func late(_ past: ArraySlice<Step>) -> Bool {
        !sinceHidden(past).contains { $0.drew || $0.event == .answer || $0.event == .steady }
    }

    /// What the panel owes an end or a stop now, read back from all that happened to it.
    private func owed(_ event: Event, in sight: PhonePanelStops.Sight, after past: ArraySlice<Step>) -> PhonePanelStops.Next {
        switch sight {
        case .hidden: return .wait
        case .deciding, .header:
            // Once each time the app or the tab comes back, and once each time the captain folds the panel.
            let since = sinceHidden(past)
            let folded = since.indices.last { since[$0].event == .fold && $0 > since.startIndex && since[$0 - 1].sight == .inView }
            return since[(folded ?? since.startIndex)...].contains { $0.sight != .inView && $0.next == .redraw } ? .wait : .redraw
        case .inView:
            if event == .end, late(past) { return .redraw }
            let fresh = past.lastIndex { $0.event == .steady || $0.event == .retry } ?? 0
            let counted = past[fresh...].indices.contains { index in
                past[index].sight == .inView && past[index].next == .redraw && (past[index].event == .stop || !late(past[..<index]))
            }
            return counted ? .offerRetry : .redraw
        }
    }

    @Test func everyOrderOfUpToEightEventsKeepsTheRule() {
        var orders = 0
        var wrong: [String] = []
        func go(_ held: PhonePanelStops, _ past: [Step], page: Bool, offered: Bool) {
            guard past.count < 8, wrong.count < 5 else { return }
            for event in Event.allCases {
                var stops = held, page = page, offered = offered, drew = false
                var next: PhonePanelStops.Next?
                switch event {
                case .hide, .decide, .fold, .show:
                    let sight: PhonePanelStops.Sight = switch event { case .hide: .hidden; case .decide: .deciding; case .fold: .header; default: .inView }
                    guard sight != stops.sight else { continue }
                    drew = stops.see(sight)
                    if drew != (sight != .hidden && !page && !offered) { wrong.append("\(past.map(\.event.rawValue)), \(event): drew \(drew)") }
                    page = page || drew
                case .end, .stop:
                    guard page else { continue }
                    let owes = owed(event, in: stops.sight, after: past[...])
                    let did = event == .end ? stops.ended() : stops.stopped()
                    if did != owes { wrong.append("\(past.map(\.event.rawValue)), \(event): \(did), owed \(owes)") }
                    next = did; drew = did == .redraw; page = drew; offered = did == .offerRetry
                case .answer:
                    guard page else { continue }
                    stops.answered()
                case .steady:
                    guard page else { continue }
                    stops.steady()
                case .retry:
                    guard offered else { continue }
                    stops.retry(); page = true; offered = false; drew = true
                }
                orders += 1
                go(stops, past + [Step(event: event, sight: stops.sight, next: next, drew: drew)], page: page, offered: offered)
            }
        }
        go(PhonePanelStops(), [], page: true, offered: false)
        #expect(wrong.isEmpty, "\(wrong.joined(separator: "\n"))")
        #expect(orders > 100_000, "The walk stopped short, after \(orders) orders")
    }

    @Test func twoEndsOutOfSightNeverOfferRetry() {
        var stops = PhonePanelStops()
        for _ in 0..<2 {
            let ended = stops.ended()
            #expect(ended == .wait)
            let drew = stops.see(.inView)
            #expect(drew, "Shown again, it draws afresh")
            stops.answered()
            _ = stops.see(.hidden)
        }
        let drew = stops.see(.inView)
        #expect(!drew, "The page it drew is still there")
        stops.answered()
        let first = stops.ended(), second = stops.ended()
        #expect(first == .redraw, "The first end in view still draws afresh on its own")
        #expect(second == .offerRetry)
    }

    @Test func anEndDeliveredJustAfterTheAppReturnsIsNotOneInView() {
        var stops = PhonePanelStops()
        for _ in 0..<2 {
            _ = stops.see(.inView)
            let late = stops.ended()
            #expect(late == .redraw)
            _ = stops.see(.hidden)
        }
        _ = stops.see(.inView)
        stops.answered()
        let inView = stops.ended()
        #expect(inView == .redraw, "Neither late end was counted")
    }
}
