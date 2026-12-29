import InfinitaryKit
import SwiftUI

// A call with the first mate as the phone draws it (docs/live-voice.md, "From a phone"; the Mac's CallControls.tsx): the
// Call button at the message box's end, the row the box grows by, the chip over every other place, and the line that
// says why a call ended. The accent means the call, ember only that the first mate works, and red only End.

extension PhoneCall {
    /// Calls the first mate with the phone's own sound.
    func dial(card: String?) {
        if audio == nil {
            #if targetEnvironment(simulator)
            audio = PhoneCallStandInSound.asked ?? PhoneCallSound()
            #else
            audio = PhoneCallSound()
            #endif
        }
        Task { await start(card: card) }
    }
}

/// Calls the first mate, where Send stands once there is something to send.
struct PhoneCallButton: View {
    let press: () -> Void
    var body: some View {
        Button(action: press) {
            Image(systemName: "phone").font(.system(size: 17, weight: .medium)).foregroundStyle(PhoneTheme.secondary)
                .frame(width: 44, height: 48).padding(.trailing, 2).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(PhoneMessages.phoneCallStart()).accessibilityIdentifier("call-start")
    }
}

private struct PhoneCallEnd: View {
    let call: PhoneCall
    var body: some View {
        Button { call.hangUp() } label: {
            Image(systemName: "phone.down").font(.system(size: 16, weight: .medium)).foregroundStyle(PhoneTheme.danger)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(PhoneMessages.phoneCallEnd()).accessibilityIdentifier("call-end")
    }
}

/// Filled while muted, and read as on, so its name stays Mute.
private struct PhoneCallMute: View {
    let call: PhoneCall
    var body: some View {
        Button { call.toggleMute() } label: {
            Image(systemName: call.muted ? "mic.slash" : "mic").font(.system(size: 16, weight: .medium))
                .foregroundStyle(call.muted ? PhoneTheme.text : PhoneTheme.secondary)
                .frame(width: 32, height: 32)
                .background { if call.muted { Circle().fill(PhoneTheme.raised).overlay(Circle().strokeBorder(PhoneTheme.lineStrong)) } }
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(PhoneMessages.phoneCallMute())
        .accessibilityAddTraits(call.muted ? [.isToggle, .isSelected] : .isToggle)
        .accessibilityIdentifier("call-mute")
    }
}

/// Option-Command-C calls the first mate and ends the call, as `call.toggle` does on the Mac. Option-Command-U mutes it
/// and is the phones' own key: the Mac mutes with its dictation key, and `call.mute` has none there. A SwiftUI shortcut on the message box's own buttons reaches the keyboard only while the
/// box holds focus, and repeats while held, which would hang up the call it just started; so these are UIKit key
/// commands on the window's root view controller that never repeat (iOS 26 and later), as the pager's are
/// (`PhonePagerKeys`). Both chords stay registered while the workspace shows, and a press that has nothing to do does
/// nothing: UIKit tells the event router of an app's chords at moments of its own, so one added as a call starts can
/// stay unknown to the keyboard for the whole call.
struct PhoneCallKeys: UIViewRepresentable {
    let call: PhoneCall
    /// Calls the first mate; nil while the message box offers no call or is out of sight.
    let start: (() -> Void)?

    func makeUIView(context: Context) -> Anchor { Anchor() }
    func updateUIView(_ anchor: Anchor, context: Context) {
        anchor.call = call; anchor.start = start
        anchor.offer(on: call.on)
    }

    final class Anchor: UIView {
        fileprivate static weak var shown: Anchor?
        var call: PhoneCall?
        var start: (() -> Void)?
        private weak var owner: UIViewController?
        private var commands: [UIKeyCommand] = []

        private static func command(_ title: String, _ input: String) -> UIKeyCommand {
            let command = UIKeyCommand(title: title, action: #selector(UIApplication.infinitaryCall(_:)), input: input,
                                       modifierFlags: [.command, .alternate])
            if #available(iOS 26, *) { command.repeatBehavior = .nonRepeatable }
            return command
        }

        /// The keyboard's own list of shortcuts names what Option-Command-C does now.
        func offer(on: Bool) {
            let now = [Self.command(on ? PhoneMessages.phoneCallEnd() : PhoneMessages.phoneCallStart(), "c"),
                       Self.command(PhoneMessages.phoneCallMute(), "u")]
            guard now.map(\.title) != commands.map(\.title) else { return }
            if let owner { commands.forEach(owner.removeKeyCommand); now.forEach(owner.addKeyCommand) }
            commands = now
        }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let owner { commands.forEach(owner.removeKeyCommand) }
            owner = window?.rootViewController
            if let owner { commands.forEach(owner.addKeyCommand) }
            if window != nil { Self.shown = self } else if Self.shown === self { Self.shown = nil }
        }
        fileprivate func press(_ command: UIKeyCommand) {
            guard let call else { return }
            if command.input == "u" { call.toggleMute() }
            else if call.on { call.hangUp() }
            // A sheet over the message box keeps a call from starting behind it.
            else if owner?.presentedViewController == nil { start?() }
        }
    }
}

extension UIApplication {
    /// The commands sit on the root view controller, so their action travels up the responder chain from wherever focus
    /// is; the application ends every such chain.
    @objc fileprivate func infinitaryCall(_ command: UIKeyCommand) { PhoneCallKeys.Anchor.shown?.press(command) }
}

/// What a call needs of the whole workspace: its keys, the card in front, and a screen that stays on.
struct PhoneCallInWorkspace: ViewModifier {
    let call: PhoneCall
    /// Names the card the captain looks at now. It is read here, since a workspace reading it drew all of Home again at
    /// each card that came up (docs/ios.md, "What may run on the main thread").
    let context: PhoneMessageContext
    /// The message box offers a call and is in sight.
    let offered: Bool

