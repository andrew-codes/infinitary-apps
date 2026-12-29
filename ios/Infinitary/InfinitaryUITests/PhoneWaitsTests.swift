import XCTest

/// INF-1083's approved phone half: real files exercise the same owner as every UI observation.
/// No app, provider account or external resource. These tests ride with the existing rest part.
@MainActor final class PhoneWaitsTests: XCTestCase {
    func testDelayedFileSurvivesAStallOnlyWhenNotGrading() throws {
        let flag = try XCTUnwrap(ProcessInfo.processInfo.environment["INFINITARY_PERF_BUDGETS"])
        XCTAssertTrue(["0", "1"].contains(flag), "The launcher must pass its budget reading")
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        // INF-1396: the writer is its own thread, never a task. While every shared task thread is
        // busy, a detached task's write waits past the whole wall cap and the reader never sees it.
        let written = DispatchSemaphore(value: 0)
        let writer = Thread {
            Thread.sleep(forTimeInterval: 0.2)
            try? Data("work completed".utf8).write(to: file)
            written.signal()
        }
        writer.qualityOfService = .userInteractive
        writer.start()
        var first = true
        let observed = waitForPhonePredicate(NSPredicate { _, _ in
            if first {
                first = false
                // A real stalled reader, not extra headroom: the writer continues during the stall,
                // and the stall ends only once the write has finished, never by racing two sleeps.
                Thread.sleep(forTimeInterval: 0.3)
                written.wait()
                return false
            }
            return FileManager.default.fileExists(atPath: file.path)
        }, object: file as NSURL, timeout: 0.1)
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "work completed")
        XCTAssertEqual(observed, flag == "1" ? .timedOut : .completed)
        print("Delayed native completion file: grades=\(flag), result=\(observed)")
    }

    func testMissingWorkReachesItsFailureDeadline() {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let started = ProcessInfo.processInfo.systemUptime
        let budget: TimeInterval = 0.1
        let result = waitForPhonePredicate(NSPredicate { _, _ in
            FileManager.default.fileExists(atPath: file.path)
        }, object: file as NSURL, timeout: budget)
        let elapsed = ProcessInfo.processInfo.systemUptime - started
        XCTAssertEqual(result, .timedOut, "Missing work must fail without external cancellation")
        // One polling turn of scheduling tolerance; whole-test timeouts remain enabled too.
        XCTAssertLessThanOrEqual(elapsed, phoneRequestBudget(budget) + 0.3)
        print("Missing native completion file: result=\(result), wall=\(elapsed)s, cap=\(phoneRequestBudget(budget))s")
    }

    func testASlowReadWaitEndsNearItsBudget() async throws {
        // Read once a second, a wait that counted 50 ms of each pause ended at its 20 times cap, 10 s here. Under load
        // the clock counts the processors' share, so the wait may stretch toward the cap but ends before its last pause.
        let budget: TimeInterval = 0.5
        let started = ProcessInfo.processInfo.systemUptime
        var reads = 0
        let last = try await readPhoneUntil(budget, interval: 1, read: { reads += 1; return reads }, until: { _ in false })
        let elapsed = ProcessInfo.processInfo.systemUptime - started
        XCTAssertEqual(last, reads, "The wait returns its last reading for the journey's failure message")
        XCTAssertLessThan(elapsed, phoneRequestBudget(budget) - 1, "A wait read once a second must end near its budget, not at its cap")
        print("Slow read wait: budget=\(budget)s, wall=\(elapsed)s, reads=\(reads)")
    }

    func testFrozenClockStillExpiresAtTheWallCap() {
        let budget: TimeInterval = 0.1
        var clock = PhoneWaitDeadline(budget, graded: false)
        Thread.sleep(forTimeInterval: phoneRequestBudget(budget))
        // The stall counts at most two ticks, but the independent wall cap has expired.
        XCTAssertTrue(clock.expired())
        XCTAssertEqual(phoneRequestBudget(60), 600, "Long waits keep the approved ten-minute cap")
    }

    func testFormReadinessUsesEveryObservedNamedAnswer() {
        // INF-1122: actual Cards accessibility readings, including note and staged chart.
        let complete = NSPredicate(format: "SELF MATCHES %@", phoneAnsweredFormPattern)
        XCTAssertTrue(complete.evaluate(with: "3 of 3 picked"))
        XCTAssertTrue(complete.evaluate(with: "3 of 3 picked · 1 changed"))
        XCTAssertFalse(complete.evaluate(with: "3 of 3 answered"), "No card counts in \"answered\" since INF-8777")
        XCTAssertFalse(complete.evaluate(with: "2 of 3 picked"))
        XCTAssertFalse(complete.evaluate(with: "2 of 3 answered"))
        XCTAssertFalse(complete.evaluate(with: "0 of 0 picked"))
    }

    func testSteadyReadingNeedsTwoEqualReadsOfAFoundTarget() {
        // INF-1541 piece 1 (the captain's choice "checks each target itself"): a tap waits until its target reads the
        // same twice. The frame is INF-1399's recorded crewmate target, then that target a point and a half on.
        let target = CGRect(x: 372.6666666666667, y: 392, width: 44, height: 44)
        var steady = PhoneSteadyReading<CGRect>()
        XCTAssertFalse(steady.read(nil))
        XCTAssertFalse(steady.read(nil), "A target never found never holds still")
        XCTAssertFalse(steady.read(target), "One read is not two")
        XCTAssertFalse(steady.read(target.offsetBy(dx: -1.5, dy: 0)), "A moving target is not steady")
        XCTAssertTrue(steady.read(target.offsetBy(dx: -1.5, dy: 0)))
        XCTAssertFalse(steady.read(nil), "A target that left is not steady")
    }

    func testSteadyTargetHoldsStillOnOnePictureOrTheSameTwoInTurn() {
        // INF-4886: phone run 44286497912's readings of the iPad's Pause all confirmation, its frame and the pixels
        // inside it, each picture by the digest of its pixels: its arrival, then the two pictures it drew in turn.
        let frame = CGRect(x: 289, y: 709.5, width: 256, height: 48)
        let arrival = Data("6b2f4d9d7a5f986fc62ce2f36da16dea8caf4d92b6d4c0f42f6e25e7cb4bb5d3".utf8)
        let first = Data("40ba791cadce44b3c06097aaf5787be115f34094b5cc3a43fefca16b712db111".utf8)
        let second = Data("9e3e4a9dcd5c1d44a056be52a55942635a8f021cc3b62af3903df86de66f8d4c".utf8)
        func reading(_ drawn: Data, at place: CGRect = frame) -> PhoneTargetReading {
            PhoneTargetReading(frame: place, drawn: drawn)
        }
        var steady = PhoneSteadyTarget()
        XCTAssertNil(steady.read(reading(arrival)))
        XCTAssertNil(steady.read(reading(first)), "An arrival draws a new picture")
        XCTAssertNil(steady.read(reading(second)))
        XCTAssertNil(steady.read(reading(first)), "Two pictures in turn once are not yet twice")
        XCTAssertEqual(steady.read(reading(second)), PhoneStillTarget(frame: frame, drawn: [first, second]))
        XCTAssertEqual(steady.read(reading(second)), PhoneStillTarget(frame: frame, drawn: [second]))

        var moving = PhoneSteadyTarget()
        let moved = frame.offsetBy(dx: 0, dy: -1.5)
        for place in [frame, moved, frame, moved, frame] {
            XCTAssertNil(moving.read(reading(place == frame ? first : second, at: place)),
                         "A frame that moves between two places never holds still, whatever it draws")
        }

        var cycling = PhoneSteadyTarget()
        for drawn in [first, second, arrival, first, second, arrival] {
            XCTAssertNil(cycling.read(reading(drawn)), "Three pictures in turn never hold still")
        }

        var left = PhoneSteadyTarget()
        for drawn in [first, second, nil, first, second] {
            XCTAssertNil(left.read(drawn.map { reading($0) }), "A target that left starts its pictures again")
        }
        XCTAssertNil(left.read(reading(first)))
        XCTAssertEqual(left.read(reading(second)), PhoneStillTarget(frame: frame, drawn: [first, second]))
    }

    func testImmediatePredicateIsReadDirectly() {
        // INF-975: a sub-second observation must actually evaluate the predicate.
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in true }, object: self, timeout: 0.001), .completed)
    }

    func testShareDismissTapStaysInsideTheCardsShareSheetOnTheIPad() {
        // Phone run 50639366578's iPad, upright: the window and the system's popover as XCTest read them, and Share's
        // sheet as its screenshot measured. The test tapped (41.5, 355), outside Share's sheet, and closed both sheets.
        let window = CGRect(x: 0, y: 0, width: 834, height: 1210)
        let sheet = CGRect(x: 127, y: 275, width: 580, height: 660)
        let popover = CGRect(x: 171.5, y: 710, width: 375, height: 359)
        XCTAssertEqual(phoneShareDismissPoint(window: window, sheet: sheet, popover: popover), CGPoint(x: 139, y: 889.5))
    }
}

