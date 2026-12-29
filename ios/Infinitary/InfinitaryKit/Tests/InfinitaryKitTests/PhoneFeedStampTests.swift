import Foundation
import Testing
@testable import InfinitaryKit

/// INF-16773's fix 3, the captain's "the computer marks which events refresh Activity, so phones keep no list of their
/// own": a computer that lists `feed-push-stamp` decides alone when Activity reads again, and one from before it is read
/// by the event types it changed Activity on. Android's `PhoneFeedStampTest` checks the same frames.
struct PhoneFeedStampTests {
    private func push(_ json: String) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    }

    /// A settled run's step and its withdrawal, as the computer stamps them (`connection.test.ts`).
    private let step = #"{"t":"push","seq":7,"channel":"inf:event","payload":{"type":"personalized","actor":"captain","text":"window wash 48% → 76%","run":{"id":"run-1"}},"changesFeed":true}"#
    private let withdrawn = #"{"t":"push","seq":8,"channel":"inf:event","payload":{"type":"personalized","actor":"captain","text":"window wash 48% → 76%","run":{"id":"run-1","withdrawn":true}},"changesFeed":true}"#
    private let shown = #"{"t":"push","seq":9,"channel":"inf:event","payload":{"type":"past_card_shown","cardId":"card-1"}}"#
    /// A crewmate's failed turn lands on its timeline, so the computer writes no Activity line for it.
    private let crewmateFailed = #"{"t":"push","seq":10,"channel":"inf:event","payload":{"type":"turn_failed","taskId":"0527ac30","error":"The model stopped answering."}}"#
    private let timelineLine = #"{"t":"push","seq":11,"channel":"inf:event","payload":{"type":"task_event","taskId":"0527ac30","feed":true}}"#

    @Test func aStampingComputerDecidesAlone() throws {
        #expect(ReadOnlySession.changesFeed(try push(step), stamped: true))
        #expect(ReadOnlySession.changesFeed(try push(withdrawn), stamped: true))
        #expect(!ReadOnlySession.changesFeed(try push(shown), stamped: true))
        #expect(!ReadOnlySession.changesFeed(try push(crewmateFailed), stamped: true))
    }

    @Test func aComputerFromBeforeTheStampIsReadByItsEventTypes() throws {
        #expect(ReadOnlySession.changesFeed(try push(step), stamped: false))
        #expect(!ReadOnlySession.changesFeed(try push(shown), stamped: false))
        #expect(ReadOnlySession.changesFeed(try push(crewmateFailed), stamped: false))
        #expect(ReadOnlySession.changesFeed(try push(timelineLine), stamped: false))
        let quiet = #"{"t":"push","seq":12,"channel":"inf:event","payload":{"type":"task_event","taskId":"0527ac30","feed":false}}"#
        #expect(!ReadOnlySession.changesFeed(try push(quiet), stamped: false))
    }
}
