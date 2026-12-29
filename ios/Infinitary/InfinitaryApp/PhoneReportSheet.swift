import InfinitaryKit
import SwiftUI
import UIKit

/// What Report opened: a card the first mate or a crewmate wrote, or the first mate's reply, and who the phone already
/// knows wrote it, which the sheet shows until the computer's preview answers.
struct PhoneReportOpening: Identifiable, Equatable {
    let target: PhoneReportTarget
    let writer: PhoneReportWriter
    var id: PhoneReportTarget { target }

    /// Report on a card, which only a card a model wrote offers: never the app's own cards.
    static func card(_ card: PhoneCard) -> PhoneReportOpening? {
        PhoneReportWriter(card: card).map { PhoneReportOpening(target: .card(card.id), writer: $0) }
    }

    static let reply = PhoneReportOpening(target: .reply, writer: .firstmate)
}

/// The captain's choice "Privately to Infinitary Labs, typed facts only, no words" (INF-14415; docs/sharing.md, "A
/// report of a model's words"): a reason picked from four, the facts that go listed before Send, what never goes, and
/// one line under Send that says what happened or why it waits. The sample sends nothing and says so. On a keyboard the
/// reasons are one list the arrows move through, Return or Space picks, Command-Return sends and Escape closes.
struct PhoneReportSheet: View {
    let session: ReadOnlySession
    let opening: PhoneReportOpening
    @Environment(\.dismiss) private var dismiss
    @State private var reason: PhoneReportReason?
    @State private var preview: PhoneReportPreview?
    @State private var outcome: PhoneReportOutcome?
    @State private var sampleSent = false
    @State private var sending = false
    @FocusState private var focusedReason: PhoneReportReason?

