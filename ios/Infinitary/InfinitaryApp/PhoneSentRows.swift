import ImageIO
import InfinitaryKit
import SwiftUI

extension EnvironmentValues {
    /// The computer the sent pictures are read from; nil before one is connected, where each picture waits unread.
    @Entry var phoneSentSession: ReadOnlySession? = nil
}

/// What the captain sent beside their words, as the Mac draws it (docs/composer.md, "Pictures you sent" and
/// "Files you sent"): each picture small and opened large on a press, each text file by its name and size.
struct PhoneSentRows: View {
    let sent: PhoneSentPictures?
    let files: [PhoneSentFile]

    var body: some View {
        if let sent { PhoneSentPictureRow(sent: sent) }
        if !files.isEmpty { PhoneSentFileRow(files: files) }
    }
}

struct PhoneSentPictureRow: View {
    let sent: PhoneSentPictures
    @Environment(\.phoneSentSession) private var session
    /// Each picture read so far, drawn small: the row keeps no full picture, which only its open viewer reads.
    @State private var shown: [Int: UIImage] = [:]
    @State private var gone: Set<Int> = []
    /// The picture open in the viewer, by its place in the order sent.
    @State private var open: Int?
    /// The open viewer's pages, each picture's thumbnail encoded once, when it opens or as it is read while open.
    @State private var pages: [Int: String] = [:]
    /// Pictures the open viewer heard are gone, drawn gone only once the viewer closes, so its pages never move.
    @State private var closing: Set<Int> = []

    private static let height: CGFloat = 60

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: PhoneTheme.space2) {
                ForEach(Array(sent.pictures.enumerated()), id: \.offset) { index, picture in
                    tile(index, name: Self.name(picture.name))
                }
            }
        }
        .accessibilityIdentifier("sent-pictures")
        // Read once the row is drawn, which a lazy list does only as it comes into view, and again each time the
        // computer comes back in reach, for a picture whose read failed while it was away.
        .task(id: sent) { await session?.follow { await read() } }
        .sheet(isPresented: Binding(get: { open != nil }, set: { if !$0 { open = nil } }), onDismiss: {
            gone.formUnion(closing)
            for index in closing { shown[index] = nil }
            closing = []
            pages = [:]
        }) {
            if let open, let session {
                PhoneSentPictureViewer(sent: sent, session: session, thumbnails: pages, showing: open,
                                       onShowing: { self.open = $0 }, onGone: { closing.insert($0) })
            }
        }
    }

    @ViewBuilder private func tile(_ index: Int, name: String) -> some View {
        if gone.contains(index) {
            VStack(alignment: .leading, spacing: 0) {
                Text(name).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
                Text(PhoneMessages.sentPictureGone()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).lineLimit(2)
            }
            .padding(.horizontal, PhoneTheme.space2)
            .frame(width: Self.height * 2, height: Self.height, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius)
                .strokeBorder(PhoneTheme.line, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(name). \(PhoneMessages.sentPictureGone())")
            .accessibilityIdentifier("sent-picture-gone")
        } else {
            Button { show(index) } label: {
                Group {
                    if let image = shown[index] {
                        Image(uiImage: image).resizable().scaledToFit()
                    } else {
                        PhoneTheme.surface.frame(width: Self.height)
                    }
                }
                .frame(height: Self.height)
                .clipShape(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius).strokeBorder(PhoneTheme.line))
            }
            .buttonStyle(.plain)
            .disabled(shown[index] == nil)
            .accessibilityLabel(name)
            .accessibilityIdentifier("sent-picture-\(index + 1)")
        }
    }

    private func show(_ index: Int) {
        pages = shown.compactMapValues(Self.source)
        open = index
    }

    private func read() async {
        for index in sent.pictures.indices where shown[index] == nil && !gone.contains(index) {
            let read = await session?.sentPicture(sent, number: index + 1)
            if Task.isCancelled { return }
            // Only the computer's word that a copy is gone or changed draws it gone; a read that failed stays unread,
            // read again the next time the row appears or the computer comes back in reach.
            guard let read else { continue }
            // A picture that cannot be drawn small draws gone too: the row never keeps the picture sent.
            if let data = read.image, let image = Self.small(data) {
                shown[index] = image
                // An open viewer takes a picture read after it opened as a page in the order sent; it stays on the
                // picture it shows, which it finds by its place in the order sent.
                if open != nil { pages[index] = Self.source(image) }
            } else {
                gone.insert(index)
            }
        }
    }

    private static func source(_ image: UIImage) -> String? {
        image.pngData().map { "data:image/png;base64,\($0.base64EncodedString())" }
    }

    /// The widest a tile draws, in points: a wide picture fits within it and the tile's height.
    private static let widest: CGFloat = height * 4

    /// A picture fitted within the tile on this screen, decoded straight to that size, so the row holds a few
    /// hundred kilobytes at most, never the picture sent; nil when it cannot be read as a picture.
    static func small(_ data: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let wide = properties[kCGImagePropertyPixelWidth] as? CGFloat,
              let tall = properties[kCGImagePropertyPixelHeight] as? CGFloat, wide > 0, tall > 0 else { return nil }
        let scale = max(UITraitCollection.current.displayScale, 1)
        let fit = min(1, widest * scale / wide, height * scale / tall)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(1, (max(wide, tall) * fit).rounded(.up)),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image, scale: scale, orientation: .up)
    }


    static func name(_ name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? PhoneMessages.sentPictureUnnamed() : trimmed
    }
}

