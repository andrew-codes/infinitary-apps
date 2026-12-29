import ImageIO
import InfinitaryKit
import SwiftUI

struct MessageComposer: View {
    let session: ReadOnlySession
    @Environment(PhoneMessageContext.self) private var messageContext
    @State private var text = ""
    @State private var photos: [Photo] = []
    @State private var selection: [NSItemProvider] = []
    @State private var libraryOpen = false
    @State private var look = PhonePhotoLook()
    @State private var loading = false
    @State private var problem: String?
    @State private var sent = 0
    @FocusState private var focused: Bool
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.scenePhase) private var phase
    /// Off while the box waits hidden, as under a maximized card (`phoneWaits`).
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The card mark on a card round: 14 points at the default text size, growing with the strip's words.
    @ScaledMetric(relativeTo: .subheadline) private var cardMarkSize: CGFloat = 14
    /// INF-6366: the Conversation, open at the strip round pressed, and what it read, kept only while a card a tile
    /// opened is in front.
    @State private var conversationOpen: ConversationOpening?
    @State private var conversation = PhoneConversationModel()
    /// What a screen reader was read of a call's turns.
    @State private var readOut = PhoneTurnReadOut()
    /// The reading clock (docs/composer.md "The last turn"): the reply it counts, the time left, and whether it faded.
    @State private var fadeKey: String?
    @State private var remaining = Self.readingTime
    @State private var faded = false
    /// INF-6763's plan, part 3: the message an Edit put back in the box, which the next send replaces; and a tick that
    /// draws the strip again when the newest message leaves the minute. The window rule reads the clock itself.
    @State private var replacing: String?
    @State private var now = Date()

    /// The Mac's `READING_MS` (src/renderer/src/app/lastTurnFade.ts): the captain's choice.
    private static let readingTime = Duration.seconds(15)

    private var compact: Bool { phoneOnItsSide(verticalSize) }
    private var draftLayout: AnyLayout {
        compact ? AnyLayout(HStackLayout(spacing: PhoneTheme.space2))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: PhoneTheme.space2))
    }

    private var canSend: Bool {
        session.canMessage && !loading && !(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && photos.isEmpty)
            && (session.canChange || photos.isEmpty)
    }

    /// Call stands where Send does while there is nothing to send.
    private var callInSendsPlace: Bool {
        session.offersCall && !session.call.on && !loading && photos.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// At rest beside the pill with nothing to send, Send would only take the short placeholder's room.
    private var restsEmpty: Bool {
        besideRest && !loading && photos.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func dial() { session.call.dial(card: messageContext.cardInFront) }

    private struct TurnReading: Equatable {
        let mark: PhoneTurnMark?
        let reply: String?
        let words: String?
        let rounds: [String]
    }

    private var turnReading: TurnReading {
        TurnReading(mark: PhoneTurnMark(session.lastTurn), reply: session.lastTurn?.reply?.text,
                    words: session.lastTurn?.reply?.words, rounds: session.strip.map(\.id))
    }

    /// The newest message's id while it may be taken back from this phone (docs/composer.md, "Taking back"). It reads
    /// the clock on every draw, as the Mac does, since the strip can be hidden while the minute ends; `now` only redraws.
    private var revertible: String? {
        _ = now
        guard session.canTakeBack, let newest = session.stripRounds.first else { return nil }
        return PhoneTakeBack.revertible(newest, now: Date())
    }

    /// The message the Edit draft still replaces, past the minute too.
    private var replaces: String? {
        session.canTakeBack ? PhoneTakeBack.replaces(replacing, newest: session.stripRounds.first) : nil
    }

    typealias Photo = PhonePhoto
    private var photoSizes: [Int] { photos.map(\.data.count) }

    /// The captain's full-screen cards: beside the pager's pill and not focused, the box is the narrow field of the bottom
    /// row, with the short placeholder, no photo glyph and no last turn; a tap focuses it where it stands, and focused it
    /// takes the whole row, the glyph and the last turn back.
    private var besideRest: Bool { messageContext.besideRow && !focused }

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            // INF-589 item 17: on its side an iPhone gives the card this height; the last turn returns upright.
            // Beside a card's pager the last turn waits for focus, but a live call's newest exchange stays, as the call holds the row.
            if !compact, !messageContext.replyTucked {
                let strip = besideRest ? session.stripBesideCard : session.strip
                if !strip.isEmpty { lastTurn(strip) }
            }
            // The Mac's mark on a recalled draft: an Edit put the newest message's words back, and the next send replaces
            // it; the cross drops the mark and keeps the words, so the next send goes as a new message.
            if replaces != nil {
                HStack(spacing: 6) {
                    Image(systemName: "pencil").foregroundStyle(PhoneTheme.muted)
                    Text(PhoneMessages.composerReplacesLast()).foregroundStyle(PhoneTheme.secondary)
                        .accessibilityIdentifier("replacing-mark")
                    Spacer(minLength: 0)
                    Button { self.replacing = nil } label: {
                        Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(PhoneTheme.secondary)
                            .frame(width: 44, height: 32).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityLabel(PhoneMessages.phoneComposerSendAsNew())
                        .accessibilityIdentifier("replacing-drop")
                }.font(PhoneFont.caption).padding(.leading, PhoneTheme.space3)
            }
            // AnyLayout moves the same controls; neither rotation nor a tab creates a second draft.
            draftLayout {
                if !photos.isEmpty {
                    PhonePhotoChips(photos: $photos, look: $look, identifier: "photo-chip", typing: focused,
                                    here: enabled && messageContext.cardsVisible) { focused = true }
                        .frame(maxWidth: compact ? PhonePhotoChips.pair : .infinity)
                }
                // INF-1517, the captain's pick from ChatGPT's input: 48 points tall, the photo glyph 16 points in,
                // the words 52 points in, and send a 32-point circle 8 points from the end, each in a 44-point touch area.
                // A call grows the box by one row under the words; on its side, where height is short, the row stands beside them.
                (compact ? AnyLayout(HStackLayout(alignment: .bottom, spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))) {
                HStack(alignment: .bottom, spacing: 0) {
                    if !besideRest {
                        Button { libraryOpen = true } label: {
                            // The glyph is about 22 points wide, centered in its 44: 5 + 11 puts it 16 in. The inset stays
                            // inside the button, so its frame starts where the box does, on the reading column.
                            Label(PhoneMessages.phoneComposerPhotos(), systemImage: "photo").labelStyle(.iconOnly).frame(width: 44, height: 48)
                                .padding(.leading, 5).contentShape(Rectangle())
                        }.disabled(loading || !PhonePictureBudget.hasRoom(held: photoSizes, sets: session.homeTakesPictureSets) || session.messagesWhileReading)
                            // The box's text color overrides the system's disabled look, so between versions the
                            // photo glyph dims itself: only words can go until Infinitary is updated.
                            .opacity(session.messagesWhileReading ? 0.35 : 1)
                            .accessibilityIdentifier("add-photos")
                    }
                    TextField(session.call.on ? PhoneMessages.phoneCallPlaceholder()
                              : besideRest ? PhoneMessages.phoneComposerAskPlaceholder() : PhoneMessages.phoneComposerPlaceholder(),
                              text: $text, axis: .vertical)
                        // With a Pencil in hand the box reserves four lines, as Apple's own handwriting fields do.
                        .lineLimit(messageContext.pencilRoom ? 4...4 : besideRest ? 1...1 : 1...(compact ? 2 : 4)).focused($focused)
                        .padding(.vertical, PhoneTheme.space3).frame(minHeight: 48)
                        // Without the photo glyph the words start 16 points in, where the glyph would.
                        .padding(.leading, besideRest ? PhoneTheme.space4 : 3)
                        .accessibilityIdentifier("message-box")
                        .simultaneousGesture(TapGesture().onEnded { messageContext.replyTucked = false })
                        // A copied picture goes in as the Photos button's do, and not while only words can go.
                        .pastesPhotos(when: !session.messagesWhileReading) { pictures in Task { await pastePhotos(pictures) } }
                        .tabReachesPhotos(photos, $look) { focused = false }
                    if callInSendsPlace {
                        PhoneCallButton(press: dial).hidesKeyboardBefore(focused && messageContext.keyboardUp, diameter: 32, height: 48)
                    } else if !restsEmpty {
                    Button { send() } label: {
                        Image(systemName: "arrow.up").font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(PhoneTheme.onAccent)
                            .frame(width: 32, height: 32)
                            .background(canSend ? PhoneTheme.accent : PhoneTheme.muted, in: Circle())
                            .frame(width: 44, height: 48).padding(.trailing, 2).contentShape(Rectangle())
                    }
                        // INF-1208's direction C: a panel's own field beside Home on a foldable's pages, such as a
                        // record's steer box, takes Command-Return for its own send while it holds focus.
                        .keyboardShortcut(messageContext.panelFieldFocused ? nil : KeyboardShortcut(.return, modifiers: .command))
                        .disabled(!canSend)
                        .accessibilityLabel(PhoneMessages.phoneCommonSend())
                        .accessibilityIdentifier("send-message")
                        // INF-3106 direction B: the keyboard-down circle before send, matching its 32 points.
                        .hidesKeyboardBefore(focused && messageContext.keyboardUp, diameter: 32, height: 48)
                    }
                }
                    if session.call.on { PhoneCallRow(call: session.call).frame(maxWidth: compact ? 260 : .infinity) }
                }
                    // INF-589 item 11: out of reach, the input dims; a draft stays typeable and is kept. INF-3462: only what
                    // the box holds dims, so its glass keeps blurring the crew scene that passes behind it.
                    .opacity(session.canMessage ? 1 : 0.5)
                    .phoneInput(floating: true, lit: session.call.on)
            }
            .alignmentGuide(.capsuleFoot) { $0[.bottom] }
            .frame(maxWidth: besideRest ? PhoneColumn.inside : .infinity).frame(maxWidth: .infinity)
            .padding(.leading, besideRest ? messageContext.pillInset : 0)
            if let problem = session.call.problem {
                PhoneCallNotice(problem: problem, computer: session.mac.name, again: dial) { session.call.dismissProblem() }
            }
            if loading { ProgressView(PhoneMessages.phoneComposerAddingPhotos()) }
            // INF-4012 piece 2: reading only, the first mate still hears plain words, and the line says so.
            if let words = session.messageLine ?? session.changesOffLine {
                Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .frame(maxWidth: .infinity).multilineTextAlignment(.center)
                    .accessibilityIdentifier("connection-refusal")
            }
            // INF-4012's direction 1: between versions, or while it moves, the computer's own update, with Update.
            PhoneHomeUpdateControls(session: session)
            // INF-2553: on its side there is no notice pill, so a message taken back says why here, as a refusal did before.
            if let problem = problem ?? (compact ? session.takenBack[PhoneIntent.messagePlace] : nil) {
                Text(problem).foregroundStyle(PhoneTheme.warning).accessibilityIdentifier("message-problem")
            }
        }.font(PhoneFont.callout).padding(.top, compact || messageContext.besideRow ? PhoneTheme.space2 : PhoneTheme.space3)
            // INF-589 item 15: the message box lines up with the card above it, inside the gutters the footer keeps.
            // Beside the pager's pill the lines over and under the box take the whole row, as the pill and the box do.
            .frame(maxWidth: besideRest ? .infinity : PhoneColumn.inside).frame(maxWidth: .infinity)
            .photoLibrary(isPresented: $libraryOpen,
                          maxSelectionCount: PhonePictureBudget.selectionLimit(held: photoSizes, sets: session.homeTakesPictureSets)) {
                selection = $0
            }
            .task(id: selection) { await loadPhotos() }
            .waitingPhotoViewer($photos, $look, session: session) { focused = true }
            .onChange(of: focused) { _, focused in
                messageContext.composerFocused = focused
                if focused { messageContext.replyTucked = false }
            }
            .onChange(of: turnReading) { messageContext.replyTucked = false }
            // An emptied box replaces nothing: the next words are a new message, as on the Mac.
            .onChange(of: text) { _, text in if text.isEmpty && photos.isEmpty { replacing = nil } }
            .onDisappear { if focused { messageContext.composerFocused = false } }
            // INF-1524: a card's draft button puts its words at the start of the box, unsent, for the captain to finish.
            .onChange(of: messageContext.draft, initial: true) { _, draft in
                guard let draft else { return }
                messageContext.draft = nil
                text = text.isEmpty ? draft : "\(draft) \(text)"
                focused = true
            }
            // Use in my reply on a past card: the viewer's quoted note goes after what is typed, unsent.
            .onChange(of: messageContext.quote, initial: true) { _, quote in
                guard let quote else { return }
                messageContext.quote = nil
                text = PhoneCardLinks.putInReply(typed: text, quote: quote)
                focused = true
            }
            // INF-7417: the widget's message box opens Home ready to type.
            .onChange(of: messageContext.focusComposer, initial: true) { _, focus in
                guard focus else { return }
                messageContext.focusComposer = false
                focused = true
            }
            // INF-589 item 12: a soft tap once the computer accepts the message.
            .sensoryFeedback(.phone, trigger: sent)
            .sheet(item: $conversationOpen) { opening in
                PhoneConversationSheet(session: session, model: conversation, landing: opening.landing, openCard: openCard)
            }
            // A card a tile opened: once Home showed it and it left, the Conversation comes back as it was.
            .background {
                HearsShownCard(context: messageContext) { card in
                    guard let opened = conversation.opened else { return }
                    if card == .current(opened.id) || card == .past(opened.id) { conversation.opened?.shown = true }
                    else if opened.shown { conversation.opened = nil; conversationOpen = ConversationOpening(landing: nil) }
                }
            }
            .onChange(of: messageContext.cardsVisible) { _, visible in if !visible { conversation.opened = nil } }
    }

    /// The Mac's last turn (src/renderer/src/app/LastTurn.tsx), drawn as INF-1770's Chat layout: the last two rounds, the
    /// older at half strength and only the newest while a card is up. A message round is the captain's words in a soft
    /// grey bubble on the right and the first mate's reply beside its mark on the left; while the first mate works, the
    /// newest round's mark turns ember and spins (INF-2483), beside its reply or Working…. A card round (INF-6337's plan)
    /// is one row: a card glyph and the card's title, then Chose “…” or the typed words in the filled bubble (INF-9586's
    /// plan); every press on it opens the Conversation, whose tile opens the card (INF-6623's plan). After 15 seconds of a complete newest round on screen the older round
    /// dissolves and keeps its room, so the input never moves. INF-1846 chose "A quiet glance": 15-point rows, 12 points
    /// between rounds and 12 above the box, one line each. With the box at the top for Apple Pencil only the newest round
    /// shows, card or no card, so a card coming or going never moves the box. Pressing a round anywhere else opens the
    /// Conversation at it. One exchange of a call is one round, from its first sound to its answer and after the call
    /// (docs/live-voice/the-words.md): the same bubble and line, with nothing swapped as it is recorded.
    private func lastTurn(_ rounds: [PhoneShownRound]) -> some View {
        let key = PhoneConversation.fadeKey(rounds[0])
        let hidden = faded && key != nil && key == fadeKey
        // The count runs only while Home is shown, the app is open, the phone is upright and the first mate is idle.
        let readable = messageContext.cardsVisible && phase == .active && !compact && !session.firstmateBusy
        let cardUp = messageContext.cardsVisible && messageContext.cardShown
        let older = cardUp || messageContext.pencilRoom || rounds.count < 2 ? nil : rounds[1]
        return VStack(spacing: 12) {
            ForEach([older, rounds[0]].compactMap(\.self).map { StripRow(shown: $0, newest: $0.id == rounds[0].id) }) { row in
                // The voice says an older turn's answer now: its round reads whole meanwhile.
                let hidden = hidden && !row.newest && row.shown.live?.speaking != true
                round(row.shown, newest: row.newest)
                    .opacity(hidden ? 0 : 1).accessibilityHidden(hidden).disabled(hidden)
            }
        }.font(PhoneFont.subheadline).lineLimit(1)
            // The composer's stack adds 8 points; these 4 make the 12 above the box.
            .frame(maxWidth: .infinity).padding(.bottom, 4)
            .task(id: "\(key ?? "")|\(readable)") { await read(key, readable: readable) }
            // The revert icon and Edit leave when the minute ends: the clock moves on then and draws the strip again.
            .task(id: rounds[0].parts.last.flatMap { PhoneTakeBack.remaining($0, now: Date()) == nil ? nil : $0.askId }) {
                guard let left = rounds[0].parts.last.flatMap({ PhoneTakeBack.remaining($0, now: Date()) }) else { return }
                try? await Task.sleep(for: left)
                if !Task.isCancelled { now = Date() }
            }
    }

    /// A strip round where it stands. A turn keeps its own identity as it moves up, so its lines settle once; any other
    /// round is its place's, so a message keeps its mark's spin as the computer names it.
    private struct StripRow: Identifiable {
        let shown: PhoneShownRound
        let newest: Bool
        var id: String { shown.isTurn ? shown.id : newest ? "newest" : "older" }
    }

    /// The first mate's line of a round.
    private enum MateLine {
        case reply(PhoneConversationRound.Reply), words(String, arriving: Bool), working, sending
    }

    private func mateLine(_ shown: PhoneShownRound, busy: Bool, newest: Bool) -> MateLine? {
        if shown.sentAsMessage, let reply = shown.round?.reply { return .reply(reply) }
        if let live = shown.live {
            switch PhoneCallTurns.line(live) {
            case .answer(let text): return .words(text, arriving: false)
            case .said(let text, let arriving): return .words(text, arriving: arriving)
            case .working: return .working
            case nil: return live.captions && busy ? .working : nil
            }
        }
        if busy { return .working }
        return newest && session.messageSending && shown.parts.last?.card == nil ? .sending : nil
    }

    /// One round: the captain's bubble, then the first mate's line, 4 points apart. The bubble hugs its words up to three
    /// quarters of the column, and the reply row is 24 points tall, in the secondary colour, pressable across its width.
    /// A card round has no reply row unless its words were also a message; a card answer given by voice stands under the
    /// bubble that asked for it. The older round's identifiers carry `older`.
    private func round(_ shown: PhoneShownRound, newest: Bool) -> some View {
        let id = newest ? "last-turn" : "last-turn-older"
        let live = shown.live, recorded = shown.round, words = shown.words
        let line = mateLine(shown, busy: newest && session.firstmateBusy && shown.sentAsMessage, newest: newest)
        let working = (newest && session.firstmateBusy && shown.sentAsMessage) || (live?.turn.working == true && recorded?.reply == nil)
            || (live?.captions == true && session.call.working)
        let strength = newest || live?.speaking == true ? 1.0 : 0.5
        // What no request took is on no record, so it goes once the ended call's words were read.
        let leaving = shown.isTurn && recorded == nil && session.call.turnsLeaving
        // A round the phone made itself is on no page, so the Conversation lands on the newest; a live turn is on it.
        let landing: String? = if let recorded { PhoneConversation.heldOnPhone(recorded) ? nil : recorded.id } else { shown.id }
        let open = { openConversation(at: landing) }
        return VStack(alignment: .leading, spacing: 4) {
            if let recorded, let card = recorded.card {
                cardRow(recorded, card: card, id: id, working: newest && session.firstmateBusy && !recorded.sentAsMessage, open: open)
                    .opacity(strength)
            } else if words?.text.isEmpty != true || live?.heard == true {
                BubbleColumn {
                    HStack(spacing: 4) {
                        // The captain's words on the plan: a revert icon, never a button reading Take back.
                        if newest, let ask = revertible, ask == recorded?.askId {
                            Button { Task { await session.takeBack(ask: ask) } } label: {
                                Image(systemName: "arrow.uturn.backward").font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(PhoneTheme.secondary).frame(width: 44, height: 32).contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityLabel(PhoneMessages.shellLastTurnRevert())
                                .accessibilityIdentifier("\(id)-revert")
                        }
                        if recorded?.takenBack == true {
                            Text(PhoneMessages.shellLastTurnReverted()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted)
                                .fixedSize().accessibilityIdentifier("\(id)-reverted")
                        }
                        bubble(shown, id: id, open: open)
                    }
                    // The revert icon's 32 points stand taller than a one-line bubble, so the newest row keeps that height
                    // when the icon leaves at the minute's end: a box at the top, under a Pencil, never moves for it.
                    .frame(minHeight: newest ? 32 : nil).opacity(strength)
                }.modifier(Dissolve(gone: leaving))
            }
            if let press = shown.press, let card = press.card {
                cardRow(press, card: card, id: "\(id)-press", working: false) { openConversation(at: press.id) }.opacity(strength)
            }
            if let line {
                HStack(spacing: 8) {
                    MateMark(working: working, still: reduceMotion).frame(width: 16, height: 16)
                    mate(line, shown: shown, id: id, open: open)
                }.frame(maxWidth: .infinity, alignment: .leading).opacity(strength).modifier(Dissolve(gone: leaving))
            } else if recorded?.card == nil {
                Text(verbatim: " ").frame(minHeight: 24).accessibilityHidden(true)
            }
        }
        // A screen reader hears each line of the newest turn once, as it settles.
        .onChange(of: newest && words?.arriving == false && live?.captions == false ? words?.text : nil, initial: true) { _, text in
            announce("\(shown.id) you", text)
        }
        .onChange(of: newest && live?.captions == false ? line.flatMap(Self.settled) : nil, initial: true) { _, text in
            announce("\(shown.id) mate", text)
        }
    }

    private static func settled(_ line: MateLine) -> String? {
        switch line {
        case .reply(let reply): reply.shown
        case .words(let text, let arriving): arriving ? nil : text
        case .working, .sending: nil
        }
    }

    private func announce(_ line: String, _ text: String?) {
        guard let text, let new = readOut.unread(line, text) else { return }
        AccessibilityNotification.Announcement(new).post()
    }

    /// A press opens the Conversation afresh (docs/composer.md, "The conversation"): only the return after a tile's card
    /// keeps the reading.
    private func openConversation(at landing: String?) {
        conversation = PhoneConversationModel()
        conversationOpen = ConversationOpening(landing: landing)
    }

    @ViewBuilder
    private func mate(_ line: MateLine, shown: PhoneShownRound, id: String, open: @escaping () -> Void) -> some View {
        switch line {
        case .reply(let reply):
            replyButton(reply.shown, turn: shown.isTurn, arriving: false, ink: reply.problem == true ? PhoneTheme.danger : PhoneTheme.secondary, id: id, open: open)
                .contextMenu {
                    // A long press on words a model wrote offers Report; a tap still opens the Conversation.
                    if PhoneReportWriter.wrote(reply) {
                        Button { messageContext.report = .reply } label: {
                            Label(PhoneMessages.phoneReportReply(), systemImage: "flag")
                        }.accessibilityIdentifier("\(id)-reply-report")
                    }
                }
        case .words(let text, let arriving):
            replyButton(text, turn: true, arriving: arriving, ink: PhoneTheme.secondary, id: id, open: open)
        case .sending:
            // INF-2553: the message is the last turn at the tap, marked sending until the computer has it.
            Text(PhoneMessages.phoneCommonSendingEllipsis()).foregroundStyle(PhoneTheme.muted)
                .frame(minHeight: 24).accessibilityElement(children: .combine).accessibilityIdentifier("last-turn-sending")
        case .working:
            Text(PhoneMessages.phoneComposerWorking()).foregroundStyle(PhoneTheme.muted)
                .frame(minHeight: 24).accessibilityElement(children: .combine).accessibilityIdentifier("\(id)-reply")
        }
    }

    private func replyButton(_ text: String, turn: Bool, arriving: Bool, ink: Color, id: String, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            Group {
                if turn { PhoneTurnWordsLine(parts: [PhoneTurnPart(text: text, dim: false)], arriving: arriving) }
                else { WholeWordsLine(words: text) }
            }.foregroundStyle(ink)
                .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityHint(PhoneMessages.phoneComposerConversationHint())
            .accessibilityIdentifier("\(id)-reply")
    }

    /// The captain's words in the filled bubble: typed words, or Chose “…” for a press of a card's button (INF-9586's
    /// plan). INF-3462, the captain's pick: the bubble is solid in the colour it always showed, so the crew scene passing
    /// behind it is hidden. A message's bubble stays words with a tap, its reply line the round's button; a card round's
    /// bubble is its button. A live turn's words stand in their own inks, after a mark alone until the first comes.
    @ViewBuilder
    private func bubble(_ shown: PhoneShownRound, id: String, open: @escaping () -> Void) -> some View {
        let shape = PhoneConversationBubble()
        if let words = shown.words {
            HStack(spacing: 6) {
                PhoneSpokenMark(hearing: words.text.isEmpty && shown.live?.turn.hearing == true ? session.call : nil)
                if words.text.isEmpty { Text(verbatim: " ").frame(width: 0).accessibilityHidden(true) }
                else { PhoneTurnWordsLine(parts: words.parts, arriving: words.arriving).foregroundStyle(PhoneTheme.text) }
            }.accessibilityElement(children: .combine)
                .padding(.vertical, 4).padding(.horizontal, 12)
                .background(PhoneTheme.text.opacity(0.1), in: shape).background(PhoneTheme.background, in: shape)
                .contentShape(shape)
                .onTapGesture(perform: open).accessibilityIdentifier("\(id)-you")
                .contextMenu {
                    if let round = shown.round, let ask = revertible, ask == round.askId, id == "last-turn" {
                        takeBackMoves(shown.parts.last ?? round, ask: ask)
                    }
                }
        } else if let round = shown.round {
            bubble(round, id: id, newest: shown.parts.last, open: open)
        }
    }

    /// `newest` is the message a take back and an Edit name: a turn's bubble may hold several.
    @ViewBuilder
    private func bubble(_ round: PhoneConversationRound, id: String, newest: PhoneConversationRound?, open: @escaping () -> Void) -> some View {
        let shape = PhoneConversationBubble()
        // A message taken back, as on the Mac: its words struck in the muted colour, its bubble faint.
        let struck = round.takenBack
        let label = round.kind == .choice ? PhoneMessages.shellConversationChose(label: round.cue) : round.cue
        let line = WholeWordsLine(words: label).strikethrough(struck).foregroundStyle(struck ? PhoneTheme.muted : PhoneTheme.text)
        let words = Group {
            if round.spoken { HStack(spacing: 6) { PhoneSpokenMark(); line }.accessibilityElement(children: .combine) } else { line }
        }
            .padding(.vertical, 4).padding(.horizontal, 12)
            .background(PhoneTheme.text.opacity(struck ? 0.04 : 0.1), in: shape)
            .background(PhoneTheme.background, in: shape)
            .contentShape(shape)
        if round.card == nil, let ask = revertible, ask == round.askId, id == "last-turn" {
            words.onTapGesture(perform: open).accessibilityIdentifier("\(id)-you")
                .contextMenu { takeBackMoves(newest ?? round, ask: ask) }
        } else if round.card == nil {
            words.onTapGesture(perform: open).accessibilityIdentifier("\(id)-you")
        } else {
            Button(action: open) { words }.buttonStyle(.plain)
                .accessibilityHint(PhoneMessages.phoneComposerConversationHint()).accessibilityIdentifier("\(id)-you")
        }
    }

    /// Plan part 3: a long press on the newest message, a live call's bubble included, offers Revert and Edit.
    @ViewBuilder
    private func takeBackMoves(_ message: PhoneConversationRound, ask: String) -> some View {
        Button { Task { await session.takeBack(ask: ask) } } label: {
            Label(PhoneMessages.shellLastTurnRevert(), systemImage: "arrow.uturn.backward")
        }.accessibilityIdentifier("last-turn-menu-revert")
        Button { edit(message, ask: ask) } label: {
            Label(PhoneMessages.phoneComposerEditLast(), systemImage: "pencil")
        }.accessibilityIdentifier("last-turn-menu-edit")
    }

    /// A card round's one row, drawn as the Mac's (INF-8555's plan): the card mark and title beside the bubble at the
    /// trailing edge, each opening the Conversation at the round; the card itself opens from the Conversation's tile
    /// (INF-6623's plan). The row's first 24 points are the first mate's logo column, so the card mark never stands where
    /// the logo does: a round that is not also a message has no reply line, so while it is the newest and the first mate
    /// works the logo spins there with no words (INF-6365's review, the captain's choice), and leaving moves nothing.
    private func cardRow(_ round: PhoneConversationRound, card: PhoneConversationRound.Card, id: String, working: Bool,
                         open: @escaping () -> Void) -> some View {
        ZStack(alignment: .leading) {
            CardRoundRow {
                Button(action: open) {
                    HStack(spacing: 6) {
                        CardMark().stroke(style: StrokeStyle(lineWidth: cardMarkSize / 12, lineCap: .round))
                            .frame(width: cardMarkSize, height: cardMarkSize).accessibilityHidden(true)
                        WholeWordsLine(words: card.title)
                    }.foregroundStyle(PhoneTheme.secondary).frame(minHeight: 28).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityHint(PhoneMessages.phoneComposerConversationHint())
                    .accessibilityIdentifier("\(id)-card")
                bubble(round, id: id, newest: round, open: open)
            }
            if working {
                MateMark(working: true, still: reduceMotion).frame(width: 16, height: 16)
                    .accessibilityElement(children: .ignore).accessibilityLabel(PhoneMessages.phoneComposerWorking())
                    .accessibilityIdentifier("\(id)-card-working")
            }
        }.frame(maxWidth: .infinity)
    }

    /// A card from a Conversation tile, shown on Home: one on the stage comes forward, one put aside comes
    /// back first, and an ended one opens as a past card. The Conversation steps away while it shows.
    private func openCard(_ id: String) {
        messageContext.openCard(id, in: session) {
            guard conversationOpen != nil else { return }
            conversation.opened = .init(id: id, shown: messageContext.card == .current(id) || messageContext.card == .past(id))
            conversationOpen = nil
        }
    }

    /// A new newest round starts a fresh 15 seconds; leaving Home, the background, a turn on its side or work in flight
    /// pauses the count and keeps what is left. The dissolve takes 0.7 seconds, an instant under reduced motion.
    private func read(_ key: String?, readable: Bool) async {
        if key != fadeKey { fadeKey = key; remaining = Self.readingTime; faded = false }
        guard key != nil, readable, !faded else { return }
        let start = ContinuousClock.now
        do { try await Task.sleep(for: remaining) } catch {
            remaining = max(.zero, remaining - (ContinuousClock.now - start)); return
        }
        remaining = .zero
        withAnimation(reduceMotion ? nil : .linear(duration: 0.7)) { faded = true }
    }

    /// Edit on the newest message: its words come back to the box, in front of anything typed, marked as replacing it.
    private func edit(_ round: PhoneConversationRound, ask: String) {
        text = text.isEmpty ? round.shown : round.shown + "\n" + text
        replacing = ask
        messageContext.replyTucked = false
        focused = true
    }

    /// INF-2553: the box clears at the tap and the message is the last turn, marked sending; a refusal puts the words and
    /// pictures back in front of anything typed since, and the session says why.
    private func send() {
        // The Send button's own rule, which also keeps photos back while reading only. Command-Return reaches here
        // through the button's shortcut, which SwiftUI turns off only once it draws the emptied box, so a second press
        // delivered before that draw, such as a key repeat, still arrives here with the box empty.
        guard canSend else { return }
        // Reading only, words alone go, as one plain string: no photos and no hints (`messages-while-reading`).
        let plain = !session.canChange
        guard text.utf16.count <= PhoneLimits.text else { problem = PhoneMessages.phoneComposerTooLong(); return }
        let words = text, pictures = photos
        var payload: [String: Any] = ["text": words, "images": pictures.map(\.wire)]
        for (key, value) in messageContext.fields { payload[key] = value }
        let replaces = self.replaces
        if let replaces { payload["replaces"] = replaces }
        let args: [Any] = plain ? [words] : [payload]
        replacing = nil
        // Beside a card's pager the box keeps the keyboard after a send, so the message stands as the last turn above it
        // (the last turn shows only while the box is focused there) and the field stays for the next line.
        if !messageContext.besideRow { focused = false }
        problem = nil
        session.call.dismissProblem()
        text = ""; photos = []
        // The computer keeps the words trimmed, and its turn for them follows the last turn shown now.
        let intent = PhoneIntent.Kind.send(text: words.trimmingCharacters(in: .whitespacesAndNewlines), before: PhoneTurnMark(session.lastTurn))
        Task {
            do {
                let box = $text, shelf = $photos, sets = session.homeTakesPictureSets
                let restore: @MainActor () -> Void = { @MainActor in
                    box.wrappedValue = box.wrappedValue.isEmpty ? words : words + "\n" + box.wrappedValue
                    shelf.wrappedValue = PhonePictureBudget.kept(pictures + shelf.wrappedValue, sets: sets) { $0.data.count }
                }
                if let replaces { try await session.replace(replaces, with: intent, args: args, restore: restore) }
                else { try await session.change(intent, .converse, args: args, restore: restore) }
                sent += 1
            } catch {}
        }
    }

    private func loadPhotos() async {
        guard !selection.isEmpty else { return }
        loading = true; problem = nil
        defer { loading = false; selection = [] }
        if let words = await addPickedPhotos(selection, to: $photos, sets: session.homeTakesPictureSets,
                                             failed: PhoneMessages.phoneComposerPhotoFailed()) { problem = words }
    }

    private func pastePhotos(_ pictures: [Data]) async {
        problem = nil
        if let words = await addPastedPhotos(pictures, to: $photos, sets: session.homeTakesPictureSets,
                                             failed: PhoneMessages.phoneComposerPhotoFailed()) { problem = words }
    }
}

/// The captain's bubble on the right, hugging its words up to three quarters of the width it is offered.
struct BubbleColumn: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let bubble = subviews.first?.sizeThatFits(widest(proposal.width)) ?? .zero
        return CGSize(width: proposal.width ?? bubble.width, height: bubble.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let bubble = subviews.first else { return }
        let offered = widest(bounds.width)
        bubble.place(at: CGPoint(x: bounds.maxX, y: bounds.minY), anchor: .topTrailing, proposal: offered)
    }

    private func widest(_ width: CGFloat?) -> ProposedViewSize {
        ProposedViewSize(width: width.map { $0 * 0.75 }, height: nil)
    }
}

/// A card round's name and bubble at the row's trailing edge, 8 points apart, clear of the first mate's 24-point logo
/// column (INF-8555's plan, the captain's staged `card_mark`: the card mark beside the answer, which keeps up to 55% of
/// the row). The bubble keeps its words up to that share and the name takes the room left; each cuts on a whole word.
struct CardRoundRow: Layout {
    static let logoColumn: CGFloat = 24
    static let gap: CGFloat = 8
    static let answerShare: CGFloat = 0.55

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let (name, bubble) = sizes(proposal.width, subviews)
        return CGSize(width: proposal.width ?? Self.logoColumn + name.width + Self.gap + bubble.width,
                      height: max(name.height, bubble.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count == 2 else { return }
        let (name, bubble) = sizes(bounds.width, subviews)
        subviews[1].place(at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing,
                          proposal: ProposedViewSize(width: bubble.width, height: nil))
        subviews[0].place(at: CGPoint(x: bounds.maxX - bubble.width - Self.gap, y: bounds.midY), anchor: .trailing,
                          proposal: ProposedViewSize(width: name.width, height: nil))
    }

    /// The bubble first, up to its share, then the name in what is left after the logo column and the gap.
    private func sizes(_ width: CGFloat?, _ subviews: Subviews) -> (name: CGSize, bubble: CGSize) {
        guard subviews.count == 2 else { return (.zero, .zero) }
        let bubble = subviews[1].sizeThatFits(ProposedViewSize(width: width.map { $0 * Self.answerShare }, height: nil))
        let room = width.map { max(0, $0 - Self.logoColumn - Self.gap - bubble.width) }
        let name = subviews[0].sizeThatFits(ProposedViewSize(width: room, height: nil))
        return (CGSize(width: min(name.width, room ?? name.width), height: name.height), bubble)
    }
}

/// The Mac's card mark (`CardName` in src/renderer/src/app/LastTurn.tsx) on its 12-unit grid: a card with two lines.
struct CardMark: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 12
        let at = { (x: CGFloat, y: CGFloat) in CGPoint(x: rect.minX + x * unit, y: rect.minY + y * unit) }
        var path = Path(roundedRect: CGRect(origin: at(1.5, 2), size: CGSize(width: 9 * unit, height: 8 * unit)),
                        cornerRadius: 1.5 * unit)
        path.move(to: at(3.75, 5)); path.addLine(to: at(8.25, 5))
        path.move(to: at(3.75, 7.25)); path.addLine(to: at(6.5, 7.25))
        return path
    }
}

