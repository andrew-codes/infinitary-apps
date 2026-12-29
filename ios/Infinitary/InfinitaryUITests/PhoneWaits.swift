import XCTest

// The load clock, `PhoneWaitDeadline`, lives in PhoneLoadClock/, shared with the app-hosted tests.

/// Test-control requests go only to the disposable home, never the app's transport.
/// Race one request (never a retry) against the same load deadline as native observations.
/// URLSession cancellation joins the request before the caller resumes.
enum phoneTestSession {
    private static let session = URLSession(configuration: .ephemeral)

    static func data(for original: URLRequest) async throws -> (Data, URLResponse) {
        var request = original
        let budget = request.timeoutInterval
        if !gradesBudgets { request.timeoutInterval = phoneRequestBudget(budget) }
        let prepared = request
        return try await withThrowingTaskGroup(of: (Data, URLResponse).self) { group in
            group.addTask { try await session.data(for: prepared) }
            group.addTask {
                var deadline = PhoneWaitDeadline(budget)
                while !deadline.expired() {
                    try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
                }
                throw URLError(.timedOut)
            }
            defer { group.cancelAll() }
            return try await group.next()!
        }
    }
}

// Unlike a tap, a test-home read is safe to repeat. Return its last value for the journey's failure message.
// The pause between reads is slept a load-clock tick at a time, each tick a look at the deadline: the clock counts at
// most two ticks of any gap between looks, so one look per read counted 50 ms of each pause, and a 20 s wait read once
// a second ran to its 400 s cap, past the call journey's 5 minute allowance (phone run 52177375311).
@MainActor func readPhoneUntil<Value>(_ timeout: TimeInterval, interval: TimeInterval = 0.25,
                                      read: @MainActor () async throws -> Value,
                                      until: (Value) -> Bool) async throws -> Value {
    var deadline = PhoneWaitDeadline(timeout)
    var value = try await read()
    // `until` is asked once per reading: the call journey's steadiness check keeps the reading before as it answers.
    var held = until(value)
    while !held, !deadline.expired() {
        let wake = ContinuousClock.now.advanced(by: .seconds(interval))
        while ContinuousClock.now < wake, !deadline.expired() {
            try await Task.sleep(for: min(.seconds(PhoneWaitDeadline.tick), ContinuousClock.now.duration(to: wake)))
        }
        value = try await read()
        held = until(value)
    }
    if !held {
        print("Phone read failed: condition never held; budget \(timeout)s, cap \(gradesBudgets ? timeout : phoneRequestBudget(timeout))s")
    }
    return value
}

// A negative assertion must observe the entire interval, including a last reading past the real hold's end.
@MainActor func staysTrue(_ seconds: TimeInterval, _ why: String, holds: @MainActor () async throws -> Bool) async throws {
    let end = ContinuousClock.now.advanced(by: .seconds(seconds))
    while true {
        let last = ContinuousClock.now >= end
        guard try await holds() else { XCTFail(why); return }
        if last { return }
        try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
    }
}

@MainActor extension XCUIElement {
    func waitForPresence(timeout: TimeInterval) -> Bool {
        waitForPhonePredicate(NSPredicate { _, _ in self.exists }, object: self, timeout: timeout) == .completed
    }

    func waitForAbsence(timeout: TimeInterval) -> Bool {
        waitForPhonePredicate(NSPredicate { _, _ in !self.exists }, object: self, timeout: timeout) == .completed
    }
}

/// INF-975: evaluate the predicate directly, not through short XCTest expectation windows,
/// which can time out before XCTest ever evaluates it. The run loop services native reads.
@MainActor func waitForPhonePredicate(_ predicate: NSPredicate, object: Any?, timeout: TimeInterval) -> XCTWaiter.Result {
    var deadline = PhoneWaitDeadline(timeout)
    if predicate.evaluate(with: object) { return .completed }
    repeat {
        if deadline.expired() {
            print("Phone wait failed: predicate remained unsatisfied; budget \(timeout)s, cap \(gradesBudgets ? timeout : phoneRequestBudget(timeout))s")
            return .timedOut
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: PhoneWaitDeadline.tick))
        if deadline.expired() { continue }
        if predicate.evaluate(with: object) { return .completed }
    } while true
}

