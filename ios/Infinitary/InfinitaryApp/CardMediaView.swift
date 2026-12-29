@preconcurrency import AVKit
import InfinitaryKit
import UniformTypeIdentifiers
import SwiftUI
@preconcurrency import WebKit

struct CardMediaView: View {
    let presentation: PhoneJSON
    let session: ReadOnlySession
    /// The viewer's own title in place of the picture's kind, as for the pictures the captain sent.
    var title: String? = nil
    /// The picture shown changed, by its place in the presentation's pictures.
    var onIndex: ((Int) -> Void)? = nil
    /// The shown picture's place, for a caller that keeps the selection itself, as one paging a growing list does: the
    /// viewer then draws that place in the same update as the list and only reports a page through onIndex.
    var selected: Int? = nil
    /// Takes the shown picture out of where it waits; only the pictures not sent yet offer it, and only they take the
    /// keyboard: the arrows page, Tab rings Remove from message, Return presses it and Escape closes.
    var remove: (() -> Void)? = nil
    @State private var removeRinged = false
    @State private var index = 0
    private var at: Int { selected ?? index }
    @State private var recording: MemoryCardRecording?
    @State private var gif: String?
    @State private var playGif = false
    @State private var recordingFinished = false
    @State private var playbackFailed = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    private var pictures: [PhoneJSON] { presentation["pictures"].list }
    var body: some View {
        NavigationStack {
            VStack {
                if presentation["type"].text == "demo" {
                    if let recording {
                        CardRecordingPlayer(recording: recording, play: presentation["play"].flag)
                            .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime,
                                object: recording.player.currentItem)) { _ in recordingFinished = true }
                            .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime,
                                object: recording.player.currentItem)) { _ in playbackFailed = true }
                        if recordingFinished {
                            Text(PhoneMessages.phoneMediaRecordingFinished()).font(PhoneFont.caption).accessibilityIdentifier("recording-finished")
                            Button(PhoneMessages.phoneMediaPlayAgain()) {
                                recordingFinished = false
                                Task { await recording.player.seek(to: .zero); recording.player.play() }
                            }
                        }
                        if playbackFailed { Text(PhoneMessages.phoneMediaRecordingFailed()).foregroundStyle(PhoneTheme.warning) }
                    } else if let gif {
                        if playGif { PassiveCardMedia(source: gif, session: session) }
                        else if let poster = presentation["poster"]["src"].text { PassiveCardMedia(source: poster, session: session) }
                        Button(playGif ? PhoneMessages.phoneMediaStopRecording() : PhoneMessages.phoneMediaPlayRecording()) { playGif.toggle() }
                    } else if let failure {
                        Text(failure).foregroundStyle(PhoneTheme.warning)
                        Button(PhoneMessages.phoneCommonRetry()) { Task { await loadRecording() } }
                    } else { ProgressView(PhoneMessages.phoneMediaLoadingRecording()) }
                    Text(presentation["caption"].text ?? "").font(PhoneFont.caption)
                } else if pictures.indices.contains(at), let source = pictures[at]["src"].text {
                    // INF-3107: one viewer for pictures and diagrams - fitted, pinch to 8x, double-tap to its own size, drag.
                    PassiveCardMedia(source: source, session: session,
                                     zoom: CardMediaZoom(width: pictures[at]["width"].numeric ?? 0,
                                                         height: pictures[at]["height"].numeric ?? 0,
                                                         drawing: source.hasPrefix(CardDrawing.prefix)),
                                     // A picture's own key, where its caller gives one, keeps its view, and so its zoom,
                                     // when pages join before it.
                                     close: { dismiss() }).id(pictures[at]["key"].text ?? String(at))
                    Text(pictures[at]["alt"].text ?? "").font(PhoneFont.caption)
                    if pictures.count > 1 {
                        pager
                    } else if selected != nil {
                        // A list that grows keeps this row's room, unseen and unread, while it holds one picture: the row
                        // arriving with a second page would shrink the picture's view, and WebKit puts a zoom set in code
                        // back to the page's own scale when its view changes size, so the picture shown would lose its
                        // zoom. The kept row is the row itself, its count laid out as for two pictures, so it wraps alike.
                        // A UI test still reads a view hidden from accessibility, so an empty stand-in replaces the
                        // kept row's whole accessibility: neither its count nor its buttons can be found.
                        pager.opacity(0).allowsHitTesting(false).accessibilityRepresentation { Color.clear }
                    }
                    if let remove { removal(remove) }
                }
            }.background(PhoneTheme.background)
                .phoneTitle(title ?? (presentation["type"].text == "demo" ? PhoneMessages.phoneMediaTitleRecording()
                    : (pictures.indices.contains(at) && pictures[at]["src"].text?.hasPrefix(CardDrawing.prefix) == true)
                        ? PhoneMessages.phoneMediaTitleDiagram() : PhoneMessages.phoneMediaTitlePicture()))
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button(PhoneMessages.phoneCommonDone()) { dismiss() } } }
                .background { if let remove { keys(remove) } }
        }.onAppear { index = Int(presentation["index"].numeric ?? 0); playGif = presentation["play"].flag }
        .onChange(of: index) { _, now in onIndex?(now) }
            .task { if presentation["type"].text == "demo" { await loadRecording() } }
    }
    private var pager: some View {
        HStack {
            Button(PhoneMessages.phoneMediaPreviousPicture()) { page(to: at - 1) }.disabled(at == 0)
            // The message writes the total in the phone region's digits, ungrouped, so the place is written alike: in
            // Egypt's Arabic ٢ من ٣, never 2 من ٣ (INF-14151).
            let place = (at + 1).formatted(.number.locale(PhoneFormats.locale).grouping(.never))
            let count = Text(PhoneMessages.phoneMediaPicturePosition(count: max(pictures.count, 2), position: place))
            // Equal-width digits keep the kept row's count as wide as the shown row's, so both wrap alike.
            if selected != nil { count.monospacedDigit() } else { count }
            // INF-7148: the card's own name for the picture's column or section, such as After.
            if let place = pictures[at]["where"].text { Text(place).font(PhoneFont.caption) }
            Button(PhoneMessages.phoneMediaNextPicture()) { page(to: at + 1) }.disabled(at >= pictures.count - 1)
        }.padding()
    }
    private func removal(_ remove: @escaping () -> Void) -> some View {
        Button(role: .destructive, action: remove) {
            Label(PhoneMessages.uiPictureViewerRemove(), systemImage: "trash").font(PhoneFont.callout)
                .foregroundStyle(PhoneTheme.danger)
                .padding(.horizontal, PhoneTheme.space3).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay {
            if removeRinged {
                RoundedRectangle(cornerRadius: PhoneTheme.controlRadius)
                    .strokeBorder(PhoneTheme.accent, lineWidth: 1.5).allowsHitTesting(false)
            }
        }
        .padding(.bottom, PhoneTheme.space2)
        .accessibilityIdentifier("remove-from-message")
    }
    private func keys(_ remove: @escaping () -> Void) -> some View {
        PhoneBrowsingKeys(active: true, returnOpens: true, keys: [.left, .right, .next, .open, .stop]) { key in
            switch key {
            case .left: if at > 0 { page(to: at - 1) }
            case .right: if at < pictures.count - 1 { page(to: at + 1) }
            case .next: removeRinged.toggle()
            case .open: if removeRinged { remove() }
            case .stop: dismiss()
            case .up, .down: break
            }
        }.frame(width: 0, height: 0).accessibilityHidden(true)
    }
    private func page(to place: Int) {
        if selected == nil { index = place } else { onIndex?(place) }
    }
    private func loadRecording() async {
        guard let source = presentation["src"].text, let url = URL(string: source) else { return }
        failure = nil
        do {
            // The native player reads only these verified bytes, never a network or filesystem URL.
            let (bytes, type) = try await CardAssets(session: session).load(url)
            try Task.checkCancellation()
            guard type == "video/mp4" || type == "image/gif" else { throw PhoneError.invalidReply }
            if type == "video/mp4" {
                let loaded = MemoryCardRecording(bytes: bytes, onCall: { [call = session.call] in call.on })
                await loaded.readySound()
                try Task.checkCancellation()
                recording = loaded
            } else { gif = "data:image/gif;base64,\(bytes.base64EncodedString())" }
        } catch { if !Task.isCancelled { failure = PhoneMessages.phoneMediaRecordingLoadFailed(computer: session.mac.name) } }
    }
}

