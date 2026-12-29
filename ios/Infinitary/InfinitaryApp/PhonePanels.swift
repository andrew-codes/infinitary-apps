import InfinitaryKit
import Observation
import SwiftUI

/// INF-3830 piece 2, the captain's answers entry=tab and layout=column: the computer's panels on their own tab, drawn
/// one under another in the order its rails hold them (docs/ios.md, "Panels"). The tab shows only while the computer
/// serves panels to a phone (`panels-on-the-phone`) and has one a rail would draw. A panel whose own code decides whether
/// it shows (`rail.show`) runs out of sight and counts only once it says it shows (the captain's answer W3 (c)), so the
/// tab never opens on an empty column.
/// Piece 3: the model also holds the panels' cards on Home (`PhonePanelCards`), presses their header buttons, and turns a
/// panel's pointing into the phone's own ways of opening a task, a card or Settings, or starting a message
/// (`PhoneMessageContext`).
@MainActor @Observable final class PhonePanelsModel {
    /// The panels the column draws, in the rails' order.
    private(set) var panels: [PhonePanel] = []
    private(set) var hosts: [String: PanelWebHost] = [:]
    /// The folded panels, kept on this device for this computer, so a fold survives closing the app.
    private(set) var folded: Set<String>
    /// Whether the column is on the screen: a panel that is not runs on, out of sight, and is never stopped for it.
    var visible = false { didSet { if visible != oldValue { tellStates() } } }
    /// Whether the app is active, and whether Home shows its card: a page that ends while its panel or card is out of
    /// sight is drawn afresh once it shows (`PhonePanelStops`).
    var active = false { didSet { if active != oldValue { tellStates() } } }
    var homeVisible = false { didSet { if homeVisible != oldValue { tellStates() } } }
    /// INF-2820 piece 2: the phone's project focus, which every page hears in its view as a Mac window's panels do. A
    /// panel set to other projects leaves the column under it (`PhonePanelOrder.offForFocus`) and its page runs on out of
    /// sight, as a folded one's does, so All projects brings it back in its place with its fold.
    var focus: String? {
        didSet { if focus != oldValue { for host in pages { host.setFocus(focus) }; tellStates() } }
    }
    /// The status mark's presses on their way to the computer, by panel and button (`statusPress`).
    private(set) var pressing: Set<String> = []
    /// The panels' cards on Home, held on this phone only.
    private(set) var cards = PhonePanelCards()
    /// The page of the card Home shows. Only the shown card runs a page, as on the desktop: a card paged away from is
    /// born again from its kept place when it shows again.
    private(set) var cardHosts: [String: PanelWebHost] = [:]
    /// The entry Home shows, when it is one of the panels' cards.
    var shownCard: String? { didSet { if shownCard != oldValue { releaseCardPages() } } }

    private var session: ReadOnlySession
    private let context: PhoneMessageContext
    /// The captain's panels and the app's own the computer shows (INF-6295 piece A), as the column and the cards read them.
    private var all: [PhonePanel] { personal + app }
    private var personal: [PhonePanel] = []
    private var app: [PhonePanel] = []
    private var layout = PhonePanelLayout()
    private var libraries: [String: Task<PhonePanelLibrary, Error>] = [:]
    private var appPanelFiles: [String: Task<PhonePanelFiles, Error>] = [:]
    private let foldsKey: String

    init(session: ReadOnlySession, context: PhoneMessageContext) {
        self.session = session; self.context = context
        foldsKey = "panels.folded." + session.mac.deviceID
        folded = Set(UserDefaults.standard.stringArray(forKey: foldsKey) ?? [])
    }

    var available: Bool { session.servesPanels && !drawn.isEmpty }

    /// The panels the column draws: every panel, except one that decides for itself and has not said it shows, and one the
    /// project focus takes off.
    var drawn: [PhonePanel] { PhonePanelOrder.inFocus(panels, layout: layout, focus: focus).filter(counts) }
    /// The panels that decide for themselves and have not said they show: mounted out of sight until they do.
    var undecided: [PhonePanel] { panels.filter { !counts($0) } }
    private func counts(_ panel: PhonePanel) -> Bool { !panel.ownPresence || hosts[panel.id]?.decidedShown == true }
    private func offForFocus(_ id: String) -> Bool { PhonePanelOrder.offForFocus(id, layout: layout, focus: focus) }

