import InfinitaryKit
import SwiftUI

/// Settings → Runbooks on the phone: the crew's guidance, built in, the person's own and each project's own, each with
/// the computer's own switch, Apply beside a project runbook's waiting change, and Update, Turn back on and Remove on an
/// added one. Writing a runbook and opening its folder need the computer and stay there.
struct PhoneRunbooksView: View {
    let page: PhoneRunbooksPage
    let settings: PhoneSettings
    let back: () -> Void
    @State private var asking: Asked?

    private struct Asked { let book: String; let press: PhoneRunbooksPage.Press; let ask: PhoneRunbooksPage.Press.Ask }

    private var stops: [PhoneStop] {
        page.groups.flatMap { group in
            group.books.flatMap { book in
                [PhoneStop(id: "runbook-\(book.id)", press: { set(book, !book.enabled) })]
                    + (book.apply.map { apply in
                        [PhoneStop(id: "runbook-apply-\(book.id)", press: { applyChange(book, apply) })]
                    } ?? [])
                    + (book.presses ?? []).map { press in
                        PhoneStop(id: stop(book, press), press: { pressAdded(book, press) })
                    }
            }
        }
    }

    var body: some View {
        PhoneStopsPage(stops: stops, back: back) { ring in
            PhoneNoteLine(page.lead)
            ForEach(page.groups) { group in
                VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                    PhoneSectionLabel(group.label)
                    if let empty = group.empty {
                        PhoneNoteLine(empty, color: PhoneTheme.muted).accessibilityIdentifier("runbooks-empty-\(group.id)")
                    }
                    if !group.books.isEmpty {
                        PhoneList {
                            ForEach(group.books) { book in row(book, ring).phoneStop("runbook-\(book.id)", ring) }
                        }
                    }
                }
                .accessibilityElement(children: .contain).accessibilityIdentifier("runbooks-group-\(group.id)")
            }
            PhoneProblemLine(problem: settings.problem)
            PhoneNoteLine(page.foot).accessibilityIdentifier("runbooks-foot")
        }
        .alert(asking?.ask.question ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
               presenting: asking) { asked in
            Button(asked.ask.confirm, role: .destructive) { Task { await settings.pressAdded(asked.book, asked.press) } }
            Button(asked.ask.keep, role: .cancel) {}
        }
    }

    private func row(_ book: PhoneRunbooksPage.Book, _ ring: PhoneStopRing) -> some View {
        HStack(alignment: .center, spacing: PhoneTheme.space3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(book.name).font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
                if !book.description.isEmpty {
                    Text(book.description).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let from = book.from {
                    Text(from).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("runbook-from-\(book.id)")
                }
                ForEach(Array((book.notes ?? []).enumerated()), id: \.offset) { _, note in
                    Text(note).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let error = book.error {
                    Text(error).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("runbook-error-\(book.id)")
                }
                if let apply = book.apply {
                    Button(apply.label) { applyChange(book, apply) }
                        .font(PhoneFont.caption).tint(PhoneTheme.accent)
                        .disabled(!settings.canChange || settings.changing.contains(book.id))
                        .accessibilityIdentifier("runbook-apply-\(book.id)")
                        .phoneStop("runbook-apply-\(book.id)", ring)
                }
                if let presses = book.presses {
                    HStack(spacing: PhoneTheme.space4) {
                        ForEach(presses, id: \.kind) { press in
                            Button(press.label) { pressAdded(book, press) }
                                .font(PhoneFont.caption).tint(press.kind == .remove ? PhoneTheme.danger : PhoneTheme.accent)
                                .disabled(!settings.canChange || settings.changing.contains(book.id))
                                .accessibilityIdentifier(stop(book, press))
                                .phoneStop(stop(book, press), ring)
                        }
                    }
                }
            }
            Spacer(minLength: 0)
            Toggle(book.name, isOn: Binding(get: { book.enabled }, set: { set(book, $0) }))
                .labelsHidden().tint(PhoneTheme.accent)
                .disabled(!settings.canChange || settings.changing.contains(book.id))
                .accessibilityIdentifier("runbook-\(book.id)")
        }
        .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space3)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }

    private func applyChange(_ book: PhoneRunbooksPage.Book, _ apply: PhoneRunbooksPage.Apply) {
        guard settings.canChange, !settings.changing.contains(book.id) else { return }
        Task { await settings.applyRunbook(book.id, commit: apply.commit) }
    }

    private func stop(_ book: PhoneRunbooksPage.Book, _ press: PhoneRunbooksPage.Press) -> String {
        "runbook-\(press.kind.rawValue)-\(book.id)"
    }

    private func pressAdded(_ book: PhoneRunbooksPage.Book, _ press: PhoneRunbooksPage.Press) {
        guard settings.canChange, !settings.changing.contains(book.id) else { return }
        if let ask = press.ask {
            asking = Asked(book: book.id, press: press, ask: ask)
            return
        }
        Task { await settings.pressAdded(book.id, press) }
    }

    private func set(_ book: PhoneRunbooksPage.Book, _ on: Bool) {
        guard settings.canChange, !settings.changing.contains(book.id), on != book.enabled else { return }
        Task { await settings.setRunbook(book.id, on: on) }
    }
}