/// INF-3107: how the viewer zooms a picture or diagram - its own size, from the card, and whether it is a drawing,
/// which may fill the screen larger than its own size since it stays sharp at any zoom.
struct CardMediaZoom: Equatable {
    var width: Double
    var height: Double
    var drawing: Bool
    /// The deepest pinch, counted from the fitted view.
    static let deepest: CGFloat = 8
    /// What a double-tap goes to: the picture's own size, one unit to a point, where that is larger than fitted,
    /// and otherwise twice fitted.
    func doubleTapScale(room: CGSize) -> CGFloat {
        guard width > 0, height > 0, room.width > 0, room.height > 0 else { return 2 }
        let fitted = min(drawing ? .infinity : 1, room.width / width, room.height / height)
        let own = 1 / fitted
        return min(Self.deepest, own > 1.05 ? own : 2)
    }
    /// A double-tap's zoom back to fitted. The scroll view's own animated zoom ignores every touch that starts during its
    /// 0.3 s, so a swipe down begun just after this double-tap never reached the viewer; this animation lets it through.
    /// The zoom in keeps the scroll view's own animation, since WebKit puts the page's scale back over a zoom set in code
    /// until the page has heard one (`CardDiagramZoomTests`), and fitted is the page's own scale, so putting it back changes nothing.
    @MainActor static func fit(_ scroll: UIScrollView) {
        UIView.animate(withDuration: 0.3, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState, .curveEaseInOut]) {
            scroll.setZoomScale(scroll.minimumZoomScale, animated: false)
        }
    }
}

