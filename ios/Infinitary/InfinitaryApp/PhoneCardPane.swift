import InfinitaryKit
import SwiftUI

/// `ScrollGeometry.containerSize` leaves out the content insets, the end zone's bottom margin included, so none of these
/// takes an inset off it again: counted twice, the end of the words read as a whole end zone away and never came.
extension ScrollGeometry {
    /// How far the words are scrolled from their top.
    var fromTop: Double { contentOffset.y + contentInsets.top }
    /// The furthest they scroll.
    var travel: Double { contentSize.height - containerSize.height }
    var voiceScroll: PhoneVoiceScroll {
        PhoneVoiceScroll(offset: contentOffset.y, top: -contentInsets.top, end: max(travel, 0) - contentInsets.top,
                         room: containerSize.height)
    }
}

/// A pane's own hold on its open question, kept out of what draws it.
@MainActor final class PhoneQuestionPlace {
    var hold = PhoneQuestionHold()
    var offset: Double = 0, content: Double = 0, height: Double = 0
}

struct PhoneCardPane: View {
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    let card: PhoneCard
    let session: ReadOnlySession
    /// INF-3460: the row's kept bodies; none for a past card, which stands alone.
    let bodies: PhoneCardBodies?
    /// The card's side, its field and its queued notes (`PhoneCardDesk`).
    @Bindable var desk: PhoneCardDesk
    var reply: String { get { desk.reply } nonmutating set { desk.reply = newValue } }
    var notes: [PhoneJSON] { get { desk.notes } nonmutating set { desk.notes = newValue } }
    var photos: [PhonePhoto] { get { desk.photos } nonmutating set { desk.photos = newValue } }
    let onSeen: () -> Void
    /// The card drew while shown at rest, in reach or not, which is what "N new" counts as read (`newRead`).
    let onRead: () -> Void
    let onHide: () -> Void
    let onSent: () -> Void
    /// Where the row places the card. The deck's cards read their desk instead, which changes under a pane without handing
    /// it anything new.
    struct Placed: Equatable { var shown: Bool; var visible: Bool }
    let placed: Placed
    let inDeck: Bool
    /// INF-3110: the card the row shows; a card beside it is drawn ahead and takes no touches, keys or focus.
    var shown: Bool { inDeck ? desk.onTop : placed.shown }
    /// The card is shown, settled and on screen: a card drawn behind another tab or sliding past is not yet read.
    var visible: Bool { inDeck ? desk.onTop && desk.read : placed.visible }
    let replyLeaves: Bool
    let row: PhoneCardRow
    let onTask: (String) -> Void
    /// Opens the task record's Crewmate tab, by the task's id and key.
    let onCrewmate: (String, String) -> Void
    let onDraft: (String) -> Void
    @State var surfaceHeight: CGFloat = 0
    /// INF-16612: the card version whose working row showed, whose room the foot keeps while that version shows.
    /// INF-4239 piece 4: what is typed into an ask's masked fields, by field; emptied once kept or the card goes.
    @State var secretValues: [String: String] = [:]
    @FocusState var secretFocus: String?
    /// A bring card's ticks, by its Bring button's pass, and the row under the keyboard's ring (`PhoneCardBring.swift`).
    @State var bringTicked: [String: Set<String>] = [:]
    @State var bringRing: String?
    @State var contentHeight: CGFloat = 0
    /// The body runs on below the choices, so a hairline separates them, as on the Mac.
    @State var runsOn = false
    /// The height the stage offers the card, and its head's and choices' own heights.
    @State var paneHeight: CGFloat = 0
    @State var barHeight: CGFloat = 0
    /// The face's foot as the face draws it; while the back shows or turns, the foot's face-only parts are blanks.
    @State var footHeight: CGFloat = 0
    @State var footMeasured: CGFloat = 0
    @State var host: CardWebHost
    /// INF-1524: a settle card's fact strip, drawn read-only beside its choices once the body has split it off.
    @State var factsHost: CardWebHost?
    @State var problem: String?
    /// INF-1919, the captain's pick: the thread lives on the card's back, and the card turns over to show it.
    /// INF-2565: the side, the read count and the face's offer are the stage's, so a revision never turns the card.
    var side: PhoneCardSide { get { desk.side } nonmutating set { desk.side = newValue } }
    /// INF-9611: bridges this pane with the deck controller when Swipe to decide is on.
    var deckBridge: PhoneDeckBridge? = nil
    /// The call's voice's reach into the shown card; nil on a card beside it.
    var voice: PhoneVoiceHooks? = nil
    /// The scroller a voice move scrolls, and where it stood at its last change.
    @State var voicePosition = ScrollPosition()
    @State var voiceScroll = PhoneVoiceScroll()
    /// Where the card's last version was being read, until this one's body is tall enough to go back there or a finger
    /// moves the card (`keepPlace`).
    @State var placeToKeep: PhoneReadPlace?
    /// Where the words under the head begin in the scroller's content, once laid out.
    @State var wordsTop: Double?
    /// The back's thread, scrolled by the top bar's leaving and return as the face's words are.
    @State var backPosition = ScrollPosition()
    /// Keep each side's words still while the top bar's leaving or return moves the card's top (`PhoneWordsHold`).
    @State var frontHold = PhoneWordsHold()
    @State var backHold = PhoneWordsHold()
    @State var backScroll = PhoneVoiceScroll()
    var turned: Bool {
        get { side.turned }
        nonmutating set { side.turned = newValue }
    }
    /// Where the turn stands: the back is drawn only while it shows or turns, and the face's own field and choices give
    /// way while the back shows, so one control of each kind is on the card for a tap or for accessibility to find.
    @State var flipped = false
    @State var backMounted = false
    /// The side whose field takes the focus once a turn draws it.
    @State var pendingFocus: CardSide?
    /// How many of the thread's messages the captain has seen on the back; nil until the thread is first read.
    var readCount: Int? {
        get { side.readCount }
        nonmutating set { side.readCount = newValue }
    }
    @State var backHeadHeight: CGFloat = 0
    @State var threadHeight: CGFloat = 0
    @State var backFootHeight: CGFloat = 0
    @State var backHeight: CGFloat = 0
    /// The "You asked" line is open; held here because a taller head moves into or out of the scroller.
    @State var askedOpen = false
    @State var retry = 0
    /// INF-1524: the choice pressed and still on its way, which shows its pending mark.
    @State var pending: String?
    @State var discardOffer: PhoneSwipeCardVersion?
    /// INF-16705: Review carefully on someone else's pull request whose author's record covers this version asks first.
    @State var carefulOffer: PhoneSwipeCardVersion?
    /// Counts each time a question on the card's face is to be shown at the card's end: laid out (showsWhole), or brought
    /// back (keepQuestion).
    @State var questionMoves = 0
    /// When that question is brought back (PhoneQuestionHold); an object, so a scroll's readings draw nothing.
    @State var questionHold = PhoneQuestionPlace()
    @State var photoSelection: [NSItemProvider] = []
    @State var libraryOpen = false
    @State var look = PhonePhotoLook()
    @State var cameraOpen = false
    /// INF-3296's phone piece: Point at is on, so a tap on a part of the body picks it.
    @State var pointAt = false
    /// The part or words being noted, which the note editor under it shows (INF-3746, the captain's direction B).
    @State var pick: PhoneNotePick?
    /// The note editor's comment holds the focus, which counts as the card's own text box (INF-3468).
    @FocusState var noteFocus: Bool
    /// The note editor's height, and where it sits in the pane while it takes the pinned foot of a card on an iPhone on
    /// its side.
    @State var noteEditorHeight: CGFloat = 0
    @State var noteFootFrame: CGRect?
    /// Counts the moments the card's scroller brings the open note editor back into view: it opening or growing, its
    /// comment taking the focus, and the keyboard shortening the scroller.
    @State var noteGrew = 0
    /// A queued note whose Edit could not show its part, and why.
    @State var noteFailures: [String: String] = [:]
    /// Where a note revealed from the thread sits in the body, which the card's scroller brings into view.
    @State var revealedNote: (top: CGFloat, height: CGFloat, seq: Int)?
    @Environment(\.scenePhase) var phase
    @Environment(PhoneMessageContext.self) var messageContext
    @Environment(PhoneSecrets.self) var secrets: PhoneSecrets?
    @Environment(\.openURL) var openURL
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @Environment(\.verticalSizeClass) var verticalSize
    /// The field has the focus on this side; a turn carries it to the field on the other.
    @FocusState var replyFocus: CardSide?
    /// A quote from the link went into the reply while From the link covered the card.
    @State var quoteFocus = false
    /// INF-2568: where the face's field sits in the pane, read in the pane's own space before the lift moves it.
    @State var faceReplyFrame: CGRect?
    /// Counts the moments the face's scroller follows its focused field's caret: the field taking the focus or growing,
    /// and the keyboard shortening the scroller.
    @State var replyGrew = 0
    /// INF-3468: where the face's field sits in the card's scrolled content, its height, and the room the scroller shows,
    /// which say where the field comes to rest while it types in a card whose whole frame scrolls.
    @State var replyInContent: CGRect?
    @State var replyHeight: CGFloat = 0
    @State var scrollRoom: CGFloat = 0
    @State var scrollFrame: CGFloat = 0
    /// A scroll that began on the card while the keyboard was up is still moving: dragged, settling, or following the caret.
    @State var bouncesUntilRest = false
    #if targetEnvironment(simulator)
    @State var journeyMotion = PhoneCardMotion()
    #endif
    /// Whether this pane is the shown card at rest, as its body's drawing reads it (`markSeen`).
    @State var atRest = PhoneCardAtRest()