/// The viewer a press on a sent picture opens: it pages the pictures the row drew, in the order sent, opened at the
/// one pressed, and reads each in full only while open, the pressed one first. A picture whose full read fails stays
/// on its page drawn from its thumbnail, and one the computer says is gone or changed says so there; the row draws
/// it gone once the viewer closes, so the pages never move under the one shown.
private struct PhoneSentPictureViewer: View {
    let sent: PhoneSentPictures
    let session: ReadOnlySession
    /// Each page's thumbnail source; the row adds a picture read while the viewer is open.
    let thumbnails: [Int: String]
    let showing: Int
    let onShowing: (Int) -> Void
    let onGone: (Int) -> Void
    /// Each full picture's source, encoded once as it is read.
    @State private var full: [Int: String] = [:]
    @State private var gone: Set<Int> = []

    private var pages: [Int] { thumbnails.keys.sorted() }

    var body: some View {
        CardMediaView(presentation: presentation, session: session,
                      title: PhoneMessages.sentPicturesViewerTitle(),
                      onIndex: { at in if pages.indices.contains(at) { onShowing(pages[at]) } },
                      selected: pages.firstIndex(of: showing) ?? 0)
            // Again as a page joins, for that page; a read cut off by the restart is read again.
            .task(id: pages) {
                for index in [showing] + pages.filter({ $0 != showing }) where full[index] == nil && !gone.contains(index) {
                    guard let answer = await session.sentPicture(sent, number: index + 1) else { continue }
                    if Task.isCancelled { return }
                    if let data = answer.image {
                        full[index] = "data:\(sent.pictures[index].mimeType);base64,\(data.base64EncodedString())"
                    } else {
                        gone.insert(index)
                        onGone(index)
                    }
                }
            }
    }

    private var presentation: PhoneJSON {
        let pictures: [PhoneJSON] = pages.map { index in
            let name = PhoneSentPictureRow.name(sent.pictures[index].name)
            return .object([
                "key": .string(String(index)),
                "src": .string(full[index] ?? thumbnails[index] ?? ""),
                "alt": .string(gone.contains(index) ? "\(name). \(PhoneMessages.sentPictureGone())" : name),
            ])
        }
        return .object(["type": .string("pictures"), "pictures": .array(pictures)])
    }
}

struct PhoneSentFileRow: View {
    let files: [PhoneSentFile]

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                HStack(spacing: PhoneTheme.space2) {
                    Image(systemName: "doc.text").foregroundStyle(PhoneTheme.muted).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(file.shownName).font(PhoneFont.caption).foregroundStyle(PhoneTheme.text).lineLimit(1)
                        Text(PhoneLogSize.words(file.bytes)).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    }
                }
                .padding(PhoneTheme.space2)
                .background(PhoneTheme.surface, in: RoundedRectangle(cornerRadius: PhoneTheme.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius).strokeBorder(PhoneTheme.line))
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("sent-file-\(index + 1)")
            }
        }
    }
}