/// A diagram the card wrote out (`DRAWING_SOURCE_PREFIX`): its typefaces go inside it, since a picture loads nothing.
enum CardDrawing {
    static let prefix = "data:image/svg+xml;charset=utf-8,"
    @MainActor static func withFaces(_ source: String, assets: CardAssets) async -> String {
        guard source.hasPrefix(prefix), let markup = String(source.dropFirst(prefix.count)).removingPercentEncoding,
              let pattern = try? NSRegularExpression(pattern: "app-frame://fonts/([a-z0-9-]+\\.woff2)") else { return source }
        let whole = NSRange(markup.startIndex..., in: markup)
        var faces: [String: String] = [:]
        for match in pattern.matches(in: markup, range: whole) {
            guard let range = Range(match.range, in: markup), faces[String(markup[range])] == nil,
                  let url = URL(string: String(markup[range])),
                  let face = try? await assets.load(url), face.1 == "font/woff2" else { continue }
            faces[String(markup[range])] = "data:font/woff2;base64,\(face.0.base64EncodedString())"
        }
        var embedded = markup
        for (address, face) in faces { embedded = embedded.replacingOccurrences(of: address, with: face) }
        return "data:image/svg+xml;base64,\(Data(embedded.utf8).base64EncodedString())"
    }
}