    enum CardSide { case face, back }

    init(card: PhoneCard, session: ReadOnlySession, bodies: PhoneCardBodies?, desk: PhoneCardDesk,
         onSeen: @escaping () -> Void, onRead: @escaping () -> Void, onHide: @escaping () -> Void, onSent: @escaping () -> Void, placed: Placed, inDeck: Bool = false, replyLeaves: Bool,
         row: PhoneCardRow, onTask: @escaping (String) -> Void, onCrewmate: @escaping (String, String) -> Void,
         onDraft: @escaping (String) -> Void,
         deckBridge: PhoneDeckBridge? = nil, voice: PhoneVoiceHooks? = nil) {
        self.card = card; self.session = session; self.desk = desk
        self.onSeen = onSeen; self.onRead = onRead; self.onHide = onHide; self.onSent = onSent
        self.placed = placed; self.inDeck = inDeck; self.replyLeaves = replyLeaves
        self.row = row; self.onTask = onTask; self.onCrewmate = onCrewmate; self.onDraft = onDraft
        self.bodies = bodies
        self.deckBridge = deckBridge
        self.voice = voice
        // INF-3460: a card the row kept loaded beside the shown one arrives with its body already drawn.
        // The draft is read only to make a body, so a pick on it never draws the view that makes this pane.
        let made = { Self.bodyHost(card, session, card.isPast ? card.value["answers"] : session.cardDrafts.fill(card.id)) }
        _host = State(initialValue: bodies?.body(card, make: made) ?? made())
        if let place = desk.place, place.offer != card.faceID, place.read.fromTop > 0 {
            _placeToKeep = State(initialValue: place.read)
        }
        // A pane built again while its back shows starts on the back, with no turn.
        let showsBack = desk.side.turned && Self.hasBack(card, Self.messages(card, session))
        _flipped = State(initialValue: showsBack); _backMounted = State(initialValue: showsBack)
    }
    static func bodyHost(_ card: PhoneCard, _ session: ReadOnlySession, _ fill: PhoneJSON,
                                 heightLag: TimeInterval = 0) -> CardWebHost {
        // The body links the key of every task the phone holds, the card's own task's included, as the Mac's does,
        // so a card never links some keys and leaves others as text.
        let keys = (session.board?.tasks ?? []).map(\.key)
        let host = CardWebHost(card: card, session: session, fill: fill, keys: keys, heightLag: heightLag)
        // INF-5445 piece 2: every body, the ones loaded beside the shown card included, reads its answers into the card's
        // draft and takes another screen's picks while it is open.
        if !card.isPast {
            host.onReading = { session.cardDrafts.read(card.id, answers: $0["answers"]) }
            host.detachDraft = session.cardDrafts.attach(card.id) { [weak host] in host?.fill($0) ?? false }
        }
        return host
    }
    /// A card has a back once its thread has a message. A live ask to keep a secret has one from the start: its face
    /// holds no plain field beside the masked ones, so Chat turns it to the back's field, as Chat opens the Mac's thread.
    static func hasBack(_ card: PhoneCard, _ messages: [PhoneJSON]) -> Bool {
        !messages.isEmpty || (card.takesReplies && !card.isPast && PhoneSecretAsk.of(card) != nil)
    }
    static func messages(_ card: PhoneCard, _ session: ReadOnlySession) -> [PhoneJSON] {
        if card.isPast { return card.value["messages"].list }
        let thread = session.thread(card.id)?["messages"].list ?? []
        // A card its author or its task's close ended carries the computer's app line, as on the Mac, among the
        // messages by when it ended, so a line written after it, naming the work a reply started, reads under it.
        guard let line = card.endedLine else { return thread }
        let at = card.value["ended"]["at"]
        let split = thread.firstIndex { ($0["at"].numeric ?? 0) > (at.numeric ?? .infinity) } ?? thread.count
        return Array(thread[..<split]) + [.object(["who": .string("host"), "text": .string(line), "at": at])]
            + Array(thread[split...])
    }
    var messages: [PhoneJSON] { Self.messages(card, session) }
    /// What the face draws; a revision that changes it gives the card another one.
    var offer: String { card.faceID }
    /// INF-2565, the captain: "at most we should show an indicator near the "< card" button to show there's an update".
    var updatedBehind: Bool { showsBack && side.faceOffer != nil && side.faceOffer != offer }
    var reachable: Bool { session.contact == "in-reach" }
    var replyWords: String { reply.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// INF-5448's plan, the captain's Approve and build ("Dim in place and take no press until you stop typing"): the reply
    /// types while its field has the keyboard and holds words or a photo. The choices and a note's Done or Got it then draw
    /// quiet in place, and a tap on one only puts the keyboard down, so a tap meant for send never decides the card.
    var replyTyping: Bool {
        replyFocus != nil && messageContext.keyboardUp && (!replyWords.isEmpty || !photos.isEmpty)
    }
    /// A choice's tap while the reply types: the keyboard goes down, the choices light, and nothing is sent or chosen.
    func endsTypingInstead() -> Bool {
        guard replyTyping else { return false }
        replyFocus = nil; dismissPhoneKeyboard()
        return true
    }
    var canSendReply: Bool { !host.changing && session.canChange && host.drawn && replyFits }
    /// The words, photos or notes alone, which the send checks again once its change has begun and the card counts as changing.
    var replyFits: Bool {
        reply.utf16.count <= PhoneLimits.reply && (!replyWords.isEmpty || !photos.isEmpty || !notes.isEmpty)
    }
    var takesReply: Bool { card.takesReplies && !card.isPast }
    /// INF-5608 piece 2: whether the card's buttons carry the field's photos and notes, or wait; a past card sends none.
    var carry: PhoneChoiceCarry {
        card.isPast ? .nothing : .reading(photos: photos.count, notes: notes.count, homeTakes: session.homeTakesChoiceAttachments)
    }
    /// INF-3296's phone piece: the card's reply takes notes on its body, by the home's own say.
    var takesNotes: Bool { takesReply && session.cardNotes && host.failure == nil }
    /// The task the card is about, which leads its head as its door to the task's record.
    /// A first mate card is its own (INF-2714) and leads with no task's key.
    var task: PhoneCardTask? { PhoneCardTask.taskID(card).flatMap(session.cardTask) }
    var working: Bool { card.working(firstmateBusy: session.firstmateBusy, taskActivity: task?.activity) }
    var asking: Bool { !card.isPast && (host.reading["of"].numeric ?? 0) > 0 }
    /// A closing choice waits until every required question has an answer (the captain's Q2 A on the Mac).
    var unanswered: Bool { asking && (host.reading["answered"].numeric ?? 0) < (host.reading["of"].numeric ?? 0) }

    /// INF-2553, the captain's pick: an iPhone on its side has no room for the notice pill, so the words about a change
    /// taken back on this card stay on its own line until its next change, as a refused change's did before.
    var line: String? { problem ?? side.refused ?? (phoneOnItsSide(verticalSize) ? session.takenBack[card.id] : nil) }

    var hasFoot: Bool {
        !card.actions.isEmpty || line != nil || takesReply || factsHost != nil || !messages.isEmpty
    }
    var hasBack: Bool { Self.hasBack(card, messages) }
    var showsBack: Bool { turned && hasBack }
    /// The author's messages that came while the card showed its face.
    var unread: Int {
        guard !showsBack, let readCount else { return 0 }
        return messages.dropFirst(readCount).filter { $0["who"].text != "captain" }.count
    }
    /// The captain's share (INF-6269): the choices stay at the card's foot only while the top bar and they take at most a
    /// quarter of the room the stage offers, so the body keeps three quarters; otherwise they come after the body. Half,
    /// INF-6136's share, pinned most long cards on an upright iPhone once the head shrank to its one-line bar. One share
    /// covers every device and orientation because it reads the stage's own room, never which device this is.
    static let pinShare: CGFloat = 0.25
    var pinsFrame: Bool { desk.pinsFrame }
    /// The stage, bar and foot heights at which the frame changed its shape.
    @State var shapedAt: Set<[CGFloat]> = []

    /// Moving the choices can change what they measure, and while a rotation animates both places are drawn at once, so
    /// the frame changes its shape at most once for each stage, bar and foot height and never animates the move, or the
    /// two could trade places on every frame and never rest; a new real measurement, such as a taller foot, shapes it again.
    /// INF-1524: the reply field (and INF-6136 a secret ask's) sits in the pinned foot; moving the foot makes a new field,
    /// so the keyboard its focus raises, which shortens the stage, never reshapes the frame; the shape settles once it closes.
    func shapeFrame() {
        // A pane still being built has not measured its foot, which would read as one that fits.
        guard desk.built == .whole, paneHeight > 0, replyFocus == nil, secretFocus == nil, pick == nil else { return }
        let pins = barHeight + footHeight <= paneHeight * Self.pinShare
        let measured = [paneHeight, barHeight, footHeight].map { $0.rounded() }
        guard pins != pinsFrame, !shapedAt.contains(measured) else { return }
        shapedAt.insert(measured)
        var moved = Transaction()
        moved.disablesAnimations = true
        withTransaction(moved) { desk.pinsFrame = pins }
    }

    /// INF-6136: the bar stays on an upright phone or with the choices at the foot; else the whole card scrolls (docs/ios.md).
    var barStays: Bool { pinsFrame || !phoneOnItsSide(verticalSize) }

    /// The face's height from its parts: the bar when it stays, the scroller at its content's height up to the room the
    /// stage leaves it, and the foot when pinned. The plain edges beside the shown card take this, not `surfaceHeight`:
    /// once the choices move into the scroller, the face reports its height at the scroller's old content height, and
    /// SwiftUI drops its next report, at the height it then draws at, as a second update in the same frame; each part's
    /// own reading still arrives.
    var faceHeight: CGFloat {
        let bar = barStays ? barHeight : 0
        let foot = hasFoot && pinsFrame ? footHeight : 0
        let room = max(0, paneHeight - bar - foot)
        return bar + foot + (contentHeight > 0 ? min(contentHeight, room) : room)
    }

    /// The height the edges beside this card take while it is the shown card, the back's while it shows; nil beside it.
    var edgeHeight: CGFloat? { shown ? (showsBack ? backHeight : faceHeight) : nil }

    var measuredBar: some View {
        bar.fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
    }

    /// INF-6136: only the face's measure reaches the frame's shape; the blanks drawn while the back shows or turns never do.
    var measuredFoot: some View {
        foot.fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                footMeasured = height
                if !backMounted { footHeight = height }
            }
    }

