import Foundation

/// INF-1926: the desktop crew summary's facts for one task, in its words: `taskFactsOf` (src/shared/taskFacts.ts) with
/// its status from `taskStatusOf` (src/shared/taskPresentation.ts), its checks from src/shared/checkSnapshot.ts and
/// checksSpan.ts, and its plan from src/shared/taskPlan.ts. PhoneTaskFactsTests replays the desktop's own readings,
/// recorded by scripts/generate-phone-scene.ts, against this port.
public struct PhoneTaskFacts: Sendable {
    public struct Status: Equatable, Sendable {
        /// backlog, queued, starting, working, idle, interrupted, waiting, done or dropped.
        public let mark: String
        public let word: String
        public let reason: String
        /// Its computer is out of reach: the mark keeps its shape in warn.
        public let outOfReach: Bool
        /// Working that is a background wait: checks, job or batch.
        public let wait: String?
        /// When the one task it stands idle on was recorded.
        public let since: Double?
        public let waitsOn: [String]?
        public var label: String { reason.isEmpty ? word : "\(word) · \(reason)" }
    }
    public struct Now: Equatable, Sendable { public let text: String; public let at: Double }
    public struct Change: Equatable, Sendable {
        public let noun: String
        public let label: String?
        public let url: String?
        /// A pull request, whose label is its number; otherwise a branch, whose label is its name.
        public let pullRequest: Bool
    }
    public struct Span: Equatable, Sendable { public let startedAt: Double; public let finishedAt: Double?; public let joint: String }
    /// A fact cell's state dot (src/shared/factDot.ts): ok, warn, failed, running or idle.
    public struct Checks: Equatable, Sendable {
        public let problem: String?
        public let dot: String
        public let words: String
        /// The checks as one state (`running`, `passed`, `failed`), the summary's (INF-2528); `words` carries the counts.
        public let state: String
        public let at: Double?
        public let span: Span?
        /// The words with how long the checks have run or took: `running for 15m`, `passed in 14m`.
        public func spanWords(now: Double) -> String { withSpan(words, now: now) }
        /// The one state with how long the checks have run or took, as the summary's footer says it (INF-2528).
        public func stateWords(now: Double) -> String { withSpan(state, now: now) }
        private func withSpan(_ words: String, now: Double) -> String {
            guard let span else { return words }
            let duration = PhoneTaskFacts.checksDuration((span.finishedAt ?? now) - span.startedAt)
            switch span.joint {
            case "for": return PhoneMessages.phoneChecksForDuration(duration: duration, words: words)
            case "in": return PhoneMessages.phoneChecksInDuration(duration: duration, words: words)
            default: return PhoneMessages.phoneChecksAfterDuration(duration: duration, words: words)
            }
        }
    }
    public struct Review: Equatable, Sendable { public let dot: String; public let words: String }
    public struct Delivery: Equatable, Sendable { public let change: Change?; public let checks: Checks?; public let review: Review? }

    public let key: String
    public let status: Status
    public let title: String
    /// The record has answered: before it does, the Now row is held open, blank, and no plan is drawn.
    public let read: Bool
    public let now: Now?
    public let plan: PhoneTask.Plan?
    public let model: String?
    public let tier: String?
    public let reasoning: String?
    public let reason: String?
    public let delivery: Delivery?
    /// Its priority in words (the Mac's `taskPriorityWords`), nil at normal: the summary's Priority cell.
    public let priority: String?

    /// `unreadable`: the record's read failed, so the summary reads the board row as a record with no rows, as the desktop does.
    public init(_ task: PhoneTask, modelName: (String) -> String, unreadable: Bool = false) {
        let model = task.model.map(modelName)
        key = task.key
        status = Self.status(task)
        title = task.title
        read = unreadable || task.activityLog != nil
        now = unreadable ? nil : task.activityLog.flatMap { Self.now($0, said: task.said) }
        plan = read ? task.plan : nil
        self.model = model
        // The readout belongs to a model: none of it stands without one.
        tier = model == nil ? nil : task.tier
        reasoning = model == nil ? nil : task.reasoning.flatMap { Self.levelWords[$0.level] }
        reason = model == nil ? nil : task.reasoning.flatMap(Self.reasoningNote)
        delivery = Self.delivery(task)
        priority = PhoneTaskList.Priority(number: task.priority)?.word
    }

    // MARK: Status

