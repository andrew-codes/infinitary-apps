import Foundation

/// INF-4012's direction 1: the computer's own update as this phone reads and starts it (`inf:home-update:*`, the
/// frozen shape in src/shared/homeUpdate.ts). The requests are answered on every major, past the read-only gate, so
/// a phone and a computer on opposite sides of a release can still bring the computer up to date (docs/ios.md,
/// "Updating the computer").
public struct PhoneHomeUpdate: Decodable, Equatable, Sendable {
    /// The Infinitary version the computer runs.
    public var version: String
    public var channel: String
    /// The newer version Update installs now; nil when the computer offers nothing from afar.
    public var offered: String?
    /// Where the update stands, an open list: a word this phone does not know shows the version alone.
    public var step: String
    public var percent: Double?
    public var waitingFor: [String]
    public var stops: Stops
    /// The computer's own words for why it cannot update from here, or what went wrong.
    public var problem: String?
    /// When the computer's release source last answered a check, in milliseconds since the epoch; absent before a first
    /// answer and from a computer without `home-update-check`.
    public var checkedAt: Double?
    /// Every computer that follows this computer's version; absent from a computer without `home-update-check`.
    public var followers: [Follower]?

    public struct Stops: Decodable, Equatable, Sendable {
        public var tasks: [String]
        public var jobs: Int
        /// Whose background jobs the restart stops, by task title; absent from an older computer, which says only the count.
        public var jobsBy: [JobsBy]?
        public init(tasks: [String], jobs: Int, jobsBy: [JobsBy]? = nil) { self.tasks = tasks; self.jobs = jobs; self.jobsBy = jobsBy }
    }

    public struct JobsBy: Decodable, Equatable, Sendable {
        public var task: String
        public var jobs: Int
        public init(task: String, jobs: Int) { self.task = task; self.jobs = jobs }
    }

    /// A computer that follows this one's version, as `homeFollowerSchema` in src/shared/homeUpdate.ts shapes it.
    public struct Follower: Decodable, Equatable, Sendable {
        public var name: String
        /// An open list (`HOME_FOLLOWER_STEPS`).
        public var step: String
        /// On the computer's version, and a person updates it in Settings → Devices once the computer moves on.
        public var byHand: Bool?
        public init(name: String, step: String, byHand: Bool? = nil) { self.name = name; self.step = step; self.byHand = byHand }
    }

    public init(version: String, channel: String = "alpha", offered: String?, step: String, percent: Double? = nil,
                waitingFor: [String] = [], stops: Stops = Stops(tasks: [], jobs: 0), problem: String? = nil,
                checkedAt: Double? = nil, followers: [Follower]? = nil) {
        self.version = version; self.channel = channel; self.offered = offered; self.step = step
        self.percent = percent; self.waitingFor = waitingFor; self.stops = stops; self.problem = problem
        self.checkedAt = checkedAt; self.followers = followers
    }

    /// The steps during which the update moves on by itself, so the phone reads again every few seconds.
    public var underWay: Bool { ["starting", "downloading", "saving", "restarting", "resuming"].contains(step) }

    /// The steps after which the computer quits to replace its copy: a connection that ends now is the restart.
    public var aboutToRestart: Bool { step == "saving" || step == "restarting" }

    /// Update starts the offered version: a newer one is offered, or the last try failed and it still is.
    public var offersUpdate: Bool { offered != nil && (step == "offered" || step == "failed") }

    /// Update later lets the update go while it waits on running work, as the computer's own notice does.
    public var offersLater: Bool { step == "saving" }

    /// When the computer's release source last answered, as the desktop's row says it: "Checked 3h ago."
    func checked(now: Double) -> String? {
        guard let checkedAt else { return nil }
        if now - checkedAt < 60_000 { return PhoneMessages.phoneHomeUpdateCheckedNow() }
        return PhoneMessages.phoneHomeUpdateChecked(age: PhoneFormats.relativeAge(checkedAt, now: now))
    }

    /// The line under the message box, naming the computer; nil when there is nothing to say there. `checks` is whether
    /// the computer answers Check for updates (`checks(homeVersion:changes:)`), and `checkFailed` whether the last one
    /// pressed did not reach its release source, which keeps the version known before.
    public func line(name: String, checks: Bool, now: Double, checkFailed: Bool = false) -> String? {
        switch step {
        case "offered":
            guard let offered else { return nil }
            if checkFailed { return PhoneMessages.settingsHomeUpdateCheckFailed(name: name) + " " + PhoneMessages.phoneHomeUpdateStillAvailable(version: offered) }
            guard checks else { return PhoneMessages.settingsHomeUpdateOwnCheck(name: name, version: offered) }
            return [PhoneMessages.phoneHomeUpdateAvailable(version: offered), checked(now: now)].compactMap { $0 }.joined(separator: " ")
        case "elsewhere": return problem
        case "starting": return PhoneMessages.viewHomeUpdateStarting(name: name)
        case "downloading": return offered.map { PhoneMessages.viewHomeUpdateDownloading(name: name, version: $0) }
        case "saving":
            let saving = PhoneMessages.viewHomeUpdateSaving(name: name)
            guard !waitingFor.isEmpty else { return saving }
            return saving + " " + PhoneMessages.settingsHomeUpdateWaitingCount(count: waitingFor.count)
        case "restarting": return PhoneMessages.viewHomeUpdateRestarting(name: name)
        case "resuming": return PhoneMessages.viewHomeUpdateResuming(name: name)
        case "failed":
            let failed = PhoneMessages.viewHomeUpdateFailed(name: name)
            guard let problem, !problem.isEmpty else { return failed }
            return failed + " " + problem
        default: return nil
        }
    }