/// INF-1541 piece 1: a reading is steady once it reads the same twice in a row; a target not found is never steady.
struct PhoneSteadyReading<Reading: Equatable> {
    private var last: Reading?

    mutating func read(_ reading: Reading?) -> Bool {
        defer { last = reading }
        return reading != nil && reading == last
    }
}

/// What a target shows: its frame, and the screen's own pixels inside that frame while it is on the screen.
struct PhoneTargetReading: Equatable {
    let frame: CGRect
    let drawn: Data?
}

/// A target that holds still: its frame, and the one picture, or the two pictures in turn, the screen draws inside it.
struct PhoneStillTarget: Equatable {
    let frame: CGRect
    let drawn: [Data?]
}

/// INF-4886: XCTest's screen picture can alternate between two pictures while the screen itself holds still. In
/// phone run 44286497912 the iPad's Pause all question stopped moving, and the screen recording drew no change after
/// it, yet each screen picture drew the glass popover's tinted rim one colour level apart from the picture before: the
/// same two pictures in turn, exactly, for thirteen readings, so its confirmation never read the same twice in a row
/// (in an earlier run, 367 readings over 200 seconds). So a target also holds still once its frame reads the same
/// while the screen's pixels inside it repeat the same two pictures twice in a row. An arrival still never holds
/// still, since it draws a new picture on each reading, and a target not found is never steady.
struct PhoneSteadyTarget {
    private var earlier: [PhoneTargetReading?] = []

    mutating func read(_ reading: PhoneTargetReading?) -> PhoneStillTarget? {
        defer { earlier = Array((earlier + [reading]).suffix(3)) }
        guard let reading else { return nil }
        if earlier.last == reading { return PhoneStillTarget(frame: reading.frame, drawn: [reading.drawn]) }
        guard earlier.count == 3, let first = earlier[0], let second = earlier[1], let third = earlier[2],
              [first.frame, second.frame, third.frame].allSatisfy({ $0 == reading.frame }),
              first.drawn == third.drawn, second.drawn == reading.drawn else { return nil }
        return PhoneStillTarget(frame: reading.frame, drawn: [third.drawn, reading.drawn])
    }
}

/// INF-1541 piece 1: XCTest no longer waits for the app's animations before a tap (PhoneAnimationWait.swift), so a tap
/// checks its own target. Its frame alone is not enough: UIKit gives a sheet or an alert its final frame as it starts to
/// slide or fade in, and drops a touch until it has arrived. In piece 1's first run the link field's frame read the same
/// from the first read, while the screen inside it changed for half a second, and the tap that fell in that half second
/// never focused the field. So the target holds still once its frame and the screen's pixels inside it read the same
/// twice in a row, or its frame holds still while the screen's picture alternates (`PhoneSteadyTarget`, INF-4886).
/// Returns the reading it settled on, or its last reading when it failed.
@discardableResult @MainActor func waitForSteadyTarget(_ element: XCUIElement, timeout: TimeInterval = 10) -> PhoneTargetReading? {
    waitForTarget(element, timeout: timeout) { _ in true }
}

/// Points a second for a drag whose travel a check measures. Holding still before the lift does not always stop a glide:
/// in phone run 51725918896 the app stalled for 0.27 s mid-drag, and a 125 point drag at 300 points a second glided
/// 148 points on after a 0.6 s hold. A glide runs about half its speed in points, so at this one it stays within 15.
let phoneNoGlideSpeed: CGFloat = 30