    private var start: (() -> Void)? {
        guard offered else { return nil }
        return { call.dial(card: context.cardInFront) }
    }

    func body(content: Content) -> some View {
        content
            .background { PhoneCallKeys(call: call, start: start).frame(width: 0, height: 0) }
            .onChange(of: context.cardInFront) { _, card in call.show(card: card) }
            // A phone left on the table during a call stays awake, as it does on a phone call with the loudspeaker on.
            .onChange(of: call.on) { _, on in UIApplication.shared.isIdleTimerDisabled = on }
            .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }
}

/// How long the call has been on: 0:07, 12:40, 1:02:09.
private struct PhoneCallTimer: View {
    let call: PhoneCall
    var body: some View {
        if let since = call.liveAt {
            TimelineView(.periodic(from: since, by: 1)) { clock in
                Text(PhoneCall.length(clock.date.timeIntervalSince(since)))
                    .font(PhoneFont.data).monospacedDigit().foregroundStyle(PhoneTheme.secondary).lineLimit(1).fixedSize()
            }.accessibilityIdentifier("call-time")
        }
    }
}

/// The levels as drawn: up fast, down slowly, kept across frames.
@MainActor final class PhoneCallLevels {
    private var captain = 0.0, mate = 0.0
    func step(_ call: PhoneCall) -> (captain: Double, mate: Double) {
        captain = Self.ease(captain, call.captainLevel); mate = Self.ease(mate, call.mateLevel)
        return (captain, mate)
    }
    private static func ease(_ from: Double, _ to: Double) -> Double { from + (to - from) * (to > from ? 0.35 : 0.1) }
}

/// Who speaks now: the first mate's smooth line, the captain's bars, or the flat ember line of work under way. Under
/// reduced motion nothing moves: level bars, and the work line's dot rests at its middle.
private struct PhoneCallWave: View {
    let call: PhoneCall
    @State private var levels = PhoneCallLevels()
    @Environment(\.accessibilityReduceMotion) private var still
    /// Quieter than this, a voice counts as silent.
    private static let heard = 0.05

    var body: some View {
        let working = call.working
        TimelineView(.animation(paused: still)) { clock in
            let now = still ? 0 : clock.date.timeIntervalSinceReferenceDate * 1000
            let level = levels.step(call)
            let speaking = call.speaking && !still
            Canvas { context, size in
                if speaking { Self.voice(context, size, now, level.mate) }
                else if working && (still || level.captain < Self.heard) { Self.work(context, size, now, still) }
                else { Self.bars(context, size, now, still ? 0 : level.captain) }
            }
        }
        .frame(height: 24)
        .accessibilityElement().accessibilityLabel(PhoneMessages.phoneCallLevel())
        .accessibilityValue(working ? PhoneMessages.phoneComposerWorking() : "")
        .accessibilityIdentifier("call-level")
    }

    private static func bars(_ context: GraphicsContext, _ size: CGSize, _ now: Double, _ level: Double) {
        let count = Int(size.width / 5), middle = Double(count) / 2
        for index in 0..<max(0, count) {
            let taper = exp(-pow((Double(index) - middle) / (Double(count) / 2.6), 2))
            let swing = sin(now / 180 + Double(index) * 0.9) * 0.5 + 0.5
            let height = max(2, swing * (0.1 + 0.9 * level) * size.height * taper)
            let bar = CGRect(x: Double(index) * 5, y: (size.height - height) / 2, width: 2.5, height: height)
            context.fill(Path(bar), with: .color(PhoneTheme.accent.opacity(0.4 + 0.6 * taper)))
        }
    }

    private static func voice(_ context: GraphicsContext, _ size: CGSize, _ now: Double, _ level: Double) {
        var line = Path()
        for x in stride(from: 0.0, through: size.width, by: 2) {
            let y = size.height / 2 + sin(x / 9 + now / 130) * sin(x / 23 - now / 310) * sin(.pi * x / size.width) * (3 + 7 * level)
            if x == 0 { line.move(to: CGPoint(x: x, y: y)) } else { line.addLine(to: CGPoint(x: x, y: y)) }
        }
        context.stroke(line, with: .color(PhoneTheme.accent), lineWidth: 1.5)
    }

