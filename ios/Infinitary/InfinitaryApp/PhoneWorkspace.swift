import InfinitaryKit
import QuartzCore
import SwiftUI
import Observation
import UIKit

extension EnvironmentValues {
    /// Opens the phone's Settings sheet at a place, which the window that presents Settings supplies; with none, nothing opens.
    @Entry var phoneOpenSettings: @MainActor (PhoneSettingsPlace) -> Void = { _ in }
    /// Opens Settings at Your computer, which the same window supplies; with none, nothing opens.
    @Entry var phoneOpenComputer: @MainActor () -> Void = {}
    /// Leaves the sample for the first screen, which the same window supplies; with none, nothing happens.
    @Entry var phoneLeaveSample: @MainActor () -> Void = {}
    /// Activates the join-error banner's Turn on Tailscale in this app button while shown.
    @Entry var phoneTailscaleJoinOffer: (@MainActor () -> Void)? = nil
    /// Focus ring state for the join-error banner's Turn on Tailscale in this app button.
    @Entry var phoneTailscaleJoinRing: Binding<Bool> = .constant(false)
}

/// Only the entry actually on screen points a message at its card or task.
@MainActor @Observable final class PhoneMessageContext {
    enum Card: Equatable { case current(String), past(String) }
    var card: Card?
    var cardsVisible = true
    var crewBrowsing = false
    var taskID: String?
    /// INF-1517: a card a Tasks row brought back, shown on Home once the computer's stack holds it again.
    var restoring: String?
    /// INF-1524: a task key pressed on a card, for Tasks to open its record.
    var openTask: String?
    /// INF-2935: a closed card a task record's Cards row read again, for Home to show as a past card.
    var pastCard: String?
    /// A record tab a call's voice asked for, which the task's record shows once Tasks opens it (`openTask`).
    struct RecordTab: Equatable { let task: String; let tab: String }
    var voiceTab: RecordTab?
    /// The record Tasks holds, with its tabs and the one shown, which a voice move steps from.
    struct RecordShown: Equatable { let task: String; let tabs: [String]; let tab: String }
    var recordShown: RecordShown?

    /// Shows a card on Home: one on the stage comes forward, one put aside comes back first, one held off the stack (a
    /// card away for its critique or advice) is brought forward on the computer first, and an ended one opens as a past card.
    func openCard(_ id: String, in session: ReadOnlySession, beforeShow: (@MainActor () -> Void)? = nil) {
        if let held = session.cards.first(where: { $0.id == id }), held.comesForward(on: session.board) {
            guard session.canChange else { return }
            Task {
                guard (try? await session.bringForward(id)) != nil else { return }
                beforeShow?()
                restoring = id
            }
            return
        }
        if let target = session.cards.first(where: { $0.id == id }), target.awaiting == nil || target.sentBackAt != nil {
            if target.minimized {
                guard session.canChange else { return }
                Task { try? await session.change(.bringBack(card: id), .minimize, [.string(id), .bool(false)]) }
            }
            beforeShow?()
            restoring = id
            return
        }
        Task {
            try? await session.readPast(id)
            guard session.pastCards.contains(where: { $0.id == id }) else { return }
            beforeShow?()
            pastCard = id
        }
    }
    /// INF-3830 piece 3: a task a panel pointed at from the captain's own tap, for Tasks to open as a row's tap opens
    /// it, or straight to its record.
    struct PointTask: Equatable { let id: String; let record: Bool }
    var pointTask: PointTask?
    /// INF-3830 piece 3: a card Home brings forward, the computer's or one of a panel's own (`PhonePanelsModel`).
    var showOnHome: String?
    /// INF-1208's direction C: Tasks shows a record in the panel's place, so the sidebar's picker makes way for its back.
    var recordInPlace = false
    /// The captain's Maximize card: a side panel shares the window with Home, so the shown card offers its size control.
    var cardSizeOffered = false
    /// Home shows a card, the computer's or a panel's own, which a maximized card needs; with none the split shows.
    var cardShown = false
    var cardWidth: String?
    /// INF-10660: a held Swipe to decide throw's reason, which the top bar shows in the tab strip's place.
    var swipeReason: PhoneSwipeReasonShown?
    /// How far that reason's pill has faded in; only the pill and the tab strip's fade read it.
    var swipeReasonOpacity: Double = 0
    var cardFirst = false
    var replyTucked = false
    /// INF-1524: a card's draft button, or a panel's `point.draft`, for the message box to take its words, unsent.
    var draft: String?
    /// A panel's `point.openSettings`, for Settings to open there.
    var openSettings: PhoneSettingsPlace?
    /// Report pressed on a card or chosen on the first mate's reply, for the workspace's one Report sheet.
    var report: PhoneReportOpening?
    /// The card whose Share sheet, or From the link sheet, is open (docs/card-links.md, "Sharing from the app").
    var share: PhoneShareOpening?
    var linkInput: PhoneShareOpening?
    /// Use in my reply on a card with its own reply field, for that card's pane to put after what is typed there.
    var cardQuote: PhoneCardQuote?
    /// Use in my reply on a past card, for the message box to put after what is typed there.
    var quote: String?
    /// INF-2568: the software keyboard is up, and a card's reply field, or a text box in its body (INF-3427), holds its
    /// focus; a phone on its side then has no room for the pager (`PhoneCards`).
    var keyboardUp = false
    var replyFocused = false
    /// INF-13746: of the fields `replyFocused` counts, a text box in the shown card's body, whose keyboard carries WebKit's
    /// form bar.
    var bodyTyping = false
    /// INF-1208's direction C: the message box holds the keyboard's focus.
    var composerFocused = false
    /// INF-7417: the widget's message box asked for the message box, ready to type.
    var focusComposer = false
    /// INF-1208's direction C: a panel's own text field holds the keyboard's focus on a foldable's pages.
    var panelFieldFocused = false
    /// INF-1208's direction C: a text box in a panel's own card on Home holds the keyboard's focus, which places a
    /// foldable's pages as the message box does.
    var panelCardTyping = false
    /// The shown card's bring rows take Tab, the arrows, Space and Return (`PhoneCardBring.swift`), so the open Duo's
    /// panel button steps aside for them.
    var bringRowsTakeKeys = false
    /// A box's waiting photos hold the ring and take Tab, the arrows, Space and Return (`PhonePhotoChips`), so the open
    /// Duo's panel button and a bring card's rows step aside for them.
    var waitingPhotosTakeKeys = false
    /// INF-3468, the captain: "hide pager and everything below the card (the main chat input etc) to make more space.
    /// they come back when the keyboard gets collapsed". On every device, upright or on its side, while a text box in the
    /// shown card holds the keyboard, the pager and the message box with its last turn step aside for the card, a
    /// computer's card or a panel's own card (INF-4350).
    var composerAside: Bool { keyboardUp && (replyFocused || panelCardTyping) }
    /// The captain's full-screen cards: Home on an upright iPhone column shows a card, so the pager stands in a pill
    /// before the message box in one bottom row, and reading the card's words steps the chrome aside (`PhoneChrome`).
    var besideRow = false
    /// The chrome's rule, fed every scroll reading; only its outputs below are observed, so a reading that changes
    /// nothing draws nothing.
    @ObservationIgnored private var chromeRule = PhoneChrome()
    /// The bottom row and the card's pinned foot have stepped aside for reading.
    private(set) var chromeHidden = false
    /// The card's words still run on by the end zone. It outlasts `chromeHidden` by the return's own move: the margin leaves
    /// in one frame while the card's edge comes in over several, so leaving first, it had UIKit pull a reader at the end of
    /// the words back by the whole zone, and the choices ended under the card's edge.
    private(set) var chromeEndRoom = false
    /// The top bar, and the lines under it, have stepped aside.
    private(set) var chromeBarHidden = false
    /// At the end of the words, how far the row and the foot have ridden back in, 0 to 1; it follows the finger.
    private(set) var chromeRide: Double = 0
    /// The rest layout's overflow, read while the chrome shows; the chrome's own moves change what the scroller reads.
    @ObservationIgnored private var restOverflow: Double = 0
    /// The bottom row's height and the bottom safe area, which the card's end zone rides over.
    var rowHeight: CGFloat = 0
    var bottomSafe: CGFloat = 0
    /// Home's width and the stage pager's own width, which decide whether the pill and the box share one row.
    var homeWidth: CGFloat = 0 { didSet { fitRow() } }
    var pagerWidth: CGFloat = 0 { didSet { fitRow() } }
    /// The pager's width before Undo took its place, and the most the pager may take beside the box (`PhoneCards.undoInPill`).
    @ObservationIgnored var restingPagerWidth: CGFloat = 0
    func pillRoom(call: Bool) -> CGFloat { PhoneLayout.pillRoom(width: homeWidth, call: call) }
    /// Whether they do, with no call and during one. The workspace reads only this answer: the pager's width changes as
    /// "N new" comes with a new card, and a workspace reading the width drew all of Home again for it (docs/ios.md,
    /// "What may run on the main thread").
    private(set) var rowFits = false
    private(set) var rowFitsInCall = false
    private func fitRow() {
        let pill = pagerWidth + 2 * PhoneLayout.pillPadding
        let fits = PhoneLayout.besideRowFits(width: homeWidth, pill: pill, call: false)
        let inCall = PhoneLayout.besideRowFits(width: homeWidth, pill: pill, call: true)
        if rowFits != fits { rowFits = fits }
        if rowFitsInCall != inCall { rowFitsInCall = inCall }
    }
    /// The stage draws its pager; `pagerWidth` keeps the last width it had while it does not.
    var pagerShown = false
    /// What the message box's capsule leaves at its start for the pager's pill on the bottom row, 8 points after it. Only
    /// the capsule and its photos step in: a line over or under them keeps the whole row's width.
    var pillInset: CGFloat {
        besideRow && pagerShown ? pagerWidth + 2 * PhoneLayout.pillPadding + PhoneTheme.space2 : 0
    }
    /// Reduce Motion turns every chrome move into a fade.
    var reduceMotion = false
    /// The shown card's count, which its head shows while the pager pill has stepped aside.
    var pagerCount: String?
    /// How far the card's bottom edge drops while hidden: the row with its gaps and the bottom safe area, less the
    /// 8 points the card keeps above the screen's edge.
    var chromeSpan: CGFloat { rowHeight + bottomSafe - PhoneTheme.space2 }