/// INF-1477 / INF-1541 piece 1: XCTest no longer waits out a view's entrance either, and a control that has just appeared
/// can read no tap point yet: on a busy iPad the sidebar's first group read none right after it appeared. So a check that
/// a control can be pressed waits on the load clock until XCTest finds its tap point (`isHittable`).
@MainActor func waitForPhonePress(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
    waitForPhonePredicate(NSPredicate { _, _ in element.isHittable }, object: element, timeout: timeout) == .completed
}

/// INF-1541 piece 1: XCTest no longer waits out a display change either, so a reading after one waits until the screen
/// inside `element` draws differently than `before`, read before the change, and holds still. Returns what it drew.
/// `before` is one picture, so the redraw holds still on one picture read twice in a row, never on two in turn: of
/// a screen picture that alternates (INF-4886), the one that differs from `before` can be the capture's own other one.
@MainActor func waitForRedraw(_ element: XCUIElement, from before: Data?, timeout: TimeInterval = 10,
                                 window: XCUIElement? = nil) -> Data? {
    waitForTarget(element, timeout: timeout, window: window) { still in
        still.drawn.count == 1 && still.drawn[0] != nil && still.drawn[0] != before
    }?.drawn
}

/// INF-1541 piece 1: XCTest no longer waits out the device turning either. Until the app turns, a target holds still
/// where it was; once it turns, the target's frame reads its new place while the screen inside it still moves. So a
/// reading after a turn waits until `moved`, a target the turn carries elsewhere, has left the frame it read before the
/// turn, and its frame and the screen inside it hold still in the new place.
@MainActor func turnPhone(to orientation: UIDeviceOrientation, in app: XCUIApplication, moving moved: XCUIElement) {
    let before = (try? moved.snapshot())?.frame
    XCUIDevice.shared.orientation = orientation
    app.activate()
    _ = waitForTarget(moved, timeout: 10) { $0.frame != before }
}

/// INF-4241: the layouts the app shows, each by the app's own rule, which follows the window's room and never the kind
/// of device (`PhoneLayout.wide`, `phoneOnItsSide`), so an open iPhone Duo takes the sidebar's steps as an iPad does.
enum PhoneShownLayout: Equatable {
    /// One reading column under the tab strip: any device upright.
    case column
    /// Compact in height, the tab strip in the bar and the card given the height: an iPhone on its side.
    case onItsSide
    /// Regular both ways and wider than tall, the sidebar beside the stage: an iPad on its side, an open Duo like a book.
    case wide

    static func of(horizontal: XCUIElement.SizeClass, vertical: XCUIElement.SizeClass, widerThanTall: Bool) -> Self {
        if vertical == .compact { return .onItsSide }
        return horizontal == .regular && vertical == .regular && widerThanTall ? .wide : .column
    }
}

/// INF-4241: the layout the app shows now, read from its window's size classes and shape as the app reads them. A step
/// that differs by layout branches on this, never on `userInterfaceIdiom`, which stays for what only the iPad itself
/// has: its words, its keyboard's suggestion row and its number-pad popover.
@MainActor func phoneShownLayout(_ app: XCUIApplication) -> PhoneShownLayout {
    let window = app.windows.firstMatch
    let horizontal = window.horizontalSizeClass, vertical = window.verticalSizeClass
    XCTAssertNotEqual(horizontal, .unspecified, "The app's window reports no width class\n\(app.debugDescription)")
    XCTAssertNotEqual(vertical, .unspecified, "The app's window reports no height class\n\(app.debugDescription)")
    return .of(horizontal: horizontal, vertical: vertical, widerThanTall: window.frame.width > window.frame.height)
}

/// INF-4241: the layout a quarter turn will show, read before the turn: turning swaps the window's sides, so its height
/// takes the width's class and its width the height's. A step that turns reads this first and, once turned, checks the
/// app shows it (`phoneShownLayout`), so a device whose classes do not swap fails here instead of skipping its steps.
@MainActor func phoneTurnedLayout(_ app: XCUIApplication) -> PhoneShownLayout {
    let window = app.windows.firstMatch
    let horizontal = window.horizontalSizeClass, vertical = window.verticalSizeClass
    XCTAssertNotEqual(horizontal, .unspecified, "The app's window reports no width class\n\(app.debugDescription)")
    XCTAssertNotEqual(vertical, .unspecified, "The app's window reports no height class\n\(app.debugDescription)")
    return .of(horizontal: vertical, vertical: horizontal, widerThanTall: window.frame.height > window.frame.width)
}