    /// Reads the computer's panels and layout and hears their pushes, for as long as the computer serves them, on
    /// `session`: a join of the same computer again keeps the workspace and hands it a new connection, and every page made
    /// on the one it stopped would wait on it forever under its title.
    func run(on session: ReadOnlySession) async {
        if session !== self.session { serve(session) }
        session.onPanelPush = { [weak self] pushes in self?.heard(pushes) }
        session.onPanelResync = { [weak self] in
            guard let self else { return }
            for host in pages { host.resync() }
            Task { await self.read() }
        }
        session.onPanelGrant = { [weak self] in
            guard let self else { return }
            for host in pages { host.regrant() }
        }
        await read()
        var turn = 0
        while (try? await Task.sleep(for: .seconds(PhonePanelHold.turnSeconds))) != nil {
            turn += 1
            for host in pages { host.take(turn: turn) }
        }
    }

    /// Moves to a new connection to the same computer: every page closes, and the next read draws the panels afresh on
    /// it. The folds stay, as they do across a relaunch.
    private func serve(_ next: ReadOnlySession) {
        for host in pages { host.close() }
        hosts = [:]; cardHosts = [:]
        // A read still waiting on the stopped connection never ends: each is asked again on the new one.
        libraries = [:]; appPanelFiles = [:]
        session = next
    }

    private func read() async {
        guard session.servesPanels else { apply(panels: [], app: [], layout: PhonePanelLayout()); return }
        async let list = try? session.panelAsk(.pluginsPersonalList, [])
        async let preferences = try? session.panelAsk(.shellPreferences, [])
        // An older computer serves only the captain's panels: none of the app's own.
        async let appList = session.servesAppPanels ? try? session.panelAsk(.pluginsAppPanels, []) : PhoneJSON.null
        let (snapshot, prefs, shownApp) = await (list, preferences, appList)
        let next = snapshot.map(PhonePanelList.decode) ?? personal
        apply(panels: next, app: shownApp.map { PhoneAppPanelList.decode($0, besides: next) } ?? app,
              layout: prefs.map(PhonePanelLayout.of(preferences:)) ?? layout)
    }

    /// One live push, or a replay's pushes in order, which each page hears in one call: those its own reads and store
    /// hear (`PhonePanel.hears`), never the panel list's own, which only this model reads. A page nobody sees hears them
    /// later (`PhonePanelHold`).
    private func heard(_ pushes: [PhonePanelPush]) {
        for push in pushes { heardList(push.channel, push.payload) }
        for host in pages { host.hear(pushes) }
    }

    /// Whether what the phone holds is the computer's now; a return to that has the folded headers' pages catch up.
    var current: Bool { session.readsCurrent }
    func becameCurrent() { for host in hosts.values { host.current() } }

    private func heardList(_ channel: String, _ payload: PhoneJSON) {
        switch channel {
        case "inf:plugins:personal":
            let next = PhonePanelList.decode(payload)
            apply(panels: next, app: app.filter { panel in !next.contains { $0.id == panel.id } }, layout: layout)
            // A panel of the captain's that leaves gives an app panel of its id back: the computer's list says it.
            if session.servesAppPanels { Task { await readApp() } }
        case "inf:plugins:app-panels": apply(panels: personal, app: PhoneAppPanelList.decode(payload, besides: personal), layout: layout)
        case "inf:shell:preferences": apply(panels: personal, app: app, layout: PhonePanelLayout.of(preferences: payload))
        default: break
        }
    }

    private func readApp() async {
        guard let answer = try? await session.panelAsk(.pluginsAppPanels, []) else { return }
        apply(panels: personal, app: PhoneAppPanelList.decode(answer, besides: personal), layout: layout)
    }

    /// Every page the phone runs: each panel's, and the page of the card Home shows, which reads and keeps a store as
    /// its panel does, so both hear the computer's pushes and read again after a reload (docs/ios.md, "Panels").
    private var pages: [PanelWebHost] { Array(hosts.values) + Array(cardHosts.values) }

    private func apply(panels next: [PhonePanel], app nextApp: [PhonePanel], layout: PhonePanelLayout) {
        personal = next; app = nextApp; self.layout = layout
        let shown = PhonePanelOrder.shown(all, layout: layout)
        for panel in shown {
            if let host = hosts[panel.id] { host.update(panel) }
            else { hosts[panel.id] = makeHost(panel, card: nil) }
        }
        let kept = Set(shown.map(\.id))
        for (id, host) in hosts where !kept.contains(id) { host.close(); hosts[id] = nil }
        panels = shown
        // A panel that left the computer's list, or whose code is not built, takes its cards with it (`closeCards`).
        cards.keepOnly(panels: Set(all.filter { $0.frame != nil }.map(\.id)))
        syncCardPages()
        // The card Home shows asks for its page only as it comes to show; one shown through a new connection gets it here.
        if let shownCard, cardHosts[shownCard] == nil { _ = cardHost(shownCard) }
        tellStates()
    }