    /// The captain's scope for full-screen reading: a panel on Panels is one long page, so reading it steps the top
    /// bar aside by the same rule, with no row or foot of its own.
    @ObservationIgnored private var panelsRule = PhoneChrome()
    private(set) var panelsBarHidden = false
    var panelsReadable = false

    @ObservationIgnored private var panelsInset: Double?
    /// One reading of the Panels column's scroller, whose `inset` is its top margin (`PhonePanelsTop`). The bar's leaving
    /// changes nothing in it; a line under the bar that comes or goes does, and never counts as travel.
    func panelsScrolled(offset: Double, travel: Double, inset: Double) {
        guard panelsReadable else { return }
        if panelsInset != inset { panelsInset = inset; panelsRule.rebase() }
        panelsChrome { $0.scrolled(.init(offset: offset, travel: travel, overflow: travel, zone: 0)) }
    }

    func panelsChrome(_ change: (inout PhoneChrome) -> Void) {
        change(&panelsRule)
        let hidden = panelsReadable && panelsRule.barHidden
        guard hidden != panelsBarHidden else { return }
        withAnimation(chromeAnimation(hiding: hidden)) { panelsBarHidden = hidden }
    }

    /// One reading of the shown card's scroller, in its own points; `zone` is the end zone the foot and row ride over.
    /// Its speed is the move since the last reading over the time between them, so an upward flick shows the chrome.
    func chromeScrolled(offset: Double, travel: Double, zone: Double) {
        let now = CACurrentMediaTime()
        defer { lastReading = (offset, now) }
        guard besideRow, !keyboardUp, chromeSettling == 0 else { return }
        // The app's own scrolls are no reader's travel. Even after the bar's scroll reports done, the scroller can read a
        // last frame far off its target and then the target, which counted as a 130 point upward run that showed the chrome.
        guard readerScrolls else { chrome { $0.rebase() }; return }
        if !chromeRule.hidden { restOverflow = travel }
        // A reading more than a tenth of a second after the last starts a new move, whose speed is unknown.
        let speed = lastReading.flatMap { now - $0.at > 0 && now - $0.at < 0.1 ? (offset - $0.offset) / (now - $0.at) : nil }
        chrome { $0.scrolled(.init(offset: offset, travel: travel, overflow: restOverflow, zone: zone, speed: speed, lift: topLift)) }
    }
    @ObservationIgnored private var lastReading: (offset: Double, at: CFTimeInterval)?
    /// The shown card's scroller is under the reader's finger or coasting from it, as its scroll phase says.
    @ObservationIgnored var readerScrolls = false

    /// The card's own scrolls by the room the top bar leaves or takes back that are still under way. They run over the
    /// chrome's animation, one reading a frame, so the rule reads none of them: counted, the 54 or so points of a hide's
    /// scroll read as an upward run that showed the chrome again, whose own scroll then hid it, and a flick went nowhere.
    @ObservationIgnored private var chromeSettling = 0
    func chromeSettles() { chromeSettling += 1 }
    /// One of those scrolls ended: the next reading measures travel from where it left the words.
    func chromeSettled() {
        chromeSettling = max(0, chromeSettling - 1)
        if chromeSettling == 0 { chrome { $0.rebase() } }
    }

    /// How far the words' offset drops when the top bar steps aside: Home's top inset while the bar shows, less the
    /// window's own, which is all that is left above the stage once the bar and the lines under it have gone.
    @ObservationIgnored private var topLift: Double = 0
    @ObservationIgnored private var homeTop: CGFloat?
    @ObservationIgnored private var windowTop: CGFloat?
    /// Each move of the stage's top while the bottom row stands, as the top bar leaves or comes back; the shown card
    /// scrolls by as much, so the words being read keep their place on screen while the edges move.
    private(set) var topShift = PhoneTopShift()

    /// Home's top inset changed; `windowTop` is the window's own.
    func homeTopChanged(_ top: CGFloat, windowTop: CGFloat) {
        // A turn or a new window moves the window's own top too: that is a new layout, not the bar moving, and the card
        // keeps its offset.
        if let old = homeTop, old != top, besideRow, self.windowTop == windowTop {
            topShift = PhoneTopShift(count: topShift.count + 1, by: top - old)
        }
        homeTop = top; self.windowTop = windowTop
        if !chromeBarHidden { topLift = Double(max(0, top - windowTop)) }
    }

    /// The curve every chrome move takes: stepping aside over `--dur-med`, coming back over `--dur-quick`, both a fade
    /// under Reduce Motion.
    func chromeAnimation(hiding: Bool) -> Animation {
        let glide = PhoneTheme.glide
        return .timingCurve(glide.0, glide.1, glide.2, glide.3, duration: chromeSeconds(hiding: hiding))
    }
    func chromeSeconds(hiding: Bool) -> Double {
        reduceMotion ? PhoneTheme.fadeSeconds : hiding ? PhoneTheme.surfaceSeconds : PhoneTheme.quickSeconds
    }

    /// A change to the chrome's rule, drawn as the rule's outputs change: stepping aside over `--dur-med`, coming back
    /// over `--dur-quick` (`chromeAnimation`); the end zone's ride follows the finger with no animation.
    func chrome(_ change: (inout PhoneChrome) -> Void) {
        change(&chromeRule)
        let hidden = besideRow && chromeRule.hidden
        let barHidden = besideRow && chromeRule.barHidden
        let ride = hidden ? chromeRule.ride : 0
        if hidden == chromeHidden && barHidden == chromeBarHidden {
            if ride != chromeRide { chromeRide = ride }
            return
        }
        if hidden { chromeEndRoom = true }
        withAnimation(chromeAnimation(hiding: hidden), completionCriteria: .removed) {
            chromeHidden = hidden; chromeBarHidden = barHidden; chromeRide = ride
        } completion: { [weak self] in
            if let self, !self.chromeHidden { self.chromeEndRoom = false }
        }
    }
    /// The captain's Approve and build on comfortable Apple Pencil input: where the Pencil's move rule puts the message
    /// box (`PhonePencilPlacement`), and when a touch last came down and whether it was the Pencil, so a field's focus
    /// knows what gave it. Held only while Infinitary runs.
    var pencil = PhonePencilPlacement()
    var lastTouch: (pencil: Bool, at: Date)?
    /// The message box stands at the top with a Pencil in hand, so it and a card's reply field keep four lines of room.
    var pencilRoom = false
    /// Whether the touch that just gave a field focus was the Pencil's: one down under a second ago. A hardware key or a
    /// trackpad gives focus with no Pencil touch.
    var focusFromPencil: Bool {
        guard let lastTouch else { return false }
        return lastTouch.pencil && Date().timeIntervalSince(lastTouch.at) < 1
    }
    /// INF-2820 piece 2: the project the phone is focused on, which every message and card reply says to the first
    /// mate as a window's focus does; nil at All projects, which says nothing.
    var projectFocus: String?
    /// The card a call with the first mate is about: the one the captain looks at now.
    var cardInFront: String? { fields["visibleCardId"] }
    var fields: [String: String] {
        var fields: [String: String] = projectFocus.map { ["focusedProjectId": $0] } ?? [:]
        if let taskID { fields["taskId"] = taskID; return fields }
        guard cardsVisible else { return fields }
        switch card {
        case .current(let id): fields["visibleCardId"] = id
        case .past(let id): fields["pastCardId"] = id
        case nil: break
        }
        return fields
    }
}

