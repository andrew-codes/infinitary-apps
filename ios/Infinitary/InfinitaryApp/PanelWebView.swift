import CryptoKit
import InfinitaryKit
import Observation
import SwiftUI
@preconcurrency import WebKit

/// INF-3830 piece 2: one of the captain's panels, drawn on the phone (docs/ios.md, "Panels"). A separate, nonpersistent
/// web process holds a trusted parent page (`PanelHost.generated.js`, built from ios/Infinitary/CardRuntime/panelHost.ts),
/// which frames the panel's own code in a sandboxed frame at its own host. Native code serves that frame only the
/// panel's own files and the library they were built for, each pinned in its import map, and passes the parent page's
/// asks to the computer only on the channels `PhonePanelRequest` lists. Neither realm reaches the network.
/// Piece 3: the same host draws one of the panel's cards on Home (`card`), and both pages' card actions and pointing
/// reach the panels model through `onCards` and `onPoint`, which hold the cards and open the task.
@MainActor @Observable final class PanelWebHost: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    enum Stand: Equatable {
        case loading
        case drawn
        /// Its files could not be used: the sentence after "This panel could not be opened."
        case couldNotOpen(String)
        /// Its page stopped again in view, so the panel offers Retry (`PhonePanelStops`).
        case unresponsive
    }

    private(set) var stand: Stand = .loading
    /// The height its content asks for, in points; a fill panel takes the column's room instead. Until it reports one,
    /// the view keeps the card frame's starting height, so WebKit never treats the frame as out of sight before it draws.
    private(set) var contentHeight: CGFloat = 48
    /// A panel whose own code decides whether it shows (`rail.show`) hides until it says so.
    private(set) var decidedShown = false
    /// Its code has said whether it shows, one way or the other.
    private var said = false
    /// Counts the panel's pages, so the column makes a new view for a remounted one.
    private(set) var generation = 0
    private(set) var panel: PhonePanel
    /// Set when this page draws one of the panel's cards on Home.
    private(set) var card: PhonePanelCardEntry?
    /// The page's card actions (`cards.emit`, `cards.close`, `cards.open`, `card.keep`), answered by the panels model.
    var onCards: ((PhoneJSON) throws(PhoneRequestError) -> PhoneJSON)?
    /// The page's pointing at a task or a card, answered by the panels model with whether it happened.
    var onPoint: ((PhoneJSON) -> Bool)?
    /// The file the page's `files.show` reads and the system viewer shows (docs/ios.md, "Files a panel shows"): its read
    /// stops and its copy goes with this page.
    let files = PhoneCardFileOpening()
    private let session: ReadOnlySession
    /// The name of the computer the panel's page runs on, which a file still on its way names.
    var computer: String { session.mac.name }
    private let library: (String) async throws(PhonePanelFailure) -> PhonePanelLibrary
    /// One of the app's own panels' files by id and version, kept on the device (`PhonePanelsModel.appFiles`).
    private let appFiles: (String, String) async throws(PhonePanelFailure) -> PhonePanelFiles
    private let mount = (0..<16).map { _ in String("0123456789abcdef".randomElement()!) }.joined()
    private var view: WKWebView?
    /// INF-1208's direction C: a field in the page holds the software keyboard, so a foldable's pages bring the panel
    /// above the fold while it types (`phonePanelField`).
    private(set) var typing = false
    private var assets: PanelAssets?
    private var loading: Task<Void, Never>?
    private var input: PhoneJSON?
    private var theme = "light"
    /// The color theme the panel draws on `theme`, or none (docs/themes.md, "On the phone").
    private var colorTheme: PhoneDrawnTheme?
    /// The device's Text Size as a factor of the Mac's sizes (`PhoneTextSize`), which the page draws the panel at.
    private var textScale = 1.0
    private var collapsed: Bool
    private var shown = false
    /// Whether the app is active, which the page itself never hears: WebKit hides it from the page as it hides the app.
    private var active = false
    /// The presses of its header buttons that ask the panel, counted per button.
    private var asks: [String: Int] = [:]
    /// INF-2820 piece 2: the phone's project focus, which a page that reads the board hears as `view.focusedProjectId`.
    private var focusedProjectId: String?
    /// What a stop of its page comes to: drawn afresh now or once it shows, or Retry.
    private var stops = PhonePanelStops()
    /// The pushes its page has not heard while nobody saw it.
    private var hold = PhonePanelHold()
    @ObservationIgnored private lazy var handover = PhonePanelHandover { [weak self] list in
        guard let self, stand == .drawn, let view else { return }
        // One call however many there are, so the page's reads run once for them all. Text, not a value: WebKit copies a
        // value's every member on the main thread.
        view.callAsyncJavaScript("window.phonePanel.pushes(JSON.parse(list))", arguments: ["list": list], in: nil, in: .page, completionHandler: nil)
    }
    /// What its page last said it holds, and whether that may still show.
    private var words = PhonePanelSaid()
    /// What its folded header shows now: nothing once the words are too old to count as current.
    private(set) var summary: PhonePanelSummary?
    private var summaryEnds: Task<Void, Never>?
    /// The granted settings its page was mounted with (`PhonePanel.grantedChanges`): a page holds them in its frame's
    /// config, so a change of grant mounts it again; nil before its first load.
    private var granted: [String]?
    /// The captain's tap in its page went to the computer as the panel's press, so a page sends it once; a send that
    /// failed, as one out of reach does, lets the next tap send it again.
    private var pressSent = false

    init(panel: PhonePanel, card: PhonePanelCardEntry? = nil, session: ReadOnlySession, collapsed: Bool,
         appFiles: @escaping (String, String) async throws(PhonePanelFailure) -> PhonePanelFiles,
         library: @escaping (String) async throws(PhonePanelFailure) -> PhonePanelLibrary) {
        self.panel = panel; self.card = card; self.session = session; self.collapsed = collapsed
        focusedProjectId = session.projectFocus
        self.appFiles = appFiles; self.library = library
    }

    /// The panel's one view: made the first time it is asked for, then the same view.
    func makeView(theme: String, colorTheme: PhoneDrawnTheme?) -> WKWebView {
        if let view { updateTheme(theme, colorTheme: colorTheme); return view }
        self.theme = theme
        self.colorTheme = colorTheme
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        // A panel the captain has pressed in before may start sound on its page with no tap, as the desktop hands such a
        // panel's frame the window's press (docs/live-prototype-security.md, "Sound"). WebKit reads the rule only as the
        // view is made, so a press counts from the panel's next page on, and the page tapped keeps its own rule.
        configuration.mediaTypesRequiringUserActionForPlayback = panel.playsUntapped(card: card != nil) ? [] : .all
        let assets = PanelAssets(mount: mount)
        self.assets = assets
        configuration.setURLSchemeHandler(assets, forURLScheme: "app-frame")
        // Through a weak proxy: WebKit keeps its handler, so the host itself would keep its own page alive after the column lets it go.
        configuration.userContentController.addScriptMessageHandler(PanelHostHandler(self), contentWorld: .page, name: "panelHost")
        if card != nil {
            // INF-6926: a card's text box is revealed in the card's own scroller, with a margin under the whole box.
            configuration.userContentController.addUserScript(CardFocus.script)
            configuration.userContentController.add(CardFocusReader(), contentWorld: CardFocus.world, name: CardFocus.handler)
        }
        let view = PhoneTypingWebView(frame: .zero, configuration: configuration)
        view.revealsTyping = card != nil
        view.onTyping = { [weak self] typing in self?.typing = typing }
        view.allowsLinkPreview = false
        view.navigationDelegate = self; view.uiDelegate = self
        view.isOpaque = false; view.backgroundColor = .clear; view.scrollView.backgroundColor = .clear
        // The column's scroller is the only one: a content panel is as tall as it draws, a fill panel scrolls inside itself.
        view.scrollView.isScrollEnabled = false
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.minimumZoomScale = 1; view.scrollView.maximumZoomScale = 1
        view.accessibilityIdentifier = card.map { "panel-card-body-\(panel.id)-\($0.id)" } ?? "panel-body-\(panel.id)"
        // A collapsed panel's view stays in the column, since WebKit pauses the page of a view outside a window. UIKit
        // keeps a hidden view from VoiceOver, touches and the keyboard's focus while its page runs on.
        view.isHidden = collapsed
        // INF-1337: the column's scroller moves this whole view with the finger, which the page cannot tell.
        view.addGestureRecognizer(PressMoveWatch(moved: { [weak self] in self?.pressMoved() }, tapped: { [weak self] in self?.tapped() }))
        self.view = view
        stops.made()
        load()
        return view
    }

    /// Reads the panel's files and its library, then loads the parent page, which mounts it once loaded.
    private func load() {
        loading?.cancel()
        stand = .loading
        let panel = panel
        let card = card
        let granted = panel.grantedChanges(on: session.panelChangesOn)
        self.granted = granted
        loading = Task { [weak self] in
            guard let self else { return }
            do throws(PhonePanelFailure) {
                guard let version = panel.frame?.version else { throw .notServed }
                let files: PhonePanelFiles
                if panel.isApp { files = try await appFiles(panel.id, version) } else {
                    let answer: PhoneJSON
                    do {
                        answer = try await session.panelAsk(.pluginsFiles, [.object([
                            "source": .string(panel.filesSource), "id": .string(panel.id), "version": .string(version),
                        ])])
                    } catch { throw .unreadable }
                    files = try PhonePanelFiles.read(answer)
                }
                let library = try await self.library(files.builtFor)
                guard !Task.isCancelled else { return }
                assets?.serve(library: library.files, files: files.files)
                var fields: [String: PhoneJSON] = [
                    "mount": .string(mount),
                    "language": .string(PhoneWords.language),
                    "panel": .object([
                        "id": .string(panel.id), "source": .string(panel.filesSource), "title": .string(panel.shownTitle),
                        "size": .string(panel.size), "reads": .array(panel.reads.map(PhoneJSON.string)),
                        "sql": .array(panel.sql.map(PhoneJSON.string)), "moves": .bool(panel.moves),
                        "server": .bool(panel.server != nil), "decides": .bool(panel.ownPresence),
                        "settings": .array(granted.map(PhoneJSON.string)),
                    ]),
                    "lib": .object(library.files.mapValues { .string($0.integrity) }),
                    "files": .object(files.files.mapValues { .string($0.integrity) }),
                    "cardViews": .array((panel.cardViews ?? []).map(PhoneJSON.string)),
                ]
                if let card {
                    fields["card"] = .object([
                        "id": .string(card.id), "view": .string(card.view), "title": .string(card.title), "height": .string(card.height),
                        "data": card.data, "kept": card.kept, "revision": .number(Double(card.revision)),
                    ])
                }
                input = .object(fields)
                view?.loadHTMLString(Self.page, baseURL: nil)
            } catch {
                guard !Task.isCancelled else { return }
                stand = .couldNotOpen(error.sentence)
            }
        }
    }

    /// The parent page: it runs only the bundled catalog file and runtime, and frames only the panel's own host.
    private static let page = """
    <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src app-frame://runtime; style-src 'unsafe-inline'; frame-src app-frame:; base-uri 'none'; form-action 'none'">
    <style>html,body{margin:0;padding:0;background:transparent;height:100%}</style>
    <script src="app-frame://runtime/CardCatalog.generated.js"></script>
    <script src="app-frame://runtime/PanelHost.generated.js"></script></head><body></body></html>
    """

    /// The panel's own Try again after its page stopped: a fresh page, from the files read again.
    func retry() {
        stops.retry()
        remount()
    }

    private func remount() {
        close()
        generation += 1
    }

    private func follow(_ next: PhonePanelStops.Next) {
        switch next {
        case .redraw: remount()
        // The ended page's view keeps its place and height in the column, drawing nothing, until a new one takes it.
        case .wait: close()
        case .offerRetry: stand = .unresponsive
        }
    }

    /// Where the panel stands to the person now: a page that ended out of sight draws afresh once it shows.
    private func look() {
        let sight: PhonePanelStops.Sight = if !active { .hidden }
            else if card == nil, panel.ownPresence, !decidedShown { .deciding }
            else if !shown { .hidden }
            else { collapsed ? .header : .inView }
        // Before any later push, so the page hears them in order.
        if stops.see(sight) { remount() } else { catchUp(); confirm() }
    }

    /// The panel changed on the computer (a new version, a stop): a new version draws from its own files.
    func update(_ next: PhonePanel) {
        let reload = next.frame != panel.frame || (granted.map { $0 != next.grantedChanges(on: session.panelChangesOn) } ?? false)
        panel = next
        if reload { remount() }
        look()
    }

    /// The computer's welcome gave or took away a panel's setting changes: a page whose grant that changes mounts again.
    func regrant() {
        if let granted, granted != panel.grantedChanges(on: session.panelChangesOn) { remount() }
    }

    func close() {
        loading?.cancel(); loading = nil
        view?.configuration.userContentController.removeScriptMessageHandler(forName: "panelHost", contentWorld: .page)
        if card != nil {
            view?.configuration.userContentController.removeScriptMessageHandler(forName: CardFocus.handler, contentWorld: CardFocus.world)
        }
        assets?.cancel(); assets = nil
        view?.stopLoading(); view?.navigationDelegate = nil; view?.uiDelegate = nil; view = nil
        // What a self-deciding panel said stays through a remount, as the desktop keeps it until the panel leaves.
        input = nil; stand = .loading; hold.clear(); handover.clear()
        words.clear(); showSummary()
    }

    func updateTheme(_ theme: String, colorTheme: PhoneDrawnTheme?) {
        guard theme != self.theme || colorTheme != self.colorTheme else { return }
        self.theme = theme
        self.colorTheme = colorTheme
        guard stand == .drawn else { return }
        view?.evaluateJavaScript("window.phonePanel?.theme('\(theme == "dark" ? "dark" : "light")', \(PhoneDrawnTheme.script(colorTheme)))",
                                 completionHandler: nil)
    }

    /// The finger on the panel moved on the screen farther than a press may: the page leaves that press to WebKit.
    private func pressMoved() {
        guard stand == .drawn else { return }
        view?.evaluateJavaScript("window.phonePanel?.pressMoved()", completionHandler: nil)
    }

    /// The captain tapped the panel's page: the panel's first tap goes to the computer, which keeps it as the panel's
    /// press (`inf:plugins:pressed`) and serves it on the panel's entry, so its later pages are drawn with sound.
    private func tapped() {
        guard stand == .drawn, !pressSent, panel.sendsPress(card: card != nil, kept: session.keepsPanelPresses) else { return }
        pressSent = true
        let session = session
        let id = panel.id
        Task { [weak self] in
            do { _ = try await session.panelAsk(.pluginsPressed, [.string(id)]) } catch { self?.pressSent = false }
        }
    }

    /// The device's Text Size: a page not yet mounted takes it with its mount, and a shown one redraws at it in place.
    func updateTextScale(_ scale: Double) {
        guard scale != textScale else { return }
        textScale = scale
        view?.callAsyncJavaScript("window.phonePanel?.textScale(value)", arguments: ["value": scale], in: nil, in: .page, completionHandler: nil)
    }

    /// Folded, or on a tab that is not showing: its page keeps running and is never stopped for missed pings.
    func setState(collapsed: Bool, shown: Bool, active: Bool) {
        guard collapsed != self.collapsed || shown != self.shown || active != self.active else { return }
        // Its view stays in the column out of view: no keyboard stays up for a field nobody sees.
        if collapsed, !self.collapsed { view?.endEditing(true) }
        let opened = !collapsed && self.collapsed
        self.collapsed = collapsed; self.shown = shown; self.active = active
        view?.isHidden = collapsed
        // WebKit tells VoiceOver where a page's words stood at the page's last frame, and the column may have moved since.
        if opened { view?.evaluateJavaScript("requestAnimationFrame(() => {}); 0", completionHandler: nil) }
        look()
        // Told on the app's return too: the page's answer says its process is still running.
        tellState()
    }

    /// A header button that asks the panel was pressed: its page hears the press as one more on that button.
    func ask(_ button: String) {
        asks[button, default: 0] += 1
        tellState()
    }

    /// The card this page draws was put up again or kept its place: its page hears the new data, revision and place.
    func setCard(_ next: PhonePanelCardEntry) {
        guard let card, card != next else { return }
        self.card = next
        guard stand == .drawn, let value = try? next.state.foundation else { return }
        view?.callAsyncJavaScript("window.phonePanel.card(value)", arguments: ["value": value], in: nil, in: .page, completionHandler: nil)
    }

    func setFocus(_ focus: String?) {
        guard focus != focusedProjectId else { return }
        focusedProjectId = focus
        tellState()
    }

    private func tellState() {
        guard stand == .drawn, let view else { return }
        view.callAsyncJavaScript("window.phonePanel.state(value)", arguments: ["value": [
            "collapsed": collapsed, "shown": shown, "asks": asks, "focusedProjectId": focusedProjectId ?? NSNull(),
        ] as [String: Any]], in: nil, in: .page) { [weak self] result in
            if case .success = result, let self, view === self.view { self.stops.answered() }
        }
    }

    private var hearsNow: Bool { PhonePanelHold.hears(stops.sight, said: said) }
    private var takesTurns: Bool { card == nil && PhonePanelHold.takesTurns(stops.sight, actsOutOfSight: panel.actsOutOfSight) }

    /// The computer's pushes, one live or a replay's in order: the ones its panel hears reach the page now, or its hold
    /// notes them.
    func hear(_ pushes: [PhonePanelPush]) {
        guard stand == .drawn else { return }
        let own = pushes.filter(panel.hears)
        guard !own.isEmpty else { return }
        if hearsNow { words.handed(); handover.pushes(own) } else { hold.miss(own, keep: takesTurns) }
    }

    /// One of the panels' turns (`PhonePanelHold.turnSeconds`): a page in view takes any reread that waited for reach.
    func take(turn: Int) {
        let keepsItselfOff = panel.ownPresence && said && !decidedShown
        if hearsNow || PhonePanelHold.handsOver(turn: turn, keepsItselfOff: keepsItselfOff, in: stops.sight) { catchUp() }
        confirm()
    }

    /// Hands the page what it missed.
    private func catchUp() {
        guard stand == .drawn else { return }
        switch hold.take(hears: hearsNow, takesTurns: takesTurns, inReach: session.contact == "in-reach") {
        case .nothing: break
        case .pushes(let missed): words.handed(); handover.pushes(missed)
        case .reread: words.handed(); handover.then { [weak self] in self?.reread() }
        }
    }

    /// Holds what the page said as current, or asks it to say when all it was handed is drawn (`PhonePanelSaid`).
    private func confirm() {
        guard card == nil, stand == .drawn else { return }
        if let mark = words.confirm(in: stops.sight, current: session.readsCurrent, heard: session.heard) {
            // Behind the pushes still being written, or the page would answer before it hears them.
            handover.then { [weak self] in
                self?.view?.evaluateJavaScript("window.phonePanel?.settle(\(mark))", completionHandler: nil)
            }
        }
        showSummary()
    }

    private func showSummary() {
        let now = ContinuousClock.now
        let next = words.shown(at: now)
        if next != summary { summary = next }
        summaryEnds?.cancel()
        summaryEnds = next == nil ? nil : words.until.map { until in
            Task { [weak self] in
                guard (try? await Task.sleep(until: until, clock: .continuous)) != nil else { return }
                self?.showSummary()
            }
        }
    }

    /// The phone reloaded what it held: every read the page made runs again, once it shows.
    func resync() {
        guard stand == .drawn else { return }
        hold.missReload()
        if hearsNow { catchUp() }
    }

    /// What the phone holds became the computer's now again, as after it was out of reach: a folded header takes what its
    /// page missed at once, since its words may have run out meanwhile.
    func current() {
        guard stops.sight == .header else { return }
        catchUp(); confirm()
    }

    private func reread() {
        view?.evaluateJavaScript("window.phonePanel?.resync()", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === view, case .object(var fields)? = input else { return }
        fields["theme"] = .string(theme); fields["colorTheme"] = colorTheme?.frameValue ?? .null; fields["collapsed"] = .bool(collapsed); fields["textScale"] = .number(textScale)
        fields["focusedProjectId"] = focusedProjectId.map(PhoneJSON.string) ?? .null
        do {
            webView.callAsyncJavaScript("await window.phonePanel.mount(input)", arguments: ["input": try PhoneJSON.object(fields).foundation],
                                       in: nil, in: .page) { [weak self] result in
                guard let self, webView === self.view else { return }
                if case .failure = result { self.stand = .couldNotOpen(PhonePanelFailure.unreadable.sentence); return }
                self.stand = .drawn
                self.tellState()
                self.confirm()
            }
        } catch { stand = .couldNotOpen(PhonePanelFailure.unreadable.sentence) }
    }

    /// The channels the parent page may ask on: what the panel reads and does, never the files, the list, the status
    /// mark's buttons or the captain's press, which native code asks for itself.
    private static let pageAsks = Set(PhonePanelRequest.allCases).subtracting([
        .pluginsFiles, .pluginsLibrary, .pluginsRetry, .pluginsUpdate, .pluginsAllow, .pluginsAskAgain, .pluginsAskFirstmate, .pluginsPersonalList,
        .shellPreferences, .pluginsAppPanels, .pluginsAppPanelFiles, .pluginsKeptFile, .pluginsPressed,
    ])

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        // The sandboxed frame can see WebKit's handler too. It may NEVER call the native host directly.
        guard message.frameInfo.isMainFrame, message.webView === view,
              let payload = try? PhoneJSON.read(message.body), let type = payload["type"].text else {
            // i18n-exempt: a refusal to a frame that may never call the host, not shown
            replyHandler(nil, "This frame has no native access."); return
        }
        switch type {
        case "loaded": replyHandler(true, nil)
        case "hash":
            let scripts = payload["scripts"].list.compactMap(\.text)
            guard scripts.reduce(0, { $0 + $1.utf8.count }) <= 262_144 else { replyHandler(nil, PhoneMessages.phonePanelWebTooLarge()); return }
            replyHandler(scripts.map { PhonePanelFile.pin(Data($0.utf8)) }, nil)
        case "document":
            guard let body = payload["body"].text, let csp = payload["csp"].text, body.utf8.count <= 1_048_576 else {
                replyHandler(nil, PhoneMessages.phonePanelWebTooLarge()); return
            }
            assets?.document = (Data(body.utf8), csp)
            replyHandler(true, nil)
        case "height", "drawn":
            contentHeight = max(1, min(20_000, payload["height"].numeric ?? 1))
            replyHandler(true, nil)
        case "shown":
            let shown = payload["shown"] == .bool(true)
            // A panel may say it again after each of its reads, which moves nothing and asks for no hand-over of its own.
            if !said || shown != decidedShown {
                decidedShown = shown; said = true
                look()
            }
            replyHandler(true, nil)
        case "summary":
            words.say(PhonePanelSummary.read(payload["parts"].list)); showSummary()
            replyHandler(true, nil)
        case "settled":
            if let mark = payload["mark"].numeric { words.answered(Int(mark)); showSummary() }
            replyHandler(true, nil)
        case "unresponsive":
            follow(stops.stopped())
            replyHandler(true, nil)
        case "steady":
            stops.steady()
            replyHandler(true, nil)
        case "cards":
            guard let onCards else { replyHandler(nil, PhoneMessages.phonePanelWebCannotDo()); return }
            let answer: PhoneJSON
            do throws(PhoneRequestError) { answer = try onCards(payload) }
            catch { replyHandler(nil, error.words); return }
            replyHandler((try? answer.foundation) ?? NSNull(), nil)
        case "point":
            replyHandler(onPoint?(payload) ?? false, nil)
        case "files":
            // The page asks only after the captain's own tap; native code reads the file, so no byte reaches the page.
            guard payload["op"].text == "show", let id = payload["id"].text, panel.filesSource == "yours", panel.server != nil else {
                replyHandler(false, nil); return
            }
            let panelID = panel.id
            let session = session
            files.startKept(id, read: { offset in
                try await session.panelAsk(.pluginsKeptFile, [.string(panelID), .string(id), .number(Double(offset))])
            }, answer: { replyHandler($0, nil) })
        case "ask":
            guard let name = payload["channel"].text, let channel = PhonePanelRequest(rawValue: name), Self.pageAsks.contains(channel),
                  owns(channel, payload["args"].list) else {
                replyHandler(nil, PhoneMessages.phonePanelWebCannotAsk()); return
            }
            let args = payload["args"].list
            Task {
                do { replyHandler(try await session.panelAsk(channel, args).foundation, nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        default: replyHandler(nil, PhoneMessages.phonePanelWebCannotDo())
        }
    }

    /// An ask that names a panel names this one: its own background work, integrations, store and setting change. A
    /// setting change goes only from a page handed a grant, and a task move or pin only from a panel that moves tasks.
    private func owns(_ channel: PhonePanelRequest, _ args: [PhoneJSON]) -> Bool {
        switch channel {
        case .pluginsInvoke, .pluginsIntegrations: args.first?.text == panel.id
        case .pluginsDb: args.first?["extensionId"].text == panel.id
        case .pluginsSettingsChange: args.first?.text == panel.id && granted?.isEmpty == false
        case .taskRun, .taskPin: panel.moves
        default: true
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? ""
        let main = navigationAction.targetFrame?.isMainFrame ?? true
        // Only the parent page, and in it the panel's own document. Even a meta refresh cannot leave either.
        let allowed = main ? url == "about:blank" && navigationAction.navigationType == .other : url == "app-frame://panel-\(mount)/"
        decisionHandler(allowed ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView === view { follow(stops.ended()) } }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
}

/// The page's one way to the host, holding it weakly, so letting go of a panel's host closes its page and process.
@MainActor private final class PanelHostHandler: NSObject, WKScriptMessageHandlerWithReply {
    private weak var host: PanelWebHost?
    init(_ host: PanelWebHost) { self.host = host }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        // i18n-exempt: a refusal to a page whose host is already gone, never drawn
        guard let host else { replyHandler(nil, "This panel is closed."); return }
        host.userContentController(userContentController, didReceive: message, replyHandler: replyHandler)
    }
}

/// Serves one panel's page everything it loads, from memory: the bundled runtime and fonts, the library files and the
/// panel's own files, each checked against its pin before it arrived here, and the panel's document. Nothing else.
@MainActor final class PanelAssets: NSObject, WKURLSchemeHandler {
    private let mount: String
    private var library: [String: PhonePanelFile] = [:]
    private var files: [String: PhonePanelFile] = [:]
    var document: (Data, String)?
    private var live: Set<ObjectIdentifier> = []

    init(mount: String) { self.mount = mount }
    func serve(library: [String: PhonePanelFile], files: [String: PhonePanelFile]) { self.library = library; self.files = files }
    func cancel() { live.removeAll(); library = [:]; files = [:]; document = nil }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) { live.remove(ObjectIdentifier(urlSchemeTask)) }
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, urlSchemeTask.request.httpMethod == "GET", let (data, headers) = load(url) else {
            urlSchemeTask.didFailWithError(PhoneError.invalidReply); return
        }
        var fields = ["Content-Length": String(data.count), "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff"]
        fields.merge(headers) { _, new in new }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: fields)!
        urlSchemeTask.didReceive(response); urlSchemeTask.didReceive(data); urlSchemeTask.didFinish()
    }

    private func load(_ url: URL) -> (Data, [String: String])? {
        guard url.scheme == "app-frame", url.user == nil, url.password == nil, url.port == nil,
              url.query == nil, url.fragment == nil, let host = url.host else { return nil }
        let path = String(url.path.dropFirst())
        guard !path.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else { return nil }
        let script = ["Content-Type": "text/javascript"]
        switch host {
        // The catalog file first, which the host reads the catalog and the language it sets from.
        case "runtime" where path == "CardCatalog.generated.js" || path == "PanelHost.generated.js":
            guard let file = Bundle.main.url(forResource: String(path.dropLast(3)), withExtension: "js"),
                  let data = try? Data(contentsOf: file) else { return nil }
            return (data, script)
        case "fonts" where path.range(of: "^[a-z0-9-]+\\.woff2$", options: .regularExpression) != nil:
            guard let file = Bundle.main.url(forResource: String(path.dropLast(6)), withExtension: "woff2"),
                  let data = try? Data(contentsOf: file) else { return nil }
            return (data, ["Content-Type": "font/woff2"])
        case "lib":
            guard let file = library[path] else { return nil }
            return (file.data, ["Content-Type": Self.type(of: path)])
        case "panel-\(mount)":
            if path.isEmpty {
                guard let (body, csp) = document else { return nil }
                // i18n-exempt: a media type the web view reads, not shown
                return (body, ["Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp])
            }
            guard let file = files[path] else { return nil }
            return (file.data, ["Content-Type": Self.type(of: path)])
        default: return nil
        }
    }

    private static func type(of path: String) -> String {
        switch (path as NSString).pathExtension.lowercased() {
        case "mjs", "js": "text/javascript"
        case "css": "text/css"
        case "json": "application/json"
        case "svg": "image/svg+xml"
        case "png": "image/png"
        case "woff2": "font/woff2"
        default: "application/octet-stream"
        }
    }
}

extension UIView {
    /// The view in this one's subtree that holds the keyboard's focus, if any.
    func phoneFirstResponder() -> UIView? {
        if isFirstResponder { return self }
        for child in subviews { if let found = child.phoneFirstResponder() { return found } }
        return nil
    }
}

/// The panel's view in the column, the one view its host keeps.
struct PanelWebView: UIViewRepresentable {
    let host: PanelWebHost
    let theme: String
    @Environment(\.phoneColorTheme) private var colorTheme
    @Environment(\.dynamicTypeSize) private var typeSize
    func makeUIView(context: Context) -> WKWebView {
        host.updateTextScale(PhoneTextSize.scale(for: typeSize))
        return host.makeView(theme: theme, colorTheme: PhoneDrawnTheme.shown(colorTheme, dark: theme == "dark"))
    }
    func updateUIView(_ view: WKWebView, context: Context) {
        host.updateTheme(theme, colorTheme: PhoneDrawnTheme.shown(colorTheme, dark: theme == "dark"))
        host.updateTextScale(PhoneTextSize.scale(for: typeSize))
    }
}
