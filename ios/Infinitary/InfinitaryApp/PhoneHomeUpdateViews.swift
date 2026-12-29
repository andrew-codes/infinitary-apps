import InfinitaryKit
import SwiftUI

/// INF-4012's direction 1: the computer's own update, seen and started from the phone (docs/ios.md, "Updating the
/// computer"). The line under the message box shows while the versions differ or an update is under way; the
/// computer's page in Settings always shows the row, with Check for updates beside Update where the computer answers a
/// check (INF-14651's plan, part 2). Update asks first, in a sheet whose open lines say only how much finishes, stops
/// and follows, with the names in a closed list under them.
struct PhoneHomeUpdateControls: View {
    let session: ReadOnlySession
    /// The line under the message box, or the row on the computer's page in Settings.
    var row = false
    @State private var confirming = false
    @State private var busy = false
    @State private var problem: String?

    private var update: PhoneHomeUpdate? { session.homeUpdate }
    private var name: String { session.mac.name }
    private var restarting: Bool { session.homeRestartingSince != nil || session.homeNotBack }

    /// Under the message box the line shows only while the versions differ or the update moves or failed.
    private var shownUnderBox: Bool {
        guard session.homeUpdateLine != nil else { return false }
        return restarting || session.access != "full" || update?.underWay == true || update?.step == "failed"
    }

    var body: some View {
        Group {
            if row { rowView } else if shownUnderBox { lineView }
        }
        .task { await session.follow { if session.homeUpdates { try? await session.readHomeUpdate() } } }
        .task(id: session.homeUpdatePolls) {
            while session.homeUpdatePolls, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled else { return }
                try? await session.readHomeUpdate()
            }
        }
        .sheet(isPresented: $confirming) {
            if let confirm = update?.confirm(name: name) {
                PhoneHomeUpdateConfirm(confirm: confirm, name: name, notNow: { confirming = false }) {
                    confirming = false
                    press { try await session.installHomeUpdate() }
                }
            }
        }
    }

    private var now: Double { Date().timeIntervalSince1970 * 1000 }

    private var lineView: some View {
        VStack(spacing: PhoneTheme.space2) {
            if let words = session.homeUpdateLine {
                Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .frame(maxWidth: .infinity).multilineTextAlignment(.center)
                    .accessibilityIdentifier("home-update-line")
            }
            buttons
        }
    }

    private var rowView: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            Text(PhoneMessages.viewHomeUpdateRow(name: name)).font(PhoneFont.headline)
            Text(rowStatus).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                .accessibilityIdentifier("home-update-status")
            if !restarting, let update, update.step == "saving", !update.waitingFor.isEmpty {
                PhoneHomeUpdateNames(label: PhoneMessages.settingsHomeUpdateStopsTasksLabel(), tasks: update.waitingFor, jobsBy: [])
            }
            buttons
        }
    }

    private var rowStatus: String {
        if restarting, let line = session.homeUpdateLine { return line }
        return update?.status(name: name, checks: session.homeUpdateChecks, now: now, checkFailed: session.homeUpdateCheckFailed) ?? ""
    }

    /// Check for updates sits on the row beside Update while nothing moves; out of reach it waits, unpressable.
    private var offersCheck: Bool { row && session.homeUpdateChecks && update?.underWay == false }

    @ViewBuilder private var buttons: some View {
        if !restarting, let update, update.offersUpdate || update.offersLater || offersCheck {
            PhoneChoiceRow {
                if offersCheck {
                    Button(session.homeUpdateChecking ? PhoneMessages.phoneHomeUpdateChecking() : PhoneMessages.phoneHomeUpdateCheck()) {
                        Task { await session.checkHomeUpdate() }
                    }
                    .buttonStyle(PhoneChoiceStyle(.secondary))
                    .disabled(busy || session.homeUpdateChecking || session.contact != "in-reach")
                    .accessibilityIdentifier("home-update-check")
                }
                if update.offersUpdate {
                    Button(update.step == "failed" ? PhoneMessages.viewHomeUpdateTryAgain() : PhoneMessages.viewHomeUpdateButton(name: name)) {
                        arm()
                    }
                    .buttonStyle(PhoneChoiceStyle(row ? .primary : .secondary)).disabled(busy || session.homeUpdateChecking)
                    .accessibilityIdentifier("home-update")
                }
                if update.offersLater {
                    Button(PhoneMessages.viewHomeUpdateLater()) { press { try await session.laterHomeUpdate() } }
                        .buttonStyle(PhoneChoiceStyle(.secondary)).disabled(busy)
                        .accessibilityIdentifier("home-update-later")
                }
            }
        }
        if let problem {
            Text(problem).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                .accessibilityIdentifier("home-update-problem")
        }
    }

    /// The confirmation names the version it installs and what the restart stops now, so Update checks the computer's
    /// release source again first where it answers a check, and reads it again where it does not.
    private func arm() {
        busy = true
        problem = nil
        Task {
            if session.homeUpdateChecks { await session.checkHomeUpdate() }
            do { try await session.readHomeUpdate() } catch { problem = error.localizedDescription }
            busy = false
            if problem == nil, session.homeUpdate?.offersUpdate == true { confirming = true }
        }
    }

    private func press(_ ask: @escaping () async throws -> Void) {
        busy = true
        problem = nil
        Task {
            do { try await ask() } catch { problem = error.localizedDescription }
            busy = false
        }
    }
}