/// INF-1062, the captain's one-row bar: the places the strip in the top bar switches between, in its order.
/// Home holds the cards and the message box; Tasks, Activity and Panels run to the foot with nothing over them.
/// INF-3830 piece 2, the captain's entry=tab: Panels is the fourth, shown only while the computer has panels to draw.
enum PhoneTab: CaseIterable {
    case home, tasks, activity, panels

    var title: String {
        switch self {
        case .home: PhoneMessages.phoneTabHome()
        case .tasks: PhoneMessages.phoneTabTasks()
        case .activity: PhoneMessages.phoneTabActivity()
        case .panels: PhoneMessages.phoneTabPanels()
        }
    }
    var identifier: String { "tab-\(self)" }
    /// INF-1334, the captain's icons: a house for Home, a checklist for the tasks, and a pulse line for Activity,
    /// the shape of the app's own activity glyph.
    var symbol: String {
        switch self {
        case .home: "house"
        case .tasks: "checklist"
        case .activity: "waveform.path.ecg"
        case .panels: "rectangle.3.group"
        }
    }
    /// Command-1 to Command-4, in the strip's order.
    var key: KeyEquivalent {
        switch self {
        case .home: "1"
        case .tasks: "2"
        case .activity: "3"
        case .panels: "4"
        }
    }
}