    static var statusWords: [String: String] {
        ["backlog": PhoneMessages.phoneTaskFactsStatusBacklog(), "queued": PhoneMessages.phoneTaskFactsStatusQueued(),
         "starting": PhoneMessages.phoneTaskFactsStatusStarting(), "working": PhoneMessages.phoneTaskFactsStatusWorking(),
         "idle": PhoneMessages.phoneTaskFactsStatusIdle(), "interrupted": PhoneMessages.phoneTaskFactsStatusInterrupted(),
         "waiting": PhoneMessages.phoneTaskFactsStatusWaiting(), "done": PhoneMessages.phoneTaskFactsStatusDone(),
         "dropped": PhoneMessages.phoneTaskFactsStatusDropped()]
    }
    static var postureWords: [String: String] {
        ["turn": PhoneMessages.phoneTaskFactsStatusWorking(), "job": PhoneMessages.phoneTaskFactsPostureJob(),
         "checks": PhoneMessages.phoneTaskFactsPostureChecks(), "guidance": PhoneMessages.phoneTaskFactsPostureGuidance(),
         "settlement": PhoneMessages.phoneTaskFactsPostureSettlement(),
         "timed-wait": PhoneMessages.phoneTaskFactsPostureTimedWait(), "captain": PhoneMessages.phoneTaskFactsPostureCaptain(),
         "inactive": PhoneMessages.phoneTaskFactsPostureInactive(), "access": PhoneMessages.phoneTaskFactsPostureAccess(),
         "dependency": PhoneMessages.phoneTaskFactsBlockedByAnother(),
         "unobserved": PhoneMessages.phoneTaskFactsPostureUnobserved()]
    }
    /// The words of a wait only someone outside, or the captain's own put-off, ends; they outrank the
    /// reason's words, in the order the Mac's `workPostureLabel` (src/shared/workPosture.ts) reads them.
    static func restWords(_ posture: PhoneTask.WorkPosture) -> String? {
        if let critique = posture.critique {
            return critique.model.map { PhoneMessages.taskPostureCritique(model: $0) } ?? PhoneMessages.taskPostureCritiqueStarting()
        }
        if let advice = posture.advice {
            return advice.model.map { PhoneMessages.taskPostureAdvice(model: $0) } ?? PhoneMessages.taskPostureAdviceStarting()
        }
        if posture.maintainers == true { return PhoneMessages.taskPostureMaintainers() }
        if posture.putOff == "event", let source = posture.outside { return PhoneMessages.taskPosturePutOffEvent(source: source) }
        if posture.putOff == "date" { return PhoneMessages.taskPosturePutOffDate() }
        if posture.putOff == "word" { return PhoneMessages.taskPosturePutOffWord() }
        if let review = posture.review {
            if review.state == "changes" {
                return review.who.map { PhoneMessages.taskPostureChangesRequested(who: $0) }
                    ?? PhoneMessages.taskPostureChangesRequestedUnnamed()
            }
            return review.who.map { PhoneMessages.taskPostureReview(who: $0) } ?? PhoneMessages.taskPostureReviewUnnamed()
        }
        if let who = posture.outside { return PhoneMessages.taskPostureWaitingFor(who: who) }
        return nil
    }
    /// The Mac's `AT_PROVIDER_WORDS` (src/shared/workPosture.ts), which outrank the reason's words.
    static var atProviderWords: [String: String] {
        ["retrying": PhoneMessages.phoneTaskFactsProviderRetrying(), "stuck": PhoneMessages.phoneTaskFactsProviderStuck()]
    }

    /// The Mac's `formatDurationShort` (src/shared/quotaSignals.ts): whole minutes as 2d 3h, 1h 35m or 4m.
    static func durationShort(_ ms: Double) -> String { PhoneFormats.durationShort(ms) }