/// The confirmation Update asks (the captain: "this gigantic text blob is bad UX that needs improvement"): the question,
/// then open lines that say only how many tasks finish first, how many background jobs stop, the computers that follow
/// and that nothing undoes it from afar; the names wait closed under What stops, in a box of capped height, so the two
/// buttons always sit right under the question. Return confirms and Escape is Not now.
private struct PhoneHomeUpdateConfirm: View {
    let confirm: PhoneHomeUpdate.Confirm
    let name: String
    let notNow: () -> Void
    let update: () -> Void
    /// The sheet takes its content's height, so the buttons sit right under the lines at every count.
    @State private var height: CGFloat = 320

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                Text(confirm.title).font(PhoneFont.headline).foregroundStyle(PhoneTheme.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader).accessibilityIdentifier("home-update-confirm-title")
                VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                    ForEach(Array(confirm.lines.enumerated()), id: \.offset) { _, line in
                        HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                            Text(verbatim: "•").accessibilityHidden(true)
                            Text(line).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                        .accessibilityElement(children: .combine).accessibilityIdentifier("home-update-stops-line")
                    }
                }
                if confirm.listed > 0 {
                    PhoneHomeUpdateNames(label: PhoneMessages.settingsHomeUpdateStopsList(), tasks: confirm.tasks, jobsBy: confirm.jobsBy)
                }
                PhoneChoiceRow {
                    Button(PhoneMessages.viewHomeUpdateNotNow(), action: notNow)
                        .buttonStyle(PhoneChoiceStyle(.secondary)).keyboardShortcut(.cancelAction)
                        .accessibilityIdentifier("home-update-not-now")
                    Button(PhoneMessages.viewHomeUpdateButton(name: name), action: update)
                        .buttonStyle(PhoneChoiceStyle(.primary)).keyboardShortcut(.defaultAction)
                        .accessibilityIdentifier("home-update-confirm")
                }
            }
            .padding(PhoneTheme.space4).frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .presentationDetents([.height(height)]).presentationDragIndicator(.visible).phoneSheetSurface()
    }
}

/// Task names and whose background jobs stop, closed under a toggle that counts them (the captain: "this gigantic text
/// blob is bad UX that needs improvement"): open, one row per name in a box of capped height, so what follows stays in
/// reach. The confirmation lists what stops under What stops, and the computer's row what a save waits on.
struct PhoneHomeUpdateNames: View {
    let label: String
    let tasks: [String]
    let jobsBy: [PhoneHomeUpdate.JobsBy]
    @State private var open = false

    /// The most the names take before they scroll inside their box.
    private static let listHeight: CGFloat = 200

    var body: some View {
        Button { open.toggle() } label: {
            HStack(spacing: PhoneTheme.space2) {
                Text(verbatim: "\(label) (\((tasks.count + jobsBy.count).formatted()))")
                    .font(PhoneFont.callout).foregroundStyle(PhoneTheme.text)
                Spacer(minLength: 0)
                Image(systemName: open ? "chevron.up" : "chevron.down")
                    .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityHidden(true)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityIdentifier("home-update-stops-toggle")
        if open {
            ScrollView { names.padding(.trailing, PhoneTheme.space2) }
                .frame(maxHeight: Self.listHeight).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("home-update-stops-list")
        }
    }

    /// One row per running task, then whose background jobs stop, each with how many.
    private var names: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space3) {
            if !tasks.isEmpty {
                section(PhoneMessages.settingsHomeUpdateStopsTasksLabel()) {
                    ForEach(Array(tasks.enumerated()), id: \.offset) { _, task in
                        Text(task).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                            .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            if !jobsBy.isEmpty {
                section(PhoneMessages.settingsHomeUpdateStopsJobsLabel()) {
                    ForEach(Array(jobsBy.enumerated()), id: \.offset) { _, owner in
                        HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space3) {
                            Text(owner.task).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                            Text(PhoneMessages.settingsHomeUpdateStopsJobCount(count: owner.jobs))
                                .font(PhoneFont.data).foregroundStyle(PhoneTheme.warning)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private func section(_ heading: String, @ViewBuilder rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2 / 2) {
            Text(heading).textCase(.uppercase).font(PhoneFont.micro).tracking(PhoneFont.labelTracking)
                .foregroundStyle(PhoneTheme.muted).accessibilityAddTraits(.isHeader)
            rows()
        }
    }
}
