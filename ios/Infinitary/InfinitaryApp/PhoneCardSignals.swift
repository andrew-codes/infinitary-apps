import SwiftUI

extension PhoneCardPane {
    @ViewBuilder var journeySignals: some View {
        if host.cardReady { drawMarker("frame-drawn") }
        #if targetEnvironment(simulator)
        if PhoneCardMotion.enabled {
            SettledMarker(motion: journeyMotion)
            if let factsHost, factsHost.failure == nil, factsHost.cardReady { drawMarker("facts-drawn") }
        }
        #endif
    }
}

@MainActor private func drawMarker(_ id: String) -> some View {
    Color.clear.frame(width: 1, height: 1)
        .accessibilityElement().accessibilityIdentifier(id)
        .allowsHitTesting(false)
}

#if targetEnvironment(simulator)
// Only the marker reads this value. Observing the phase in the pane would redraw the whole card on every scroll.
@MainActor @Observable final class PhoneCardMotion {
    static let enabled = ProcessInfo.processInfo.environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1"
    var scrolling = false
}

private struct SettledMarker: View {
    let motion: PhoneCardMotion
    @State private var keyboardMoving = false

    var body: some View {
        drawMarker("card-settled")
            .accessibilityHidden(motion.scrolling || keyboardMoving)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { _ in keyboardMoving = true }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidChangeFrameNotification)) { _ in keyboardMoving = false }
    }
}
#endif