    /// `followParts` false reads a parent's own status, as its record's bar does (`recordBarOf`). `namesWaitEnd` names
    /// where a started task's wait on other work stops, as the Mac's reading does (`waitChainWords`): Your asks' rows
    /// draw it, and the Tasks list, the summary and the record name only the task waited on.
    public static func status(_ task: PhoneTask, now: Double = Date().timeIntervalSince1970 * 1000, followParts: Bool = true,
                              namesWaitEnd: Bool = false) -> Status {
        func reading(_ mark: String, _ reason: String, outOfReach: Bool = false, wait: String? = nil,
                     since: Double? = nil, waitsOn: [String]? = nil) -> Status {
            let word = statusWords[mark] ?? mark
            return Status(mark: mark, word: word, reason: reason == word ? "" : reason, outOfReach: outOfReach,
                          wait: wait, since: since, waitsOn: waitsOn)
        }
        // Its computer being updated reads updating whatever its reach, as on the Mac (`computer-updating.md`).
        let updating = task.place?.reach != nil && task.place?.updating == true
        let connecting = task.place?.reach == "connecting"
        let away = task.place?.reach != nil && (task.place?.reach != "in-reach" || updating) ? task.place?.wordedName.flatMap { $0.isEmpty ? nil : $0 } : nil
        let awayWords = updating ? PhoneMessages.phoneTaskFactsAwayUpdating(computer: away ?? "")
            : connecting ? PhoneMessages.phoneTaskFactsAwayConnecting(computer: away ?? "")
            : task.place?.noNewWork == true ? PhoneMessages.phoneTaskFactsAwayNoNewWork(computer: away ?? "")
            : PhoneMessages.phoneTaskFactsAwayOutOfReach(computer: away ?? "")
        // Updating and connecting keep the mark as it was: only out of reach draws it in warn.
        func awayReading(_ mark: String, _ reason: String?) -> Status { reading(mark, reason ?? awayWords, outOfReach: !connecting && !updating) }
        let onRequest = task.startPolicy == "on-request"
        if task.status == "done" { return reading("done", task.requiredAction?.result ?? (task.closedReason == "answered" ? PhoneMessages.phoneTaskFactsClosedAnswered() : "")) }
        if task.status == "dropped" { return reading("dropped", task.requiredAction?.result ?? (task.closedReason == "failed" ? PhoneMessages.phoneTaskFactsClosedFailed() : "")) }
        if let required = task.requiredAction, stepAsksCaptain(required) { return reading("waiting", stepStatusWords(required)) }
        // A note's answer waits on the captain, with how long (`answerWaitWords`, src/shared/cardLeave.ts).
        if task.answerNoteId != nil {
            guard let since = task.answerSince else { return reading("waiting", PhoneMessages.phoneTaskFactsAnswerReady()) }
            return reading("waiting", PhoneMessages.phoneTaskFactsAnswerReadyWaiting(duration: durationShort(max(0, now - since))), since: since)
        }
        if task.waitingCardId != nil {
            return reading("waiting", task.waitingCardMerges == true ? PhoneMessages.phoneTaskFactsWaitingMerge() : PhoneMessages.phoneTaskFactsDecisionReady())
        }
        // A step whose card is held on its waits comes up by itself: Queued, with what brings it up.
        if let required = task.requiredAction { return reading("queued", stepStatusWords(required)) }
        if task.startAttempt?.phase == "preparing" || task.startAttempt?.phase == "checking"
            || (task.status == "active" && task.activity == "starting") {
            return reading("starting", "")
        }
        // Started work back in the backlog (INF-2062): Backlog, marked started, since it went.
        if task.status == "active", let since = task.backlogSince {
            return reading("backlog", PhoneMessages.phoneTaskFactsStartedInBacklog(), since: since)
        }
        if task.startNotice != nil && (task.status == "open" || task.status == "active") {
            return reading(onRequest ? "backlog" : "queued", PhoneMessages.phoneTaskFactsCouldNotStart())
        }
        // The first mate has it, as on the Mac (`taskStatusOf`): Working, though no crewmate holds it.
        if task.status == "open" && task.firstmate == "handed" { return reading("working", PhoneMessages.taskStatusWithFirstmate()) }
        if task.status == "open" {
            // A backlog parent reads its open parts' most pressing word, its own reason beside it (INF-6805 piece 2).
            let mark = (followParts ? task.partsStatus : nil) ?? (onRequest ? "backlog" : "queued")
            if let wait = task.queueWait { return reading(mark, wait.line) }
            let parts = task.children?.total ?? 0
            let holds = task.flags?.blocked == true ? PhoneMessages.phoneTaskFactsBlockedByAnother()
                : task.flags?.held == true ? PhoneMessages.phoneTaskFactsHeld()
                : parts > 0 ? PhoneMessages.phoneTaskFactsPartsDoWork(count: parts) : nil
            if away != nil { return awayReading(mark, holds) }
            return reading(mark, holds ?? (onRequest
                ? (task.firstmate == "assigned" ? PhoneMessages.taskStatusFirstmateOnStart() : PhoneMessages.phoneTaskFactsStartsOnStart())
                : PhoneMessages.phoneTaskFactsStartsWhenReady()))
        }
        let waits = task.blockedBy
        let dependency = task.workPosture?.reason == "dependency" && !waits.isEmpty
        let running = task.activity == "running" || task.activity == "starting"
        let chain = namesWaitEnd && (dependency ? waits.count == 1 && waits[0] == task.waitChain?.on
            : task.workPosture?.reason == "inactive" && task.workPosture?.atProvider == nil && task.workPosture?.crashHeld != true)
            ? task.waitChain : nil
        let reason = chain.map { waitChainWords($0, now: now) } ?? (dependency ? dependencyWaitWords(waits)
            : task.workPosture.map { posture in
                restWords(posture) ?? (posture.reason == "checks" && posture.batch != nil ? PhoneMessages.phoneTaskFactsWaitingBatchCheck()
                    : posture.atProvider.flatMap { atProviderWords[$0] }
                    ?? (posture.crashHeld == true ? PhoneMessages.taskPostureCrashHeld() : nil)
                    ?? postureWords[posture.reason] ?? "")
            }
            ?? (running ? PhoneMessages.phoneTaskFactsStatusWorking() : task.activity == "interrupted" ? PhoneMessages.phoneTaskFactsWorkInterrupted()
                : PhoneMessages.phoneTaskFactsPostureInactive()))
        if task.workPosture?.state == "active" || (task.workPosture == nil && running) {
            if away != nil { return awayReading("working", nil) }
            let wait = task.workPosture?.state == "active" ? task.workPosture?.reason : nil
            if wait == "checks" && task.workPosture?.batch != nil { return reading("working", reason, wait: "batch") }
            return wait == "checks" || wait == "job" ? reading("working", reason, wait: wait) : reading("working", reason)
        }
        if task.activity == "interrupted" { return reading("interrupted", reason) }
        if away != nil { return awayReading("idle", nil) }
        if !dependency { return reading("idle", reason) }
        let since = waits.count == 1 ? task.blockedSince?[waits[0]] : nil
        return reading("idle", reason, since: since, waitsOn: waits)
    }