    private func makeHost(_ panel: PhonePanel, card: PhonePanelCardEntry?) -> PanelWebHost {
        let host = PanelWebHost(panel: panel, card: card, session: session, collapsed: card == nil && folded.contains(panel.id),
                                appFiles: { [weak self] id, version throws(PhonePanelFailure) in
            guard let self else { throw .unreadable }
            return try await self.appFiles(id, version)
        }) { [weak self] version throws(PhonePanelFailure) in
            guard let self else { throw .unreadable }
            return try await self.library(version)
        }
        let id = panel.id
        host.onCards = { [weak self] payload throws(PhoneRequestError) in
            guard let self else { throw PhoneRequestError(PhoneMessages.phonePanelWebCannotDo()) }
            return try self.cardCall(panel: id, payload)
        }
        host.onPoint = { [weak self] payload in self?.point(payload) ?? false }
        return host
    }

    // MARK: Piece 3: a panel's cards, header buttons and pointing

    /// The panels' cards as entries of Home's row, after the computer's cards.
    var stackCards: [PhoneCard] { cards.entries.map(PhoneCard.panelCard) }

    func panel(of entryID: String) -> PhonePanel? {
        cards.entry(entryID).flatMap { entry in all.first { $0.id == entry.panel } }
    }

    /// The page of a card Home shows, made the first time it shows.
    func cardHost(_ entryID: String) -> PanelWebHost? {
        if let host = cardHosts[entryID] { return host }
        guard let entry = cards.entry(entryID), let panel = all.first(where: { $0.id == entry.panel && $0.frame != nil }) else { return nil }
        let host = makeHost(panel, card: entry)
        cardHosts[entryID] = host
        tellStates()
        return host
    }

    /// The card showed on Home: it is no longer new.
    func seen(_ entryID: String) { cards.seen(entryID) }

    /// Hide on a panel's card: it leaves Home and its page closes.
    func hide(_ entryID: String) {
        guard let entry = cards.entry(entryID) else { return }
        cards.close(panel: entry.panel, id: entry.id)
        syncCardPages()
    }

    /// A header button's press, the captain's own tap: its named card at the front of Home, or an ask into the panel.
    func press(_ button: PhonePanelHeaderButton, of panel: PhonePanel) {
        if let name = button.emits {
            guard let entryID = cards.emitNamed(panel, name: name, data: button.data) else { return }
            syncCardPages()
            context.showOnHome = entryID
            return
        }
        // An ask button shows only while the panel shows its body, so its page is there to hear the press.
        hosts[panel.id]?.ask(button.id)
    }

    /// A page's card actions, checked by the page against the desktop's schema and the panel's card views first.
    private func cardCall(panel: String, _ payload: PhoneJSON) throws(PhoneRequestError) -> PhoneJSON {
        switch payload["op"].text {
        case "emit":
            let outcome = try cards.emit(panel: panel, payload["card"], front: payload["front"] == .bool(true))
            guard case .up(let id, let show) = outcome else { return .null }
            syncCardPages()
            if show { context.showOnHome = PhonePanelCardEntry.entryID(panel: panel, id: id) }
            return .string(id)
        case "close":
            cards.close(panel: panel, id: payload["id"].text ?? "")
            syncCardPages()
            return .null
        case "keep":
            cards.keep(panel: panel, id: payload["id"].text ?? "", payload["kept"])
            syncCardPages()
            return .null
        case "open":
            return cards.open(panel: panel, shown: shownCard)
        default:
            throw PhoneRequestError(PhoneMessages.phonePanelWebCannotDo())
        }
    }