/// Shared shell slots. The composer has one structural identity across tabs and window layouts.
/// Home owns its card stack; the joined workspace supplies Tasks and the message composer.
struct PhoneWorkspace<Tasks: View, Composer: View>: View {
    let session: ReadOnlySession
    let tasks: Tasks?
    let composer: Composer?
    @Environment(\.scenePhase) private var scenePhase
    @State private var panelKeySelected = false
    @Environment(\.horizontalSizeClass) private var horizontalSize
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(PhoneAppearance.self) private var appearance: PhoneAppearance?
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.phoneOpenSettings) private var openSettings
    @Environment(\.phoneOpenComputer) private var openComputer
    @Environment(\.phoneGlanceOpening) private var glanceOpening
    @Environment(\.phoneLeaveSample) private var leaveSample
    @Environment(\.phoneTailscaleJoinOffer) private var tailscaleJoinOffer
    @Environment(\.phoneTailscaleJoinRing) private var tailscaleJoinRing
    @State private var selection = PhoneTab.home
    /// INF-1590: whether the bar and the tab controller show the wide layout, which a rotation reaches once its
    /// animation has ended, and whether one into the wide layout already shows Home (see `PhoneResizeWatch`).
    @State private var wideBar = false
    @State private var homeAhead = false
    @State private var resizing = PhoneResizing()
    @State private var messageContext: PhoneMessageContext
    @State private var rail = Rail.tasks
    @State private var panels: PhonePanelsModel

    init(session: ReadOnlySession, tasks: Tasks?, composer: Composer?) {
        self.session = session; self.tasks = tasks; self.composer = composer
        let context = PhoneMessageContext()
        _messageContext = State(initialValue: context)
        _panels = State(initialValue: PhonePanelsModel(session: session, context: context))
    }

    /// INF-1208's direction A: the window's room decides, so an open iPhone Duo gets the iPad's sidebar (`PhoneLayout`).
    private var wide: Bool { PhoneLayout.wide(horizontal: horizontalSize, vertical: verticalSize, size: viewport) }
    /// INF-1208's direction A: on an open iPhone Duo the sidebar reaches the fold (`PhoneLayout.sidebarWidth`).
    private var sidebarWidth: CGFloat { PhoneLayout.sidebarWidth(width: viewport.width, folds: folds) }
    /// The window's division regions in the workspace's space, read from iOS 27.1, that Split at the fold lets the layout
    /// heed; none before iOS 27.1, and none while the switch is off, so an open Duo then lays out as an iPad does.
    private var folds: [CGRect] { heeded(window).folds }
    private var split: Bool { appearance?.splitAtFold ?? true }
    /// A reading with its folds dropped while Split at the fold is off: no pages, and a record keeps its sheet.
    private func heeded(_ reading: PhoneLayout.Room) -> PhoneLayout.Room {
        PhoneLayout.Room(size: reading.size, folds: PhoneLayout.heeded(folds: reading.folds, split: split),
                         active: PhoneLayout.heeded(folds: reading.active, split: split))
    }
    /// The workspace's size, keyboard left out, from the same reading as its folds so the two never disagree.
    private var viewport: CGSize { window.size }
    /// INF-1208's direction C: the workspace's size and the folds in its space, every one and the active ones alone, and
    /// Home's own (`phoneReadsRoom`).
    @State private var window = PhoneLayout.Room()
    @State private var room = PhoneLayout.Room()
    /// INF-1208's direction C: the sidebar beside Home, or a panel above or below a fold that runs across the window.
    private var pages: PhoneLayout.Pages {
        PhoneLayout.pages(wide: wide, sidebar: sidebarWidth, horizontal: horizontalSize, vertical: verticalSize,
                          window: heeded(window), home: heeded(room),
                          typing: messageContext.keyboardUp && (messageContext.composerFocused || messageContext.replyFocused
                                                                   || messageContext.panelCardTyping),
                          panelTyping: messageContext.keyboardUp && messageContext.panelFieldFocused)
    }
    /// Whether a panel shows beside Home, so the strip leaves the bar and Home is always shown.
    private var paged: Bool { pages != .column }
    /// INF-1208's direction C: on a foldable's page a record opens in the panel's place; an iPad keeps its sheet.
    private var recordInPlace: Bool { PhoneLayout.recordInPlace(pages, width: viewport.width, folds: folds) }
    /// The captain's "Yes, move it under the side panel": the message box at the foot of the sidebar's page like a book.
    private var composerUnderPanel: Bool { PhoneLayout.composerUnderPanel(pages, width: viewport.width, folds: folds) }
    /// The captain's Maximize card: the shown card takes Home's room while the panel and the message box step aside.
    private var maximized: Bool {
        PhoneLayout.maximized(pages, chosen: appearance?.cardMaximized ?? false, cardShown: messageContext.cardShown)
    }
    /// Only the flat split poses get the Duo default. A half-folded device keeps its two pages.
    private var openDuo: Bool {
        guard window.active.isEmpty else { return false }
        switch pages {
        case .beside: return composerUnderPanel
        case .panelAbove, .typing, .panelTyping: return true
        default: return false
        }
    }
    private var panelsFolded: Bool {
        guard messageContext.cardShown else { return false }
        if openDuo {
            // Showing panels is a lasting choice. Only the automatic fold waits for the panel keyboard.
            return appearance?.duoPanelsShown != true && !(messageContext.keyboardUp && messageContext.panelFieldFocused)
        }
        // A task record opened from the card must still have a presenting panel on iPad.
        guard wide, window.folds.isEmpty, messageContext.taskID == nil else { return false }
        return PhoneLayout.cardNeedsPanelRoom(width: messageContext.cardWidth, stage: viewport.width - sidebarWidth - 1)
    }
    private var sharedFoot: Bool {
        openDuo && messageContext.cardShown && !maximized && !messageContext.composerAside && !pages.homeWaits
            && !messageContext.keyboardUp && !composerSeparate
    }
    private var composerSeparate: Bool { composerUnderPanel && !panelsFolded }
    /// The captain's full-screen cards: a card on Home's one column, an iPhone's upright or on its side or a narrow iPad
    /// window's, takes the pager beside the message box and lets reading step the chrome aside. A wide window, a Duo,
    /// the Pencil's message box at the top and a maximized card keep their own layouts.
    private var besideRow: Bool {
        shown == .home && pages == .column && (horizontalSize == .compact || phoneOnItsSide(verticalSize)) && !composerOnTop
            && messageContext.cardShown && composer != nil && !maximized
            // The pager's own width, the same under the card or in the pill, so the answer cannot flip as it moves.
            && (session.call.on ? messageContext.rowFitsInCall : messageContext.rowFits)
    }
    /// The top bar steps aside: on Home while a card is read, on Panels while a panel is read.
    private var barStepsAside: Bool {
        (shown == .home && messageContext.chromeBarHidden) || (shown == .panels && messageContext.panelsBarHidden)
    }
    /// INF-13746, INF-6926: on an iPhone on its side the keyboard and WebKit's form bar above it leave about 23 points
    /// under the bar; keeping 8 of them under the card left a text box in its body, or in a panel's own card, less room
    /// than the line its words type on, which was cut at the card's foot. A card's reply has no form bar, has about 83
    /// points there and keeps the 8.
    private var cardReachesKeyboard: Bool {
        (messageContext.bodyTyping || messageContext.panelCardTyping) && phoneOnItsSide(verticalSize)
    }
    /// The captain's Approve and build on comfortable Apple Pencil input: with a Pencil in hand and the switch on, the
    /// message box stands at the top of Home's column, upright or beside the sidebar. A window with a fold, a Duo's, keeps
    /// today's placement.
    private var composerOnTop: Bool {
        PhoneLayout.composerOnTop(pages, pencil: messageContext.pencil.top, chosen: appearance?.pencilTop ?? true,
                                  folds: window.folds, composerUnderPanel: composerUnderPanel)
    }
    /// The message box, and the call's row in it, is out of sight, so the chip stands for the call.
    /// On an iPhone on its side a card's keyboard leaves no room for the chip, so it waits for the keyboard to close.
    private var callCovered: Bool {
        shown != .home || maximized || pages.homeWaits || (messageContext.composerAside && !phoneOnItsSide(verticalSize))
    }
    private var offersPanelToggle: Bool {
        shown == .home && openDuo && messageContext.cardShown && !messageContext.keyboardUp && !maximized
    }
    private var canTakeWorkspaceKeys: Bool {
        scenePhase == .active && messageContext.taskID == nil
            && !messageContext.composerFocused && !messageContext.replyFocused
            && !messageContext.panelFieldFocused && !messageContext.panelCardTyping && !messageContext.bringRowsTakeKeys
            && !messageContext.waitingPhotosTakeKeys
    }
    private var takesPanelKeys: Bool {
        offersPanelToggle && canTakeWorkspaceKeys
    }
    private var takesTailscaleOfferKeys: Bool {
        tailscaleJoinOffer != nil && canTakeWorkspaceKeys && !(shown == .home && !messageContext.cardShown && messageContext.crewBrowsing)
    }
    private var takesWorkspaceKeys: Bool {
        takesPanelKeys || takesTailscaleOfferKeys
    }
    private func togglePanels() {
        panelKeySelected = false
        appearance?.duoPanelsShown = panelsFolded
    }
    private enum Rail: Hashable {
        case tasks, activity, panels

        var title: String {
            switch self {
            case .tasks: PhoneMessages.phoneTabTasks()
            case .activity: PhoneMessages.phoneTabActivity()
            case .panels: PhoneMessages.phoneTabPanels()
            }
        }
    }
    /// The wide layout (an iPad on its side, an open Duo) always shows the stage with its sidebar, without losing the compact tab selection.
    private var shown: PhoneTab { wideBar || homeAhead ? .home : selection }
    private var tabs: [PhoneTab] {
        PhoneTab.allCases.filter { ($0 != .tasks || tasks != nil) && ($0 != .panels || panels.available) }
    }

    private var workspaceTabs: some View {
        // INF-1062: the system tab controller holds the tabs with its own bar hidden; the strip in the top bar is the one control.
        // With its bar hidden the controller has no press of its own, so it never writes the selection: a write from it
        // could only repeat the strip or put back the tab it showed before a press (INF-1649 review R9: a Tasks press
        // right after launch, while Home's card was still loading, stayed on Home), as a second strip could.
        TabView(selection: Binding(get: { shown }, set: { _ in })) {
            tab(.home) { home }
            // INF-944 item 6: Activity is the last tab.
            // INF-2764: the Tasks list kept while another tab shows reads nothing until it shows again.
            if let tasks { tab(.tasks) { noticed(tasks.background(PhoneTheme.background)).environment(\.phoneTasksShown, shown == .tasks)
                // INF-1208's direction C: with records in the panel's place, the sidebar's list opens them.
                .environment(\.phoneTasksTakesPoints, !recordInPlace) } }
            tab(.activity) { noticed(activity.background(PhoneTheme.background).accessibilityIdentifier("activity-list")) }
            if panels.available { tab(.panels) { noticed(PhonePanelsColumn(model: panels).background(PhoneTheme.background)) } }
        }
        .toolbar {
            if offersPanelToggle {
                ToolbarItem(placement: .topBarLeading) {
                    let showing = !panelsFolded
                    Button(action: togglePanels) {
                        Text(showing ? PhoneMessages.shellCardFoldPanels() : PhoneMessages.shellCardShowPanels())
                            .font(PhoneFont.callout).lineLimit(1).minimumScaleFactor(0.75)
                    }
                    .overlay {
                        if takesPanelKeys && panelKeySelected {
                            Capsule().strokeBorder(PhoneTheme.accent, lineWidth: 1.5).allowsHitTesting(false)
                        }
                    }
                    .accessibilityValue(Text(verbatim: takesPanelKeys && panelKeySelected ? "1" : "0"))
                    .accessibilityIdentifier("toggle-phone-panels")
                }
            }
            // INF-1062: the strip sits in the bar's middle; the wide layout shows the stage beside its sidebar and needs none.
            if !wideBar {
                ToolbarItem(placement: .principal) {
                    PhoneTabStrip(tabs: tabs, selection: $selection)
                        .modifier(PhoneSwipeReasonFades(context: messageContext))
                        .overlay {
                            if let reason = messageContext.swipeReason {
                                PhoneCardSwipeReasonPill(reason: reason, context: messageContext)
                            }
                        }
                }
            } else if let reason = messageContext.swipeReason {
                ToolbarItem(placement: .principal) { PhoneCardSwipeReasonPill(reason: reason, context: messageContext) }
            }
        }
        .toolbarVisibility(barStepsAside ? .hidden : .automatic, for: .navigationBar)
        // The panel toggle runs when a card replaces the crew scene, and on Home with no card the Tailscale offer's
        // keys step aside while `messageContext.crewBrowsing` holds them, so the two responders never own the keys together.
        .background {
            PhoneBrowsingKeys(active: takesWorkspaceKeys, returnOpens: true, keys: [.next, .open, .stop],
                              yieldsToPresentations: true, yieldsToTextInput: true) { key in
                guard takesWorkspaceKeys else { return }
                switch key {
                case .next:
                    if takesPanelKeys && takesTailscaleOfferKeys {
                        if !panelKeySelected && !tailscaleJoinRing.wrappedValue {
                            panelKeySelected = true
                        } else if panelKeySelected {
                            panelKeySelected = false
                            tailscaleJoinRing.wrappedValue = true
                        } else {
                            tailscaleJoinRing.wrappedValue = false
                        }
                    } else if takesPanelKeys {
                        panelKeySelected.toggle()
                    } else if takesTailscaleOfferKeys {
                        tailscaleJoinRing.wrappedValue.toggle()
                    }
                case .open:
                    if takesPanelKeys && panelKeySelected {
                        togglePanels()
                    } else if takesTailscaleOfferKeys && tailscaleJoinRing.wrappedValue {
                        tailscaleJoinOffer?()
                    }
                case .stop:
                    panelKeySelected = false
                    tailscaleJoinRing.wrappedValue = false
                default: break
                }
            }
        }
        .onChange(of: takesWorkspaceKeys) { _, takesKeys in
            if !takesKeys {
                panelKeySelected = false
                tailscaleJoinRing.wrappedValue = false
            }
        }
    }

    var body: some View {
        let _ = PhoneDraws.drew("workspace")
        workspaceTabs
        .modifier(PhoneNoticesLeave(session: session, voiceOver: voiceOver))
        // INF-2095: the isolated phone gate's menu tap probe, in a simulator build with its switch only.
        .overlay(alignment: .topLeading) {
            if let probe = PhoneMenuTapProbe.shared { PhoneMenuTapProbeReading(probe: probe).id(probe.redraws) }
        }
        .task { PhoneMenuTapProbe.shared?.install(session) }
        .task(id: PhonePanelsRun(session: ObjectIdentifier(session), serves: session.servesPanels)) { await panels.run(on: session) }
        // A panel that decides for itself whether it shows runs out of sight until it says so.
        .background { PhonePanelsOutOfSight(model: panels) }
        // A folded or hidden panel keeps running; one on the screen is told so, and the tab leaves once none is left.
        .onChange(of: shown == .panels || (wideBar && !panelsFolded && !maximized && rail == .panels), initial: true) { _, visible in panels.visible = visible }
        .onChange(of: scenePhase == .active, initial: true) { _, active in panels.active = active }
        .onChange(of: panels.available) { _, available in
            guard !available else { return }
            if selection == .panels { selection = .home }
            if rail == .panels { rail = tasks == nil ? .activity : .tasks }
        }
        .environment(messageContext)
        .environment(panels)
        // One Report sheet for a card's flag, the reply's long press and the View menu's commands.
        .sheet(item: Binding(get: { messageContext.report }, set: { messageContext.report = $0 })) { opening in
            PhoneReportSheet(session: session, opening: opening)
        }
        .sheet(item: Binding(get: { messageContext.share }, set: { messageContext.share = $0 })) { opening in
            PhoneShareSheet(session: session, opening: opening)
        }
        .sheet(item: Binding(get: { messageContext.linkInput }, set: { messageContext.linkInput = $0 })) { opening in
            PhoneLinkInputSheet(session: session, opening: opening).environment(messageContext)
        }
        .modifier(PhoneCardMenus(home: PhoneHomeMenus(session: session, context: messageContext)))
        // The first reading is the layout the workspace opens in, so the bar starts there.
        .onChange(of: paged, initial: true) { old, paged in if old == paged { wideBar = paged } else { settle(paged) } }
        .onChange(of: shown == .home, initial: true) { _, visible in messageContext.cardsVisible = visible; panels.homeVisible = visible }
        .modifier(PhoneCallInWorkspace(call: session.call, context: messageContext, offered: session.offersCall && !callCovered))
        .onChange(of: session.projectFocus, initial: true) { _, focus in messageContext.projectFocus = focus; panels.focus = focus }
        // The message box is Home's alone, so a keyboard typing into it closes with the tab it leaves.
        .onChange(of: shown) { _, tab in if tab != .home { dismissPhoneKeyboard() } }
        .onPhoneKeyboard { up in messageContext.keyboardUp = up }
        .modifier(PhoneChromeSignals(session: session, context: messageContext, shown: shown, besideRow: besideRow,
                                     barStepsAside: barStepsAside,
                                     panelsReadable: shown == .panels && !wideBar && (horizontalSize == .compact || phoneOnItsSide(verticalSize)),
                                     viewport: viewport))
        .onChange(of: messageContext.restoring) { _, id in if id != nil { selection = .home } }
        .onChange(of: session.raisedCardID) { _, id in
            guard let id else { return }
            session.raisedCardID = nil
            messageContext.restoring = id
        }
        .onChange(of: messageContext.showOnHome) { _, id in if id != nil { selection = .home } }
        // A panel's draft starts the message on Home, whose message box takes the words once it shows.
        .onChange(of: messageContext.draft) { _, draft in if draft != nil { selection = .home } }
        .onChange(of: messageContext.openSettings) { _, place in
            guard let place else { return }
            messageContext.openSettings = nil
            openSettings(place)
        }
        .onChange(of: messageContext.pointTask) { _, point in
            guard point != nil, tasks != nil else { return }
            if paged { rail = .tasks; restoreCard() } else { selection = .tasks }
        }
        // INF-7417: a widget's tap on a working task, its message box or anywhere else.
        .onChange(of: glanceOpening, initial: true) { _, opening in
            guard let opening else { return }
            opening.taken()
            switch opening.place {
            case .task(let id): messageContext.pointTask = .init(id: id, record: true)
            case .message: selection = .home; messageContext.focusComposer = true
            case .home: selection = .home
            }
        }
        // INF-4794: a card push's tap opens its card on Home, as the pill's tap does.
        .onChange(of: session.pushOpens) { _, _ in selection = .home }
        .onChange(of: messageContext.pastCard) { _, id in
            guard let id else { return }
            messageContext.pastCard = nil
            selection = .home; session.showCardID = id
        }
        // INF-1524: a card's task key opens its record on Tasks, or in the sidebar beside the stage.
        .onChange(of: messageContext.openTask) { _, key in
            guard key != nil, tasks != nil else { return }
            if paged { rail = .tasks; restoreCard() } else { selection = .tasks }
        }
        .onChange(of: paged, initial: true) { _, paged in messageContext.cardSizeOffered = paged }
        .onChange(of: composerOnTop, initial: true) { _, top in messageContext.pencilRoom = top }
        // The Pencil's move rule hears each field's focus and what gave it, and iPadOS's own reading on each return.
        .onChange(of: messageContext.composerFocused || messageContext.replyFocused) { _, focused in
            if focused { messageContext.pencil.focused(by: messageContext.focusFromPencil ? .pencil : .other) }
            else { messageContext.pencil.unfocused() }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            guard phase == .active else { return }
            messageContext.chrome { $0.show() }
            messageContext.panelsChrome { $0.show() }
            let expected = phonePencilExpected()
            if expected { appearance?.sawPencil() }
            messageContext.pencil.expected(expected)
        }
        .background {
            PhonePencilWatch(pencil: { onField in
                appearance?.sawPencil()
                messageContext.pencil.pencil(onField: onField)
            }, touched: { pencil in messageContext.lastTouch = (pencil, Date()) }).frame(width: 0, height: 0)
        }
        .onChange(of: openDuo, initial: true) { _, enabled in
            messageContext.cardFirst = enabled
            if !enabled { messageContext.replyTucked = false }
        }
        .background(alignment: .top) {
            // INF-1590: Home brought in for a turn into landscape is laid out at the new size while the window is still
            // upright, so this fill reaches past the workspace's foot and the root's system white never shows.
            PhoneTheme.background.frame(height: max(viewport.width, viewport.height)).ignoresSafeArea().allowsHitTesting(false)
        }
        // Measure window space without treating the keyboard as an orientation change, with its folds in one reading.
        .phoneReadsRoom($window)
        .onChange(of: window.folds, initial: true) { _, found in
            // Split at the fold shows in Settings once this device has shown a fold, whatever the switch reads.
            if PhoneLayout.foldsDown(found) { appearance?.sawFold() }
        }
        .background {
            PhoneResizeWatch(resizing: resizing) { size in
                // A rotation into the wide layout brings Home in before it starts, so Home turns with the window.
                guard PhoneLayout.wide(horizontal: horizontalSize, vertical: verticalSize, size: size), !wideBar, !homeAhead, selection != .home else { return false }
                homeAhead = true
                let ended = resizing.ended
                resizing.ended = { ended(); homeAhead = false }
                return true
            }.frame(width: 0, height: 0)
        }
    }

    /// A card's task key or a panel's pointing opens the record in the sidebar, so a maximized card gives the split back
    /// for the record to show, as the Mac restores a card for the main message.
    private func restoreCard() {
        if maximized { appearance?.cardMaximized = false }
        if openDuo && panelsFolded { appearance?.duoPanelsShown = true }
    }

    /// INF-1590: the strip, and a tab other than Home, follow the layout once a rotation has ended, and on the main
    /// queue's next turn when no rotation runs.
    private func settle(_ wide: Bool) {
        if resizing.running > 0 {
            resizing.ended = { wideBar = wide; homeAhead = false }
        } else {
            DispatchQueue.main.async { wideBar = wide; homeAhead = false }
        }
    }

    /// Each tab keeps its own state while another is shown, so a draft, a scroll position and a search survive a change
    /// of tab (INF-209), and the tab controller takes a tab that is away out of the view hierarchy, so nothing in it is
    /// drawn, pressable or read. The reach line sits under the bar on every tab.
    private func tab(_ tab: PhoneTab, @ViewBuilder content: () -> some View) -> some View {
        content()
            .safeAreaInset(edge: .top, spacing: 0) {
                // The focused project's row and the sample's line belong to the top bar, and step aside with it.
                if !(barStepsAside && shown == tab) { VStack(spacing: 0) {
                    if session.call.on && callCovered { PhoneCallChip(call: session.call).padding(.bottom, PhoneTheme.space2) }
                    reachLine(tab)
                    // INF-2820 piece 2: the focused project's row, under the reach line, across the sidebar and the stage.
                    PhoneFocusRow(session: session).background(tab == .home ? .clear : PhoneTheme.background)
                } }
            }
            // INF-1208's direction C: the tab controller asks the shown tab about the bar, so each tab asks for one row.
            .phoneOneRowBar()
            .toolbar(.hidden, for: .tabBar)
            .tag(tab)
    }

    /// INF-1062: Home is the stage and, under it in the same column, the last turn and the message box; on a landscape
    /// iPad the sidebar stands beside both. One place in the tree for either layout keeps one draft (INF-209).
    /// INF-3462: the crew scene is Home's bottom layer, drawn across the window, with all of this over it.
    private var home: some View {
        PhoneCards(session: session, sharedFoot: sharedFoot || besideRow) { stage, pager in
            homePages(stage: stage, pager: pager)
        }
    }

    private func homePages(stage: some View, pager: some View) -> some View {
        // INF-1208's direction C: one layout for every pose, so each part keeps its place in the tree as the window
        // turns or folds (`PhonePagesLayout`).
        // INF-4838: the workspace's one reading of Home's room feeds the layout, which keeps the card and the message box
        // off the fold by arithmetic as it places them.
        PhonePagesLayout(pages: pages, composerUnderPanel: composerUnderPanel, composerOnTop: composerOnTop, maximized: maximized,
                         folds: heeded(room).folds, panelsFolded: panelsFolded, openDuo: openDuo,
                         cardWidth: openDuo && !wide ? nil : PhoneLayout.readingWidth(messageContext.cardWidth),
                         besideRow: besideRow && !messageContext.composerFocused, call: session.call.on,
                         chromeHidden: besideRow && messageContext.chromeHidden, chromeRide: messageContext.chromeRide,
                         chromeSpan: messageContext.chromeSpan, slides: !reduceMotion) {
            if paged {
                // Clipped, so a panel squeezed by the keyboard draws nothing past its page. Under a maximized card it
                // waits hidden in its place, running, its pick and scroll kept for Restore.
                sidebar.clipped().phoneWaits(maximized || panelsFolded).layoutValue(key: PhonePagesRole.self, value: .panel)
                if case .beside = pages {
                    Rectangle().fill(PhoneTheme.line).opacity(maximized || panelsFolded ? 0 : 1)
                        .layoutValue(key: PhonePagesRole.self, value: .divider)
                }
            }
            // INF-1208's direction A: on an open iPhone Duo the layout keeps the card to one side of its fold, unless it
            // is maximized across both pages.
            noticed(stage.frame(maxWidth: .infinity, maxHeight: .infinity), home: true)
                // One element, so its waiting leaves the cards beside the shown one out of accessibility (`phoneWaits`).
                .accessibilityElement(children: .contain)
                .phoneWaits(pages.homeWaits)
                .layoutValue(key: PhonePagesRole.self, value: .stage)
            // Over the message box, whose lines run the whole row, so the pill's buttons keep their touches.
            if sharedFoot || besideRow { pager.zIndex(1).layoutValue(key: PhonePagesRole.self, value: .pager) }
            if let composer {
                composer
                    .fixedSize(horizontal: false, vertical: true)
                    // Stepped aside, it answers to its own name, so a reading of the message box never finds it undrawn.
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier(messageContext.composerAside ? "phone-composer-aside" : "phone-composer")
                    .padding(.horizontal, PhoneTheme.space4)
                    .padding(.bottom, PhoneTheme.space2)
                    // INF-2568 and INF-3468, the captain: "hide pager and everything below the card (the main chat
                    // input etc) to make more space". While a text box in a card holds the keyboard, the message box,
                    // the last turn and its notes step aside, kept in place so the draft stays, and the card keeps
                    // the message box's 8 points above the keyboard, except where a body's box or a panel's card reaches it.
                    .frame(height: messageContext.composerAside ? 0 : nil, alignment: .top)
                    .opacity(messageContext.composerAside ? 0 : 1).allowsHitTesting(!messageContext.composerAside)
                    .accessibilityHidden(messageContext.composerAside)
                    .padding(.bottom, messageContext.composerAside && !cardReachesKeyboard ? PhoneTheme.space2 : 0)
                    // INF-1208's direction A: the layout keeps the message box to the card's side of the fold.
                    // Under a maximized card the message box waits hidden, its draft kept, as the Mac's main message does.
                    .phoneWaits(pages.homeWaits || maximized)
                    // The bottom row's height, which the card's end zone rides over.
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                        if !messageContext.chromeHidden && !messageContext.composerFocused && height > 0 { messageContext.rowHeight = height }
                    }
                    // Reduce Motion: the row fades where it would slide.
                    .opacity(besideRow && reduceMotion && messageContext.chromeHidden ? messageContext.chromeRide : 1)
                    .layoutValue(key: PhonePagesRole.self, value: .composer)
            }
        }.phoneReadsRoom($room)
            // Home's insets and width: the bottom inset the card's end zone rides over, the top one the top bar's leaving
            // and return move (`PhoneMessageContext.topShift`), and the width the bottom row fits in. One reader for all:
            // a second geometry reader around the cards left an iPad's card body read by assistive tech through a stale
            // transform, at places the body no longer drew.
            .onGeometryChange(for: HomeGeometry.self) { HomeGeometry(insets: $0.safeAreaInsets, width: $0.size.width) } action: { home in
                let insets = home.insets
                if messageContext.homeWidth != home.width { messageContext.homeWidth = home.width }
                if messageContext.bottomSafe != insets.bottom { messageContext.bottomSafe = insets.bottom }
                messageContext.homeTopChanged(insets.top, windowTop: phoneWindowTop())
            }
            .phoneSceneBackdrop().background(PhoneTheme.background)
            // INF-1208's direction C: the crew scene's Open task brings the record to the Tasks panel's place too.
            .environment(\.phoneRecordInPlace, recordInPlace)
    }

    /// INF-1062, the captain's pick: the computer's name left the bar, so one line under it on every tab says the reach
    /// with its time while the computer is not in reach, and nothing while it is. INF-589 item 11: said once.
    /// INF-3462: on Home the line stands bare over the crew scene, so no band of its own cuts the scene straight.
    /// INF-2820 piece 1: a press on the line opens Settings at Your computer, so leaving, forgetting or taking over stays
    /// one press away while it shows. It takes a tap rather than becoming a Button, which would fold its words into one
    /// label; Command-I reaches the same page from a keyboard.
    /// The sample says so on the same line, on every tab, with Leave the sample beside it, so leaving is one press.
    @ViewBuilder private func reachLine(_ tab: PhoneTab) -> some View {
        if session.isSample {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: PhoneTheme.space3) { sampleWords; leaveSampleButton }
                VStack(spacing: 0) { sampleWords; leaveSampleButton }
            }
            .padding(.horizontal, PhoneTheme.space4).padding(.bottom, PhoneTheme.space2)
            .frame(maxWidth: .infinity)
            .background(tab == .home ? .clear : PhoneTheme.background)
            .accessibilityElement(children: .contain).accessibilityIdentifier("sample-line")
        } else if session.reach != "in-reach" {
            PhoneReach(session: session, oneLine: true)
                .padding(.horizontal, PhoneTheme.space4).padding(.bottom, PhoneTheme.space2)
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
                .onTapGesture { openComputer() }
                .background(tab == .home ? .clear : PhoneTheme.background)
                .accessibilityElement(children: .contain).accessibilityIdentifier("reach-line")
        }
    }

    private var sampleWords: some View {
        Text(PhoneMessages.phoneSampleBand()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary)
            .multilineTextAlignment(.center)
    }

    private var leaveSampleButton: some View {
        // Plain words in the accent, as the reach line's own size, so the line stays one line under the bar.
        Button(PhoneMessages.phoneSampleLeave()) { leaveSample() }
            .buttonStyle(.plain).font(PhoneFont.micro).foregroundStyle(PhoneTheme.accent)
            .frame(minHeight: 44).contentShape(Rectangle()).fixedSize()
            .accessibilityIdentifier("leave-sample")
    }

    /// INF-589 item 6, placed by item 16: the pill sits at the top of what it is over, under the bar and beside the sidebar.
    /// An iPhone on its side gives the card that height, so it shows no pill: a new card's waits until it is upright, and a
    /// change taken back says why on its place's own line instead (`ReadOnlySession.takenBack`), until the pill shows it upright.
    /// INF-1524, the captain's pick: on Home a new card is counted beside the pager instead, so only a reply's pill shows there.
    private func noticed(_ content: some View, home: Bool = false) -> some View {
        content.modifier(PhoneNoticed(session: session, messageContext: messageContext, home: home) { selection = .home })
    }

    private var activity: some View {
        PhoneActivityFeed(session: session, openTask: tasks == nil ? nil : { messageContext.openTask = $0 })
    }

    // INF-589 item 16: Tasks and Activity as a segmented pair at the sidebar's top, each scrolling alone.
    // INF-944 item 6: in the tabs' order, opening on Tasks.
    private var sidebar: some View {
        VStack(spacing: 0) {
            if (tasks != nil || panels.available) && !(rail == .tasks && messageContext.recordInPlace) {
                let rails = (tasks != nil ? [Rail.tasks] : []) + [.activity] + (panels.available ? [.panels] : [])
                PhoneSegmentedControl(name: PhoneMessages.phoneWorkspaceShow(), choices: rails.map(\.title),
                                      selected: rails.firstIndex(of: rail)) { rail = rails[$0] }
                    .padding([.horizontal, .top], PhoneTheme.space4).padding(.bottom, PhoneTheme.space2)
                    // INF-1208's direction C: a page wider than the reading column keeps the picker over its lists.
                    .frame(maxWidth: PhoneColumn.width)
                    .accessibilityIdentifier("sidebar-picker")
            }
            if let tasks, rail == .tasks { tasks.environment(\.phoneRecordInPlace, recordInPlace) }
            else if rail == .panels, panels.available { PhonePanelsColumn(model: panels) }
            else { activity }
        }
        .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity).background(PhoneTheme.panel)
        .accessibilityElement(children: .contain).accessibilityIdentifier("phone-sidebar")
    }
}