/// No script, native handler, filesystem URL, external page or shared website data in a picture viewer.
private struct PassiveCardMedia: UIViewRepresentable {
    let source: String
    let session: ReadOnlySession
    var zoom: CardMediaZoom? = nil
    var close: (() -> Void)? = nil
    func makeCoordinator() -> Coordinator { Coordinator(session: session) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.setURLSchemeHandler(context.coordinator.assets, forURLScheme: "app-frame")
        let view = FittingWebView(frame: .zero, configuration: configuration)
        view.allowsLinkPreview = false
        view.navigationDelegate = context.coordinator
        view.isOpaque = false; view.backgroundColor = .clear; view.accessibilityIdentifier = "card-picture"
        context.coordinator.view = Views.next()
        view.scrollView.backgroundColor = .clear
        if zoom != nil {
            // This double-tap goes to the picture's own size where tapped; WebKit's own one waits for it to fail (below).
            let twice = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTapped(_:)))
            twice.numberOfTapsRequired = 2
            twice.delegate = context.coordinator
            view.addGestureRecognizer(twice)
            let down = UISwipeGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.swipedDown(_:)))
            down.direction = .down
            down.delegate = context.coordinator
            view.addGestureRecognizer(down)
        }
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.zoom = zoom
        context.coordinator.close = close
        // The page draws its own background, so a color theme picked while it shows loads it again in the new colors.
        let theme = context.environment.phoneColorTheme
        guard context.coordinator.source != source || context.coordinator.theme != theme else { return }
        context.coordinator.source = source
        context.coordinator.theme = theme
        let drawing = zoom?.drawing == true
        let assets = context.coordinator.assets
        context.coordinator.loading?.cancel()
        context.coordinator.loading = Task { @MainActor in
            let shown = drawing ? await CardDrawing.withFaces(source, assets: assets) : source
            guard !Task.isCancelled else { return }
            view.loadHTMLString(Self.page(shown, zoom: zoom, theme: theme), baseURL: nil)
            context.coordinator.loads += 1
            Views.witness(view, number: context.coordinator.view, loads: context.coordinator.loads)
        }
    }
    /// Counts the viewer's views since launch. Under the isolated phone test alone, each view carries its number and
    /// its page loads as its accessibility value, so a journey reading it at any moment learns whether the picture
    /// shown was swapped for another view or loaded again since it last looked; no person's view carries it.
    @MainActor enum Views {
        private static var made = 0
        static func next() -> Int { made += 1; return made }
        static func witness(_ view: WKWebView, number: Int, loads: Int) {
            #if targetEnvironment(simulator)
            if ProcessInfo.processInfo.environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1" {
                view.accessibilityValue = "view \(number), load \(loads)" // i18n-exempt: read by the phone test alone
            }
            #endif
        }
    }
    /// Fitted at first: a drawing fills the screen, a picture never grows past its own pixels. Pinch runs from fitted to 8x.
    private static func page(_ source: String, zoom: CardMediaZoom?, theme: String?) -> String {
        let escaped = source.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "<", with: "&lt;")
        let element = "<img alt=\"Card picture\" src=\"\(escaped)\"\(zoom?.drawing == true ? " class=\"drawing\"" : "")>"
        let viewport = zoom == nil ? "width=device-width,initial-scale=1"
            : "width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=\(Int(CardMediaZoom.deepest))"
        return """
        <!doctype html><html><head><meta name="viewport" content="\(viewport)">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: app-frame://images app-frame://media; media-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
        <style>html,body{margin:0;height:100%;background:\(css(.light, theme))}@media(prefers-color-scheme:dark){html,body{background:\(css(.dark, theme))}}html{touch-action:manipulation}body{display:flex;align-items:center;justify-content:center}img,video{max-width:100%;max-height:100%;object-fit:contain}img.drawing{width:100%;height:100%}</style>
        </head><body>\(element)</body></html>
        """
    }
    /// The viewer's own background, drawn by the page itself: while zoomed, WebKit keeps a copy of the whole page drawn
    /// at the fitted size under the zoomed tiles, and a page with no background lets that stretched copy show through as
    /// a blurred second edge on every line and word.
    private static func css(_ style: UIUserInterfaceStyle, _ theme: String?) -> String {
        let color = UIColor(PhoneTheme.background).resolvedColor(with: UITraitCollection {
            $0.userInterfaceStyle = style
            $0[PhoneColorThemeTrait.self] = theme
        })
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        return "rgb(\(Int((r * 255).rounded())),\(Int((g * 255).rounded())),\(Int((b * 255).rounded())))"
    }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.loading?.cancel(); view.stopLoading(); coordinator.assets.cancel()
    }
    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, UIGestureRecognizerDelegate {
        let assets: CardAssets
        var source: String?
        var theme: String?
        var zoom: CardMediaZoom?
        var close: (() -> Void)?
        var loading: Task<Void, Never>?
        /// This view's place among the views made since launch, and how many pages it has loaded.
        var view = 0
        var loads = 0
        init(session: ReadOnlySession) { assets = CardAssets(session: session) }
        /// Fitted: to its own size, centred where tapped. Zoomed: back to fitted, as Photos does.
        @objc func doubleTapped(_ gesture: UITapGestureRecognizer) {
            guard let view = gesture.view as? WKWebView, let zoom else { return }
            let scroll = view.scrollView
            if scroll.zoomScale > scroll.minimumZoomScale + 0.01 { CardMediaZoom.fit(scroll); return }
            // WebKit keeps its zooming view to itself, so the tap is read in the scroll view and divided by the
            // current zoom, the zooming view's own units.
            let scale = zoom.doubleTapScale(room: scroll.bounds.size)
            let tapped = gesture.location(in: scroll)
            let point = CGPoint(x: tapped.x / scroll.zoomScale, y: tapped.y / scroll.zoomScale)
            let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
            scroll.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height),
                        animated: true)
        }
        /// A swipe down while fitted closes the viewer; zoomed, the drag pans instead.
        @objc func swipedDown(_ gesture: UISwipeGestureRecognizer) {
            guard let view = gesture.view as? WKWebView, view.scrollView.zoomScale <= view.scrollView.minimumZoomScale + 0.01 else { return }
            close?()
        }
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
        /// The page's touch-action turns WebKit's own double-tap zoom off only once the page answers each tap, so a page busy
        /// with something else let WebKit's fire on the same double-tap as this one, and the next swipe down never reached
        /// the viewer. WebKit's double-tap waits for this one to fail instead, however late the page answers.
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            guard let mine = gestureRecognizer as? UITapGestureRecognizer, mine.numberOfTapsRequired == 2,
                  let theirs = other as? UITapGestureRecognizer, theirs !== mine, theirs.numberOfTapsRequired == 2,
                  theirs.numberOfTouchesRequired == 1, let web = mine.view, let view = theirs.view else { return false }
            return view.isDescendant(of: web)
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            decisionHandler(navigationAction.request.url?.absoluteString == "about:blank" && navigationAction.navigationType == .other ? .allow : .cancel)
        }
    }
}