    /// Where a started task's wait stops: the task it waits on, the last task in that line when it is another, and that
    /// task's hold.
    static func waitChainWords(_ chain: PhoneTask.WaitChain, now: Double) -> String {
        let on = chain.on
        if chain.update == true {
            return chain.end.map { PhoneMessages.taskWaitChainUpdate(end: $0, on: on) } ?? PhoneMessages.taskWaitOnUpdate(on: on)
        }
        if let until = chain.until {
            let time = PhoneFormats.since(Date(timeIntervalSince1970: until / 1000), now: Date(timeIntervalSince1970: now / 1000))
            return chain.end.map { PhoneMessages.taskWaitChainUntil(end: $0, on: on, time: time) }
                ?? PhoneMessages.taskWaitOnUntil(on: on, time: time)
        }
        return chain.end.map { PhoneMessages.taskWaitChainVia(end: $0, on: on) } ?? PhoneMessages.taskWaitOn(on: on)
    }

    public static func dependencyWaitWords(_ blockedBy: [String]) -> String {
        blockedBy.count == 1 ? PhoneMessages.phoneTaskFactsWaitingOnKey(key: blockedBy[0])
            : PhoneMessages.phoneTaskFactsWaitingOnTasks(count: blockedBy.count)
    }

    // MARK: Now

    /// The rows a crewmate's own work writes, and the rows the app writes to it, which never stand as its Now.
    static let doingKinds: Set<String> = ["progress", "report", "card_raised", "pr_opened", "ci"]
    static let sentKinds: Set<String> = ["steered", "compacted"]

    /// The crewmate's own newest doing: its newest own row of `doingKinds`, its last sentence or its newest action.
    public static func now(_ log: [PhoneTask.ActivityRow], said: PhoneTask.ActionLine?) -> Now? {
        let own = log.filter { $0.from == nil }
        var newest = own.last { doingKinds.contains($0.kind) }.map { Now(text: $0.text, at: $0.at) }
        let actions = own.flatMap { $0.actions ?? [] }
        for doing in actions + (said.map { [$0] } ?? []) where newest == nil || doing.at > newest!.at {
            newest = Now(text: doing.text, at: doing.at)
        }
        if let newest { return newest }
        return own.last { !sentKinds.contains($0.kind) }.map { Now(text: $0.text, at: $0.at) }
    }

    // MARK: Delivery

    static let checksDot = ["green": "ok", "merged": "ok", "red": "failed", "pending": "running", "no-pr": "idle"]
    static var checkWords: [String: String] {
        ["green": PhoneMessages.phoneChecksPassed(), "red": PhoneMessages.phoneChecksFailed(),
         "pending": PhoneMessages.phoneChecksRunning(), "no-pr": PhoneMessages.phoneTaskFactsChecksNoPull(),
         "merged": PhoneMessages.phoneTaskFactsChecksMergedOutside()]
    }
    static let runDot = ["running": "running", "passed": "ok", "failed": "failed", "cancelled": "idle"]
    /// A run started by hand shows in the Checks cell, under its label, so its words are the checks' own and agree with
    /// them, never with a run.
    static var runWords: [String: String] {
        ["running": PhoneMessages.phoneChecksRunning(), "passed": PhoneMessages.phoneChecksPassed(),
         "failed": PhoneMessages.phoneChecksFailed(), "cancelled": PhoneMessages.phoneChecksCancelled()]
    }
    static let reviewDot = ["pass": "ok", "findings": "warn", "blocked": "failed"]
    static var reviewWords: [String: String] {
        ["pass": PhoneMessages.phoneReviewPassed(), "findings": PhoneMessages.phoneReviewFindings(),
         "blocked": PhoneMessages.phoneReviewBlocked()]
    }
    static var notReadWords: String { PhoneMessages.phoneTaskFactsChecksNotRead() }
    /// A review's risk level in the words the desktop's feed says it with (`riskWords` in src/core/tasks/taskFeed.ts).
    static var riskWords: [String: String] {
        ["low": PhoneMessages.riskLow(), "medium": PhoneMessages.riskMedium(), "high": PhoneMessages.riskHigh()]
    }

