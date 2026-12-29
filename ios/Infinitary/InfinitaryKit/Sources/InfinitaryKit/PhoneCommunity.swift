import Foundation
import Observation

/// Settings → Community on the phone (docs/ios.md, "Community"): what people share, read from the computer, and the
/// project's own pages, which need no computer. The computer's own script answers the page as it answers the others.
/// Unlike them, this page builds out of reach and with no answer at all, so its links always show, and it asks for the
/// list only once it is opened, since the ask may reach the public list on GitHub.
@MainActor @Observable public final class PhoneCommunity {
    public enum Reach: String, CaseIterable, Sendable { case ready, away, older, sample }

    public private(set) var page: PhoneCommunityPage?
    /// The words in the find field.
    public private(set) var words = ""
    /// The items whose Add waits for the computer's answer.
    public private(set) var adding: Set<String> = []

    @ObservationIgnored private let session: ReadOnlySession
    @ObservationIgnored private let script: PhoneSettingsWords?
    @ObservationIgnored private var view = PhoneJSON.null
    @ObservationIgnored private var starred = false
    @ObservationIgnored private var asking = false
    @ObservationIgnored private var failed = false
    @ObservationIgnored private var shown: [String: PhoneJSON] = [:]
    @ObservationIgnored private var refused: [String: PhoneJSON] = [:]
    /// The newest ask's number: only its answer is drawn, whatever order the answers come in.
    @ObservationIgnored private var newest = 0

    init(session: ReadOnlySession, script: PhoneSettingsWords?) {
        self.session = session
        self.script = script
    }

    public var canAdd: Bool { session.canChange && reach == .ready }

    /// What stands between this phone and the list. A computer out of reach has not said whether it has one.
    public var reach: Reach {
        if session.isSample { return .sample }
        guard session.contact == "in-reach" else { return .away }
        return session.homeSharesLists ? .ready : .older
    }

    public func build() {
        guard let script else { return }
        page = (try? script.page("community", [
            "view": view, "reach": .string(reach.rawValue), "asking": .bool(asking), "failed": .bool(failed),
            "starred": .bool(starred), "words": .string(words), "shown": .object(shown), "refused": .object(refused),
            "home": .string(session.mac.name), "now": .number(Date().timeIntervalSince1970 * 1000),
        ], as: PhoneCommunityPage.self)) ?? page
    }

    /// `fresh` asks the public list again rather than the copy the computer keeps.
    public func read(fresh: Bool) async {
        guard reach == .ready else { build(); return }
        newest += 1
        let mine = newest
        asking = true
        build()
        async let star = try? session.request(.star, as: PhoneJSON.self)
        do {
            let answer = try await session.request(.listings, args: [fresh], as: PhoneJSON.self)
            guard mine == newest else { return }
            view = answer
            failed = false
        } catch PhoneError.unavailable {
        } catch is CancellationError {
        } catch {
            if mine == newest { failed = true }
        }
        guard mine == newest else { return }
        asking = false
        build()
        // The star's line changes in place once it is known; the list never waits for it.
        if let answer = await star, mine == newest { starred = answer["starred"].flag; build() }
    }

    public func find(_ words: String) {
        guard words != self.words else { return }
        self.words = words
        build()
    }

    public func showMore(_ section: PhoneCommunityPage.Section) {
        guard let more = section.more else { return }
        shown[section.id] = .number(Double(more.shown))
        build()
    }

    /// Asks the computer to put up the item's consent card, and answers with that card. Nothing is added here: the
    /// card's own choice adds it.
    public func add(_ id: String) async -> String? {
        guard canAdd, !adding.contains(id) else { return nil }
        adding.insert(id)
        defer { adding.remove(id) }
        refused[id] = nil
        build()
        var raised: String?
        do {
            // The computer fetches the item's files before it answers, which can outlast the wait that ends a connection.
            let answer = try await session.request(.listingAdd, args: [id], as: PhoneJSON.self, waits: false)
            switch answer["state"].text {
            case "asking": raised = answer["cardId"].text
            case "refused": refused[id] = answer["why"]
            default: break
            }
        } catch PhoneError.unavailable, PhoneError.unconfirmed {
            // The connection went first: the card shows on Home if the computer raised it.
        } catch {
            refused[id] = .string("unfetched")
        }
        build()
        if raised == nil { await read(fresh: false) }
        return raised
    }
}