/// One line of words cut after its last whole word that fits, as the Mac cuts its last turn (`WholeWords`). The text
/// keeps every word for a reader and its own ellipsis; the line only offers it the width of the words it shows. Before
/// iOS 26 the text's own font is out of reach, so the line keeps the text's own cut.
struct WholeWordsLine: View {
    let words: String
    /// The words in their own inks; plain when nil.
    var text: Text? = nil
    @Environment(\.font) private var font
    @Environment(\.fontResolutionContext) private var fontContext

    var body: some View {
        if #available(iOS 26, *) {
            WholeWordsFit(words: words, font: (font ?? .body).resolve(in: fontContext)) { text ?? Text(words) }
        } else {
            text ?? Text(words)
        }
    }
}

/// Offers its one text the width `WholeWords` gives for the room it is offered, so the text's own tail cut falls right
/// after a whole word, and takes the text's size.
@available(iOS 26, *)
private struct WholeWordsFit: Layout {
    let words: String
    let font: Font.Resolved

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(offer(proposal)) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // The room offered, not the narrower size the text took, so the cut stays where it was measured.
        subviews.first?.place(at: bounds.origin, proposal: offer(proposal))
    }

    private func offer(_ proposal: ProposedViewSize) -> ProposedViewSize {
        guard let room = proposal.width, room.isFinite, let width = WholeWords.width(for: words, font: font.ctFont, room: room) else { return proposal }
        return ProposedViewSize(width: width, height: proposal.height)
    }
}