    /// A page's pointing, from the captain's own tap in it: a task opens as a Tasks row's tap opens it, or straight to its
    /// record; a waiting card comes forward on Home; words start the message on Home, unsent; Settings opens at a section
    /// the phone has. Each names something the phone holds, or does nothing.
    private func point(_ payload: PhoneJSON) -> Bool {
        switch payload["op"].text {
        case "draft":
            // The trusted parent page checked the words against the desktop's own rule (`panelDraftSchema`).
            guard let text = payload["text"].text, !text.isEmpty else { return false }
            context.draft = text
            return true
        case "settings":
            guard let section = payload["section"].text,
                  let place = PhoneSettingsPlace(section: section, item: payload["item"].text) else { return false }
            context.openSettings = place
            return true
        case "task", "record":
            guard let id = payload["taskId"].text, let board = session.board else { return false }
            // A task the board read without its closed rows may be closed work: Tasks reads those rows and opens it then.
            guard board.tasks.contains(where: { $0.id == id }) || board.closedLeftOut != nil else { return false }
            context.pointTask = PhoneMessageContext.PointTask(id: id, record: payload["op"].text == "record")
            return true
        case "card":
            guard let id = payload["cardId"].text, session.openStack.contains(where: { $0.id == id }) else { return false }
            context.showOnHome = id
            return true
        default:
            return false
        }
    }

    private func syncCardPages() {
        for (entryID, host) in cardHosts {
            if let entry = cards.entry(entryID) { host.setCard(entry) } else { host.close(); cardHosts[entryID] = nil }
        }
    }

    private func releaseCardPages() {
        for (entryID, host) in cardHosts where entryID != shownCard { host.close(); cardHosts[entryID] = nil }
    }

    /// The library the panels' files were built for, read once a version and kept on this device.
    private func library(_ version: String) async throws(PhonePanelFailure) -> PhonePanelLibrary {
        let task = libraries[version] ?? Task { [session] in
            let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            if let kept = PhonePanelLibrary.load(from: caches, version: version) { return kept }
            let answer: PhoneJSON
            do { answer = try await session.panelAsk(.pluginsLibrary, [.object(["version": .string(version)])]) }
            catch { throw PhonePanelFailure.unreadable }
            let library = try PhonePanelLibrary.read(answer, version: version)
            try? library.save(in: caches)
            return library
        }
        libraries[version] = task
        do { return try await task.value }
        catch {
            libraries[version] = nil
            throw error as? PhonePanelFailure ?? .unreadable
        }
    }

    /// One of the app's own panels' files, read once a version and kept on this device as the library is: a panel's page
    /// mounts again each time its card shows and after each stop, and asks no new bytes while its version stands.
    private func appFiles(_ id: String, _ version: String) async throws(PhonePanelFailure) -> PhonePanelFiles {
        let key = "\(id) \(version)"
        let task = appPanelFiles[key] ?? Task { [session] in
            let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            let folder = PhonePanelFiles.folder(in: caches, app: id, version: version)
            if let kept = PhonePanelFiles.load(from: folder) { return kept }
            let answer: PhoneJSON
            do { answer = try await session.panelAsk(.pluginsAppPanelFiles, [.object(["id": .string(id), "version": .string(version)])]) }
            catch { throw PhonePanelFailure.unreadable }
            let files = try PhonePanelFiles.readPinned(answer)
            try? files.save(in: folder)
            return files
        }
        appPanelFiles[key] = task
        do { return try await task.value }
        catch {
            appPanelFiles[key] = nil
            throw error as? PhonePanelFailure ?? .unreadable
        }
    }

    func toggleFold(_ id: String) {
        if folded.contains(id) { folded.remove(id) } else { folded.insert(id) }
        UserDefaults.standard.set(folded.sorted(), forKey: foldsKey)
        tellStates()
    }

    private func tellStates() {
        for (id, host) in hosts { host.setState(collapsed: folded.contains(id), shown: visible && !offForFocus(id), active: active) }
        // A card's page runs while it shows on Home; it never folds.
        for host in cardHosts.values { host.setState(collapsed: false, shown: homeVisible, active: active) }
    }

    /// A button in a panel's status mark, sent once as the desktop's details send it: Retry lifts a stop, Update panel
    /// and Ask the first mate tell the first mate, Ask again shows an integration's approval card again.
    func statusPress(_ press: PhonePanelStatusPress, of panel: PhonePanel) {
        let key = press.key(panel.id)
        guard !pressing.contains(key) else { return }
        pressing.insert(key)
        Task {
            defer { pressing.remove(key) }
            switch press {
            case .retry: _ = try? await session.panelAsk(.pluginsRetry, [.string(panel.id)])
            case .update: _ = try? await session.panelAsk(.pluginsUpdate, [.string(panel.id)])
            // A project panel's newer version asks for more: the computer puts up its add card.
            case .allow: _ = try? await session.panelAsk(.pluginsAllow, [.string(panel.id)])
            case .askFirstmate: _ = try? await session.panelAsk(.pluginsAskFirstmate, [.string(panel.id)])
            case .askAgain(let integration, let action):
                _ = try? await session.panelAsk(.pluginsAskAgain, [.string(panel.id), .string(integration), .string(action)])
            }
        }
    }
}