    var body: some View {
        let _ = PhoneDraws.drew(shown ? "card" : "next")
        ZStack(alignment: .top) {
            PhoneCardFace(pane: self).modifier(PhoneCardTurn(angle: turnAngle, back: false))
            if backMounted && hasBack { PhoneCardBack(pane: self).modifier(PhoneCardTurn(angle: turnAngle, back: true)) }
        }
        // A container identifier can replace the face’s card-frame or card-scroll. Keep the journey marker
        // beside the face, outside its measurements and out of VoiceOver’s focus order.
        .overlay {
            if shown && !voiceOver { journeySignals }
        }
        // INF-3106 direction B: a pull down that starts anywhere on the card, its head included, puts the keyboard away.
        .simultaneousGesture(DragGesture(minimumDistance: 16).onEnded { value in
            if messageContext.keyboardUp && value.translation.height > 30
                && value.translation.height > abs(value.translation.width) { dismissPhoneKeyboard() }
        })
        // INF-3110: every card in the row leans about its own foot; INF-3460: the one the finger took leans furthest.
        .modifier(PhoneCardRowLean(row: row, card: card.id))
        .coordinateSpace(.named(Self.paneSpace))
        .offset(y: -lift)
        // INF-2568: the pane is the room the stage offers, never the card's own height, so a card taller than the room the
        // keyboard leaves stays inside it rather than pushing the pager and the message box down behind the keyboard.
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
        .clipShape(PhonePaneClip(clips: (showsBack ? backHeight : surfaceHeight) > paneHeight + 0.5))
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { paneHeight = $0 }
        .onChange(of: [paneHeight, barHeight, footHeight]) { shapeFrame() }
        .onChange(of: backMounted) { _, mounted in if !mounted { footHeight = footMeasured } }
        .onChange(of: replyFocus == nil) { _, unfocused in if unfocused { shapeFrame() } }
        .onChange(of: secretFocus == nil) { _, unfocused in if unfocused { shapeFrame() } }
        .onChange(of: pick == nil) { _, closed in if closed { shapeFrame() } }
        // Only the shown card speaks for the reply's focus; one that slides aside lets its field go.
        // INF-3427: a text box in the body that holds the keyboard counts as the card's own field here too.
        // INF-3746: the note editor's comment counts too, so the pager and the message box step aside for it.
        .onChange(of: shown && (replyFocus != nil || noteFocus || host.typing), initial: shown) { was, focused in
            if shown || was { messageContext.replyFocused = focused }
        }
        .onChange(of: shown && host.typing, initial: shown) { was, typing in
            if shown || was { messageContext.bodyTyping = typing }
        }
        // Another screen's words wait while this card's field is typed in, so they never move the caret.
        .onChange(of: replyFocus != nil) { _, typing in if !card.isPast { session.cardDrafts.typing(card.id, typing) } }
        .onChange(of: shown) { _, shown in connectHost(); if !shown { replyFocus = nil; pointAt = false; pick = nil } }
        .onDisappear {
            atRest.visible = false
            if shown && (replyFocus != nil || noteFocus || host.typing) { messageContext.replyFocused = false }
            if shown && host.typing { messageContext.bodyTyping = false }
            if replyFocus != nil && !card.isPast { session.cardDrafts.typing(card.id, false) }
        }
        // INF-3460: a body the row kept loaded beside the shown card has drawn already, so a card opened from the count's
        // menu shows drawn and its first drawing never comes to mark it read.
        .onAppear { PhoneDraws.drew("made"); connectHost(); if let facts = host.facts { showFacts(facts) }; markSeen() }
        .onChange(of: host.facts) { _, facts in if let facts { showFacts(facts) } }
        .task(id: card.id) { await session.follow { await readThread() } }
        .onChange(of: session.contact) { _, contact in if contact == "in-reach" { markSeen() } }
        .onChange(of: phase) { _, phase in if phase == .active { markSeen() } }
        .onChange(of: visible) { _, visible in connectHost(); if visible { markSeen() } }
        // The card's sound stops when the card leaves the front: another card shows, it is answered, or it goes.
        .onChange(of: shown) { _, shown in if !shown { CardSound.shared.stop(card: card.id) } }
        .onChange(of: card.isPast) { _, past in if past { CardSound.shared.stop(card: card.id) } }
        // Use in my reply from this card's From the link: the quote goes after what is typed, unsent, and the field takes
        // the focus once the sheet has gone.
        .onChange(of: messageContext.cardQuote) { _, quote in
            guard let quote, quote.cardID == card.id else { return }
            messageContext.cardQuote = nil
            reply = PhoneCardLinks.putInReply(typed: reply, quote: quote.text)
            quoteFocus = true
        }
        .onChange(of: messageContext.linkInput == nil) { _, closed in
            guard closed, quoteFocus, shown else { return }
            quoteFocus = false
            replyFocus = showsBack ? .back : .face
        }
        // A shared card's body draws what came in from its link beside its options, read again on each counted change.
        .task(id: session.cardLinkCounts[card.id]?.revision) {
            let shared = session.cardLinkCounts[card.id] != nil
            host.shareVotes(shared)
            if shared, let input = await session.cardLinkInputJSON(card.id) { host.showVotes(input) }
        }
        .onDisappear { CardSound.shared.stop(card: card.id) }
        // A same-offer answer keeps the drawn body and local drafts, but reports its new released identity.
        .onChange(of: card.currentUpdateID) { _, _ in connectHost(); markSeen() }
        .onChange(of: shown ? PhoneSwipeCardVersion(card) : nil) { _, _ in discardOffer = nil; carefulOffer = nil }
        .onChange(of: showsBack) { _, _ in discardOffer = nil; carefulOffer = nil }
        // INF-1919: a reply that lands while the face shows lights the latest line and never turns the card.
        .onChange(of: card.isPast || session.thread(card.id) != nil, initial: true) { _, read in
            if read && readCount == nil { readCount = messages.count }
        }
        .onChange(of: messages.count) { _, count in if showsBack { readCount = count } }
        .onChange(of: showsBack) { _, back in
            if back { readCount = messages.count; side.faceOffer = offer }
            turn(to: back)
        }
        .onChange(of: voice != nil && shown, initial: true) { _, offered in if offered { offerVoice() } }
        // INF-3107: a picture or diagram opens full screen, where it can be read at its own size; a recording keeps its sheet.
        // INF-3887: a proof log opens in its reader, a sheet as a recording's is.
        .sheet(isPresented: Binding(get: { ["demo", "log"].contains(host.presentation?["type"].text ?? "") },
                                    set: { if !$0 { host.presentation = nil } })) {
            if let presentation = host.presentation {
                if presentation["type"].text == "log" { CardLogView(presentation: presentation, session: session) }
                else { CardMediaView(presentation: presentation, session: session) }
            }
        }
        .fullScreenCover(isPresented: Binding(get: { host.presentation.map { !["demo", "log"].contains($0["type"].text ?? "") } ?? false },
                                              set: { if !$0 { host.presentation = nil } })) {
            if let presentation = host.presentation { CardMediaView(presentation: presentation, session: session) }
        }
        // INF-3881: a part that opens live, such as the map, opens in a cover of its own, which hands its place back on Done.
        .fullScreenCover(isPresented: Binding(get: { host.expansion != nil }, set: { if !$0 { host.expansion = nil } })) {
            if let request = host.expansion { CardDiagramCover(host: host, request: request, session: session) }
        }
        .photoLibrary(isPresented: $libraryOpen,
                      maxSelectionCount: PhonePictureBudget.selectionLimit(held: photos.map(\.data.count), sets: session.homeTakesPictureSets)) {
            photoSelection = $0
        }
        .task(id: photoSelection) { await loadPhotos() }
        .waitingPhotoViewer($desk.photos, $look, session: session) { replyFocus = showsBack ? .back : .face }
        .fullScreenCover(isPresented: $cameraOpen) {
            PhoneCamera { image in
                do {
                    let photo = try PhonePhoto(bytes: image.jpegData(compressionQuality: 0.95) ?? Data())
                    let sets = session.homeTakesPictureSets
                    guard PhonePictureBudget.takes(photo.data.count, held: photos.map(\.data.count), sets: sets) else {
                        problem = phonePicturesBudgetWords(sets: sets, failed: PhoneMessages.phoneCardsPhotoNotAdded())
                        return
                    }
                    photos.append(photo)
                } catch { problem = error.localizedDescription }
            }.ignoresSafeArea()
        }
    }