    /// The change and its checks while the work is live, and a review's verdict whether or not it is.
    public static func delivery(_ task: PhoneTask) -> Delivery? {
        guard let facts = task.delivery else { return nil }
        let live = task.status != "done" && task.status != "dropped"
        let change = live ? Self.change(facts) : nil
        let ci = facts.ci ?? "no-pr"
        let observed = currentCheckSummary(facts)
        var checks: Checks?
        if live && (observed != nil || change != nil || ci != "no-pr") {
            let ciWords = ci == "no-pr" ? notReadWords : checkWords[ci] ?? ci
            checks = Checks(problem: observed?.problem, dot: observed?.dot ?? checksDot[ci] ?? "idle",
                            words: observed?.words ?? ciWords,
                            state: currentCheckState(facts) ?? ciWords,
                            at: facts.ciAt, span: checksSpan(facts))
        } else if live, let run = facts.runChecks {
            let words = runWords[run.state] ?? run.state
            checks = Checks(problem: nil, dot: runDot[run.state] ?? "idle", words: words, state: words,
                            at: run.at, span: runChecksSpan(run))
        }
        let review = facts.reviewVerdict.map { verdict in
            Review(dot: reviewDot[verdict] ?? "idle",
                   words: facts.reviewRisk.map { PhoneMessages.phoneReviewWithRisk(risk: riskWords[$0] ?? $0, words: reviewWords[verdict] ?? verdict) }
                       ?? reviewWords[verdict] ?? verdict)
        }
        return change != nil || checks != nil || review != nil ? Delivery(change: change, checks: checks, review: review) : nil
    }

    /// The task's change where the project lives: its label (`#N`, or the branch), its page and its noun.
    public static func change(_ facts: PhoneTask.Delivery) -> Change? {
        let number = facts.prNumber.flatMap { $0 == 0 ? nil : $0 }
        let label = facts.changeLabel ?? number.map { "#\($0)" }
        if facts.prUrl == nil && label == nil { return nil }
        let pullRequest = number != nil || label?.hasPrefix("#") == true
        return Change(noun: pullRequest ? PhoneMessages.phoneTaskFactsChangePull() : PhoneMessages.phoneTaskFactsChangeBranch(),
                      label: label, url: facts.prUrl, pullRequest: pullRequest)
    }

    /// A kind of check's words for a reading of one check and for a count of them: the task record's own
    /// messages (`STATE_SAID`), so a language agrees each count with its word as Activity does.
    struct CheckWords { let one: () -> String; let counted: (Int) -> String }
    static var checkStateWords: [String: CheckWords] {
        ["success": CheckWords(one: PhoneMessages.taskChecksPassed, counted: PhoneMessages.taskChecksPassedCount(count:)),
         "failure": CheckWords(one: PhoneMessages.taskChecksFailed, counted: PhoneMessages.taskChecksFailedCount(count:)),
         "error": CheckWords(one: PhoneMessages.taskChecksError, counted: PhoneMessages.taskChecksErrorCount(count:)),
         "cancelled": CheckWords(one: PhoneMessages.taskChecksCancelled, counted: PhoneMessages.taskChecksCancelledCount(count:)),
         "timed_out": CheckWords(one: PhoneMessages.taskChecksTimedOut, counted: PhoneMessages.taskChecksTimedOutCount(count:)),
         "action_required": CheckWords(one: PhoneMessages.taskChecksNeedsDecision, counted: PhoneMessages.taskChecksNeedsDecisionCount(count:)),
         "startup_failure": CheckWords(one: PhoneMessages.taskChecksDidNotStart, counted: PhoneMessages.taskChecksDidNotStartCount(count:)),
         "stale": CheckWords(one: PhoneMessages.taskChecksOutOfDate, counted: PhoneMessages.taskChecksOutOfDateCount(count:)),
         "skipped": CheckWords(one: PhoneMessages.taskChecksSkipped, counted: PhoneMessages.taskChecksSkippedCount(count:)),
         "neutral": CheckWords(one: PhoneMessages.taskChecksNeutral, counted: PhoneMessages.taskChecksNeutralCount(count:)),
         "pending": CheckWords(one: PhoneMessages.taskChecksRunning, counted: PhoneMessages.taskChecksRunningCount(count:))]
    }
    static var waitingToStartWords: CheckWords {
        CheckWords(one: PhoneMessages.taskChecksWaitingToStart, counted: PhoneMessages.taskChecksWaitingToStartCount(count:))
    }
    static var allowedToFailWords: CheckWords {
        CheckWords(one: PhoneMessages.taskChecksAllowedToFail, counted: PhoneMessages.taskChecksAllowedToFailCount(count:))
    }
    /// A state a newer Mac reads that this phone has no words for keeps the state's own name.
    static func unknownStateWords(_ state: String) -> CheckWords {
        CheckWords(one: { state }, counted: { PhoneMessages.phoneChecksCounted(count: $0, word: state) })
    }
    static let redStates: Set<String> = ["failure", "error", "cancelled", "timed_out", "action_required", "startup_failure", "stale"]

    public struct CheckSummary: Equatable, Sendable { public let overall: String; public let words: String; public let dot: String; public let problem: String? }