/// What the panels model's run is for: one connection, while it serves panels. A join of the same computer again keeps the
/// computer's id, so the connection itself, not the computer, starts the run afresh.
struct PhonePanelsRun: Hashable {
    let session: ObjectIdentifier
    let serves: Bool
}

/// The top margin of the Panels column's scroller: the inset the top bar and the lines under it take while they show. The
/// margin stays as the bar steps aside, and the scroller runs under the bar, so nothing in it changes as the bar moves and
/// the words keep their place. Left to the safe area, iOS takes the bar's height out twice from a page a finger holds,
/// which puts the page at its top and brings the bar straight back.
struct PhonePanelsTop: Equatable {
    private(set) var margin: CGFloat = 0
    /// The column's height below the margin.
    private(set) var room: CGFloat = 600
    private var top: CGFloat = 0
    private var width: CGFloat?

    /// The column's size and top inset. While the bar shows, an inset that shrinks is a line under it leaving, and one that
    /// grows may be the bar still on its way back, which is not yet the inset at rest. A new width is a new layout.
    mutating func read(_ size: CGSize, top: CGFloat, barAside: Bool) {
        if width != size.width || (!barAside && top < self.top) { margin = top }
        else if !barAside { margin = max(margin, top) }
        width = size.width; self.top = top
        room = size.height + top - margin
    }
    /// A drag began with the bar in place, so the inset now is the one at rest: a line may have left while the bar was
    /// aside. An animation's completion cannot say so, since the navigation bar's return is not one of SwiftUI's.
    mutating func dragBegan() {
        room += margin - top
        margin = top
    }
}

/// The Panels tab: every panel under its title, its status mark and an added one's owner word, one under another, at the column's width.
struct PhonePanelsColumn: View {
    let model: PhonePanelsModel
    @State private var top = PhonePanelsTop()
    @Environment(PhoneMessageContext.self) private var messageContext: PhoneMessageContext?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                ForEach(model.drawn) { panel in
                    if let host = model.hosts[panel.id] {
                        PhonePanelSection(panel: panel, host: host, folded: model.folded.contains(panel.id),
                                          pressing: { model.pressing.contains($0.key(panel.id)) }, fillHeight: max(240, top.room * 0.7),
                                          fold: { model.toggleFold(panel.id) }, statusPress: { model.statusPress($0, of: panel) },
                                          press: { model.press($0, of: panel) })
                    }
                }
            }
            .padding(.horizontal, PhoneTheme.space4).padding(.top, PhoneTheme.space2).padding(.bottom, PhoneTheme.space5)
            .frame(maxWidth: PhoneColumn.inside + 2 * PhoneTheme.space4).frame(maxWidth: .infinity)
        }
        .contentMargins(.top, top.margin, for: .automatic)
        // The captain's full-screen reading: the column's scroll steps the top bar aside (`PhoneMessageContext.panelsScrolled`).
        .onScrollGeometryChange(for: [Double].self) { geometry in
            [geometry.fromTop, geometry.travel, geometry.contentInsets.top]
        } action: { _, reading in messageContext?.panelsScrolled(offset: reading[0], travel: reading[1], inset: reading[2]) }
        .onScrollPhaseChange { _, phase in if phase == .interacting, messageContext?.panelsBarHidden != true { top.dragBegan() } }
        .accessibilityIdentifier("panels-list")
        .ignoresSafeArea(.container, edges: .top)
        .background {
            GeometryReader { geometry in
                let reading = [geometry.size.width, geometry.size.height, geometry.safeAreaInsets.top]
                Color.clear.onChange(of: reading, initial: true) { _, reading in
                    top.read(CGSize(width: reading[0], height: reading[1]), top: reading[2], barAside: messageContext?.panelsBarHidden == true)
                }
            }
        }
    }
}