/// How long the notices over the workspace stay. This and the two pieces after it read what an arrival changes, so an
/// arrival runs them and not the workspace, which draws the tabs, the bar and the stage's layout again.
private struct PhoneNoticesLeave: ViewModifier {
    let session: ReadOnlySession
    let voiceOver: Bool

    func body(content: Content) -> some View {
        content
        .task(id: session.notice) {
            // A reply notice leaves on its own; one about a new card waits until it is read or swiped.
            guard let notice = session.notice, notice.reply, !voiceOver else { return }
            try? await Task.sleep(for: .seconds(5))
            if session.notice == notice { session.notice = nil }
        }
        .task(id: session.changeNotice) {
            // INF-2553: the words about a taken-back change stay long enough to read, then leave on their own.
            guard let change = session.changeNotice, !voiceOver else { return }
            try? await Task.sleep(for: .seconds(8))
            if session.changeNotice == change { session.changeNotice = nil }
        }
    }
}

private struct PhoneNoticed: ViewModifier {
    let session: ReadOnlySession
    let messageContext: PhoneMessageContext
    let home: Bool
    let goHome: () -> Void
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            ZStack {
                // INF-2553: a change shown at the tap that the computer refused or could not confirm says why here,
                // in front of any other notice, since it is about what the captain just did.
                if let change = session.changeNotice, !phoneOnItsSide(verticalSize) {
                    PhoneChangePill(notice: change) { if session.changeNotice == change { session.changeNotice = nil } }
                    .task(id: change.id) { session.noticeShown(change) }
                    .padding(.top, PhoneTheme.space2).padding(.horizontal, PhoneTheme.space4)
                    .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                } else if let notice = session.notice, !phoneOnItsSide(verticalSize), !(home && !notice.reply),
                   !(messageContext.cardsVisible && messageContext.card == .current(notice.cardID)) {
                    PhoneNoticePill(notice: notice, open: {
                        goHome(); session.showCardID = notice.cardID; session.notice = nil
                    }, dismiss: { session.notice = nil })
                    .padding(.top, PhoneTheme.space2).padding(.horizontal, PhoneTheme.space4)
                    .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                }
            }.animation(.snappy, value: session.notice).animation(.snappy, value: session.changeNotice)
        }
    }
}