    /// One reading of a version's checks in the merge card's words: each state's count, in the order first seen.
    public static func checkSummary(_ reading: PhoneTask.Delivery.CheckSnapshot) -> CheckSummary {
        let incomplete = reading.complete == false || reading.problem != nil
        let unknownWords = reading.problem.map { PhoneMessages.taskChecksUnreadable(problem: $0) } ?? PhoneMessages.taskChecksIncomplete()
        if reading.items.isEmpty {
            let absent = reading.absenceDeclared == true && !incomplete
            return CheckSummary(overall: absent ? "none" : "pending",
                                words: absent ? PhoneMessages.taskChecksNone() : incomplete ? unknownWords : PhoneMessages.taskChecksNoneReported(),
                                dot: absent ? "idle" : reading.problem != nil ? "warn" : "running", problem: reading.problem)
        }
        // A check a person must start says so, and so does one its project allows to fail;
        // every other check says its state.
        // The batch check waiting in line is counted apart, ahead of the change's own checks,
        // so its marker never reads as a check running (`checkSnapshotSummary`, INF-11418).
        let waiting = reading.items.contains { $0.name == batchCheck && $0.state == "pending" }
        var order: [String] = [], counts: [String: Int] = [:], kinds: [String: CheckWords] = [:]
        for check in reading.items where !(waiting && check.name == batchCheck) {
            let (kind, said) = check.manual == true ? ("manual", waitingToStartWords)
                : check.failureAllowed == true ? ("allowedToFail", allowedToFailWords)
                : (check.state, checkStateWords[check.state] ?? unknownStateWords(check.state))
            if counts[kind] == nil { order.append(kind); kinds[kind] = said }
            counts[kind, default: 0] += 1
        }
        // A reading of one check names its state alone.
        let words = ((waiting ? [PhoneMessages.taskChecksWaitingForBatch()] : []) + order.map { kind in
            reading.items.count == 1 ? kinds[kind]!.one() : kinds[kind]!.counted(counts[kind]!)
        }).joined(separator: " · ") + (incomplete ? " · \(unknownWords)" : "")
        if reading.items.contains(where: { redStates.contains($0.state) }) {
            return CheckSummary(overall: "red", words: words, dot: "failed", problem: reading.problem)
        }
        if incomplete || reading.items.contains(where: { $0.state == "pending" }) {
            let dot = reading.problem != nil ? "warn" : !incomplete && waitsOnlyForBatch(reading) ? "idle" : "running"
            return CheckSummary(overall: "pending", words: words, dot: dot, problem: reading.problem)
        }
        // A check a person must start holds; a finished neutral one does not (`checkSnapshotSummary`).
        if reading.items.contains(where: { $0.manual == true }) { return CheckSummary(overall: "pending", words: words, dot: "warn", problem: nil) }
        // Only skipped checks: none has run yet, so it waits as an empty reading does (INF-3915).
        if noCheckRan(reading) && reading.absenceDeclared != true {
            return CheckSummary(overall: "pending", words: words, dot: "running", problem: nil)
        }
        return CheckSummary(overall: "green", words: words, dot: "ok", problem: nil)
    }

    /// The checks as one state, as the summary says them (`checkSnapshotState`, INF-2528): `running`, `passed`, `failed`.
    /// The counts and a refusal's reason are the task record's (`checkSummary`).
    public static func checkState(_ reading: PhoneTask.Delivery.CheckSnapshot) -> String {
        let summary = checkSummary(reading)
        if summary.overall == "red" { return PhoneMessages.phoneChecksFailed() }
        if reading.problem != nil { return PhoneMessages.phoneTaskFactsChecksUnreadable() }
        if reading.items.isEmpty { return summary.words }
        // Only skipped checks never read passed, even once declared (INF-3915).
        if noCheckRan(reading) && reading.complete != false { return PhoneMessages.phoneChecksSkipped() }
        if summary.overall == "green" { return PhoneMessages.phoneChecksPassed() }
        if reading.complete != false && waitsOnlyForBatch(reading) { return PhoneMessages.taskChecksWaitingForBatch() }
        if reading.items.contains(where: { $0.state == "pending" }) { return PhoneMessages.phoneChecksRunning() }
        if reading.complete == false { return PhoneMessages.phoneTaskFactsChecksIncomplete() }
        return PhoneMessages.phoneChecksWaitingToStart()
    }

    /// The app's own batch check, which says where the change stands in its batch (`BATCH_CHECK`).
    static let batchCheck = "infinitary/queue"

    /// The batch check is the reading's only check still running: the change waits for its batch (`waitsOnlyForBatch`).
    static func waitsOnlyForBatch(_ reading: PhoneTask.Delivery.CheckSnapshot) -> Bool {
        let pending = reading.items.filter { $0.state == "pending" }
        return !pending.isEmpty && pending.allSatisfy { $0.name == batchCheck }
    }