    private var gate: PhoneReportGate {
        session.reportGate(sends: preview?.sends, outcome: outcome, sampleSent: sampleSent, sending: sending, picked: reason != nil)
    }
    private var computer: String { session.mac.name }
    private var device: PhoneDiagnosticDevice {
        session.usage?.device ?? (UIDevice.current.userInterfaceIdiom == .pad ? .ipad : .iphone)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: PhoneTheme.space5) {
                    PhoneNoteLine(PhoneMessages.phoneReportLead())
                    reasons
                    facts
                    VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                        PhoneSectionLabel(PhoneMessages.phoneReportNeverHeading())
                        PhoneNoteLine(PhoneMessages.phoneReportNever()).accessibilityIdentifier("report-never")
                    }
                    foot
                }
                .padding(PhoneTheme.space5).frame(maxWidth: 560).frame(maxWidth: .infinity)
            }
            .phoneTitle(opening.target == .reply ? PhoneMessages.phoneReportReply() : PhoneMessages.phoneReportCard())
            .toolbar {
                if !gate.done {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(PhoneMessages.phoneCommonCancel()) { dismiss() }.accessibilityIdentifier("report-cancel")
                    }
                }
            }
        }
        .font(PhoneFont.body).foregroundStyle(PhoneTheme.text).tint(PhoneTheme.accent)
        .onKeyPress(.escape) { dismiss(); return .handled }
        // As in Filter, the first reason takes a keyboard's focus once the sheet has slid in.
        .background { PhoneSheetAppeared { focusedReason = reason ?? .offensive }.frame(width: 0, height: 0).accessibilityHidden(true) }
        .phoneSheetSurface()
        // Read again once a computer out of reach or before its update can answer.
        .task {
            await session.follow {
                if let read = await session.reportPreview(opening.target) { preview = read }
            }
        }
    }

    private var reasons: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneSectionLabel(PhoneMessages.phoneReportWhy())
            PhoneList {
                ForEach(PhoneReportReason.allCases, id: \.self) { choice in row(choice) }
            }
        }
    }

    /// One reason, drawn as Filter's rows are: a check on the one picked.
    private func row(_ choice: PhoneReportReason) -> some View {
        let picked = reason == choice
        let words = Self.words(choice)
        let pick = { if !gate.done { reason = choice } }
        return Button(action: pick) {
            HStack(spacing: PhoneTheme.space3) {
                Text(words).font(PhoneFont.body).foregroundStyle(PhoneTheme.text).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "checkmark").font(PhoneFont.callout).foregroundStyle(PhoneTheme.accent).opacity(picked ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space3)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(PhoneRowStyle())
        .accessibilityLabel(words)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityIdentifier("report-reason-\(choice.rawValue)")
        .focusable().focused($focusedReason, equals: choice)
        .onPlainKey(.return, pick)
        .onPlainKey(.space, pick)
        .onPlainKey(.downArrow) { focusedReason = step(choice, by: 1) }
        .onPlainKey(.upArrow) { focusedReason = step(choice, by: -1) }
    }

    private func step(_ reason: PhoneReportReason, by offset: Int) -> PhoneReportReason {
        let all = PhoneReportReason.allCases
        guard let index = all.firstIndex(of: reason) else { return reason }
        return all[min(max(index + offset, 0), all.count - 1)]
    }

    /// The facts the computer's preview names, or the phone's own reading of them until it answers.
    private var facts: some View {
        let writer = preview?.writer ?? opening.writer
        let lines = [
            PhoneMessages.phoneReportFactReason(),
            opening.target == .reply ? PhoneMessages.phoneReportFactReply() : PhoneMessages.phoneReportFactCard(),
            writer == .crewmate ? PhoneMessages.phoneReportFactCrewmate() : PhoneMessages.phoneReportFactFirstmate(),
            Self.model(preview?.model),
            PhoneMessages.phoneReportFactDevice(computer: computer),
        ]
        return VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneSectionLabel(PhoneMessages.phoneReportWhatGoes())
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                    HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                        Circle().fill(PhoneTheme.secondary).frame(width: 5, height: 5).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
                            .accessibilityHidden(true)
                        Text(line).font(PhoneFont.subheadline).foregroundStyle(PhoneTheme.text).fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("report-fact-\(index)")
                    }
                }
            }
        }
    }

    @ViewBuilder private var foot: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space3) {
            PhoneChoiceRow {
                if gate.done {
                    Button(PhoneMessages.phoneCommonDone()) { dismiss() }.buttonStyle(PhoneChoiceStyle(.primary))
                        .keyboardShortcut(.return, modifiers: .command).accessibilityIdentifier("report-done")
                } else {
                    Button(PhoneMessages.phoneReportSend(), action: send).buttonStyle(PhoneChoiceStyle(.primary))
                        .disabled(!gate.canSend)
                        .keyboardShortcut(gate.canSend ? KeyboardShortcut(.return, modifiers: .command) : nil)
                        .accessibilityIdentifier("report-send")
                }
            }
            if let line = gate.line {
                Text(words(line)).font(PhoneFont.caption)
                    .foregroundStyle([.sent, .sample].contains(line) ? PhoneTheme.secondary : PhoneTheme.warning)
                    .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("report-line")
            }
            if gate.done {
                Text(PhoneMessages.phoneReportMore()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("report-more")
            }
        }
    }

    private func send() {
        guard let reason, gate.canSend else { return }
        if session.isSample { sampleSent = true; return }
        sending = true
        Task {
            outcome = await session.sendReport(opening.target, reason: reason, device: device)
            sending = false
        }
    }

    private func words(_ line: PhoneReportGate.Line) -> String {
        switch line {
        case .outOfReach: PhoneMessages.phoneReportOutOfReach(computer: computer)
        case .update: PhoneMessages.phoneReportUpdate(computer: computer)
        case .off: PhoneMessages.phoneReportOff(computer: computer)
        case .nowhere: PhoneMessages.phoneReportNowhere(computer: computer)
        case .sent: PhoneMessages.phoneReportSent()
        case .failed: PhoneMessages.phoneReportFailed()
        case .sample: PhoneMessages.phoneReportSample()
        }
    }

    static func words(_ reason: PhoneReportReason) -> String {
        switch reason {
        case .offensive: PhoneMessages.phoneReportOffensive()
        case .sexual: PhoneMessages.phoneReportSexual()
        case .violent: PhoneMessages.phoneReportViolent()
        case .other: PhoneMessages.phoneReportOther()
        }
    }

    static func model(_ model: PhoneReportPreview.Model?) -> String {
        switch model {
        case .named(let name): PhoneMessages.phoneReportFactModel(model: name)
        case .custom: PhoneMessages.phoneReportFactModelCustom()
        case .unknown, nil: PhoneMessages.phoneReportFactModelUnknown()
        }
    }
}

/// What Report reaches from the keyboard: the shown card when a model wrote it, and the first mate's last reply.
struct PhoneReportActions: Equatable {
    let card: Bool
    let reply: Bool
    let home: PhoneHomeMenus
}

extension FocusedValues {
    @Entry var phoneReport: PhoneReportActions?
}

/// Report in the View menu that holding Command on an iPad lists, with no key of its own, so a hardware keyboard
/// reaches what a press on the card's flag or a long press on the reply reaches (docs/keyboard.md, "A new feature").
struct PhoneReportCommands: Commands {
    @FocusedValue(\.phoneReport) private var report

    var body: some Commands {
        CommandGroup(after: .sidebar) {
            Button(PhoneMessages.phoneReportCard()) { report?.home.reportCard() }.disabled(report?.card != true)
            Button(PhoneMessages.phoneReportReply()) { report?.home.reportReply() }.disabled(report?.reply != true)
        }
    }
}