/// Turning the device refits the picture: a new size starts fitted again.
private final class FittingWebView: WKWebView {
    private var laidOut: CGSize = .zero
    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != laidOut else { return }
        let first = laidOut == .zero
        laidOut = bounds.size
        if !first { scrollView.setZoomScale(scrollView.minimumZoomScale, animated: false) }
    }
}

/// AVFoundation's resource loader is a byte reader, not a URL fetcher. Nothing is written to disk.
// The delegate is registered exclusively on the main queue below.
@MainActor final class MemoryCardRecording: NSObject, @preconcurrency AVAssetResourceLoaderDelegate {
    private let bytes: Data
    private let onCall: @MainActor () -> Bool
    private let ready: @MainActor (_ sounding: Bool) async -> Void
    private let end: @MainActor () -> Void
    private var watch: NSKeyValueObservation?
    lazy var player: AVPlayer = {
        let asset = AVURLAsset(url: URL(string: "infinitary-recording://local/clip.mp4")!, options: [
            AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
        ])
        asset.resourceLoader.setDelegate(self, queue: .main)
        let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        player.allowsExternalPlayback = false
        return player
    }()
    /// `ready` and `end` reach the phone's sound session, which a test keeps count of instead.
    init(bytes: Data, onCall: @escaping @MainActor () -> Bool,
         ready: @escaping @MainActor (_ sounding: Bool) async -> Void = CardSound.Output.ready(sounding:),
         end: @escaping @MainActor () -> Void = CardSound.Output.endSession) {
        self.bytes = bytes; self.onCall = onCall; self.ready = ready; self.end = end
    }
    /// Runs before the player shows, so whatever starts it, its own button included, is heard from the first word with the
    /// silent switch on. The system player takes the sound as it plays; only its pause, at the end or a close too, is
    /// watched to let the sound go. A call owns the sound session while it is on, so the recording leaves it as it is.
    func readySound() async {
        let sounding = (try? await player.currentItem?.asset.loadTracks(withMediaType: .audio))?.isEmpty == false
        if sounding {
            // AVPlayer tells its observers on the main thread.
            watch = player.observe(\.timeControlStatus) { [weak self] player, _ in
                MainActor.assumeIsolated {
                    if let self, player.timeControlStatus == .paused, !self.onCall() { self.end() }
                }
            }
        }
        guard !onCall() else { return }
        // Letting the recording's sound go would cut a clip still playing in the card's strip.
        if sounding { CardSound.shared.stop() }
        await ready(sounding)
    }
    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if let information = request.contentInformationRequest {
            information.contentType = UTType.mpeg4Movie.identifier
            information.contentLength = Int64(bytes.count)
            information.isByteRangeAccessSupported = true
        }
        if let data = request.dataRequest {
            let start = data.currentOffset
            guard start >= 0, start <= bytes.count else { request.finishLoading(with: PhoneError.invalidReply); return true }
            let end = data.requestsAllDataToEndOfResource ? bytes.count : min(bytes.count, Int(start) + data.requestedLength)
            data.respond(with: bytes.subdata(in: Int(start)..<end))
        }
        request.finishLoading(); return true
    }
}

