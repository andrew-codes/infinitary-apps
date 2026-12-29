import InfinitaryKit
import QuickLook
import SwiftUI

/// INF-7850 part 2: a card's files for the captain on the phone (docs/ios.md, "Files on a card"), the desktop's rows
/// (`CardFiles.tsx`) with Open in place of Save. Open reads the file from the computer with a progress bar and
/// Cancel, then shows it in the system viewer, whose Share hands it on; its copy goes when the viewer closes.
/// Five or more files fold as the desktop's do, with no Save all.
struct PhoneCardFileRows: View {
    let cardID: String
    let files: [PhoneCardFile]
    let session: ReadOnlySession

    var body: some View {
        // A revision's list is a new list: it folds again from its own count, as on the desktop.
        PhoneCardFileList(cardID: cardID, files: files, session: session).id(files.map(\.id))
    }
}

private struct PhoneCardFileList: View {
    /// The desktop's FOLD_AT and SHOWN_FOLDED (`CardFiles.tsx`): never taller than four rows folded.
    private static let foldAt = 4
    private static let shownFolded = 3
    let cardID: String
    let files: [PhoneCardFile]
    let session: ReadOnlySession
    @State private var open = false
    @State private var opening = PhoneCardFileOpening()

    var body: some View {
        let folds = files.count > Self.foldAt
        // A file still opening keeps its row, and so its Cancel, when the list folds over it.
        let rows = folds && !open
            ? files.enumerated().filter { $0.offset < Self.shownFolded || $0.element.id == opening.reading?.id }.map(\.element)
            : files
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            ForEach(rows) { file in row(file) }
            if folds { counting(hidden: files.filter { file in !rows.contains { $0.id == file.id } }) }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("card-files")
        // Its close sets `shown` to nil, which removes the copy (`PhoneCardFileOpening`). The binding holds the opening
        // weakly: Quick Look keeps its binding after a card's removal takes the viewer away, and a strong one kept the
        // opening, and so its copy, alive with it.
        .quickLookPreview(Binding(
            get: { [weak opening] in opening?.shown },
            set: { [weak opening] in opening?.shown = $0 }))
    }

    private func row(_ file: PhoneCardFile) -> some View {
        let received = opening.reading?.id == file.id ? opening.reading?.received : nil
        let failure = opening.failures[file.id]
        return VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            HStack(spacing: PhoneTheme.space3) {
                label
                let size = received.map {
                    PhoneMessages.phoneCardFileProgress(received: PhoneFileSize.words($0), total: PhoneFileSize.words(file.bytes))
                } ?? PhoneFileSize.words(file.bytes)
                let line = PhoneWords.row([file.name, size])
                (Text(line[0]).font(PhoneFont.mono).foregroundStyle(PhoneTheme.text) + Text(line[1]))
                    .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .lineLimit(1).truncationMode(.middle)
                    .accessibilityIdentifier("card-file-line")
                Spacer(minLength: 0)
                if received != nil {
                    Button(PhoneMessages.phoneCommonCancel()) { opening.cancel() }
                        .buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize().accessibilityIdentifier("card-file-cancel")
                } else {
                    Button(PhoneMessages.cardFileOpen()) {
                        opening.start(file) { [session, cardID] offset in
                            try await session.read(.file, [.string(cardID), .string(file.id), .number(Double(offset))])
                        }
                    }
                        .buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize()
                        // One file reads at a time, and the viewer shows one file.
                        .disabled(opening.reading != nil || opening.shown != nil)
                        .accessibilityIdentifier("card-file-open")
                }
            }
            if let received {
                ProgressView(value: Double(received), total: Double(file.bytes))
                    .tint(PhoneTheme.accent).accessibilityIdentifier("card-file-progress")
            }
            if let failure {
                // The refusal's own words, whole: the phone has no hover to show a cut line.
                Text(failure).font(PhoneFont.caption).foregroundStyle(PhoneTheme.text)
                    .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("card-file-failure")
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("card-file-row")
    }

    private func counting(hidden: [PhoneCardFile]) -> some View {
        let counted = open ? files : hidden
        let count = open ? PhoneMessages.cardFilesAll(count: files.count) : PhoneMessages.cardFilesMore(count: hidden.count)
        let bytes = counted.reduce(0) { $0 + $1.bytes }
        return HStack(spacing: PhoneTheme.space3) {
            label
            Text("\(Text(count).foregroundStyle(PhoneTheme.text)) · \(PhoneFileSize.words(bytes))")
                .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
                .accessibilityIdentifier("card-files-count")
            Spacer(minLength: 0)
            Button(open ? PhoneMessages.cardFilesShowFewer() : PhoneMessages.cardFilesShowAll()) { open.toggle() }
                .buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize().accessibilityIdentifier("card-files-toggle")
        }
    }

    private var label: some View {
        Text(PhoneMessages.cardFileLabel()).textCase(.uppercase).font(PhoneFont.micro).tracking(PhoneFont.labelTracking)
            .foregroundStyle(PhoneTheme.secondary).fixedSize()
    }
}