    private static func work(_ context: GraphicsContext, _ size: CGSize, _ now: Double, _ still: Bool) {
        let middle = size.height / 2
        var line = Path()
        line.move(to: CGPoint(x: 0, y: middle)); line.addLine(to: CGPoint(x: size.width, y: middle))
        context.stroke(line, with: .color(PhoneTheme.hot.opacity(0.45)), lineWidth: 1.5)
        let x = size.width * (still ? 0.5 : (now / 2600).truncatingRemainder(dividingBy: 1))
        context.fill(Path(ellipseIn: CGRect(x: x - 2.5, y: middle - 2.5, width: 5, height: 5)), with: .color(PhoneTheme.hot))
    }
}

/// The row the message box grows by during a call: End, who speaks, the time and Mute.
struct PhoneCallRow: View {
    let call: PhoneCall
    var body: some View {
        HStack(spacing: 4) {
            PhoneCallEnd(call: call)
            Group {
                if call.stage == .connecting { words(PhoneMessages.phoneCallConnecting()) }
                else if call.muted { words(PhoneMessages.phoneCallMuted()) }
                else { PhoneCallWave(call: call) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            PhoneCallTimer(call: call).padding(.leading, 4)
            PhoneCallMute(call: call)
        }
        .padding(.horizontal, 3).frame(height: 44)
        .accessibilityElement(children: .contain).accessibilityLabel(PhoneMessages.phoneCallControls())
        .accessibilityIdentifier("call-row")
    }

    private func words(_ words: String) -> some View {
        Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted).lineLimit(1).minimumScaleFactor(0.75)
            .accessibilityIdentifier("call-words")
    }
}

/// The call wherever the message box is out of sight: another tab, a maximized card, or a card being typed in.
struct PhoneCallChip: View {
    let call: PhoneCall
    @State private var levels = PhoneCallLevels()
    @Environment(\.accessibilityReduceMotion) private var still
    private static let weights = [0.55, 1, 0.8, 0.45]

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(call.stage == .connecting ? .clear : call.working ? PhoneTheme.hot : PhoneTheme.accent)
                .overlay { if call.stage == .connecting { Circle().strokeBorder(PhoneTheme.idle, lineWidth: 1.5) } }
                .frame(width: 8, height: 8).accessibilityHidden(true)
            PhoneCallTimer(call: call)
            if let word { Text(word).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).lineLimit(1) } else { bars }
            PhoneCallMute(call: call)
            PhoneCallEnd(call: call).padding(.leading, -PhoneTheme.space2)
        }
        .padding(.leading, PhoneTheme.space4)
        .background(PhoneTheme.surface, in: Capsule()).overlay(Capsule().strokeBorder(PhoneTheme.accent.opacity(0.5)))
        .accessibilityElement(children: .contain).accessibilityLabel(PhoneMessages.phoneCallControls())
        .accessibilityIdentifier("call-chip")
    }

    private var word: String? {
        call.stage == .connecting ? PhoneMessages.phoneCallConnecting()
            : call.working ? PhoneMessages.phoneComposerWorking() : call.muted ? PhoneMessages.phoneCallMuted() : nil
    }

    private var bars: some View {
        TimelineView(.animation(paused: still)) { _ in
            let level = levels.step(call)
            HStack(spacing: 2) {
                ForEach(Self.weights, id: \.self) { weight in
                    Capsule().fill(PhoneTheme.accent)
                        .frame(width: 2, height: still ? 3 : 3 + 10 * min(1, max(level.captain, level.mate) * weight * 1.6))
                }
            }.frame(height: 14)
        }.accessibilityHidden(true)
    }
}

/// The line under the message box after a call that ended without the captain, or could not start, with the one thing to
/// do about it. It stays until they dismiss it, call again or send a message.
struct PhoneCallNotice: View {
    let problem: PhoneCall.Problem
    let computer: String
    let again: () -> Void
    let dismiss: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        HStack(spacing: PhoneTheme.space2) {
            Text(words).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("call-problem")
            if let button {
                Button(button, action: press).buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize()
                    .accessibilityIdentifier("call-problem-action")
            }
            Button(action: dismiss) {
                Image(systemName: "xmark").font(PhoneFont.callout).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).foregroundStyle(PhoneTheme.muted)
                .accessibilityLabel(PhoneMessages.phoneNoticeDismiss()).accessibilityIdentifier("call-problem-dismiss")
        }
    }

    private var words: String {
        switch problem {
        case .dropped: PhoneMessages.phoneCallDropped()
        case .notStarted: PhoneMessages.phoneCallNotStarted()
        case .unavailable: PhoneMessages.phoneCallUnavailable(computer: computer)
        case .noModel: PhoneMessages.phoneCallNoModel(computer: computer)
        case .busy: PhoneMessages.phoneCallBusy()
        case .microphone: PhoneMessages.phoneCallMicrophoneOff()
        case .left: PhoneMessages.phoneCallLeft()
        }
    }

    private var button: String? {
        switch problem {
        case .dropped, .left: PhoneMessages.phoneCallAgain()
        case .microphone: PhoneMessages.phoneCallOpenSettings()
        case .notStarted, .busy, .unavailable, .noModel: PhoneMessages.phoneCommonTryAgain()
        }
    }

    private func press() {
        if problem == .microphone { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } } else { again() }
    }
}
