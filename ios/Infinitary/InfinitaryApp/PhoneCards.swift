import InfinitaryKit
import SwiftUI

/// The row at its last change, which only the next change reads: held apart from the view's own state, so noting an
/// arrival never draws the cards a second time.
@MainActor private final class PhoneCardsKnown {
    var previous: [String] = []
    /// The cards the project focus held off the row at its last change: one it brings back returns to its place and is
    /// no arrival, so a held `holdsPlace` card never jumps forward on All projects (INF-2820 piece 3, the Mac's
    /// `reconcileStack`).
    var held: Set<String> = []
}

struct PhoneCards<Content: View>: View {
    let session: ReadOnlySession
    let sharedFoot: Bool
    @ViewBuilder let layout: (AnyView, AnyView) -> Content
    @Environment(PhoneMessageContext.self) var messageContext
    /// INF-3830 piece 3: the computer's panels, whose own cards wait on Home after the computer's.
    @Environment(PhonePanelsModel.self) private var panels: PhonePanelsModel?
    @Environment(PhoneAppearance.self) var appearance: PhoneAppearance?
    @Environment(\.layoutDirection) var layoutDirection
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var verticalSize
    @State var selected: String?
    @State var past: PhoneCard?
    @State private var known = PhoneCardsKnown()
    @State var sent = 0
    /// The crew scene's last scroll reading, kept here because the scene is drawn fresh each time the last card leaves.
    @State private var scenePan = PanReading()
    /// Each card's side, field photos and draft, which its pane reads and writes.
    @State var desks = PhoneCardDesks()
    /// INF-3110: where the row of cards stands while a finger or a page turn moves it.
    @State var row = PhoneCardRow()
    /// INF-9611: deck drag, bookmark, popover menu, and 4-second Undo hold when Swipe to decide is on.
    @State var deck = PhoneCardDeckState()
    @State var deckBridge = PhoneDeckBridge()
    @State var stands = PhoneCardStands()
    /// The shown card's scroller and minus, which a call's voice moves reach (`voiceMove`).
    @State var voiceHooks = PhoneVoiceHooks()
    /// The row is still moving to the card the count already names; that card is read once it settles.
    @State var moving = false
    /// The card a swipe started on; a swipe whose card left the stack meanwhile lets go without paging.
    @State var swipedFrom: String?
    /// The cards built beside the shown one while the row moves; once it stops they are plain edges again.
    @State private var built: Set<String> = []
    /// Counts the row's moves, so a move that another one cut short does not end the newer one.
    @State var moves = 0
    /// INF-3460: the card the row is built around while a page turn glides on to the card the count already names. The
    /// lift only starts the glide; the row is built again around the new card once the glide ends, or a finger touches it.
    @State private var base: String?
    /// INF-4541: the way the glide from `base` heads, so a turn round the ring counts one card, not the whole row.
    @State private var baseHeading = 1
    /// INF-3460: moves the row frame by frame through a release, a chevron's slide or a page key's.
    @State var driver = PhoneCardRowDriver()
    /// INF-3460: the bodies of the shown card and the cards beside it, kept loaded while the row is still.
    @State var bodies = PhoneCardBodies()
    /// INF-4541: with two cards the row's other card sits on one side only, the side the last move came from or the one a
    /// swipe heads to: 1 after the shown card, -1 before it. Nil leaves it on its side in the stack.
    @State private var ringSide: Int?
    /// The card updates "N new" left or showed that were still new, which later presses pass over (`showNew`).
    @State private var newShown: [String] = []
    /// The card updates that drew while shown at rest, whether or not their sighting reached the computer.
    @State private var newRead: Set<String> = []
    /// The card updates "N new" came back to after showing every new card once, which it does not come back to again.
    @State private var newReturned: Set<String> = []
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    /// Home's row: the computer's cards, then the cards the panels put up on this phone, as the Mac's stack holds both.
    var stack: [PhoneCard] {
        let own = panels?.stackCards ?? []
        return own.isEmpty ? session.stack : session.stack + own
    }
    func hasSeen(_ card: PhoneCard) -> Bool {
        if let entry = card.panelEntryID { return panels?.cards.unread.contains(entry) != true }
        return session.hasSeen(card)
    }
    var card: PhoneCard? { past ?? visibleStack.first(where: { $0.id == selected }) ?? visibleStack.first }

    private var hasPager: Bool {
        (!visibleStack.isEmpty || deck.heldEntry != nil) && !messageContext.composerAside && !(messageContext.keyboardUp && phoneOnItsSide(verticalSize))
            // The captain's full-screen cards: the message box takes the whole row while it holds the keyboard.
            && !(messageContext.besideRow && messageContext.composerFocused)
    }