/// INF-2101 / INF-2291: pixel proof launches the disposable app; keep it outside the clock-only --waits selection.
/// The ordinary rest part still runs every test here, including the exact native references.
@MainActor final class PhoneTargetPixelsTests: XCTestCase {
    func testCaptureExtentMatchesTheRecordedNativeAllocator() {
        // INF-2101 / INF-2251: these inputs and outputs were executed through iOS 27's native buffer callback
        // and allocator. Retaining an even integer-part fraction is not the same as always rounding down to even.
        let readings: [(CGFloat, CGFloat)] = [(235.9999999999999, 234), (236.00000000000023, 236),
                                              (234.25, 234), (234.75, 235), (235, 234), (236, 236), (237, 236)]
        for (pixels, allocated) in readings {
            XCTAssertEqual(phoneCaptureExtent(pixels), allocated, "Native allocation for \(pixels)")
        }
    }

    func testRecordedFramesCropInNativeCoordinatesBeforeRotating() {
        // INF-2101 / INF-2251: actual failing-run frames and byte-exact reference locations, not rounded printouts.
        let backing = CGSize(width: 1178, height: 2556)
        let portrait = CGRect(x: 24, y: 539.3333333333333, width: 345, height: 78.66666666666674)
        XCTAssertEqual(phoneTargetCrop(frame: portrait, screen: CGRect(x: 0, y: 0, width: 393, height: 852),
                                       scale: 3, orientation: .up, backing: backing),
                       CGRect(x: 72, y: 1618, width: 1034, height: 236))
        // INF-8009: main's phone run 46589391624 read this frame once the first screen offered its sample, and XCTest's
        // own picture of it was 1034 × 236 pixels. Its height alone scales to 235.9999999999999; its edges to 236 apart.
        let lower = CGRect(x: 24, y: 630.6666666666666, width: 345, height: 78.66666666666663)
        XCTAssertEqual(phoneTargetCrop(frame: lower, screen: CGRect(x: 0, y: 0, width: 393, height: 852),
                                       scale: 3, orientation: .up, backing: backing),
                       CGRect(x: 72, y: 1892, width: 1034, height: 236))
        let landscape = CGRect(x: 216, y: 166.66666666666663, width: 420, height: 78.66666666666663)
        XCTAssertEqual(phoneTargetCrop(frame: landscape, screen: CGRect(x: 0, y: 0, width: 852, height: 393),
                                       scale: 3, orientation: .left, backing: backing),
                       CGRect(x: 443, y: 648, width: 234, height: 1260))
        // INF-8009: phone run 46618802988 read this frame on its left side, and XCTest's own picture of it was 1260 × 234
        // pixels. Its corners scale 236 apart in the screen's orientation, 235.99999999999994 apart turned first.
        let lowered = CGRect(x: 216, y: 216.66666666666669, width: 420, height: 78.66666666666663)
        XCTAssertEqual(phoneTargetCrop(frame: lowered, screen: CGRect(x: 0, y: 0, width: 852, height: 393),
                                       scale: 3, orientation: .left, backing: backing),
                       CGRect(x: 293, y: 648, width: 234, height: 1260))
        // INF-2251's live transform retained this fractional origin; an integer crop cannot stand in for it.
        let subpixel = CGRect(x: 147.75, y: 216.125, width: 78.66666666666663, height: 420)
        let screen = CGRect(x: 0, y: 0, width: 393, height: 852)
        XCTAssertNil(phoneTargetCrop(frame: subpixel, screen: screen, scale: 3, orientation: .up, backing: backing))
        // INF-2291: the same recorded unsupported origin must go straight to native capture, not capture twice.
        var displays = 0, natives = 0
        XCTAssertNil(phoneTargetPixels({ displays += 1; return XCUIScreen.main.screenshot().image },
                                      frame: subpixel, screen: screen, scale: 3,
                                      native: { natives += 1; return nil }))
        XCTAssertEqual(displays, 0)
        XCTAssertEqual(natives, 1)
    }