/// An ended call's words go over the strip's dissolve, an instant under reduced motion.
private struct Dissolve: ViewModifier {
    let gone: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    func body(content: Content) -> some View {
        content.opacity(gone ? 0 : 1).accessibilityHidden(gone).animation(still ? nil : .linear(duration: 0.7), value: gone)
    }
}

/// The Conversation's opening from the strip: at the round pressed, or where it was left.
private struct ConversationOpening: Identifiable {
    let id = UUID()
    let landing: String?
}

/// The first mate's mark beside each reply line: the app's hexagon in accent, as the Mac draws it (lastTurn.css,
/// LastTurn.tsx). While the first mate works it turns ember over 0.16 s and spins one steady turn every 2 s (INF-2483's
/// plan, the captain's Approve and build: "turn the mark to orange and spin it"); when work ends it eases on to its next
/// resting sixth of a turn over 0.36 s as it fades back to accent. Under reduced motion it turns ember and stands still.
struct MateMark: View {
    let working: Bool
    let still: Bool
    /// One whole turn, in seconds: INF-2483's chosen steady turn.
    static let turn = 2.0

    var body: some View { MateMarkPicture(working: working, still: still).accessibilityHidden(true) }
}

private struct MateMarkPicture: UIViewRepresentable {
    let working: Bool
    let still: Bool