struct CardRecordingPlayer: UIViewControllerRepresentable {
    let recording: MemoryCardRecording
    let play: Bool
    /// Keeps the recording, and so its watch on the player, until the close has paused it.
    func makeCoordinator() -> MemoryCardRecording { recording }
    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = recording.player
        controller.allowsPictureInPicturePlayback = false
        controller.view.accessibilityIdentifier = "card-recording"
        if play { recording.player.play() }
        return controller
    }
    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {}
    static func dismantleUIViewController(_ controller: AVPlayerViewController, coordinator: MemoryCardRecording) {
        controller.player?.pause(); controller.player = nil
    }
}

/// INF-3881: one of a card's parts, such as the map, live and filling the screen: the same body read-only, opened where the
/// part stood in the card. A drag moves it, a pinch zooms and a tap chooses, all the part's own; Done hands back where it
/// stands now, so the card's part follows.
struct CardDiagramCover: View {
    let host: CardWebHost
    @State private var cover: CardWebHost
    @Environment(\.dismiss) private var dismiss
    init(host: CardWebHost, request: PhoneJSON, session: ReadOnlySession) {
        self.host = host
        _cover = State(initialValue: CardWebHost(card: host.card, session: session, fill: .array([]), part: .cover, covering: request))
    }
    var body: some View {
        NavigationStack {
            Group {
                if let failure = cover.failure { Text(failure).foregroundStyle(PhoneTheme.warning).padding() }
                else { CardWebView(host: cover) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(PhoneTheme.background)
            .phoneTitle(PhoneMessages.phoneMediaTitleDiagram())
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(PhoneMessages.phoneCommonDone()) { close() } } }
        }
    }
    private func close() {
        if let place = cover.place { host.handBack(place) }
        dismiss()
    }
}