/// One panel, as a rail draws it on the computer: its title, its status mark, an added one's maker and a fold, then its body.
private struct PhonePanelSection: View {
    let panel: PhonePanel
    let host: PanelWebHost
    let folded: Bool
    let pressing: (PhonePanelStatusPress) -> Bool
    let fillHeight: CGFloat
    let fold: () -> Void
    let statusPress: (PhonePanelStatusPress) -> Void
    /// INF-3830 piece 3: a title-row button's press.
    let press: (PhonePanelHeaderButton) -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PhonePanelHeader(panel: panel, summary: folded ? host.summary : nil, folded: folded, pressing: pressing,
                             fold: fold, statusPress: statusPress, press: press)
            switch host.stand {
            case .couldNotOpen(let failure) where !folded:
                line(PhonePanelWords.couldNotOpen(failure), id: "panel-failed-\(panel.id)")
            case .unresponsive where !folded:
                line(PhonePanelWords.unresponsive, action: PhonePanelWords.retry, id: "panel-unresponsive-\(panel.id)", perform: host.retry)
            case .couldNotOpen, .unresponsive: EmptyView()
            case .loading, .drawn:
                // Folded, the panel's view keeps its size and place with no height to show in, so its page runs on and
                // says what its header shows.
                PanelWebView(host: host, theme: scheme == .dark ? "dark" : "light")
                    .id(host.generation)
                    // The captain: typing in a panel's field on a foldable's pages brings the panel above the fold.
                    .phonePanelField(!folded && host.typing)
                    .frame(height: panel.size == "fill" ? fillHeight : host.contentHeight)
                    .padding(.bottom, PhoneTheme.space3)
                    .frame(height: folded ? 0 : nil, alignment: .top)
                    .clipped()
                    .opacity(host.stand == .drawn ? 1 : 0)
            }
            // A file the panel showed keeps its progress and Cancel in reach while the panel is folded.
            PhonePanelFileStrip(opening: host.files, computer: host.computer)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("panel-\(panel.id)")
    }

    private func line(_ words: String, action: String? = nil, id: String, perform: @escaping () -> Void = {}) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            Text(words).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary).fixedSize(horizontal: false, vertical: true)
            if let action {
                Button(action, action: perform).buttonStyle(PhoneChoiceStyle(.secondary))
                    .accessibilityIdentifier(id)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, PhoneTheme.space3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(action == nil ? id : id + "-line")
    }
}

/// A panel's title row: its title, its status mark, an added one's maker, the panel's own buttons and the fold. Folded, it
/// also shows what the panel's page says it holds (docs/ios.md, "Panels"), as the computer's rail does: a line in the
/// title's place, and the short parts that fit whole beside the buttons.
private struct PhonePanelHeader: View {
    let panel: PhonePanel
    let summary: PhonePanelSummary?
    let folded: Bool
    let pressing: (PhonePanelStatusPress) -> Bool
    let fold: () -> Void
    let statusPress: (PhonePanelStatusPress) -> Void
    let press: (PhonePanelHeaderButton) -> Void