    func makeUIView(context: Context) -> MateMarkView { MateMarkView() }
    func updateUIView(_ view: MateMarkView, context: Context) { view.show(working: working, turning: working && !still) }
}

/// Drawn as one picture that iOS's render server turns: a mark SwiftUI turned drew again in the app on every frame of the
/// screen, a fifth of a processor core for as long as the first mate worked.
final class MateMarkView: UIView {
    static let turnKey = "turn"
    let mark = CALayer()
    private var working: Bool?
    private var turning = false
    private var drawnSide: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.addSublayer(mark)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, PhoneColorThemeTrait.self, UITraitDisplayScale.self]) { (view: MateMarkView, _: UITraitCollection) in
            view.draw(over: nil)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true)
        mark.bounds = CGRect(origin: .zero, size: bounds.size)
        mark.position = CGPoint(x: bounds.midX, y: bounds.midY)
        CATransaction.commit()
        if drawnSide != min(bounds.width, bounds.height) { draw(over: nil) }
    }

    func show(working: Bool, turning: Bool) {
        let was = self.working
        self.working = working
        if was != working { draw(over: was == nil ? nil : working ? 0.16 : 0.36) }
        guard turning != self.turning else { return }
        self.turning = turning
        if turning { startTurn() } else { endTurn(easing: !working) }
    }

    private func startTurn() {
        mark.removeAnimation(forKey: "rest")
        setRest(0)
        let turn = CABasicAnimation(keyPath: "transform.rotation.z")
        turn.fromValue = 0; turn.toValue = 2 * Double.pi
        turn.duration = MateMark.turn; turn.repeatCount = .infinity
        turn.preferredFrameRateRange = CAFrameRateRange(minimum: 24, maximum: 30, preferred: 30)
        // Core Animation removes an animation as its app or tab leaves the screen, and nothing would start this one again.
        turn.isRemovedOnCompletion = false
        mark.add(turn, forKey: Self.turnKey)
    }

    private func endTurn(easing: Bool) {
        let shown = (mark.presentation()?.value(forKeyPath: "transform.rotation.z") as? Double) ?? 0
        mark.removeAnimation(forKey: Self.turnKey)
        guard easing else { setRest(0); return }
        let at = shown < 0 ? shown + 2 * .pi : shown
        let sixth = Double.pi / 3
        let rest = (at / sixth).rounded(.up) * sixth
        setRest(rest)
        let ease = CABasicAnimation(keyPath: "transform.rotation.z")
        ease.fromValue = at; ease.toValue = rest; ease.duration = 0.36
        ease.timingFunction = CAMediaTimingFunction(name: .easeOut)
        mark.add(ease, forKey: "rest")
    }

    private func setRest(_ angle: Double) {
        CATransaction.begin(); CATransaction.setDisableActions(true)
        mark.setValue(angle, forKeyPath: "transform.rotation.z")
        CATransaction.commit()
    }

    /// Draws the mark in its color now, fading from the picture shown over `seconds`.
    private func draw(over seconds: Double?) {
        let side = min(bounds.width, bounds.height)
        guard side > 0 else { return }
        drawnSide = side
        let color = UIColor(working == true ? PhoneTheme.hot : PhoneTheme.accent).resolvedColor(with: traitCollection)
        let format = UIGraphicsImageRendererFormat(for: traitCollection)
        format.opaque = false
        let picture = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
            let unit = side / 16
            let at = { [bounds] (x: CGFloat, y: CGFloat) in CGPoint(x: bounds.midX + (x - 8) * unit, y: bounds.midY + (y - 8) * unit) }
            let hexagon = { (points: [(CGFloat, CGFloat)], alpha: CGFloat) in
                let path = UIBezierPath()
                path.move(to: at(points[0].0, points[0].1))
                for point in points.dropFirst() { path.addLine(to: at(point.0, point.1)) }
                path.close(); path.lineWidth = 1.2 * unit
                color.withAlphaComponent(alpha).setStroke(); path.stroke()
            }
            hexagon([(8, 1.2), (13.9, 4.6), (13.9, 11.4), (8, 14.8), (2.1, 11.4), (2.1, 4.6)], 1)
            hexagon([(12, 8), (10, 11.46), (6, 11.46), (4, 8), (6, 4.54), (10, 4.54)], 0.45)
            color.setFill()
            UIBezierPath(arcCenter: at(8, 8), radius: 1.3 * unit, startAngle: 0, endAngle: 2 * .pi, clockwise: true).fill()
        }
        let before = mark.presentation()?.contents ?? mark.contents
        CATransaction.begin(); CATransaction.setDisableActions(true)
        mark.contents = picture.cgImage; mark.contentsScale = picture.scale
        CATransaction.commit()
        guard let seconds, let before else { return }
        let fade = CABasicAnimation(keyPath: "contents")
        fade.fromValue = before; fade.toValue = picture.cgImage; fade.duration = seconds
        mark.add(fade, forKey: "color")
    }
}