/// INF-1590: how many of the window's size changes, such as rotations, are still animating, and what runs once the
/// last has ended. A plain class, so a change draws nothing.
@MainActor final class PhoneResizing {
    var running = 0
    var ended: () -> Void = {}
}

/// INF-1590: a rotation lays the window out inside UIKit's animation. Views that left or entered the window while it
/// ran, such as the strip and the tab the tab controller left, at times left one of its animations started and never
/// stopped, so XCTest's wait for the app to settle never ended. Home, put back once a rotation into landscape had ended,
/// came back short by a keyboard inset it took while out of the window. So this view controller, with no view of its
/// own, hears each size change before UIKit animates it, when `before` may bring Home in at once, unanimated, and runs
/// what waits for the change once it ends.
private struct PhoneResizeWatch: UIViewControllerRepresentable {
    let resizing: PhoneResizing
    let before: (CGSize) -> Bool
    func makeUIViewController(context: Context) -> Watcher { Watcher(resizing: resizing, before: before) }
    func updateUIViewController(_ watcher: Watcher, context: Context) { watcher.before = before }

    final class Watcher: UIViewController {
        let resizing: PhoneResizing
        var before: (CGSize) -> Bool
        init(resizing: PhoneResizing, before: @escaping (CGSize) -> Bool) {
            self.resizing = resizing; self.before = before
            super.init(nibName: nil, bundle: nil)
        }
        required init?(coder: NSCoder) { nil }
        override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
            resizing.running += 1
            UIView.performWithoutAnimation {
                if before(size) { view.window?.rootViewController?.view.layoutIfNeeded() }
            }
            super.viewWillTransition(to: size, with: coordinator)
            coordinator.animate(alongsideTransition: nil) { [resizing] _ in
                resizing.running -= 1
                guard resizing.running == 0 else { return }
                let ended = resizing.ended
                resizing.ended = {}
                ended()
            }
        }
    }
}