    var turnAngle: Double { flipped ? 180 : 0 }

    static let paneSpace = "card-pane"
    /// INF-3468: the face's field with the margin under it, and the foot of the card's scrolled content.
    static let replyRest = "card-reply-rest"
    static let contentEnd = "card-content-end"
    static let noteReveal = "card-note-reveal"
    /// INF-3746: the part an open note points at, and the note editor with the margin under it.
    static let notePart = "card-note-part"
    static let noteRest = "card-note-rest"
    static let contentSpace = "card-content"
    /// INF-3468, the captain's pick: a typing reply comes to rest with the card's choices showing under it where the
    /// field, the choices and the card's foot fit in the room; otherwise with the margin under it.
    var typingOverflows: Bool {
        ((replyFocus == .face && !pinsFrame) || (messageContext.keyboardUp && messageContext.replyFocused))
            && contentHeight > scrollFrame + 0.5
            && scrollFrame > 0
    }

    var restsWithChoices: Bool {
        guard let field = replyInContent, scrollRoom > 0 else { return false }
        let end = contentHeight - (typingOverflows ? PhoneTyping.margin : 0)
        return end - field.minY <= scrollRoom && end - field.maxY >= PhoneTyping.margin
    }

    /// INF-2568: how far the face rises in its pane while its pinned reply types and the card stands taller than the room
    /// the keyboard leaves. It rises as far as shows the card's foot, the choices under the field, but never so far that
    /// the field's top leaves the pane, and always far enough that the field's foot, where the caret types, stays in it.
    /// The head the rise hides comes back as the keyboard closes.
    /// INF-3746: the note editor in the foot of a card on an iPhone on its side rises the same way while its comment types.
    var lift: CGFloat {
        let typing = replyFocus == .face ? faceReplyFrame : noteFocus && pick != nil && noteInFoot ? noteFootFrame : nil
        guard pinsFrame, paneHeight > 0, let field = typing else { return 0 }
        let overflow = surfaceHeight - paneHeight
        guard overflow > 0 else { return 0 }
        // INF-3468: where the choices do not show, the field keeps the margin above the card's foot.
        return min(max(min(overflow, field.minY), field.maxY + PhoneTyping.margin - paneHeight, 0), overflow)
    }