    /// The Settings row's second line: the line above with when the computer last checked, or a computer that cannot
    /// check from here saying so, that the computer is up to date, or the version alone for a step this phone does not know.
    public func status(name: String, checks: Bool, now: Double, checkFailed: Bool = false) -> String {
        let later = checks ? nil : PhoneMessages.settingsHomeUpdateChecksLater(name: name)
        switch step {
        case "offered" where offered != nil:
            return [line(name: name, checks: checks, now: now, checkFailed: checkFailed), later].compactMap { $0 }.joined(separator: " ")
        case "current":
            if checkFailed { return PhoneMessages.settingsHomeUpdateCheckFailed(name: name) }
            return [PhoneMessages.viewHomeUpdateCurrent(version: version), checks ? checked(now: now) : later].compactMap { $0 }.joined(separator: " ")
        case "elsewhere":
            return [problem ?? version, checks ? checked(now: now) : nil].compactMap { $0 }.joined(separator: " ")
        default:
            return line(name: name, checks: checks, now: now, checkFailed: checkFailed) ?? version
        }
    }

    /// The computers that get this version by themselves after the update; one that needs a person is not among them.
    public var following: [String] {
        (followers ?? []).filter { ["same", "behind", "getting", "waiting", "restarting", "away"].contains($0.step) && $0.byHand != true }
            .map(\.name)
    }

    /// What Update confirms against (the captain: "this gigantic text blob is bad UX that needs improvement"): the open
    /// lines say only how many tasks finish first and how many background jobs stop, the computers that follow, and that
    /// nothing undoes it from afar; the names wait in `tasks` and `jobsBy`, which the confirmation lists closed.
    public func confirm(name: String) -> Confirm {
        var lines = [stops.tasks.isEmpty
            ? PhoneMessages.viewHomeUpdateConfirmNoTasks()
            : PhoneMessages.settingsHomeUpdateStopsTasks(count: stops.tasks.count,
                                                          minutes: PhoneFormats.whole(PhoneContract.homeUpdateSaveMinutes, locale: PhoneFormats.locale))]
        if stops.jobs > 0 { lines.append(PhoneMessages.settingsHomeUpdateStopsJobs(count: stops.jobs)) }
        let following = following
        if !following.isEmpty {
            lines.append(PhoneMessages.settingsHomeUpdateConfirmFollowers(count: following.count, names: PhoneFormats.list(following)))
        }
        lines.append(PhoneMessages.viewHomeUpdateConfirmNoUndo(name: name))
        return Confirm(title: PhoneMessages.viewHomeUpdateConfirmTitle(name: name, version: offered ?? version),
                       lines: lines, tasks: stops.tasks, jobsBy: stops.jobsBy ?? [])
    }

    public struct Confirm: Equatable, Sendable {
        public var title: String
        public var lines: [String]
        public var tasks: [String]
        public var jobsBy: [JobsBy]
        /// How many names the closed list holds; zero shows no list.
        public var listed: Int { tasks.count + jobsBy.count }
    }

    /// The computer answers these requests when its welcome names the change, or it speaks the major that folded it in.
    public static func supported(homeVersion: String?, changes: [String]) -> Bool {
        homeMajor(homeVersion) >= PhoneContract.homeUpdateFolded || changes.contains(PhoneContract.homeUpdate)
    }

    /// The computer answers Check for updates (`home-update-check`): by the name, or by the major that folds it in, as
    /// `homeAnswersUpdate` in src/shared/contractFeatures.ts reads it.
    public static func checks(homeVersion: String?, changes: [String]) -> Bool {
        homeMajor(homeVersion) >= PhoneContract.homeUpdateFolded || changes.contains(PhoneContract.homeUpdateChecks)
    }

    private static func homeMajor(_ homeVersion: String?) -> Int {
        (homeVersion?.split(separator: ".").first).flatMap { Int($0) } ?? 0
    }

    /// A check failed when no answer of the computer's release source came after `before`, the last one known then.
    public static func answered(_ update: PhoneHomeUpdate?, since before: Double?) -> Bool {
        guard let at = update?.checkedAt else { return false }
        return before.map { at > $0 } ?? true
    }
}

/// How long a computer restarting for an update has to come back before the phone says it has not.
public enum PhoneHomeRestart {
    public static let patience: TimeInterval = 180
}

extension ReadOnlySession {
    /// The line under the message box about the computer's update, naming it; nil when there is nothing to say.
    public var homeUpdateLine: String? {
        if homeNotBack { return PhoneMessages.viewHomeUpdateNotBack(name: mac.name) }
        if homeRestartingSince != nil { return PhoneMessages.viewHomeUpdateRestarting(name: mac.name) }
        guard homeUpdates, contact == "in-reach" else { return nil }
        return homeUpdate?.line(name: mac.name, checks: homeUpdateChecks, now: Date().timeIntervalSince1970 * 1000,
                                checkFailed: homeUpdateCheckFailed)
    }
    /// The phone reads the update again every few seconds only while it moves on by itself, or while the versions
    /// differ, when bringing the computer up to date is the way back to changes.
    public var homeUpdatePolls: Bool {
        homeUpdates && contact == "in-reach" && (homeUpdate?.underWay == true || access != "full")
    }
}