    /// INF-2101: removing repeated screenshot queries must retain the target's actual pixels in both orientations.
    /// Real native controls, not drawn stand-ins: XCTest's own element picture is the independent reference.
    func testTargetPixelsMatchXCTestWithoutResolvingTheTargetAgain() async throws {
        continueAfterFailure = false
        PhoneFailures.watch()
        try skipPhoneAnimationWait()
        let app = XCUIApplication()
        app.launchEnvironment["INFINITARY_ISOLATED_PHONE_TEST"] = "1"
        XCUIDevice.shared.orientation = .portrait
        try await launchPhoneApp(app)
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        let paste = app.buttons["paste-link"]
        // INF-2101: rest's preceding journey may have joined this disposable app. Launching preserves that join, so this
        // test establishes its own welcome fixture, without changing test order or data owners.
        // INF-2756: it never presses anything over the joined screen, since that screen shows whatever the journey left
        // on the shared home. In run 42091135465 the journey stopped before its scene cleanup and its crew kept orbiting;
        // on the iPad Settings at Your computer and its Leave alert are glass over that scene, so the Leave confirmation drew
        // differently on every read for 88 seconds and never held still to be tapped. The home removes this phone
        // instead, which ends the join whatever the screen shows, and Join again is pressed on the scene-free Removed
        // screen.
        let computer = app.buttons["phone-settings"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in paste.exists || computer.exists },
                                            object: app, timeout: 10), .completed, app.debugDescription)
        if computer.exists {
            let control = try XCTUnwrap(ProcessInfo.processInfo.environment["PHONE_TEST_HOME"])
            // The scene fixture pairs a second computer whose task the home will not remove while it is out of reach,
            // so the fixture's own cleanup goes first; a journey that finished has already run it, and it is idempotent.
            for command in ["scene-cleanup", "remove"] {
                var request = URLRequest(url: try XCTUnwrap(URL(string: control + "/" + command)), timeoutInterval: 60)
                request.httpMethod = "POST"
                let (data, response) = try await phoneTestSession.data(for: request)
                XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(data: data, encoding: .utf8) ?? "")
            }
            // PhoneJourney.testAwayLeaveAndRemoved's own budget for the Removed screen after the home removes the phone.
            let again = app.buttons["join-again"]
            XCTAssertTrue(again.waitForPresence(timeout: 20), app.debugDescription)
            tapOnPhone(again)
        }
        XCTAssertTrue(paste.waitForPresence(timeout: 10), app.debugDescription)

        func pixels(_ image: UIImage) throws -> Data {
            let cgImage = try XCTUnwrap(image.cgImage)
            var bytes = Data(count: cgImage.width * cgImage.height * 4)
            try bytes.withUnsafeMutableBytes { buffer in
                let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: cgImage.width, height: cgImage.height,
                    bitsPerComponent: 8, bytesPerRow: cgImage.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
                context.draw(cgImage, in: CGRect(x: 0, y: 0, width: cgImage.width, height: cgImage.height))
            }
            return bytes
        }

        func upright(_ image: UIImage) -> UIImage {
            guard image.imageOrientation != .up else { return image }
            let format = UIGraphicsImageRendererFormat()
            format.scale = image.scale
            return UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
                image.draw(in: CGRect(origin: .zero, size: image.size))
            }
        }

        func check(_ target: XCUIElement, _ name: String) throws {
            waitForSteadyTarget(target)
            let screen = app.frame, frame = try target.snapshot().frame
            let display = XCUIScreen.main.screenshot()
            let keptDisplay = XCTAttachment(screenshot: display)
            keptDisplay.name = "target-pixels-\(name)-display"; keptDisplay.lifetime = .keepAlways; add(keptDisplay)
            print("Target pixel frame \(name): frame=\(frame), screen=\(screen)")
            XCTAssertTrue(screen.contains(frame), "The reference target must be entirely visible before comparing its pixels")
            let cropped = try XCTUnwrap(phoneTargetPixels({ display.image }, frame: frame, screen: screen, scale: display.image.scale))
            let actual = try XCTUnwrap(UIImage(data: cropped))
            let native = target.screenshot().image
            let reference = upright(native)
            print("Target pixel inputs \(name): frame=\(frame), screen=\(screen), display=\(display.image.size) scale=\(display.image.scale) orientation=\(display.image.imageOrientation.rawValue), native=\(native.size) scale=\(native.scale) orientation=\(native.imageOrientation.rawValue), crop=\(actual.size)")
            for (label, image) in [("crop", actual), ("reference", reference)] {
                let kept = XCTAttachment(image: image)
                kept.name = "target-pixels-\(name)-\(label)"; kept.lifetime = .keepAlways; add(kept)
            }
            XCTAssertEqual(actual.cgImage?.width, reference.cgImage?.width, name)
            XCTAssertEqual(actual.cgImage?.height, reference.cgImage?.height, name)
            XCTAssertEqual(try pixels(actual), try pixels(reference), "\(name): the screen crop is the same picture as XCTest's target crop")
            XCTAssertNil(phoneTargetPixels({ XCTFail("An off-screen target must not capture the display"); return display.image },
                                           frame: frame.offsetBy(dx: screen.maxX, dy: screen.maxY), screen: screen, scale: display.image.scale),
                         "An off-screen target supplies no pixels")
            print("Target pixel reference \(name): matched")
        }

        // On iPhone the welcome page's buttons are below the landscape viewport. Reveal the real target first;
        // an off-screen frame correctly supplies no crop and cannot be a visible-pixel reference.
        // INF-8009: the page also scrolls under the navigation bar, whose glass alternates between two pictures a few
        // colour levels apart (INF-4886), so the screen's picture and XCTest's own can catch different ones there. Once
        // the sample row came below the buttons, a swipe to the page's end left the paste-link's top 13 points under the
        // bar and its first 40 pixel rows differed. A target already wholly below the bar's foot stays where it is;
        // any other is dragged to the middle of what shows there, away from the screen's foot too, in drags that start
        // and end inside it and hold still before lifting, so the page does not coast on.
        func revealBelowBar(_ target: XCUIElement, _ name: String) throws {
            let page = app.scrollViews.firstMatch
            let clear = phoneCardReadingBounds(page, app: app)
            let frame = phoneAccessibilityBounds(try target.snapshot().frame)
            print("Target pixel reveal \(name): frame=\(frame), below the bar=\(clear)")
            guard !clear.contains(frame) else { return }
            let total = clear.midY - frame.midY
            let drags = max(1, Int((abs(total) / (clear.height * 0.6)).rounded(.up)))
            for _ in 0..<drags {
                let travel = total / CGFloat(drags)
                let start = app.coordinate(withNormalizedOffset: .zero)
                    .withOffset(CGVector(dx: clear.midX, dy: clear.midY - travel / 2))
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: travel)),
                            withVelocity: .slow, thenHoldForDuration: 0.3)
                waitForSteadyTarget(target)
            }
            let revealed = phoneAccessibilityBounds(try target.snapshot().frame)
            print("Target pixel revealed \(name): frame=\(revealed)")
            XCTAssertTrue(clear.contains(revealed), "\(name): \(revealed) is not wholly below the navigation bar, in \(clear)\n\(app.debugDescription)")
        }

        try revealBelowBar(paste, "portrait")
        try check(paste, "portrait")
        turnPhone(to: .landscapeLeft, in: app, moving: paste)
        try revealBelowBar(paste, "landscape")
        try check(paste, "landscape")
        // Go through portrait so turnPhone's moved-frame observation still witnesses each rotation.
        turnPhone(to: .portrait, in: app, moving: paste)
        turnPhone(to: .landscapeRight, in: app, moving: paste)
        try revealBelowBar(paste, "landscape-right")
        try check(paste, "landscape-right")
        turnPhone(to: .portrait, in: app, moving: paste)
        tapOnPhone(paste)
        let link = app.textFields["join-link"]
        XCTAssertTrue(link.waitForPresence(timeout: 10))
        try check(link, "sheet")
    }
}