    /// No check that ran: none at all, or only skipped ones (`noCheckRan`, INF-3915).
    static func noCheckRan(_ reading: PhoneTask.Delivery.CheckSnapshot) -> Bool {
        reading.items.allSatisfy { $0.state == "skipped" }
    }

    /// The reading for the change's current version; one of an earlier version says so.
    public static func currentCheckSummary(_ delivery: PhoneTask.Delivery) -> CheckSummary? {
        guard let reading = delivery.checks else { return nil }
        if let head = delivery.headSha, head != reading.headSha {
            return CheckSummary(overall: "pending", words: PhoneMessages.phoneTaskFactsChecksOtherVersion(), dot: "idle", problem: nil)
        }
        return checkSummary(reading)
    }

    /// The checks as one state for the change's current version (`currentCheckState`, INF-2538):
    /// a reading of another version says so, as `currentCheckSummary` does, never that version's result.
    public static func currentCheckState(_ delivery: PhoneTask.Delivery) -> String? {
        guard let reading = delivery.checks else { return nil }
        if let head = delivery.headSha, head != reading.headSha { return PhoneMessages.phoneTaskFactsChecksOtherVersion() }
        return checkState(reading)
    }

    /// How long the checks have run or took, by the host's own times; none for a reading of another version.
    public static func checksSpan(_ delivery: PhoneTask.Delivery) -> Span? {
        if let checks = delivery.checks, let head = delivery.headSha, checks.headSha != head { return nil }
        if delivery.checks?.problem != nil { return nil }
        guard let startedAt = delivery.ciStartedAt else { return nil }
        // The span times the change's own checks, never the batch check's wait (`checksSpanOf`).
        let ci = delivery.checks.map { checks in
            checkSummary(PhoneTask.Delivery.CheckSnapshot(headSha: checks.headSha, items: checks.items.filter { $0.name != batchCheck },
                                                         complete: checks.complete, problem: checks.problem, absenceDeclared: checks.absenceDeclared)).overall
        } ?? delivery.ci
        if ci == "pending" { return Span(startedAt: startedAt, finishedAt: nil, joint: "for") }
        guard let finishedAt = delivery.ciFinishedAt else { return nil }
        if ci == "green" { return Span(startedAt: startedAt, finishedAt: finishedAt, joint: "in") }
        if ci == "red" { return Span(startedAt: startedAt, finishedAt: finishedAt, joint: "after") }
        return nil
    }

    public static func runChecksSpan(_ run: PhoneTask.Delivery.RunChecks) -> Span? {
        guard let startedAt = run.startedAt else { return nil }
        if run.state == "running" { return Span(startedAt: startedAt, finishedAt: nil, joint: "for") }
        guard let finishedAt = run.finishedAt else { return nil }
        return Span(startedAt: startedAt, finishedAt: finishedAt, joint: run.state == "passed" ? "in" : "after")
    }

    /// `under 1m`, `15m`, `1h 05m`.
    public static func checksDuration(_ ms: Double) -> String { PhoneFormats.checksDuration(ms) }

    /// `just now` or `5m ago`, after the checks' duration.
    public static func checksFinishedAgo(_ finishedAt: Double, now: Double) -> String {
        let age = relativeAge(finishedAt, now: max(now, finishedAt))
        return age == "now" ? PhoneMessages.phoneTaskFactsChecksJustNow() : PhoneMessages.phoneTaskFactsChecksAgo(age: age)
    }

    /// A short age beside a fact, as the feed writes it: `now`, `5m`, `2h`, `3d`.
    public static func relativeAge(_ at: Double, now: Double) -> String { PhoneFormats.relativeAge(at, now: now) }

    // MARK: Model

    static var levelWords: [String: String] {
        ["off": PhoneMessages.phoneTaskFactsLevelNone(), "minimal": PhoneMessages.phoneTaskFactsLevelMinimal(),
         "low": PhoneMessages.phoneTaskFactsLevelLow(), "medium": PhoneMessages.phoneTaskFactsLevelMedium(),
         "high": PhoneMessages.phoneTaskFactsLevelHigh(), "xhigh": PhoneMessages.phoneTaskFactsLevelExtraHigh(),
         "max": PhoneMessages.phoneTaskFactsLevelMax(),
         "default": PhoneMessages.phoneTaskFactsLevelModelDefault()]
    }

    static func reasoningNote(_ reasoning: PhoneTask.Reasoning) -> String? {
        if reasoning.lower == "quick" { return PhoneMessages.phoneTaskFactsReasoningQuick() }
        if reasoning.lower == "capped" { return PhoneMessages.phoneTaskFactsReasoningCapped() }
        return nil
    }

    // MARK: Plan

    /// Past this many items the finished ones fold into one counted dot; the line holds at most `planLineMax` dots.
    static let planFoldPast = 8
    static let planLineMax = 12

    public struct PlanCounts: Equatable, Sendable {
        public let done: Int; public let total: Int; public let skipped: Int; public let current: String?

