import SwiftUI
import XCTest
@testable import Infinitary

/// The TestFlight app "gets the phone hot really quickly": the mark beside the reply line was drawn by the app on every
/// frame of the screen while the first mate worked. iOS's render server turns it instead (docs/ios.md, "Home").
@MainActor final class PhoneMateMarkTests: XCTestCase {
    private struct Line: View {
        let working: Bool
        let still: Bool
        var body: some View { MateMark(working: working, still: still).frame(width: 16, height: 16) }
    }

    private func mark(in view: UIView) -> MateMarkView? {
        (view as? MateMarkView) ?? view.subviews.lazy.compactMap(mark(in:)).first
    }

    /// The mark's angle on the screen, in degrees from 0 to 360.
    private func angle(_ mark: MateMarkView) throws -> Double {
        let turned = try XCTUnwrap(mark.mark.presentation()?.value(forKeyPath: "transform.rotation.z") as? Double) * 180 / .pi
        return (turned + 360).truncatingRemainder(dividingBy: 360)
    }

    private func settle(_ seconds: Double) async throws { try await Task.sleep(for: .seconds(seconds)) }

    func testTheMarkTurnsWithoutTheAppDrawingItAndRestsOnASixthOfATurn() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = UIHostingController(rootView: Line(working: false, still: false))
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        host.view.layoutIfNeeded()
        let mark = try XCTUnwrap(mark(in: host.view))
        XCTAssertNil(mark.mark.animation(forKey: MateMarkView.turnKey), "At rest nothing turns")

        host.rootView = Line(working: true, still: false)
        try await settle(0.3)
        let turn = try XCTUnwrap(mark.mark.animation(forKey: MateMarkView.turnKey), "The render server turns it")
        XCTAssertEqual(turn.preferredFrameRateRange.maximum, 30, "At 30 frames a second, not the screen's own rate")
        let began = CACurrentMediaTime(), from = try angle(mark)
        try await settle(0.5)
        let expected = (CACurrentMediaTime() - began) * 180
        let went = (try angle(mark) - from + 360).truncatingRemainder(dividingBy: 360)
        XCTAssertEqual(went, expected.truncatingRemainder(dividingBy: 360), accuracy: 25, "One turn every 2 seconds")

        host.rootView = Line(working: false, still: false)
        try await settle(0.6)
        XCTAssertNil(mark.mark.animation(forKey: MateMarkView.turnKey), "It stops as the work ends")
        let rest = try angle(mark).truncatingRemainder(dividingBy: 60)
        XCTAssertEqual(min(rest, 60 - rest), 0, accuracy: 0.5, "It rests on a sixth of a turn")

        host.rootView = Line(working: true, still: true)
        try await settle(0.3)
        XCTAssertNil(mark.mark.animation(forKey: MateMarkView.turnKey), "Reduced motion keeps it still")
    }
}