/// One sampler owns native target frames and their on-screen pixels, including the photo recovery observation.
@MainActor func readPhoneTarget(_ element: XCUIElement, window: XCUIElement? = nil) -> PhoneTargetReading? {
    // The screen's bounds are read again because a turn moves them.
    let screen = window?.frame ?? phoneAppInFront().frame
    return (try? element.snapshot()).flatMap { snapshot in
        // A target off the screen draws nothing there yet; XCTest scrolls it into view as it taps.
        guard snapshot.frame.intersects(screen) else { return PhoneTargetReading(frame: snapshot.frame, drawn: nil) }
        // INF-2101: element.screenshot() checks existence and resolves this same target again. Read the actual
        // display instead and crop at the frame we just read; keep both fresh frame queries and the pixel check.
        guard let drawn = phoneTargetPixels({ window?.screenshot().image ?? XCUIScreen.main.screenshot().image }, frame: snapshot.frame, screen: screen,
                                            scale: UIScreen.main.scale, native: { element.screenshot().pngRepresentation }) else { return nil }
        return PhoneTargetReading(frame: snapshot.frame, drawn: drawn)
    }
}

/// INF-6067: the app whose frame bounds the screen: the app under test while it is in front, SpringBoard while it is
/// away. Away, the app draws nothing on the screen and a target there is SpringBoard's, such as a notification. Reading
/// the app away also read its card body's web process as WebKit suspended it, and XCTest waited about 40 seconds on
/// each read until the notification had left. Its state is the process's, read without its tree.
@MainActor private func phoneAppInFront() -> XCUIApplication {
    let tested = XCUIApplication()
    return tested.state == .runningForeground ? tested : XCUIApplication(bundleIdentifier: "com.apple.springboard")
}

/// Reads a load-clock tick apart until the target holds still (`PhoneSteadyTarget`) and `settled` accepts it.
@MainActor private func waitForTarget(_ element: XCUIElement, timeout: TimeInterval, window: XCUIElement? = nil,
                                      until settled: @escaping (PhoneStillTarget) -> Bool) -> PhoneTargetReading? {
    var steady = PhoneSteadyTarget()
    var last: PhoneTargetReading?
    let held = NSPredicate { _, _ in
        last = readPhoneTarget(element, window: window)
        return steady.read(last).map(settled) == true
    }
    XCTAssertEqual(waitForPhonePredicate(held, object: element, timeout: timeout), .completed,
                   "\(element) did not settle: its last frame read \(last.map { "\($0.frame)" } ?? "nothing")")
    return last
}

/// INF-2101 / INF-2251: XCTest truncates to test parity, retaining the original float when that integer is even.
/// UIKit then allocates from Float, rounded to nearest with ties away. Do not round before testing parity.
func phoneCaptureExtent(_ pixels: CGFloat) -> CGFloat {
    let integer = pixels.rounded(.towardZero)
    let supplied = integer.truncatingRemainder(dividingBy: 2) == 1 ? integer - 1 : pixels
    return CGFloat(Float(supplied).rounded(.toNearestOrAwayFromZero))
}