/// INF-1062, the captain's one-row bar: Home, Tasks and Activity in the bar's middle. INF-1328: the captain chose
/// Apple's segmented control, so iOS 26 draws it on glass with the system's own lit tab and no unread dot; the notice
/// pill and the stage's next chevron still mark an unread card. INF-1334: each tab is an icon, and VoiceOver reads its
/// name in a tab bar. The icons keep the bar's own size at every type setting, as the system's bars do.
struct PhoneTabStrip: View {
    let tabs: [PhoneTab]
    @Binding var selection: PhoneTab

    /// INF-1517, the captain's Round: the system's control lights a tab (W - 8) / n - 5.3 points wide and 40 tall in a
    /// strip W wide, measured on an iOS 27 simulator, so this width makes the lit tab a 40-point circle.
    private var roundWidth: CGFloat { CGFloat(tabs.count) * (40 + 16.0 / 3) + 8 }

    private var picker: some View {
        PhoneSegmentedControl(name: PhoneMessages.phoneWorkspaceTabs(),
                              segments: tabs.map { .symbol($0.symbol, title: $0.title, identifier: $0.identifier) },
                              selected: tabs.firstIndex(of: selection)) { selection = tabs[$0] }
    }

    var body: some View {
        // The icons keep their size at every type setting, so the round width always fits between the side buttons.
        picker.frame(width: roundWidth)
        .dynamicTypeSize(...DynamicTypeSize.large)
        // A segmented control takes no key equivalents of its own, so Command-1 to -4 ride unseen buttons beside it.
        .background {
            ForEach(tabs, id: \.self) { tab in
                Button(tab.title) { selection = tab }.keyboardShortcut(tab.key, modifiers: .command)
                    .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
        .accessibilityLabel(PhoneMessages.phoneWorkspaceTabs())
        .accessibilityIdentifier("phone-tabs")
    }
}

/// A quiet pill under the bar: what arrived and the card's title. A tap opens the card; a swipe dismisses it.
private struct PhoneNoticePill: View {
    let notice: PhoneNotice
    let open: () -> Void
    let dismiss: () -> Void
    @State private var drag = CGSize.zero

    var body: some View {
        Button(action: open) {
            HStack(spacing: PhoneTheme.space2) {
                Text(notice.reply ? PhoneMessages.phoneNoticeReply() : PhoneMessages.phoneNoticeNewCard()).textCase(.uppercase).font(PhoneFont.micro).tracking(PhoneFont.labelTracking)
                    .foregroundStyle(PhoneTheme.accent).fixedSize()
                Text(notice.title).font(PhoneFont.callout).foregroundStyle(PhoneTheme.text).lineLimit(1)
            }
            .padding(.horizontal, PhoneTheme.space4).frame(minHeight: 44)
            .modifier(PhoneNoticeSurface())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain).frame(maxWidth: PhoneColumn.inside)
        .offset(x: drag.width, y: min(0, drag.height))
        .highPriorityGesture(DragGesture(minimumDistance: 12)
            .onChanged { drag = $0.translation }
            .onEnded { value in
                if value.translation.height < -16 || abs(value.translation.width) > 60 { dismiss() }
                else { withAnimation(.snappy) { drag = .zero } }
            })
        .accessibilityLabel(PhoneMessages.phoneNoticeLabel(kind: notice.reply ? PhoneMessages.phoneNoticeReply() : PhoneMessages.phoneNoticeNewCard(), title: notice.title))
        .accessibilityHint(PhoneMessages.phoneNoticeOpenHint())
        .accessibilityAction(named: PhoneMessages.phoneNoticeDismiss(), dismiss)
        .accessibilityIdentifier("phone-notice")
    }
}

/// INF-2553: why a change shown at the tap was taken back, in the notice pill's place and surface. A tap or a swipe
/// dismisses it.
private struct PhoneChangePill: View {
    let notice: PhoneChangeNotice
    let dismiss: () -> Void

    var body: some View {
        Button(action: dismiss) {
            Text(notice.words).font(PhoneFont.callout).foregroundStyle(PhoneTheme.text).multilineTextAlignment(.leading)
                .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space2).frame(minHeight: 44)
                .modifier(PhoneNoticeSurface())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).frame(maxWidth: PhoneColumn.inside)
        .highPriorityGesture(DragGesture(minimumDistance: 12).onEnded { _ in dismiss() })
        .accessibilityHint(PhoneMessages.phoneNoticeDismissHint())
        .accessibilityIdentifier("change-notice")
    }
}

/// INF-944 item 4: the pill floats over content under the bar, so on iOS 26 it is glass, as the bar is.
private struct PhoneNoticeSurface: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 26, *) { content.glassEffect(.regular.interactive(), in: Capsule()) } else {
            content.background(PhoneTheme.surface, in: Capsule())
                .overlay { Capsule().strokeBorder(PhoneTheme.line) }
                .shadow(color: .black.opacity(0.12), radius: 12, y: 6)
        }
    }
}