    func followCaret() { if replyFocus == .face { replyGrew += 1 } }

    /// INF-3746, the captain: "pay attention to keeping the focused text input in viewport not scrolled away".
    func followNote() { if pick != nil && shown { noteGrew += 1 } }

    /// The captain's direction B falls back to the card's foot on an iPhone on its side, where the keyboard leaves no
    /// room for a panel under the part.
    var noteInFoot: Bool { phoneOnItsSide(verticalSize) }

    /// The one note editor, under the part or in the foot, with the place the card's scroller keeps in view.
    var noteEditor: some View {
        PhoneNoteEditor(pick: $pick, focused: $noteFocus, compact: noteInFoot, onQueue: queueNote, onCancel: cancelNote)
            .background(alignment: .top) {
                Color.clear.frame(height: noteEditorHeight + PhoneTyping.margin).allowsHitTesting(false).id(Self.noteRest)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in noteEditorHeight = height; followNote() }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.paneSpace)) } action: { frame in
                if pinsFrame { noteFootFrame = frame }
            }
    }

    /// Brings an open question back to the card's end when `PhoneQuestionHold` says so. While the end zone outlasts the
    /// chrome's return (`chromeEndRoom`), a scroll to the end lands a whole zone past it, so the answer waits.
    func keepQuestion() {
        guard questionHold.height > 0, questionHold.content > 0 else { return }
        let zone = tucked && messageContext.chromeHidden ? endZone : 0
        let room = questionHold.height - zone
        let reading = PhoneQuestionHold.Reading(offset: questionHold.offset, room: room, content: questionHold.content)
        let follows = questionHold.hold.follows(
            reading, slack: PhoneTheme.space3,
            moves: messageContext.readerScrolls || messageContext.keyboardUp || replyFocus != nil || noteFocus,
            settles: tucked && messageContext.chromeEndRoom && !messageContext.chromeHidden)
        if follows, shown, !showsBack, discardOffer != nil || carefulOffer != nil { questionMoves += 1 }
    }

    /// A card's scroller closes the keyboard as a person starts to scroll it, never as the scroller follows the caret.
    func scrolled(_ phase: ScrollPhase) {
        #if targetEnvironment(simulator)
        if PhoneCardMotion.enabled { journeyMotion.scrolling = phase != .idle }
        #endif
        // INF-7482: the pane re-runs its whole body when this changes, 3 to 8 ms at every scroll start and stop, so it
        // is written only when the bounce it holds changes.
        let bounces = Self.bouncesUntilRest(after: phase, keyboardUp: messageContext.keyboardUp, bouncing: bouncesUntilRest)
        if bounces != bouncesUntilRest { bouncesUntilRest = bounces }
        // INF-2568, the captain: "scrolling a card should dismiss the keyboard if keyboard is up".
        if phase == .interacting && messageContext.keyboardUp { dismissPhoneKeyboard() }
        if phase == .interacting { placeToKeep = nil }
        if shown {
            messageContext.readerScrolls = phase == .tracking || phase == .interacting || phase == .decelerating
        }
    }

    /// A row joining an approval card while its words are read is a new version of the card, whose pane starts at its top:
    /// it goes back to where the last version was being read as soon as its body has drawn that far.
    func keepPlace(_ at: PhoneVoiceScroll) {
        guard let wordsTop else { return }
        guard let kept = placeToKeep else {
            if !card.isPast { desk.place = (offer, PhoneReadPlace(fromTop: at.offset - at.top, wordsTop: wordsTop)) }
            return
        }
        let place = kept.scroll(wordsTop: wordsTop)
        guard at.end - at.top >= place else { return }
        placeToKeep = nil
        voicePosition.scrollTo(y: place + at.top)
    }

    /// INF-2737: a scroller only starts a drag when its content overflows or it bounces, so while the keyboard is up a
    /// card or thread that fits whole above it bounces too, and a flick on it starts the scroll that closes the keyboard.
    /// It bounces on until that scroll settles, after the keyboard has gone; with the keyboard down, one that fits holds still.
    var bounce: ScrollBounceBehavior { messageContext.keyboardUp || bouncesUntilRest ? .always : .basedOnSize }

    /// A scroll holds the bounce from a phase change while the keyboard is up until it comes to rest; one that starts
    /// with the keyboard down holds nothing, so its starts and stops leave the card as it was.
    static func bouncesUntilRest(after phase: ScrollPhase, keyboardUp: Bool, bouncing: Bool) -> Bool {
        phase != .idle && (keyboardUp || bouncing)
    }

    /// The latest line and Card turn the card over, carrying a typing captain's focus to the other side's field; a send
    /// turns it too, but drops the keyboard, as it did before, so the whole card shows above where the keyboard was.
    func turnOver(back: Bool) {
        if replyFocus != nil { pendingFocus = back ? .back : .face; replyFocus = pendingFocus }
        turned = back
    }

    /// The shown card hands a call's voice its scroller and its minus, which run as the captain's own scroll and minus do.
    func offerVoice() {
        guard let voice else { return }
        voice.card = card.id
        voice.scroll = { way in scrollByVoice(way) }
        voice.putAside = { putAside() }
    }

    /// Scrolls the face most of a screen, as the Mac's scroll keys do; false when it is already at that end.
    func scrollByVoice(_ way: Int) -> Bool {
        let at = voiceScroll
        let to = min(max(at.offset + CGFloat(way) * at.room * 0.8, at.top), at.end)
        guard abs(to - at.offset) >= 1 else { return false }
        withAnimation(reduceMotion ? nil : PhoneTheme.surfaceMove) { voicePosition.scrollTo(y: to) }
        return true
    }

    /// Chat on a secret ask's face: the card turns to its back with the caret in the back's field.
    func chatOnBack() {
        pendingFocus = .back
        turned = true
    }

    /// The back is drawn at the face's angle first, then turns in; turned away, it leaves once the turn ends.
    func turn(to back: Bool) {
        if reduceMotion {
            flipped = back; backMounted = back
        } else if back {
            backMounted = true
            DispatchQueue.main.async { withAnimation(PhoneTheme.surfaceMove) { flipped = showsBack } }
        } else {
            withAnimation(PhoneTheme.surfaceMove) { flipped = false } completion: { if !showsBack { backMounted = false } }
        }
    }

    /// The card's face: everything a choice needs, with the thread's latest line at its foot.
    var front: some View {
        let shape = PhoneCardShape(bottomInset: edgeRise)
        // INF-944 items 1 and 2, the Mac's shape, with INF-6136's top bar: the one-line bar stays in the frame, and the
        // rest of the head and the body scroll under it in this one native scroller, the choices at the frame's foot when
        // they fit (shapeFrame). The body's web view never scrolls on its own.
        return VStack(alignment: .leading, spacing: 0) {
            if barStays { PhoneCardBar(pane: self) }
            ScrollViewReader { scroller in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if !barStays { PhoneCardBar(pane: self) }
                        PhoneCardHeadRest(pane: self)
                        PhoneCardContent(pane: self).padding([.horizontal], PhoneTheme.space4).padding(.bottom, PhoneTheme.space4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .onGeometryChange(for: Double.self) { $0.frame(in: .named(Self.contentSpace)).minY } action: { top in
                                wordsTop = top; keepPlace(voiceScroll)
                            }
                        if hasFoot && !pinsFrame { PhoneCardFoot(pane: self) }
                        Color.clear.frame(height: 0).id(Self.contentEnd)
                            .background { PhoneWordsHoldFinder(hold: frontHold).accessibilityHidden(true) }
                        // INF-3468: the reply, or a text box at the body's foot, sits a little less than the margin above
                        // the end of the card's content, so while a card's box types in a card that runs past its scroller,
                        // the content runs the margin further and the box can rest with the margin under it. A card that
                        // shows whole keeps still, its head in view.
                        if typingOverflows { Color.clear.frame(height: PhoneTyping.margin).allowsHitTesting(false) }
                    }
                    .coordinateSpace(.named(Self.contentSpace))
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
                }
                .frame(maxHeight: contentHeight > 0 ? contentHeight : nil)
                // The room comes from the scroller's own height: as a new card's pager took its row, `ScrollGeometry` gave
                // the first steps of the move and never the last, so a question cut off by that step stayed cut off. The
                // height leaves out what the scroller draws under a bar or past the card's edge, as the readings do.
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                    questionHold.height = height
                    keepQuestion()
                }
                // Clipping draws nothing past the scroller but still hit-tests its content there: while reading has
                // stepped the chrome aside, a tap on the strip under the card's edge pressed the thread's line scrolled
                // out of sight below it and turned the card over. Taps reach only what the scroller shows.
                .contentShape(Rectangle())
                .contentMargins(.bottom, tucked && messageContext.chromeEndRoom ? endZone : 0, for: .scrollContent)
                .scrollPosition($voicePosition)
                // The captain's full-screen cards: the top bar's leaving or return moves the stage's top, and the side
                // that shows scrolls by as much frame by frame, under a finger, in a coast or at rest, so the words being
                // read keep their place while the edges move (`PhoneWordsHold`). A thread resting at its foot keeps the
                // foot by itself. The hold runs a tenth of a second past the move's own curve, so its last frame lands.
                .onChange(of: messageContext.topShift) { _, shift in
                    // While the face's reply types, its caret's rest sets the offset: a turn of the phone moves the top too, and
                    // a hold then carried the words on to their end, past the field.
                    guard tucked, replyFocus != .face, !showsBack || backScroll.offset < backScroll.end - 1 else { return }
                    messageContext.chromeSettles()
                    (showsBack ? backHold : frontHold).hold(by: shift.by, for: messageContext.chromeSeconds(hiding: shift.by < 0) + 0.1) {
                        messageContext.chromeSettled()
                    }
                }
                // The captain's full-screen cards: each reading of the shown card's words feeds the chrome's rule.
                .onScrollGeometryChange(for: [Double].self) { geometry in
                    [geometry.fromTop, geometry.travel]
                } action: { _, reading in
                    if tucked && !showsBack { messageContext.chromeScrolled(offset: reading[0], travel: reading[1], zone: endZone) }
                }
                .onScrollGeometryChange(for: PhoneVoiceScroll.self) { $0.voiceScroll } action: { _, at in voiceScroll = at; keepPlace(at) }
                .scrollBounceBehavior(bounce)
                // A body that fits and is pulled down past its top, as it bounces, still has nothing below the choices.
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    max(geometry.contentOffset.y, 0) + geometry.containerSize.height < geometry.contentSize.height - 1
                } action: { _, below in runsOn = below }
                .accessibilityIdentifier("card-scroll")
                .scrollDismissesKeyboard(.interactively)
                .onScrollPhaseChange { _, phase in scrolled(phase) }
                // INF-2568: SwiftUI scrolls a field into view as it takes the focus, but only its top line, and not as it
                // grows or as the keyboard shortens the scroller, so a reply inside the scroller keeps its foot, where the
                // caret types, in view.
                // The room is what shows: the scroller runs under the top bar, which its insets leave out.
                .onScrollGeometryChange(for: [CGFloat].self) { geometry in
                    [geometry.containerSize.height, geometry.contentInsets.top]
                } action: { _, frame in
                    scrollFrame = frame[0]; scrollRoom = frame[0] - frame[1]; followCaret(); followNote()
                }
                .onChange(of: replyFocus) { followCaret() }
                .onChange(of: noteFocus) { followNote() }
                // INF-3746: an open note shows its part, then its editor, whose comment always wins the room: a scroll of
                // the least distance to each, so a part taller than the room keeps its last lines above the editor.
                .onChange(of: noteGrew) {
                    scroller.scrollTo(Self.notePart, anchor: nil)
                    scroller.scrollTo(Self.noteRest, anchor: nil)
                }
                .onChange(of: revealedNote?.seq) {
                    withAnimation(reduceMotion ? nil : PhoneTheme.surfaceMove) { scroller.scrollTo(Self.noteReveal, anchor: .center) }
                }
                .onScrollGeometryChange(for: [Double].self) { [$0.fromTop, $0.contentSize.height] } action: { _, reading in
                    questionHold.offset = reading[0]; questionHold.content = reading[1]
                    keepQuestion()
                }
                .onChange(of: messageContext.chromeEndRoom) { keepQuestion() }
                .onChange(of: questionMoves) { if !pinsFrame { scroller.scrollTo(Self.contentEnd, anchor: .bottom) } }
                .onChange(of: replyGrew) {
                    if !pinsFrame { scroller.scrollTo(restsWithChoices ? Self.contentEnd : Self.replyRest, anchor: .bottom) }
                }
            }
            if hasFoot && pinsFrame {
                // The captain's full-screen cards: while the chrome is hidden, or the message box holds the keyboard,
                // the foot stands below the card's edge, out of the flow, and rides back in with the end zone's last
                // lines; it stays in the tree, so a draft in its reply field stays.
                let away = tucked && (messageContext.chromeHidden || messageContext.composerFocused)
                PhoneCardFoot(pane: self)
                    .background(away ? PhoneTheme.surface : .clear)
                    .frame(height: away ? 0 : nil, alignment: .top)
                    .offset(y: away && messageContext.chromeHidden ? -messageContext.chromeRide * (footHeight + messageContext.chromeSpan) : 0)
                    .opacity(away && reduceMotion ? messageContext.chromeRide : 1)
                    .accessibilityHidden(away && messageContext.chromeRide < 1)
                    // Drawn below the card's edge while away, where a tap must press nothing.
                    .allowsHitTesting(!away || messageContext.chromeRide >= 1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipShape(shape)
        // Clipping draws nothing past the edge but still hit-tests there; the shape holds taps inside the card too.
        .contentShape(shape)
        // While a card is read, its scroller still runs under the card's edge, raised or not, to the screen's own, 8 points
        // on, and neither content shape kept a tap there from the thread's line scrolled past the edge, which turned the
        // card over; this strip takes it.
        .overlay(alignment: .bottom) {
            if tucked && messageContext.chromeHidden {
                Color.clear.frame(height: edgeRise + PhoneTheme.space2).contentShape(Rectangle()).onTapGesture {}
                    .accessibilityHidden(true).offset(y: PhoneTheme.space2)
            }
        }
        // INF-1524 piece 1: the Mac's raised surface, its edge and shadow outside the clipped content.
        .phoneCardSurface(bottomInset: edgeRise)
        // card-frame while its choices stay at its foot; else the scroller's name, which journeys read as choices that scroll.
        .accessibilityElement(children: .contain).accessibilityIdentifier(pinsFrame ? "card-frame" : "card-scroll")
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { surfaceHeight = $0 }
        // INF-3296's phone piece: the body lights what Point at, the queue and the open note say.
        .onChange(of: noteState) { host.annotates = takesNotes && shown; syncNotes() }
        // The edges beside the shown card stand at its height. A page turn only makes a built side card the shown one, its
        // height unchanged, so the card that becomes shown sets them too, not only a change of its height. SwiftUI runs this
        // action once a frame and drops a second change in the same frame, as when the choices move into the scroller and
        // the scroller's content height then arrives, so the edges take the height read once the frame's updates are done.
        .onChange(of: edgeHeight, initial: true) { DispatchQueue.main.async { if let height = edgeHeight { row.height = height } } }
    }
    var noteState: [PhoneJSON] { [.bool(pointAt), .array(notes), pick?.note ?? .null, .bool(takesNotes)] }

    /// INF-1919, the card's back: Card turns it over again, then the thread's count and the face's own minus, the
    /// card's title in one muted line, the messages as the face drew them before, and the same field and choices at its
    /// foot. It stands as tall as the face at least, and grows with its thread up to the stage's height.
    var back: some View {
        let shape = RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous)
        let ideal = backHeadHeight + threadHeight + backFootHeight
        let height = min(paneHeight > 0 ? paneHeight : .infinity, max(surfaceHeight, ideal))
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: PhoneTheme.space2) {
                    Button { turnOver(back: false) } label: {
                        Label {
                            Text(PhoneCardWords.threadCard)
                        } icon: {
                            // The latest line's own mark: a dot on the chevron, here for a revision behind the thread.
                            Image(systemName: "chevron.backward").overlay(alignment: .topTrailing) {
                                if updatedBehind {
                                    Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).offset(x: 3, y: -3)
                                        .accessibilityHidden(true)
                                }
                            }
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(PhoneTheme.secondary)
                    .accessibilityValue(updatedBehind ? PhoneCardWords.threadCardUpdated : "")
                    .keyboardShortcut(shown && showsBack ? KeyboardShortcut("\\", modifiers: .command) : nil)
                    .accessibilityIdentifier("thread-return")
                    Spacer(minLength: PhoneTheme.space2)
                    Text(PhoneCardWords.threadCount(messages.count).uppercased()).font(PhoneFont.micro)
                        .foregroundStyle(PhoneTheme.muted).accessibilityIdentifier("thread-count")
                    reportButton(.back)
                    // The captain's ask: a card showing its thread still offers its minus, and its size control too.
                    PhoneCardSizeButton()
                    putAsideButton(.back)
                }
                Text(card.title).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted).lineLimit(1)
                    .padding(.bottom, PhoneTheme.space2).accessibilityIdentifier("thread-title")
            }
            .padding(.leading, PhoneTheme.space3).padding(.trailing, PhoneTheme.space4)
            // INF-3106 direction B: a tap on the thread's head puts the keyboard away; Card still turns the card over.
            .contentShape(Rectangle())
            .onTapGesture { if messageContext.keyboardUp { dismissPhoneKeyboard() } }
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backHeadHeight = $0 }
            PhoneThreadScroller(messages: messages, working: working, bounce: bounce,
                                onHeight: { threadHeight = $0 }, onPhase: scrolled,
                                onNote: card.isPast ? nil : { note in await revealNote(note) },
                                position: $backPosition, hold: backHold) { offset, travel, at in
                // The back's thread feeds the same rule. Its foot is its reply field and stays, so it has no end zone;
                // a thread resting at its foot is at its end, where the chrome shows.
                backScroll = at
                if tucked && showsBack { messageContext.chromeScrolled(offset: offset, travel: travel, zone: 0) }
            }
                .frame(maxHeight: threadHeight > 0 ? threadHeight : nil)
            Spacer(minLength: 0)
            PhoneCardBackFoot(pane: self).fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backFootHeight = $0 }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // INF-2568: a back taller than the room the keyboard leaves keeps its foot, with the field, in view.
        .frame(height: height.isFinite && height > 0 ? height : nil, alignment: .bottom)
        .clipShape(shape)
        .phoneCardSurface()
        .accessibilityElement(children: .contain).accessibilityIdentifier("card-back")
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backHeight = $0 }
    }

    /// The back's foot: the field and, by the captain's pick, the choices, so a reply and a choice are made here too.
    var backFoot: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if let problem { Text(problem).foregroundStyle(PhoneTheme.warning) }
            if takesReply { PhoneCardReplyField(pane: self, side: .back) }
            PhoneCarryLine(carry: carry)
            PhoneCardChoices(pane: self, back: true)
        }
        .padding(.horizontal, PhoneTheme.space4).padding(.top, PhoneTheme.space2).padding(.bottom, PhoneTheme.space3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(PhoneTheme.line).frame(height: 1) }
    }

    /// INF-1919, the Mac's collapsed-thread row at the face's foot: who wrote last in their color and the newest words
    /// on one line, then working while the author is at work, the replies new since the back last showed, with a dot
    /// on the chevron, or how many messages there are. A tap, or Command-backslash, turns the card over.
    var latestLine: some View {
        let last = messages.last
        let who = last?["who"].text ?? "host"
        let state = working ? PhoneCardWords.threadWorking
            : unread > 0 ? PhoneCardWords.newCount(unread) : PhoneCardWords.messageCount(messages.count)
        return Button { turnOver(back: true) } label: {
            HStack(spacing: PhoneTheme.space2) {
                Text(PhoneCardWords.threadWho[who] ?? who).font(PhoneFont.mono).foregroundStyle(PhoneCardThread.color(who))
                Text(last.map(PhoneSentLine.cue) ?? "").font(PhoneFont.caption).lineLimit(1)
                    .foregroundStyle(who == "host" ? PhoneTheme.muted : PhoneTheme.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(state).font(PhoneFont.mono).foregroundStyle(unread > 0 && !working ? PhoneTheme.accent : PhoneTheme.muted)
                if working { ProgressView().controlSize(.mini) }
                Image(systemName: "chevron.forward").font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                    .overlay(alignment: .topTrailing) {
                        if unread > 0 {
                            Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).offset(x: 3, y: -3).accessibilityHidden(true)
                        }
                    }
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .keyboardShortcut(shown && !showsBack ? KeyboardShortcut("\\", modifiers: .command) : nil)
        .accessibilityLabel(PhoneCardWords.threadCount(messages.count))
        .accessibilityValue(state)
        .accessibilityIdentifier("thread-cue")
    }

    @ViewBuilder var content: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space4) {
            if card.isPast {
                Text(ending).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("past-ending")
            }
            // INF-3149, the captain's direction C: what happens after the merge scrolls with the body. The Mac's
            // stepsWaitForMerge: a merge button, or the risk only a merge card carries, which it keeps once its buttons
            // go (the app merging on its own, a past card).
            let merges = card.value["risk"] != .null || card.actions.contains { action in
                let effect = action["effect"]
                return effect["kind"].text == "merge" || effect["kind"].text == "request_merge"
                    || (effect["kind"].text == "settle" && effect["mode"].text == "merge")
            }
            let afterMerge = PhoneAfterMerge(actions: card.captainSteps(merges: merges), steps: card.value["afterMerge"].list, merges: merges)
            // The Mac's afterMergeParts: a card that merges nothing leads its body with the steps only the captain can do.
            if !merges { afterMerge }
            if let failure = host.failure {
                Text(failure).foregroundStyle(PhoneTheme.secondary)
                if host.reading["of"].numeric != nil {
                    Text(PhoneMessages.phoneCardsRetryNote()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                }
                Button(PhoneMessages.phoneCommonRetry()) {
                    // The draft holds the failed body's last reading and any pick another screen made since.
                    let fill = card.isPast ? host.reading["answers"] : session.cardDrafts.fill(card.id); host.close(); problem = nil
                    host = Self.bodyHost(card, session, fill, heightLag: CardWebHost.retriedHeightLag)
                    bodies?.replace(card, with: host)
                    connectHost(); retry += 1
                }.buttonStyle(PhoneChoiceStyle(.secondary)).disabled(host.changing).accessibilityIdentifier("retry-card")
            } else {
                ZStack(alignment: .top) {
                    CardWebView(host: host).frame(height: host.height).id(retry)
                        // INF-3296's phone piece: where a note revealed from the thread sits, for the scroller to bring in.
                        .overlay(alignment: .top) {
                            if let revealedNote {
                                Color.clear.frame(height: max(1, revealedNote.height)).id(Self.noteReveal)
                                    .padding(.top, revealedNote.top).allowsHitTesting(false).accessibilityHidden(true)
                            }
                            if let pick {
                                Color.clear.frame(height: max(1, pick.box.height)).id(Self.notePart)
                                    .padding(.top, pick.box.minY).allowsHitTesting(false).accessibilityHidden(true)
                            }
                        }
                    // INF-3746, the captain's direction B: the note editor under the lit part, inside the card at the reply
                    // box's width, over the lines below it; the body runs on under it when the part is near its end.
                    if let pick, shown, !noteInFoot {
                        noteEditor.padding(.top, pick.box.maxY + PhoneTheme.space2)
                    }
                }
            }
            // INF-8391, the captain's "it should be close to the bottom": a merge card's strip follows the change's own
            // account, as the Mac's ends its body.
            if merges { afterMerge }
            if let notice = host.notice { Text(notice).foregroundStyle(PhoneTheme.warning).accessibilityIdentifier("card-notice") }
            if card.value["attachment"] != .null {
                PhoneBrowserStrip(attachment: card.value["attachment"], session: session) { host.notice = PhoneMessages.phoneCardsDoThisOn(computer: session.mac.name) }
            }
            if !card.isPast, CardSound.shared.clip?.cardID == card.id {
                CardSoundStrip(sound: CardSound.shared)
            }
            // A card's files, open or past, each with Open, from its latest version (INF-9315 part 1).
            if case let files = PhoneCardFile.list(card.value["files"]), !files.isEmpty {
                PhoneCardFileRows(cardID: card.id, files: files, session: session)
            }
            // A computer from before every note had its button still sends only an answer's Done here.
            if !card.isPast, card.value["noteDone"] == .null, let taskID = card.value["answerDone"]["taskId"].text {
                Button(card.value["answerDone"]["label"].text ?? PhoneCardWords.done) {
                    perform {
                        do {
                            try await session.change(.choose(card: card.id, lifecycle: card.lifecycleID, offer: card.offerID),
                                                     .run, args: [taskID, PhoneTaskEnding.answerDone.rawValue])
                            host.chosen = true
                        } catch {}
                    }
                }.buttonStyle(PhoneChoiceStyle(.primary)).accessibilityIdentifier("answer-done")
                    .disabled(host.changing || !session.canChange || !host.cardReady)
            }
        }
    }
}

/// INF-1919: one face of a card that turns over about its upright axis. Each face shows for its half of the turn, so
/// the face never draws mirrored, and the hidden face takes no touches and stays out of the accessibility tree.
private struct PhoneCardTurn: ViewModifier, Animatable {
    var angle: Double
    let back: Bool

    nonisolated var animatableData: Double {
        get { angle }
        set { angle = newValue }
    }

    func body(content: Content) -> some View {
        let shows = back == (angle >= 90)
        content
            .rotation3DEffect(.degrees(back ? angle - 180 : angle), axis: (x: 0, y: 1, z: 0), perspective: 0.4)
            .opacity(shows ? 1 : 0)
            .allowsHitTesting(shows)
            .accessibilityHidden(!shows)
    }
}