    /// The pager as the bottom row's pill (`PhoneMessageContext.besideRow`): its chevrons close around the count on the
    /// message box's glass, 48 points tall as the box is; under Reduce Motion it fades where the row would slide.
    private var pagerPill: some View {
        pager.padding(.horizontal, PhoneLayout.pillPadding).frame(minHeight: 48).phoneInput(floating: true)
            .opacity(reduceMotion && messageContext.chromeHidden ? messageContext.chromeRide : 1)
            .accessibilityHidden(messageContext.chromeHidden && messageContext.chromeRide < 1)
    }

    private var stage: some View {
        VStack(spacing: PhoneTheme.space3) {
            if card != nil {
                if swipeToDecide && past == nil {
                    cardDeck
                } else {
                    cardRow
                }
            } else if session.showsStageGreeting {
                PhoneStageGreeting(session: session, pan: scenePan)
            } else {
                // INF-1060 keeps the empty stage free of placeholder words; INF-1066 adds its native crew.
                PhoneCrewScene(session: session, pan: scenePan)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.vertical, PhoneTheme.space5)
            }
            // INF-589 item 11: with no card to page, the pager hides. INF-1517: cards put aside wait in Tasks, as on the Mac.
            // INF-2095: the count and its menu take the stack in the same update, so it never draws a count its menu lacks.
            // INF-2568: on a phone on its side the keyboard leaves about two lines of room, which the field typed in needs.
            // INF-3468: on any device, while a text box in the card holds the keyboard, the pager steps aside for the card.
            if hasPager && !sharedFoot { pager }
        }
        // INF-3110, the captain's "widen the card only": the card takes the stage's whole width less its gutters on any width,
        // so a card beside it shows the same 8-point edge on an iPad as on an iPhone; the message box keeps the column.
        .padding(.horizontal, PhoneTheme.space4).frame(maxWidth: .infinity)
    }

    var body: some View {
        let _ = PhoneDraws.drew("cards")
        layout(AnyView(stage), AnyView(Group { if hasPager { if messageContext.besideRow { pagerPill } else { pager } } }))
        .onChange(of: hasPager, initial: true) { _, shown in messageContext.pagerShown = shown }
        // INF-3462: no fill of its own, so the crew scene Home draws under the stage shows past the stage's edges.
        // INF-589 item 12: a soft tap once the computer accepts an answer or a reply; never on a page turn.
        .sensoryFeedback(.phone, trigger: sent)
        // INF-9611: one light selection tick each time a throw crosses the decide line.
        .sensoryFeedback(.selection, trigger: deck.tickCount)
        .onAppear {
            #if targetEnvironment(simulator)
            PhoneDeckHand.taken = deckHand
            #endif
            deckBridge.flushBeforeTap = { flushHeld() }
            deckBridge.tapFlyOff = { await playTapFlyOff($0, $1) }
            deckBridge.tapSettled = { tapSettled($0) }
            // A call's voice runs its window moves on this stack while Home is in the app (docs/live-voice.md, "From a phone").
            session.call.mover = { move in await voiceMove(move) }
        }
        .onChange(of: stack.map(PhoneSwipeCardVersion.init)) { _, _ in reconcileDeckStack() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { flushHeld(); dismissDeckMenu(glideBack: false) }
        }
        .onChange(of: swipeToDecide) { _, on in
            if !on { flushHeld(); releaseDeck(); deck.preparing?.cancel(); desks.finish() }
        }
        .onChange(of: session.canChange) { _, _ in reconcileDeckReach() }
        // Undo and the swipe menu each hold the chrome shown while they are up (`PhoneChrome.Pin`).
        .onChange(of: deck.heldEntry != nil || deck.notSent != nil, initial: true) { _, up in messageContext.chrome { $0.pin(.undo, up) } }
        .onChange(of: deck.menuOpen, initial: true) { _, up in messageContext.chrome { $0.pin(.menu, up) } }
        .onChange(of: pagerLabel, initial: true) { _, count in messageContext.pagerCount = count }
        .background { PhoneSwipeReasonTells(deck: deck, reduceMotion: reduceMotion, rightToLeft: isRightToLeft, context: messageContext) }
        .onChange(of: [card?.id ?? "", String(!moving && messageContext.cardsVisible), String(swipeToDecide)], initial: true) { _, _ in standDeck() }
        .onDisappear {
            messageContext.swipeReason = nil; messageContext.swipeReasonOpacity = 0; session.call.mover = nil
            deck.preparing?.cancel(); deck.resting?.cancel(); session.cardsMove(false)
        }
        .onChange(of: deck.menuOpen) { old, open in
            if old && !open && deck.menuCardID != nil { dismissDeckMenu(glideBack: true) }
        }
        .onChange(of: card.map { $0.isPast ? PhoneMessageContext.Card.past($0.id) : .current($0.id) }, initial: true) { _, shown in
            // A panel's card is this phone's own: the computer hears no card it does not hold.
            messageContext.card = card?.panelEntryID == nil ? shown : nil
            messageContext.cardShown = card != nil
            desks.shows(card?.id)
            messageContext.chrome { $0.cardChanged() }
            if card == nil { messageContext.replyTucked = false }
            panels?.shownCard = card?.panelEntryID
        }
        .onChange(of: card?.value["width"].text, initial: true) { _, width in messageContext.cardWidth = width }
        .onChange(of: stack.map(\.id), initial: true) { _, ids in
            if ids.isEmpty && CharacterCues.clearedByPress(known.previous) { CharacterCues.fidgetOnNextSight() } // The last-card fidget.
            let decks = swipeToDecide && past == nil
            // INF-11143: the deck's next card for a shown card that closed on another computer: the card drawn under it
            // while a finger or a throw held the deck, read before the deck lets go of it.
            let drawn = decks && deck.holdsDeck ? deck.under.first : nil
            // A card closed on another computer mid-swipe: the swipe lets go and the stack's own rule picks the card. In the
            // deck the throw, tapped fly-off or menu on it ends too, and the deck rests (INF-11143).
            if swipedFrom != nil && !ids.contains(swipedFrom!) {
                swipedFrom = nil
                if decks { releaseDeck() }
                else { withAnimation(PhoneCardRowMotion.fade) { row.settle() } completion: { [moves] in stopped(moves) } }
            } else if decks, deck.holdsDeck, let shown = selected, !ids.contains(shown) {
                releaseDeck()
            }
            // A card a glide moves from or to closed on another computer: the glide stops where the stack's rule picks.
            if let from = base, !ids.contains(from) || !ids.contains(selected ?? from) {
                driver.stop(); base = nil; moves += 1
                withAnimation(PhoneCardRowMotion.fade) { row.settle() } completion: { [moves] in stopped(moves) }
            }
            // A marked arrival comes forward, unless a text box in the shown card holds the keyboard: then it waits as
            // new, as on the Mac (docs/card-authoring.md, "Declared continuity").
            let typing = messageContext.keyboardUp && (messageContext.replyFocused || messageContext.panelCardTyping)
            if !typing, let marked = stack.first(where: { !known.previous.contains($0.id) && !known.held.contains($0.id) && $0.value["holdsPlace"].flag }) {
                // INF-11143: while a finger or a throw holds the deck it waits, and shows once the deck rests.
                if decks && deck.holdsDeck { deck.pendingShow = marked.id } else { selected = marked.id; past = nil }
            } else if decks {
                // INF-11143: the deck's one order: the shown card stays while it is on the deck, else the card drawn under
                // it comes up; unread cards wait for "N new" (the captain's answer to the plan's next-card question).
                selected = PhoneCardDeckOrder.keeps(selected, drawn: drawn, previous: known.previous, ids: ids,
                                                    hidden: deck.hold.hidden)
            } else if selected == nil || !ids.contains(selected!) {
                // FI3-711 and INF-3155: an unread card first, else the card after the one that left, as on the Mac.
                let unread = Set(stack.filter { !hasSeen($0) }.map(\.id))
                selected = PhoneCardDeparture.comesUp(after: selected, previous: known.previous, ids: ids, unread: unread.contains)
            }
            showRestored(ids)
            known.previous = ids
            known.held = Set(session.openStack.map(\.id)).subtracting(ids)
            if decks && !ids.isEmpty { keepDeckBodies() }
            else if !moving && swipedFrom == nil { bodies.keep(only: ids.isEmpty ? [] : keptCards); bodies.setAside(except: card) }
            desks.turnBack(except: Set(ids + [past?.id].compactMap { $0 }))
            if let past, ids.contains(past.id) { self.past = nil }
            reconcileDeckStack()
        }
        // A card that arrives while the focus holds it stirs nothing here, and is kept among the held ones.
        .onChange(of: session.openStack.map(\.id)) { _, open in known.held = Set(open).subtracting(stack.map(\.id)) }
        .onChange(of: messageContext.restoring) { _, id in
            // A Tasks row, a record's Cards row or a Conversation tile points at its card, which a project focus then lets
            // through.
            if let id { session.pointAt(id) }
            showRestored(stack.map(\.id))
        }
        // INF-3830 piece 3: a card a panel brought forward from the captain's tap, or a header button's card.
        .onChange(of: messageContext.showOnHome, initial: true) { _, id in
            guard let id else { return }
            session.pointAt(id)
            guard stack.contains(where: { $0.id == id }) else { return }
            messageContext.showOnHome = nil
            if !deckWaits(toShow: id) { selected = id; past = nil }
        }
        // INF-3460: a card shown from the count's menu, or by the stack's own rule, leaves the row still: the card that
        // showed before sits beside it again, its body set aside with the rest.
        .onChange(of: selected) { _, _ in
            if swipeToDecide && past == nil { keepDeckBodies() }
            else if !moving && swipedFrom == nil && !stack.isEmpty { bodies.keep(only: keptCards); bodies.setAside(except: card) }
        }
        // INF-5531 piece 2: each kept body's live reads follow its card, so one its author ended stops updating at once,
        // shown or loaded beside the shown one.
        .onChange(of: stack.map { CardWebHost.liveReads($0, part: .body) }) { _, _ in bodies.declare(stack) }
        // INF-3460: a revision draws a new body, so the row lets the old one go once it is still.
        .onChange(of: stack.map(PhoneCardBodies.key)) { _, _ in
            if swipeToDecide && past == nil { keepDeckBodies() }
            else if !moving && swipedFrom == nil && !stack.isEmpty { bodies.keep(only: keptCards) }
            reconcileDeckStack()
        }
        .onChange(of: session.showCardID, initial: true) { _, id in
            guard let id else { return }
            // A notification's or the notice's tap and the first mate showing a card point at it.
            session.pointAt(id)
            if stack.contains(where: { $0.id == id }) { if !deckWaits(toShow: id) { selected = id; past = nil } }
            else { past = session.pastCards.first { $0.id == id } }
            session.showCardID = nil
        }
    }
    /// INF-3110, the captain's row: the shown card with the cards beside it in the stack, whose edges show at its sides.
    /// They are plain edges while the row is still, their bodies loading behind them (INF-3460), and real cards while it
    /// moves. A past card stands alone.
    /// INF-4541: the row is a ring, so at either end the far card's edge shows.
    private var rowCards: [PhoneCardRowSlot] {
        if let past { return [PhoneCardRowSlot(card: past, slot: 0)] }
        let at = rowIndex
        return PhoneCardRing.slots(around: at, count: stack.count, side: ringSide).map { slot, place in
            let card = stack[place]
            return PhoneCardRowSlot(card: card, slot: slot, built: slot == 0 || built.contains(card.id))
        }
    }

    /// The cards whose bodies stay loaded: the row's neighbours, or with Swipe to decide on the deck's own next cards
    /// (INF-11143), which are the cards a throw brings up, with the card held for Undo, which Undo brings back, and the
    /// card before the shown one, which the back chevron brings up.
    var keptCards: [PhoneCard] {
        guard swipeToDecide && past == nil else { return rowCards.map(\.card) }
        var cards = deckSlots.map(\.card)
        let held = deck.heldEntry.flatMap { entry in stack.first { $0.id == entry.version.cardID } }
        let before = visibleStack.count > 1
            ? visibleStack[PhoneCardRing.index(visibleIndex - 1, count: visibleStack.count)] : nil
        for card in [held, before].compactMap({ $0 }) where !cards.contains(where: { $0.id == card.id }) { cards.append(card) }
        return cards
    }

    /// The cards beside the shown one are built as the row starts to move, so the one it brings in is the real card.
    private func buildBeside() {
        built = Set(PhoneCardRing.slots(around: index, count: stack.count, side: ringSide).map { stack[$0.place].id })
    }

    @ViewBuilder
    private func cardPane(for card: PhoneCard, shown: Bool, visible: Bool, replyLeaves: Bool, inDeck: Bool = false) -> some View {
        if let entry = card.panelEntryID, let panels {
            PhonePanelCardPane(entryID: entry, model: panels, shown: shown, visible: visible, row: row)
        } else {
            PhoneCardPlaced(pane: PhoneCardPane(card: card, session: session, bodies: card.isPast ? nil : bodies,
                desk: desks.desk(card.id, session),
                onSeen: { session.markSeen(card) },
                onRead: { newRead.insert(Self.newKey(card)) },
                onHide: { past = nil },
                onSent: { sent += 1 },
                placed: inDeck ? .init(shown: false, visible: false) : .init(shown: shown, visible: visible),
                inDeck: inDeck,
                replyLeaves: replyLeaves,
                row: row,
                onTask: { messageContext.openTask = $0 },
                onCrewmate: { id, key in
                    messageContext.voiceTab = .init(task: id, tab: "crewmate"); messageContext.openTask = key
                },
                onDraft: { messageContext.draft = $0 },
                deckBridge: inDeck ? deckBridge : nil, voice: inDeck || shown ? voiceHooks : nil))
                .equatable()
        }
    }

    /// INF-9611: deck view when Swipe to decide is on: up to two peeking cards behind the shown card,
    /// bottom-anchored lean, bookmark, Reduce Motion darkening + side chip, and throw gesture.
    private var cardDeck: some View {
        let peekCount = min(max(visibleStack.count - 1, 0), 2)
        return ZStack(alignment: .top) {
            ForEach(deckSlots) { place in
                let c = place.card
                let leaves = !c.value["holdsPlace"].flag && visibleStack.count > 1
                // INF-11143: the card underneath is a pane once the resting deck built it, and at the latest from the touch
                // that starts a drag, in the same branch as the shown card, so that pane is the view that comes up.
                if place.depth == 0 || (place.depth == 1 && (deck.holdsDeck || deck.prepared == place.id)) {
                    let shown = place.depth == 0
                    PhoneCardOwnLines {
                        cardPane(for: c, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                                 replyLeaves: leaves, inDeck: true)
                    }
                        .modifier(PhoneCardDeckPlace(deck: deck, row: row, depth: place.depth, reduceMotion: reduceMotion,
                                                     rightToLeft: isRightToLeft))
                        .zIndex(shown ? 4 : 2)
                } else {
                    PhoneCardDeckEdge(row: row, deck: deck, depth: place.depth)
                        .background(alignment: .top) { if deck.loads.contains(place.id) { loading(c) } }
                        .zIndex(Double(3 - place.depth))
                }
            }
        }
        .padding(.top, CGFloat(peekCount) * PhoneSwipeDecideMotion.peekPt)
        // A card arriving or closing elsewhere moves the resting deck by an edge; a flight's own end tells of its move.
        .onChange(of: peekCount) { if !deck.holdsDeck { deckStops() } }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .overlay { if reduceMotion { PhoneCardSwipeChip(deck: deck) } }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { row.width = $0 }
        .gesture(PhoneCardSwipe(allowed: { swipeAllowed }, touched: {
            if messageContext.cardFirst { messageContext.replyTucked = true }
        }, began: {
            deckSwipeBegan()
        }, moved: { deckSwiped($0) }, ended: { deckReleased($0, $1) }))
    }

    private var cardRow: some View {
        ZStack(alignment: .top) {
            ForEach(rowCards) { place in
                let card = place.card
                let shown = place.slot == 0
                if card.panelEntryID != nil && panels != nil {
                    cardPane(for: card, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                             replyLeaves: !card.value["holdsPlace"].flag && stack.count > 1)
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                } else if !place.built {
                    PhoneCardRowEdge(row: row)
                        .background(alignment: .top) { loading(card) }
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                } else {
                    cardPane(for: card, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                             replyLeaves: !card.value["holdsPlace"].flag && stack.count > 1)
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .overlay { PhoneCardRowHint(row: row) }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { row.width = $0 }
        // The neighbours' edges show in the room between the card and the screen's edge, never past it.
        .clipShape(PhoneCardRowClip(room: PhoneTheme.space4))
        .overlay(alignment: .topLeading) {
            if let probe = PhoneCardRowProbe.shared {
                PhoneCardRowProbeReading(probe: probe, beside: bodies.drawn(rowCards.filter { $0.slot != 0 }.map(\.card)), row: row)
            }
        }
        // A finger that touches the row while it glides takes it where the count already points.
        .gesture(PhoneCardSwipe(allowed: { swipeAllowed }, touched: {
            if messageContext.cardFirst { messageContext.replyTucked = true }
        }, began: {
            rebase(); began(); swipedFrom = card?.id; buildBeside(); row.settle(); row.grabbed = card?.id
            PhoneCardRowProbe.shared?.began(drawn: drawnBodies)
        }, moved: { swiped($0) }, ended: { released($0, $1) }))
    }

    /// INF-3460: the body of a card beside the shown one, loading behind its edge with its fact strip.
    @ViewBuilder private func loading(_ card: PhoneCard) -> some View {
        if !card.isPast && card.panelEntryID == nil {
            let page = bodies.body(card) { PhoneCardPane.bodyHost(card, session, session.cardDrafts.fill(card.id)) }
            PhoneCardRowLoading(page: page, strip: page.facts.flatMap { bodies.strip(card, facts: $0, session: session) }, row: row)
        }
    }

    private var rowIndex: Int {
        base.flatMap { id in stack.firstIndex { $0.id == id } } ?? index
    }

    private func began() { driver.stop(); moves += 1 }

    private var drawnBodies: Set<String> {
        let cards = rowCards.map(\.card)
        return Set(zip(cards, bodies.drawn(cards)).filter(\.1).map(\.0.id))
    }

    /// INF-3460: the row is built again around the card the count names, every card staying where it stands on the screen.
    private func rebase() {
        guard let from = base else { return }
        let steps = PhoneCardRing.steps(from: stack.firstIndex { $0.id == from } ?? index, to: index, count: stack.count,
                                        heading: baseHeading)
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            base = nil
            // With two cards the one the glide left sits on the side it came from.
            if stack.count == 2 && steps != 0 { ringSide = -baseHeading }
            row.offset += CGFloat(steps) * (row.width + PhoneCardRowMotion.gap)
        }
    }

    /// INF-3460: the row glides to `aim` on the release spring from where it stands, at the finger's speed, frame by frame.
    private func glide(to aim: CGFloat, speed: CGFloat?) {
        let move = moves
        let glide = PhoneCardRowGlide(from: row.offset, to: aim, speed: speed ?? 0, lean: row.lean)
        driver.run { time in
            guard move == moves else { return false }
            let done = glide.done(at: time)
            var still = Transaction()
            still.disablesAnimations = true
            withTransaction(still) { row.offset = done ? aim : glide.place(at: time); row.lean = done ? 0 : glide.leaning(at: time) }
            if done { stopped(move) }
            return !done
        }
    }

    /// Typing a reply keeps the card where it is until the keyboard closes (the captain's pick); a past card stays put.
    private var swipeAllowed: Bool { past == nil && !stack.isEmpty && !messageContext.keyboardUp && !deck.inFlight }

    /// How far the row has moved with the finger: the first points decide the swipe and move nothing, and with no card
    /// that way the row gives a third of the finger's travel.
    private func travel(_ dx: CGFloat) -> CGFloat {
        let moved = dx > 0 ? max(0, dx - PhoneCardRowMotion.decide) : min(0, dx + PhoneCardRowMotion.decide)
        return (moved < 0 ? canPageNext : canPagePrevious) ? moved : moved * PhoneCardRowMotion.endGives
    }

    private func swiped(_ dx: CGFloat) {
        guard swipedFrom == card?.id, row.width > 0 else { return }
        let moved = travel(dx)
        // With two cards the other one moves to the side the finger brings it in from.
        if stack.count == 2, moved != 0 { ringSide = moved < 0 ? 1 : -1 }
        let progress = min(1, abs(moved) / (row.width * PhoneCardRowMotion.slideOn))
        if reduceMotion {
            row.dim = PhoneCardRowMotion.dim * progress
            row.heading = moved < 0 ? 1 : -1
            row.hint = (moved < 0 ? canPageNext : canPagePrevious) ? progress : progress * PhoneCardRowMotion.hintAtEnd
        } else {
            row.offset = moved
            row.lean = PhoneCardRowMotion.lean * Double(max(-PhoneCardRowMotion.leanReach,
                min(PhoneCardRowMotion.leanReach, moved / (row.width * PhoneCardRowMotion.slideOn))))
        }
    }

    /// A drag past the slide-on point, or a flick, slides to the next card and changes the count at once; anything less
    /// glides back. A swipe whose card left the stack meanwhile only glides back.
    private func released(_ dx: CGFloat, _ speed: CGFloat?) {
        defer { swipedFrom = nil }
        let moved = travel(dx)
        let toward = moved < 0 ? 1 : -1
        let room = toward > 0 ? canPageNext : canPagePrevious
        let far = abs(moved) >= row.width * PhoneCardRowMotion.slideOn
        let flick = speed.map { abs($0) >= PhoneCardRowMotion.flick && ($0 < 0) == (moved < 0) && moved != 0 } ?? false
        if swipedFrom == card?.id, speed != nil, room, row.width > 0, far || flick {
            turn(toward, speed: speed)
        } else if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { row.dim = 0; row.hint = 0 } completion: { [moves] in stopped(moves) }
        } else {
            glide(to: 0, speed: speed)
        }
    }

    /// The row came to rest: it is built again around the shown card, which is read, and the cards beside it are plain
    /// edges again, their bodies kept loaded behind them, unless a finger moves it.
    private func stopped(_ move: Int) {
        guard move == moves else { return }
        driver.stop()
        rebase()
        moving = false
        row.grabbed = nil
        if swipedFrom == nil {
            built = []
            bodies.keep(only: rowCards.map(\.card))
            bodies.setAside(except: card)
            if let card { PhoneCardRowProbe.shared?.rested(on: card.id) }
        }
    }
    /// Changes the card the count names now, and moves the row there from where it stands: the rest of a swipe's slide at
    /// the finger's speed, a chevron's whole slide, or under Reduce Motion a fade into the new row.
    private func turn(_ delta: Int, speed: CGFloat? = nil) {
        // INF-4541: the turn goes round past either end, as the Mac's arrows do.
        guard past == nil, stack.count > 1 else { return }
        let next = PhoneCardRing.index(index + delta, count: stack.count)
        let heading = delta > 0 ? 1 : -1
        var still = Transaction()
        still.disablesAnimations = true
        // A turn while the row still glides takes it on from where it stands.
        rebase()
        began()
        if swipedFrom == nil { PhoneCardRowProbe.shared?.began(drawn: drawnBodies) }
        moving = true
        if stack.count == 2 { ringSide = heading }
        buildBeside()
        if reduceMotion {
            // The card it left sits on the side it came from.
            withTransaction(still) { selected = stack[next].id; if stack.count == 2 { ringSide = -heading }; row.settle(); row.fade = 0 }
            afterDrawn { withAnimation(PhoneCardRowMotion.fade) { row.fade = 1 } completion: { [moves] in stopped(moves) } }
            return
        }
        // INF-3460: the count moves on now and the row keeps every card where it is, so the glide starts in the very next
        // frame; the row is built again around the new card once it rests.
        withTransaction(still) { base = card?.id; baseHeading = heading; selected = stack[next].id }
        glide(to: -CGFloat(delta) * (row.width + PhoneCardRowMotion.gap), speed: speed)
    }

    /// Under Reduce Motion, runs the fade once the new row is drawn, so it never fades a row still being built. A move that
    /// started since then owns the row.
    private func afterDrawn(_ glide: @escaping @MainActor () -> Void) {
        let move = moves
        DispatchQueue.main.async { if move == moves { glide() } }
    }

    private var pager: some View {
        let newShift = messageContext.besideRow ? PhoneLayout.pillNewShift : 0
        return HStack(spacing: PhoneTheme.space2) {
            // INF-4541: each chevron carries the new-card dot while a new card lies that way before the stack's end.
            if !notSentInPill { Button { page(-1) } label: {
                Label(PhoneMessages.uiCardStackPrevious(), systemImage: "chevron.left").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    .overlay(alignment: .topTrailing) {
                        if visibleStack.prefix(visibleIndex).contains(where: { !hasSeen($0) }) {
                            newDot
                        }
                    }
            }
                .disabled(!canPagePrevious).accessibilityIdentifier("previous-card") }
            Group {
                if let held = deck.heldEntry {
                    PhoneSwipeUndoCapsule(label: held.label, startedAt: deck.holdStartedAt ?? Date(),
                                          duration: PhoneSwipeDecideMotion.undoHoldSeconds,
                                          reduceMotion: reduceMotion, inPill: undoInPill, undo: undoHeld)
                        .frame(maxWidth: undoInPill ? max(0, messageContext.pillRoom(call: session.call.on) - 2 * (44 + PhoneTheme.space2)) : nil)
                } else if let words = deck.notSent {
                    // INF-11143: a held choice that was not sent says why, in the count's place, for the length of a hold.
                    Text(words).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted).lineLimit(1).minimumScaleFactor(0.8)
                        .frame(maxWidth: notSentInPill ? messageContext.pillRoom(call: session.call.on) : nil)
                        .frame(minHeight: 44).accessibilityIdentifier("swipe-not-sent")
                } else {
                    PhoneCardPagerButton(items: visibleStack.map { .init(id: $0.id, title: $0.title) }, label: pagerLabel) { id in
                        if swipeToDecide { releaseDeck() }
                        selected = id; past = nil
                    }
                }
            }
            .popover(isPresented: $deck.menuOpen, attachmentAnchor: .rect(.bounds), arrowEdge: .bottom) {
                if let menuCard = stack.first(where: { $0.id == deck.menuCardID }) {
                    PhoneSwipeMenuPopover(card: menuCard, rows: deck.menuRows, ready: deck.menuReady,
                                          pick: { pickDeckMenuRow($0, on: menuCard) },
                                          close: { dismissDeckMenu(glideBack: true) })
                        .presentationCompactAdaptation(.popover)
                }
            }
            if !notSentInPill { Button { page(1) } label: {
                Label(PhoneMessages.uiCardStackNext(), systemImage: "chevron.right").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    .overlay(alignment: .topTrailing) {
                        if visibleStack.dropFirst(visibleIndex + 1).contains(where: { !hasSeen($0) }) {
                            newDot
                        }
                    }
            }
                .disabled(!canPageNext).accessibilityIdentifier("next-card")
                // In the pill "N new" reaches 2 points into this touch area, which stays whole on top.
                .zIndex(1) }
            // INF-1524, the captain's pick: on Home a new card is counted here rather than in a pill over the stage.
            // INF-4541: in the desktop's badge look, a press showing the first new card in the stack's order.
            if !undoInPill, !notSentInPill, !unshown.isEmpty {
                Button { showNew() } label: {
                    let words = PhoneMessages.uiCardStackNew(count: fresh.count)
                    Text(words).textCase(.uppercase).font(PhoneFont.micro).fontWeight(.medium).tracking(PhoneFont.labelTracking)
                        .foregroundStyle(PhoneTheme.accent)
                        .padding(.horizontal, PhoneTheme.space2).padding(.vertical, 3)
                        .background(PhoneTheme.accentDim, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .frame(minHeight: 44).contentShape(Rectangle())
                        .accessibilityLabel(words)
                }.accessibilityIdentifier("card-new")
                    .padding(.leading, -newShift).padding(.trailing, newShift)
            }
        }
        // The pill keeps the width it had before Undo, so neither the card nor the message box moves as a choice lands.
        .frame(minWidth: undoInPill || notSentInPill ? messageContext.restingPagerWidth : nil)
        // Measured as it stands, under the card or in the pill, for the bottom row's fit (`PhoneLayout.besideRowFits`).
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
            if messageContext.pagerWidth != width { messageContext.pagerWidth = width }
            if !undoInPill && !notSentInPill { messageContext.restingPagerWidth = width }
        }
        .background {
            PhonePagerKeys(previous: canPagePrevious ? { page(-1) } : nil, next: canPageNext ? { page(1) } : nil,
                           fresh: unshown.isEmpty ? nil : { showNew() },
                           undo: deck.heldEntry != nil ? { undoHeld() } : nil)
                .frame(width: 0, height: 0)
        }
    }
    /// Beside the arrow's own top corner: at the corner of its 44-point touch area the dot stood by itself on the pill's rim.
    private var newDot: some View {
        Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).padding(10).accessibilityHidden(true)
    }
    /// The captain's "Short Undo with arrows": beside the message box Undo leaves out the choice's name, and "N new" waits.
    /// With both, the pill outgrew the row, so the pager moved under the card and the card shrank as each choice landed,
    /// and grew back four seconds later.
    private var undoInPill: Bool { messageContext.besideRow && deck.heldEntry != nil }
    /// Why a choice was not sent takes the chevrons' room there too, since those words need it to be read.
    private var notSentInPill: Bool { messageContext.besideRow && deck.heldEntry == nil && deck.notSent != nil }
    private var pagerLabel: String { past != nil ? PhoneMessages.phoneCardsPagerPast() : PhoneMessages.phoneCardsPagerPosition(position: PhoneCardLinks.number(visibleIndex + 1), total: PhoneCardLinks.number(visibleStack.count)) }
    private var fresh: [PhoneCard] {
        // Read once: finding the shown card goes over the whole stack while a sent choice hides its card.
        let shown = card?.id
        return visibleStack.filter { $0.id != shown && !hasSeen($0) }
    }
    /// The new cards "N new" has not yet left or shown; the press shows only these. Once it has shown them all, the ones
    /// it passed before they drew at rest, each once more.
    var unshown: [PhoneCard] {
        let first = fresh.filter { !newShown.contains(Self.newKey($0)) }
        guard first.isEmpty else { return first }
        return fresh.filter { !newRead.contains(Self.newKey($0)) && !newReturned.contains(Self.newKey($0)) }
    }
    /// A card's place in `newShown` is its update, so an update that comes later is new to "N new" again.
    private static func newKey(_ card: PhoneCard) -> String { card.id + "\u{1F}" + (card.currentUpdateID ?? card.offerID ?? "") }
    private var index: Int { stack.firstIndex { $0.id == (selected ?? stack.first?.id) } ?? 0 }
    /// INF-4541: the chevrons go round past either end, so only a lone card stops them.
    private var canPagePrevious: Bool { past == nil && visibleStack.count > 1 }
    private var canPageNext: Bool { past == nil && visibleStack.count > 1 }
    /// "N new": the first new card in the stack's order besides the shown one, so each later press shows the next. It
    /// passes over the cards earlier presses left or showed (`newShown`), whether or not those sightings reached the
    /// computer, and once each new card has been shown it goes away rather than going round again (INF-7399): a card
    /// whose sighting the computer did not take stayed new, so going round showed the same cards without end. A card it
    /// passed before its body drew at rest was never read, so it comes back to that card once (the captain's pick).
    func showNew() {
        guard let next = unshown.first else { return }
        let still = Set(stack.filter { !hasSeen($0) }.map(Self.newKey))
        var passed = newShown.filter { still.contains($0) }
        if passed.contains(Self.newKey(next)) { newReturned.insert(Self.newKey(next)) }
        for key in [card.map(Self.newKey), Self.newKey(next)].compactMap({ $0 }) where !passed.contains(key) { passed.append(key) }
        newShown = passed
        newRead.formIntersection(still); newReturned.formIntersection(still)
        if !deckWaits(toShow: next.id) { selected = next.id; past = nil }
    }
    /// A card a Tasks row brought back shows once its return reaches the stack, whichever arrives first.
    private func showRestored(_ ids: [String]) {
        guard let id = messageContext.restoring, ids.contains(id) else { return }
        messageContext.restoring = nil
        if !deckWaits(toShow: id) { selected = id; past = nil }
    }
    /// The chevrons and Shift-Command-[ and ] slide the row one card, as a swipe does (the captain's pick).
    func page(_ delta: Int) {
        if swipeToDecide {
            guard past == nil, visibleStack.count > 1 else { return }
            let next = PhoneCardRing.index(visibleIndex + delta, count: visibleStack.count)
            withAnimation(PhoneCardRowMotion.fade) {
                releaseDeck()
                selected = visibleStack[next].id
            }
            return
        }
        turn(delta)
    }
}