/// Activity's lines in the project focus, read in a view of their own: the feed and the board change at most pushes, and
/// read in the workspace's body they would draw Home and every other tab again with each one.
struct PhoneActivityFeed: View {
    let session: ReadOnlySession
    var openTask: ((String) -> Void)?

    var body: some View {
        PhoneActivity(lines: PhoneProjectFocus.lines(session.activity, key: PhoneProjectFocus.key(session.projectFocus, board: session.board)),
                      board: session.board, openTask: openTask)
    }
}

/// INF-1845, the captain's plan B: Activity as the Mac's panel draws it, with the Mac's own words. The newest line is
/// at the bottom, and each line is one row: its dot, its key, its words on two lines at most, and its age.
/// The list opens at its newest line and follows each new one while the reader is at the bottom, as a chat does; once
/// they scroll up it stays where they read until they come back down. A tap on a line shows the Mac's line summary
/// (INF-1761); a tap on its key opens the task's record, as a click on a key does on the Mac.
struct PhoneActivity: View {
    let lines: [ActivityLine]
    var board: PhoneBoard?
    /// Opens a task's record by its key; nil where the phone shows no Tasks.
    var openTask: ((String) -> Void)?
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var atBottom = true
    /// Whether the list follows new lines: true until the reader leaves the bottom, and again once they come back.
    @State private var pinned = true
    @State private var summary: Summary?

    private struct Summary: Identifiable { let id: Int; let line: ActivityLine }

    /// What changes when a line arrives, the window slides or the newest line is written again.
    private var newest: String { "\(lines.count)|\(lines.last?.at ?? 0)|\(lines.last?.text ?? "")" }

    var body: some View {
        ScrollView {
            TimelineView(.periodic(from: .now, by: 60)) { timeline in
                LazyVStack(alignment: .leading, spacing: 0) {
                    if lines.isEmpty { Text(PhoneMessages.phoneActivityEmpty()).foregroundStyle(PhoneTheme.muted).font(PhoneFont.callout) }
                    ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                        row(line, now: timeline.date)
                            .contentShape(Rectangle())
                            .onTapGesture { summary = Summary(id: index, line: line) }
                    }
                }
            }
            .padding(PhoneTheme.space4).frame(maxWidth: PhoneColumn.width).frame(maxWidth: .infinity)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.visibleRect.maxY >= geometry.contentSize.height + geometry.contentInsets.bottom - PhoneTheme.space2
        } action: { _, bottom in atBottom = bottom }
        // Only the reader's own scroll pins or unpins the list, once it has come to rest.
        .onScrollPhaseChange { _, phase in if phase == .idle { pinned = atBottom } }
        .onChange(of: newest) { if pinned { position.scrollTo(edge: .bottom) } }
        // Lines that came while another tab was shown are followed on the way back, too.
        .onAppear { if pinned { position.scrollTo(edge: .bottom) } }
        .sheet(item: $summary) { shown in
            PhoneActivitySummary(line: shown.line, task: task(shown.line.taskKey), project: project(shown.line.taskKey)) {
                summary = nil
            }
            .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).phoneSheetSurface()
        }
    }

    private func row(_ line: ActivityLine, now: Date) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
            Circle().fill(Self.tone(line.kind)).frame(width: 6, height: 6).accessibilityHidden(true)
            if let key = line.taskKey {
                if let openTask, task(key) != nil {
                    Button(key) { openTask(key) }.buttonStyle(.plain)
                        .font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).underline().fixedSize()
                        .accessibilityHint(PhoneMessages.phoneActivityOpenTaskHint()).accessibilityIdentifier("activity-key")
                } else {
                    Text(key).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).fixedSize()
                }
            }
            Text(line.text).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                .lineLimit(2).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("activity-text")
            Text(Self.age(line.at, now: now)).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                .fixedSize().accessibilityLabel(Self.exactTime(line.at))
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .contain)
    }

    private func task(_ key: String?) -> PhoneTask? {
        guard let key else { return nil }
        return board?.tasks.first { $0.key == key }
    }

    private func project(_ key: String?) -> String? {
        guard let task = task(key) else { return nil }
        return board?.projects.first { $0.id == task.projectId }?.name
    }

    static func exactTime(_ at: Double) -> String {
        PhoneFormats.dateTime(Date(timeIntervalSince1970: at / 1000))
    }

    // The same units as the desktop's feedRelativeAge; wording still comes from the computer.
    static func age(_ at: Double, now: Date) -> String {
        PhoneFormats.relativeAge(at, now: now.timeIntervalSince1970 * 1000)
    }

    static func tone(_ kind: String) -> Color {
        switch kind {
        case "ok": PhoneTheme.accent
        case "warn": PhoneTheme.warning
        case "danger": PhoneTheme.danger
        case "you": PhoneTheme.captain
        default: PhoneTheme.muted
        }
    }
}

/// INF-1845: the Mac's Activity line summary (INF-1761) on the phone, for the line a tap chose: its key, dot and exact
/// time, its whole words, and the task and project it is about. Recorded words, not a second task summary.
private struct PhoneActivitySummary: View {
    let line: ActivityLine
    let task: PhoneTask?
    let project: String?
    let close: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                    if let key = line.taskKey { Text(key).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted) }
                    Circle().fill(PhoneActivity.tone(line.kind)).frame(width: 6, height: 6).accessibilityHidden(true)
                    Text(PhoneActivity.exactTime(line.at)).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    Spacer()
                    Button(PhoneMessages.phoneCommonClose(), action: close).font(PhoneFont.callout).accessibilityIdentifier("close-activity-summary")
                }
                Text(line.text).font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    .accessibilityIdentifier("activity-summary-text")
                if let task {
                    VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                        fact(PhoneMessages.phoneActivityTask(), task.title)
                        if let project { fact(PhoneMessages.phoneActivityProject(), project) }
                    }
                }
            }.padding(PhoneTheme.space5)
        }
        .accessibilityIdentifier("activity-summary")
    }

    private func fact(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space3) {
            Text(label).textCase(.uppercase).font(PhoneFont.micro).tracking(PhoneFont.labelTracking).foregroundStyle(PhoneTheme.muted)
                .frame(width: 64, alignment: .leading)
            Text(value).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// One move of Home's top while the bottom row stands: `by` points, down positive; `count` tells two equal moves apart.
struct PhoneTopShift: Equatable {
    var count = 0
    var by: CGFloat = 0
}

/// Home's one geometry reading: its safe-area insets and its width.
private struct HomeGeometry: Equatable {
    var insets: EdgeInsets
    var width: CGFloat
}

/// The key window's own top inset, which is all that is left above a page once the top bar and the lines under it have gone.
@MainActor func phoneWindowTop() -> CGFloat {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first(where: \.isKeyWindow)?.safeAreaInsets.top ?? 0
}
