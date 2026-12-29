import InfinitaryKit
import SwiftUI
import UIKit

/// The chrome's signals (`PhoneChrome`): what holds it shown while a card or a panel is read, and what brings it back.
///
/// One modifier with a name of its own: a chain of them in `PhoneWorkspace.body` grew that body's frame, which stands
/// under everything the workspace first draws, past a phone's main stack and closed the app as Home drew (docs/ios.md,
/// "The main thread's stack").
struct PhoneChromeSignals: ViewModifier {
    let session: ReadOnlySession
    let context: PhoneMessageContext
    let shown: PhoneTab
    let besideRow: Bool
    let barStepsAside: Bool
    let panelsReadable: Bool
    let viewport: CGSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
    /// Whether the bar stood aside at the last size reading, so a size change the bar's own step made shows nothing.
    @State private var sizedBarAside = false

    func body(content: Content) -> some View {
        content
            .onChange(of: besideRow, initial: true) { _, beside in
                context.besideRow = beside
                context.chrome { $0.show() }
            }
            .onChange(of: voiceOver || switchControl, initial: true) { _, on in both { $0.pin(.assistive, on) } }
            .onChange(of: session.reach != "in-reach", initial: true) { _, out in both { $0.reach(lineShows: out) } }
            .onChange(of: panelsReadable, initial: true) { _, readable in
                context.panelsReadable = readable
                context.panelsChrome { $0.show() }
            }
            // A live call's row in the box and its chip under the bar say the call is on, so a call holds them (docs/live-voice.md).
            .onChange(of: session.call.on, initial: true) { _, on in both { $0.pin(.call, on) } }
            // Keyboard focus moving to a control, a hidden one included, brings the chrome back before its ring draws.
            .onReceive(NotificationCenter.default.publisher(for: UIFocusSystem.didUpdateNotification)) { _ in both { $0.show() } }
            .onChange(of: reduceMotion, initial: true) { _, reduce in context.reduceMotion = reduce }
            .onChange(of: context.composerFocused || context.replyFocused || context.keyboardUp) { _, focused in
                if focused { context.chrome { $0.show() } }
            }
            // The bar stepping aside or back grows or shrinks the workspace by its own room: that is reading, not a new
            // size, and showing the chrome for it would bring the bar straight back.
            .onChange(of: viewport) { old, new in
                let barMoved = barStepsAside != sizedBarAside
                sizedBarAside = barStepsAside
                guard old.width != new.width || !barMoved else { return }
                both { $0.show() }
            }
            .onChange(of: shown) { _, _ in both { $0.show() } }
    }

    /// A change to the rule for Home's card and the one for Panels alike.
    private func both(_ change: (inout PhoneChrome) -> Void) {
        context.chrome(change)
        context.panelsChrome(change)
    }
}