    var body: some View {
        PhonePanelHeaderRow {
            // The mark sits on the title's line, between the title and the fold's room, in both header states.
            Button(action: fold) {
                Group { if let line = summary?.line { said(line) } else { title } }
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(panel.shownTitle.uppercased())
            .accessibilityIdentifier("panel-header-\(panel.id)")
            .accessibilityValue(folded ? "folded" : "open")
            .panelHeader(summary?.line == nil ? .title : .line)
            if !panel.statusSections.isEmpty {
                PhonePanelStatusMark(panel: panel, pressing: pressing, press: statusPress).panelHeader(.mark)
            }
            Button(action: fold) {
                HStack(alignment: .center, spacing: PhoneTheme.space2) {
                    if let owner = panel.owner {
                        Text(owner).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, PhoneTheme.space2)
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // The title already folds it; the owner word is read as the row's words.
            .accessibilityHidden(panel.owner == nil)
            .panelHeader(.owner)
            // As on the computer's rail, the panel's own buttons sit in its title row beside the fold; one that asks the
            // panel shows only while its body does (`headerButtons(folded:)`).
            HStack(alignment: .center, spacing: 0) {
                ForEach(panel.headerButtons(folded: folded), id: \.id) { button in
                    Button { press(button) } label: {
                        Label(button.label, systemImage: button.symbol).labelStyle(.iconOnly)
                            .font(.system(size: 13, weight: .regular)).foregroundStyle(PhoneTheme.secondary)
                            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("panel-button-\(panel.id)-\(button.id)")
                }
                Button(action: fold) {
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .medium))
                        .foregroundStyle(PhoneTheme.muted).rotationEffect(.degrees(folded ? -90 : 0))
                        .frame(minWidth: 28, minHeight: 44, alignment: .trailing).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
            }
            .panelHeader(.buttons)
            if let summary { parts(summary) }
        }
        // The parts left out are placed past the row's edge.
        .clipShape(Rectangle().inset(by: -8))
        // Parts on a line of their own fold it too.
        .background { Color.clear.contentShape(Rectangle()).onTapGesture(perform: fold) }
    }

    private var title: some View {
        Text(panel.shownTitle.uppercased()).font(PhoneFont.micro).tracking(PhoneFont.labelTracking).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
    }

    private func said(_ line: PhonePanelSummary.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
            Circle().fill(line.tone.map(PhoneActivity.tone) ?? PhoneTheme.muted).frame(width: 6, height: 6)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
            if let lead = line.lead { Text(lead).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).lineLimit(1).layoutPriority(1) }
            Text(line.words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).lineLimit(2).multilineTextAlignment(.leading)
        }
    }

    /// The parts' words are drawn over the fold's room, which takes their taps, and read together as one element, those
    /// left out included.
    @ViewBuilder private func parts(_ summary: PhonePanelSummary) -> some View {
        ForEach(Array(summary.parts.enumerated()), id: \.offset) { _, part in
            PhonePanelAge(ticks: summary.ages) { now in Text(part.text(at: now)) }
                .font(PhoneFont.micro).foregroundStyle(part.strong ? PhoneTheme.text : PhoneTheme.muted).lineLimit(1)
                .allowsHitTesting(false).accessibilityHidden(true)
                .panelHeader(.part(onRest: part.onRest))
        }
        ForEach(Array(summary.parts.dropFirst().enumerated()), id: \.offset) { _ in
            Text("·").font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).padding(.horizontal, 4)
                .allowsHitTesting(false).accessibilityHidden(true)
                .panelHeader(.dot)
        }
        PhonePanelAge(ticks: summary.ages) { now in
            Color.clear.accessibilityElement().accessibilityLabel(summary.spoken(at: now))
                .accessibilityAddTraits(.isStaticText).accessibilityIdentifier("panel-summary-\(panel.id)")
        }
        .allowsHitTesting(false)
        .panelHeader(.spoken)
    }
}

/// Words that hold an age, drawn again each minute; others are drawn once.
private struct PhonePanelAge<Words: View>: View {
    let ticks: Bool
    @ViewBuilder let words: (_ now: Double) -> Words

    var body: some View {
        if ticks { TimelineView(.periodic(from: .now, by: 60)) { words($0.date.timeIntervalSince1970 * 1000) } }
        else { words(0) }
    }
}

private enum PhonePanelHeaderRole: LayoutValueKey {
    case title, line, mark, owner, buttons, part(onRest: Bool), dot, spoken
    static let defaultValue = Self.owner
}

private extension View {
    func panelHeader(_ role: PhonePanelHeaderRole) -> some View { layoutValue(key: PhonePanelHeaderRole.self, value: role) }
}

/// The title row's places. The buttons keep their width, then the title, the mark and the owner word take theirs, and the
/// short parts take what is left by the computer's rule or a line of their own under the title (`PhonePanelPartsFit`). A
/// line in the title's place gives up as much as half the row to them, since it can wrap.
private struct PhonePanelHeaderRow: Layout {
    private static let gap = 8.0