/// A photo the captain adds to a message or a card's reply: scaled to at most 2,048 pixels and sent as a JPEG.
struct PhonePhoto: Identifiable {
    /// Every photo goes by this name: the picker and the pasteboard hand over bytes, not the file's own name.
    static let name = "Photo.jpg" // i18n-exempt: a file name
    let id = UUID()
    let data: Data
    let image: UIImage
    var wire: [String: String] { ["mimeType": "image/jpeg", "data": data.base64EncodedString(), "name": Self.name] }

    init(bytes: Data) throws {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2048,
              ] as CFDictionary) else { throw PhoneError.refused(PhoneMessages.phoneComposerPhotoFailed()) }
        try self.init(image: UIImage(cgImage: thumbnail))
    }

    init(image: UIImage) throws {
        guard let data = image.jpegData(compressionQuality: 0.85), data.count <= 5 * 1024 * 1024,
              ((data.count + 2) / 3) * 4 <= PhoneLimits.imageBase64 else {
            throw PhoneError.refused(PhoneMessages.phoneComposerPhotoTooLarge())
        }
        // A whole set holds many photos at once, so a chip keeps a small copy rather than the full decoded picture.
        let side = 132.0, scale = side / max(1, min(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * min(1, scale), height: image.size.height * min(1, scale))
        self.data = data
        self.image = UIGraphicsImageRenderer(size: size).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }
}

/// Hears each card that comes up. A view of its own, so the message box is not drawn again for every one.
private struct HearsShownCard: View {
    let context: PhoneMessageContext
    let heard: (PhoneMessageContext.Card?) -> Void

    var body: some View {
        Color.clear.allowsHitTesting(false).accessibilityHidden(true).onChange(of: context.card) { _, card in heard(card) }
    }
}