/// Only pixel-aligned, fully visible frames can be reconstructed by an integer crop of the existing capture.
/// Genuine subpixel origins keep their phase in UIKit's native rendering, so they must use native capture instead.
func phoneTargetCrop(frame: CGRect, screen: CGRect, scale: CGFloat, orientation: UIImage.Orientation,
                     backing: CGSize) -> CGRect? {
    guard scale.isFinite, scale > 0, !screen.isEmpty, !screen.isInfinite, !frame.isEmpty, !frame.isInfinite,
          screen.contains(frame) else { return nil }
    let x = frame.minX - screen.minX, y = frame.minY - screen.minY, w = frame.width, h = frame.height
    // The display's own orientation, in points: each turn moves a point (x, y) to (a·x + c·y + tx, b·x + d·y + ty).
    let native: CGAffineTransform
    switch orientation {
    case .up: native = .identity
    case .down: native = CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: screen.width, ty: screen.height)
    case .left: native = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: screen.height, ty: 0)
    case .right: native = CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: screen.width)
    default: return nil
    }
    let raw = CGRect(x: x, y: y, width: w, height: h).applying(native)
    let pixelX = raw.minX * scale, pixelY = raw.minY * scale
    // Permit only floating-point representation error around the pixel grid, not a visual tolerance.
    // Sum one ULP for the input coordinates and each intermediate add/subtract, then the scaling operations.
    let pointError = [frame.minX, frame.minY, w, h, screen.minX, screen.minY, screen.width, screen.height,
                      x, y, x + w, y + h, raw.minX, raw.minY].reduce(CGFloat.zero) { $0 + $1.ulp }
    let pixelError = pointError * scale + pixelX.ulp + pixelY.ulp
    guard abs(pixelX - pixelX.rounded()) <= pixelError, abs(pixelY - pixelY.rounded()) <= pixelError else { return nil }
    // INF-8009: XCTest's extent is that of the target turned into the display's orientation and then scaled, each step
    // as CoreGraphics applies a transform to a rectangle, moving its corners and measuring between them. Any other
    // order or measure can part from it by a floating-point step across the parity. The welcome page's paste-link,
    // 78.67 tall, at y 630.67 upright: its height times 3 is 235.9999999999999 (allocated 234), its corners scale 236
    // apart, and XCTest drew 236. At y 216.67 on its left side: its corners scale 236 apart in the screen's orientation
    // but 235.99999999999994 apart turned first, and XCTest drew 234.
    let pixels = raw.applying(CGAffineTransform(scaleX: scale, y: scale))
    let crop = CGRect(x: pixelX.rounded(), y: pixelY.rounded(),
                      width: phoneCaptureExtent(pixels.width), height: phoneCaptureExtent(pixels.height))
    guard !crop.isEmpty, !crop.isInfinite, CGRect(origin: .zero, size: backing).contains(crop) else { return nil }
    return crop
}

/// INF-2101: crop the raw backing before rotating. Its actual size can differ from logical screen points × scale.
/// Unsupported geometry retains XCTest's native pixels; an unreadable supported crop is never a steady blank target.
@MainActor func phoneTargetPixels(_ capture: () -> UIImage, frame: CGRect, screen: CGRect, scale: CGFloat,
                                 native: () -> Data? = { nil }) -> Data? {
    guard frame.intersects(screen) else { return nil }
    // INF-2291: decide from the frame before spending a display capture on a native-fallback target.
    // The capture supplies its orientation later. Conservatively require support in every unmirrored orientation;
    // the same crop owner checks containment and pixel alignment, without duplicating its geometry rules here.
    let upright = CGSize(width: screen.width * scale, height: screen.height * scale)
    let turned = CGSize(width: upright.height, height: upright.width)
    for (orientation, backing) in [(UIImage.Orientation.up, upright), (.down, upright), (.left, turned), (.right, turned)] {
        guard phoneTargetCrop(frame: frame, screen: screen, scale: scale, orientation: orientation,
                              backing: backing) != nil else { return native() }
    }
    let image = capture()
    guard let pixels = image.cgImage else { return nil }
    guard let crop = phoneTargetCrop(frame: frame, screen: screen, scale: image.scale, orientation: image.imageOrientation,
                                    backing: CGSize(width: pixels.width, height: pixels.height)) else { return native() }
    guard let target = pixels.cropping(to: crop) else { return nil }
    let captured = UIImage(cgImage: target, scale: image.scale, orientation: image.imageOrientation)
    if captured.imageOrientation == .up { return captured.pngData() }
    let format = UIGraphicsImageRendererFormat()
    format.scale = captured.scale
    return UIGraphicsImageRenderer(size: captured.size, format: format).image { _ in
        captured.draw(in: CGRect(origin: .zero, size: captured.size))
    }.pngData()
}