        /// `2 of 4` in the summary. The message takes both numbers as text, so they are written in the region's digits
        /// here, as the skipped count and the folded ends beside them are: in Egypt's Arabic ٨ من ٢٣, never 8 من 23.
        public func countWords(locale: Locale = PhoneFormats.locale) -> String {
            PhoneMessages.uiTaskFactsPlanCount(done: PhoneCardLinks.number(done, locale: locale), total: PhoneCardLinks.number(total, locale: locale))
        }
    }

    /// "2 of 4" counts finished items against those not skipped; the current item is the first marked current.
    public static func planCounts(_ items: [PhoneTask.Plan.Item]) -> PlanCounts {
        let done = items.filter { $0.state == "done" }.count, skipped = items.filter { $0.state == "skipped" }.count
        return PlanCounts(done: done, total: items.count - skipped, skipped: skipped, current: items.first { $0.state == "current" }?.label)
    }

    /// The finished items before the last finished one, once the plan is long enough to fold them, and the rest.
    public static func foldPlan<T>(_ items: [T], state: (T) -> String) -> (folded: [T], rest: [T])? {
        guard items.count > planFoldPast else { return nil }
        let lastDone = items.lastIndex { state($0) == "done" } ?? -1
        let hides = items.indices.map { state(items[$0]) == "done" && $0 < lastDone }
        let folded = items.indices.filter { hides[$0] }.map { items[$0] }
        guard folded.count >= 2 else { return nil }
        return (folded, items.indices.filter { !hides[$0] }.map { items[$0] })
    }

    /// The dots a line shows and the later ones that fold into its last counted dot.
    public static func clipPlanLine<T>(_ nodes: [T], state: (T) -> String) -> (shown: [T], later: [T])? {
        guard nodes.count > planLineMax else { return nil }
        let current = nodes.firstIndex { state($0) == "current" } ?? -1
        let keep = max(planLineMax - 1, current + 1)
        guard nodes.count - keep >= 2 else { return nil }
        return (Array(nodes[..<keep]), Array(nodes[keep...]))
    }

    /// One dot on the summary's plan line: an item, or a counted fold of finished or later items.
    public struct PlanNode: Equatable, Sendable {
        public let label: String
        public let short: String
        public let state: String
        public let group: Int?
    }

    /// The summary's plan line (TaskFacts.tsx `PlanDots`): finished items fold past eight, and past twelve dots the items
    /// after the current one fold into one last dot.
    public static func planNodes(_ items: [PhoneTask.Plan.Item]) -> [PlanNode] {
        let nodes = items.map { PlanNode(label: $0.label, short: $0.short ?? $0.label, state: $0.state, group: nil) }
        let unclipped = foldPlan(nodes, state: \.state).map { fold in
            [PlanNode(label: fold.folded.map(\.label).joined(separator: ", "), short: PhoneMessages.uiTaskFactsFoldedDone(count: fold.folded.count),
                      state: "done", group: fold.folded.count)] + fold.rest
        } ?? nodes
        guard let clip = clipPlanLine(unclipped, state: \.state) else { return unclipped }
        return clip.shown + [PlanNode(label: clip.later.map(\.label).joined(separator: ", "), short: PhoneMessages.uiTaskFactsFoldedMore(count: clip.later.count),
                                      state: clip.later.allSatisfy { $0.state == "done" } ? "done" : "next", group: clip.later.count)]
    }
}

/// Whether an open step asks the captain now, as the Mac's `stepAsksCaptain` reads it (src/shared/requiredActions.ts).
func stepAsksCaptain(_ required: PhoneTask.RequiredAction) -> Bool {
    required.state != "blocked"
}

/// A step's reason beside Queued or Waiting on you, as the Mac's `stepStatusWords` reads it (src/shared/taskPresentation.ts).
func stepStatusWords(_ required: PhoneTask.RequiredAction) -> String {
    let back = required.wayBack.flatMap(stepWayBackWords)
    if required.state == "deferred" { return back ?? (required.wayBack != nil ? PhoneMessages.taskStatusStepPutOff() : "") }
    if required.state == "blocked" { return back ?? PhoneMessages.phoneTaskFactsWaitingPrerequisites() }
    return ""
}

/// What brings a step's card up, as the Mac's `stepWayBackWords` reads it (src/shared/requiredActions.ts).
func stepWayBackWords(_ wayBack: PhoneTask.WayBack) -> String? {
    switch wayBack.kind {
    case "event": return PhoneMessages.taskStatusStepBackOnEvent(event: wayBack.event ?? "")
    case "work": return PhoneMessages.taskStatusStepBackOnWork(tasks: (wayBack.work ?? []).joined(separator: ", "))
    case "tag": return wayBack.tag.map { PhoneMessages.taskStatusStepBackOnTag(tag: $0) } ?? PhoneMessages.taskStatusStepBackOnAnyTag()
    default: return nil
    }
}