    private struct Places {
        var size = CGSize.zero
        var frames: [(view: Int, frame: CGRect)] = []
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        places(proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 361, subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let placed = places(bounds.width, subviews)
        var left = Set(subviews.indices)
        for (view, frame) in placed.frames {
            left.remove(view)
            subviews[view].place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
        // A layout cannot leave a view out, so a part it does not draw goes past the clipped row.
        for view in left { subviews[view].place(at: CGPoint(x: bounds.minX, y: bounds.minY - 1000), proposal: .unspecified) }
    }

    private func places(_ width: CGFloat, _ subviews: Subviews) -> Places {
        var leading: Int?, mark: Int?, owner: Int?, buttons: Int?, spoken: Int?
        var wraps = false
        var parts: [(view: Int, onRest: Bool)] = [], dots: [Int] = []
        for view in subviews.indices {
            switch subviews[view][PhonePanelHeaderRole.self] {
            case .title: leading = view
            case .line: leading = view; wraps = true
            case .mark: mark = view
            case .owner: owner = view
            case .buttons: buttons = view
            case .part(let onRest): parts.append((view, onRest))
            case .dot: dots.append(view)
            case .spoken: spoken = view
            }
        }
        guard let leading, let owner, let buttons else { return Places() }
        func ideal(_ view: Int) -> CGSize { subviews[view].sizeThatFits(.unspecified) }
        let buttonsSize = ideal(buttons), markSize = mark.map(ideal) ?? .zero, ownerSize = ideal(owner)
        let room = max(0, width - buttonsSize.width - markSize.width)
        let partSizes = parts.map { ideal($0.view) }
        let dot = dots.first.map(ideal)?.width ?? 0
        let leadingIdeal = ideal(leading).width
        // The owner word gives way before the title does.
        let leadingNeeds = min(leadingIdeal, wraps ? room / 2 : room)
        let fit = PhonePanelPartsFit(widths: zip(parts, partSizes).map { $0.onRest ? nil : $1.width }, dot: dot,
                                     beside: max(0, room - leadingNeeds - ownerSize.width - Self.gap), below: width)
        let shown = parts.indices.filter { fit.shown[$0] }
        let drawn = shown.reduce(0) { $0 + partSizes[$1].width } + dot * CGFloat(max(0, shown.count - 1))
        let partsWidth = min(drawn, width)
        let beside = fit.below || shown.isEmpty ? 0 : partsWidth + Self.gap
        let leadingWidth = min(leadingIdeal, max(0, room - beside - (wraps ? ownerSize.width : 0)))
        let leadingHeight = subviews[leading].sizeThatFits(ProposedViewSize(width: leadingWidth, height: nil)).height
        let row = max(44, leadingHeight, buttonsSize.height, markSize.height, ownerSize.height)
        let partsHeight = shown.map { partSizes[$0].height }.max() ?? 0

        var places = Places(size: CGSize(width: width, height: fit.below ? row + partsHeight + Self.gap : row))
        func put(_ view: Int, x: CGFloat, width: CGFloat, height: CGFloat) {
            places.frames.append((view, CGRect(x: x, y: (row - height) / 2, width: width, height: height)))
        }
        put(leading, x: 0, width: leadingWidth, height: leadingHeight)
        if let mark { put(mark, x: leadingWidth, width: markSize.width, height: markSize.height) }
        let fold = leadingWidth + markSize.width
        places.frames.append((owner, CGRect(x: fold, y: 0, width: max(0, width - buttonsSize.width - fold), height: row)))
        put(buttons, x: width - buttonsSize.width, width: buttonsSize.width, height: buttonsSize.height)
        var x = fit.below ? 0 : width - buttonsSize.width - partsWidth
        let start = x
        let middle = fit.below ? row + partsHeight / 2 : row / 2
        for (order, part) in shown.enumerated() {
            if order > 0 {
                let size = ideal(dots[order - 1])
                places.frames.append((dots[order - 1], CGRect(x: x, y: middle - size.height / 2, width: size.width, height: size.height)))
                x += size.width
            }
            let size = partSizes[part]
            places.frames.append((parts[part].view, CGRect(x: x, y: middle - size.height / 2, width: min(size.width, width), height: size.height)))
            x += size.width
        }
        if let spoken {
            // With nothing drawn, as for a line alone, the words are read from the row's own middle.
            places.frames.append((spoken, shown.isEmpty ? CGRect(x: fold, y: 0, width: max(1, width - buttonsSize.width - fold), height: row)
                                  : CGRect(x: start, y: middle - partsHeight / 2, width: partsWidth, height: partsHeight)))
        }
        return places
    }
}

/// The panels that decide for themselves and have not said they show, mounted where nothing sees them so their code runs
/// and says whether they show; each moves into the column once it does. The workspace keeps this behind every tab.
struct PhonePanelsOutOfSight: View {
    let model: PhonePanelsModel
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            ForEach(model.undecided) { panel in
                if let host = model.hosts[panel.id], host.stand == .loading || host.stand == .drawn {
                    PanelWebView(host: host, theme: scheme == .dark ? "dark" : "light")
                        .id(host.generation)
                        .frame(width: PhoneColumn.inside, height: max(1, host.contentHeight))
                }
            }
        }
        .frame(width: 1, height: 1, alignment: .topLeading)
        .opacity(0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        // Read here rather than in the workspace, which would draw again for it.
        .onChange(of: model.current) { _, current in if current { model.becameCurrent() } }
    }
}