/// INF-1083 / INF-1122: presence is not keyboard focus. Send one tap, then observe
/// UIKit's actual first-responder state before asking XCTest to synthesize typing.
/// `overWebContent` marks a field drawn over a card's web body, such as the note editor's comment: XCTest's hit test
/// there answers with the web content beneath, so `isHittable` stays false while a tap at the field's centre reaches it
/// (a phone run on the iPhone read the comment unhittable both with the keyboard up and down, and a tap at its centre
/// focused it). Such a field waits to show enabled and whole on screen, takes its tap at its centre, and the focus check
/// below proves the tap reached it.
@MainActor func focusForPhoneTyping(_ input: XCUIElement, in app: XCUIApplication, overWebContent: Bool = false) {
    XCTAssertTrue(input.waitForPresence(timeout: 10), app.debugDescription)
    if !overWebContent && !input.isHittable { chromeBackOnPhone(in: app) }
    let window = app.windows.firstMatch
    let reachable = { overWebContent ? window.frame.contains(input.frame) : input.isHittable }
    XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in input.isEnabled && reachable() },
        object: input, timeout: 10), .completed, app.debugDescription)
    if overWebContent { tapOnPhone(input.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))) } else { tapOnPhone(input) }
    // INF-1377: the first letter keyboard can show iOS's typing guide. Dismiss that
    // known interruption before observing focus; send no tap beyond tapOnPhone's proven second one, and no priming text.
    // INF-1525: the guide rises with the keyboard, after the tap returns, so look for it only once
    // the keyboard or the guide is up; reading it at once missed it and typing found no focus.
    // INF-17139: the guide takes the keys' place only as the keyboard finishes rising. In phone run 51471799742 the keys
    // read first and the guide came up to 0.45 s later, so one look then missed it, and the panel card's keyboard check
    // found no keys to measure from. Without the guide, the keys must hold still before the last look for it.
    let guide = app.staticTexts["Speed up your typing by sliding your finger across the letters to compose a word."]
    var keys = PhoneSteadyTarget()
    XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in guide.exists || keys.read(readPhoneTarget(app.keyboards.firstMatch)) != nil },
        object: input, timeout: 10), .completed, app.debugDescription)
    if guide.exists {
        tapOnPhone(app.buttons["Continue"])
        XCTAssertTrue(guide.waitForAbsence(timeout: 10), app.debugDescription)
    }
    XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "hasKeyboardFocus == true"),
        object: input, timeout: 10), .completed, app.debugDescription)
}

/// The native count includes every named answer, not only required questions.
/// Match equal, nonzero observed counts rather than inventing a fixture-specific total.
/// INF-1524: a card counts in the Mac's words, "picked", with "· N changed" once a pick moved; a preview counts the same (INF-8777).
let phoneAnsweredFormPattern = #"([1-9][0-9]*) of \1 picked( · [1-9][0-9]* changed)?"#

@MainActor func phoneFormCount(in app: XCUIApplication, matching pattern: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: "card-answers")
        .matching(NSPredicate(format: "label MATCHES %@", pattern)).firstMatch
}

@MainActor func answeredPhoneForm(in app: XCUIApplication) -> XCUIElement {
    phoneFormCount(in: app, matching: phoneAnsweredFormPattern)
}

@MainActor func waitForAnsweredPhoneForm(in app: XCUIApplication) {
    XCTAssertTrue(answeredPhoneForm(in: app).waitForPresence(timeout: 10), app.debugDescription)
}
